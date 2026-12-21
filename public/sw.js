/* MostSaver Service Worker: installable PWA, client-side Web Share Target
 * interception (shared links never hit the network), and offline resilience. */

const VERSION = "v2";
const STATIC_CACHE = `mostsaver-static-${VERSION}`;
const PAGES_CACHE = `mostsaver-pages-${VERSION}`;
const ACTIVE_CACHES = new Set([STATIC_CACHE, PAGES_CACHE]);
const MAX_CACHED_PAGES = 30;
const MAX_SHARE_LENGTH = 2048;

const PRECACHE_URLS = [
  "/offline.html",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-192.png",
  "/icons/icon-maskable-512.png",
];

const SHARE_PARAMS = ["share_url", "share_text", "share_title"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("mostsaver-") && !ACTIVE_CACHES.has(key))
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

/** Extracts a shared payload from share_target query params without touching the server. */
function buildShareRedirect(url) {
  const values = SHARE_PARAMS.map((key) => (url.searchParams.get(key) || "").trim().slice(0, MAX_SHARE_LENGTH)).filter(
    Boolean,
  );
  const urlMatch = values.find((value) => /https?:\/\//i.test(value));
  const payload = (urlMatch || values[0] || "").slice(0, MAX_SHARE_LENGTH);

  const clean = new URL(url.pathname, url.origin);
  if (payload) clean.hash = `share=${encodeURIComponent(payload)}`;
  return Response.redirect(clean.toString(), 303);
}

async function trimPageCache(cache) {
  const keys = await cache.keys();
  if (keys.length <= MAX_CACHED_PAGES) return;
  const excess = keys.length - MAX_CACHED_PAGES;
  await Promise.all(keys.slice(0, excess).map((key) => cache.delete(key)));
}

function isStaticAsset(pathname) {
  return (
    pathname.startsWith("/icons/") ||
    pathname.startsWith("/splash/") ||
    pathname.startsWith("/assets/") ||
    pathname === "/manifest.webmanifest" ||
    pathname.endsWith("/manifest.webmanifest") ||
    pathname.startsWith("/icon") ||
    pathname.startsWith("/apple-icon") ||
    pathname === "/offline.html"
  );
}

async function handleNavigation(request, url) {
  const cache = await caches.open(PAGES_CACHE);
  const cacheKey = new Request(new URL(url.pathname, url.origin).toString());

  try {
    const response = await fetch(request);
    if (response.ok && response.type === "basic" && !response.redirected) {
      cache.put(cacheKey, response.clone()).then(() => trimPageCache(cache)).catch(() => {});
    }
    return response;
  } catch {
    const exact = await cache.match(cacheKey);
    if (exact) return exact;

    const firstSegment = url.pathname.split("/").filter(Boolean)[0];
    if (firstSegment) {
      const localeHome = await cache.match(new URL(`/${firstSegment}`, url.origin).toString());
      if (localeHome) return localeHome;
    }

    const staticCache = await caches.open(STATIC_CACHE);
    const offline = await staticCache.match("/offline.html");
    if (offline) return offline;

    return new Response("Offline", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok && response.type === "basic") {
    cache.put(request, response.clone()).catch(() => {});
  }
  return response;
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then((response) => {
      if (response.ok && response.type === "basic") {
        cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    })
    .catch(() => null);

  if (cached) return cached;
  const fresh = await network;
  return fresh || new Response("", { status: 504 });
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  if (request.headers.has("range")) return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname === "/sw.js" || url.pathname.startsWith("/videos/")) return;

  // Intercept Web Share Target locally so shared social links never touch the server.
  if (request.mode === "navigate" && SHARE_PARAMS.some((key) => url.searchParams.has(key))) {
    event.respondWith(buildShareRedirect(url));
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(handleNavigation(request, url));
    return;
  }

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(request));
    return;
  }

  if (isStaticAsset(url.pathname)) {
    event.respondWith(staleWhileRevalidate(request));
  }
});
