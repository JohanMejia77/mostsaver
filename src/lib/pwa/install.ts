/** Non-standard Chromium/Edge event fired when the browser can show a native install prompt. */
export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
  prompt(): Promise<void>;
}

export type InstallCapability = "hidden" | "prompt" | "ios";

export interface PlatformEnv {
  userAgent: string;
  platform?: string;
  maxTouchPoints?: number;
  msStream?: boolean;
  standaloneMedia?: boolean;
  navigatorStandalone?: boolean;
}

/** True when the app is already running as an installed standalone PWA. */
export function isStandaloneDisplay(env: Pick<PlatformEnv, "standaloneMedia" | "navigatorStandalone">): boolean {
  return Boolean(env.standaloneMedia || env.navigatorStandalone);
}

/**
 * True on iPhone, iPad, or iPod (including iPadOS 13+, which reports a Mac
 * user agent with touch points) where Safari/iOS installs PWAs via the Share
 * sheet rather than `beforeinstallprompt`.
 */
export function isIosDevice(env: Pick<PlatformEnv, "userAgent" | "platform" | "maxTouchPoints" | "msStream">): boolean {
  if (env.msStream) return false;
  if (/iPad|iPhone|iPod/i.test(env.userAgent)) return true;
  return env.platform === "MacIntel" && (env.maxTouchPoints ?? 0) > 1;
}

/** Computes which install UX to expose from the current platform and prompt state. */
export function resolveInstallCapability(
  env: PlatformEnv,
  hasDeferredPrompt: boolean,
): InstallCapability {
  if (isStandaloneDisplay(env)) return "hidden";
  if (hasDeferredPrompt) return "prompt";
  if (isIosDevice(env)) return "ios";
  return "hidden";
}

// --- Client-side singleton store (started early in instrumentation-client.ts) ---

let initialized = false;
let deferredPrompt: BeforeInstallPromptEvent | null = null;
let installed = false;
let cachedCapability: InstallCapability = "hidden";
const installListeners = new Set<() => void>();

function readBrowserEnv(): PlatformEnv {
  const nav = navigator as Navigator & { standalone?: boolean };
  const win = window as Window & { MSStream?: unknown };
  return {
    userAgent: nav.userAgent ?? "",
    platform: nav.platform,
    maxTouchPoints: nav.maxTouchPoints,
    msStream: Boolean(win.MSStream),
    standaloneMedia: window.matchMedia?.("(display-mode: standalone)").matches ?? false,
    navigatorStandalone: nav.standalone === true,
  };
}

function recomputeInstallCapability(): void {
  const next: InstallCapability = installed
    ? "hidden"
    : resolveInstallCapability(readBrowserEnv(), deferredPrompt !== null);
  if (next === cachedCapability) return;
  cachedCapability = next;
  for (const listener of installListeners) listener();
}

/**
 * Attaches `beforeinstallprompt`, `appinstalled`, and standalone display-mode
 * listeners once at client startup so early browser prompts before React
 * hydration are never missed.
 */
export function initInstallPromptCapture(): void {
  if (initialized || typeof window === "undefined") return;
  initialized = true;

  recomputeInstallCapability();

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    recomputeInstallCapability();
  });

  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    installed = true;
    recomputeInstallCapability();
  });

  const media = window.matchMedia?.("(display-mode: standalone)");
  media?.addEventListener?.("change", recomputeInstallCapability);
}

export function subscribeInstallCapability(listener: () => void): () => void {
  if (typeof window !== "undefined") initInstallPromptCapture();
  installListeners.add(listener);
  return () => {
    installListeners.delete(listener);
  };
}

export function getInstallCapability(): InstallCapability {
  if (typeof window === "undefined") return "hidden";
  if (!initialized) initInstallPromptCapture();
  return cachedCapability;
}

export function getServerInstallCapability(): InstallCapability {
  return "hidden";
}

/**
 * Shows the deferred native install prompt on Chromium/Android/Edge browsers.
 * Returns the user's choice outcome, or `null` if no prompt is available.
 */
export async function triggerInstallPrompt(): Promise<"accepted" | "dismissed" | null> {
  const promptEvent = deferredPrompt;
  if (!promptEvent) return null;
  deferredPrompt = null;
  recomputeInstallCapability();
  try {
    await promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    if (outcome === "accepted") {
      installed = true;
      recomputeInstallCapability();
    }
    return outcome;
  } catch {
    return null;
  }
}

const iosGuideListeners = new Set<() => void>();

/** Subscribes the single top-level iOS install `<dialog>` to open requests. */
export function subscribeIosGuide(listener: () => void): () => void {
  iosGuideListeners.add(listener);
  return () => {
    iosGuideListeners.delete(listener);
  };
}

/** Triggers either the native browser install prompt or the iOS home-screen guide. */
export function requestPwaInstall(): void {
  const capability = getInstallCapability();
  if (capability === "prompt") {
    void triggerInstallPrompt();
  } else if (capability === "ios") {
    for (const listener of iosGuideListeners) listener();
  }
}

/**
 * Registers `/sw.js` once the page has finished loading so service worker
 * setup never competes with initial rendering (FCP/LCP).
 */
export function registerServiceWorker(): void {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;

  const register = () => {
    navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .catch(() => {
        // Private browsing or blocked storage: site keeps working normally.
      });
  };

  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}

// --- Online/offline connectivity subscription ---

const onlineListeners = new Set<() => void>();
let onlineListening = false;

function notifyOnlineChange(): void {
  for (const listener of onlineListeners) listener();
}

export function subscribeOnline(listener: () => void): () => void {
  if (typeof window !== "undefined" && !onlineListening) {
    onlineListening = true;
    window.addEventListener("online", notifyOnlineChange);
    window.addEventListener("offline", notifyOnlineChange);
  }
  onlineListeners.add(listener);
  return () => {
    onlineListeners.delete(listener);
  };
}

export function getOnlineSnapshot(): boolean {
  return typeof navigator === "undefined" ? true : navigator.onLine;
}

export function getServerOnlineSnapshot(): boolean {
  return true;
}
