export type ExplicitScheme = "light" | "dark";
export type MetaColorScheme = "light dark" | ExplicitScheme;

export const THEME_STORAGE_KEY = "color-scheme";

export const THEME_COLORS: Record<ExplicitScheme, string> = {
  light: "#fcf8ff",
  dark: "#12101f",
};

/**
 * Tiny blocking script placed right after `<meta name="color-scheme">` in
 * `<head>` to apply any stored override before the first paint (no FOUC).
 */
export const THEME_INIT_SCRIPT =
  'try{var c=localStorage.getItem("color-scheme");if(c==="light"||c==="dark"){var m=document.querySelector(\'meta[name="color-scheme"]\');if(m)m.content=c}}catch{}';

export function parseStoredScheme(value: string | null | undefined): ExplicitScheme | null {
  return value === "light" || value === "dark" ? value : null;
}

/**
 * Computes the next state for a two-state toggle (system default vs. explicit
 * opposite override):
 * - Target is always the opposite of what is currently rendered.
 * - If target matches the system preference, clear the override so the site
 *   follows the system again.
 * - Otherwise store the target literally (`"light"` or `"dark"`).
 */
export function nextScheme(
  stored: ExplicitScheme | null,
  system: ExplicitScheme,
): { stored: ExplicitScheme | null; meta: MetaColorScheme } {
  const current: ExplicitScheme = stored ?? system;
  const target: ExplicitScheme = current === "dark" ? "light" : "dark";
  if (target === system) {
    return { stored: null, meta: "light dark" };
  }
  return { stored: target, meta: target };
}

export function readStoredScheme(): ExplicitScheme | null {
  try {
    return parseStoredScheme(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function writeStoredScheme(scheme: ExplicitScheme | null): void {
  try {
    if (scheme === null) {
      window.localStorage.removeItem(THEME_STORAGE_KEY);
    } else {
      window.localStorage.setItem(THEME_STORAGE_KEY, scheme);
    }
  } catch {
    // Storage may be blocked (private mode / site data off); the meta still updates.
  }
}

export function systemScheme(): ExplicitScheme {
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function applySchemeToDocument(stored: ExplicitScheme | null): void {
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="color-scheme"]');
  if (metas.length > 0) {
    // Keep the last node (React's hydrated element if the blocking init script
    // mutated the SSR meta before hydration) and drop any earlier duplicate.
    const active = metas[metas.length - 1];
    active.content = stored ?? "light dark";
    for (let i = 0; i < metas.length - 1; i++) {
      metas[i].remove();
    }
  }
  // Keep browser chrome tint in sync when pinned against the OS preference.
  const lightTheme = document.querySelector<HTMLMetaElement>(
    'meta[name="theme-color"][media="(prefers-color-scheme: light)"]',
  );
  const darkTheme = document.querySelector<HTMLMetaElement>(
    'meta[name="theme-color"][media="(prefers-color-scheme: dark)"]',
  );
  if (stored) {
    if (lightTheme) lightTheme.content = THEME_COLORS[stored];
    if (darkTheme) darkTheme.content = THEME_COLORS[stored];
  } else {
    if (lightTheme) lightTheme.content = THEME_COLORS.light;
    if (darkTheme) darkTheme.content = THEME_COLORS.dark;
  }
}
