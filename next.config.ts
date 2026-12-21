import type { NextConfig } from "next";

// Error reports (src/lib/monitoring) point at the source, not at minified
// code: with Sentry's token (a BuildKit secret in the Dockerfile) the build
// writes source maps and gives every script a debug ID, and
// scripts/upload-source-maps.ts uploads them and deletes the browser's.
// Without the token the build is the same as ever.
const uploadsSourceMaps = Boolean(process.env.SENTRY_AUTH_TOKEN);

const nextConfig: NextConfig = {
  output: "standalone",
  // Bundle the gzipped GeoLite2-Country database into the standalone output
  // for /api/stats: read lazily at run time to tag tool events with country.
  outputFileTracingIncludes: {
    "/api/stats": ["node_modules/geolite2-country/GeoLite2-Country.mmdb.gz"],
  },
  productionBrowserSourceMaps: uploadsSourceMaps,
  // The site has no next/image. Without this, anyone could make the server load
  // sharp and libvips (memory it never gives back) through /_next/image, for
  // example with a share card's URL.
  images: { unoptimized: true },
  // Prerendered pages are read from .next on disk (the kernel's page cache
  // keeps them warm) instead of a second copy in the server's heap: about
  // 28 MB less after a burst, for some 10 % fewer pages per second, far
  // above this site's traffic. Nothing here uses "use cache".
  cacheMaxMemorySize: 0,
  cacheComponents: true,
  partialPrefetching: true,
  // The root layout lives under [lang], so URLs that match no route get
  // src/app/global-not-found.tsx.
  experimental: {
    globalNotFound: true,
    // Most visitors arrive once from search: styles in the HTML remove the
    // render-blocking CSS requests (FCP/LCP), the case the docs recommend.
    inlineCss: true,
    // Every navigation is a document load (plain <a>, no <Link>), so no
    // App Shell is ever prefetched and pages may read `params` at the top.
    // Validate instant navigation only where a segment exports `instant`.
    instantInsights: {
      validationLevel: "manual-warning",
    },
  },
  // Inlined at build time: the footer's year without reading the clock
  // during prerendering (Cache Components forbids it).
  env: {
    BUILD_YEAR: String(new Date().getFullYear()),
    // The build's name in error reports, set by the Dockerfile.
    ...(process.env.SENTRY_RELEASE ? { SENTRY_RELEASE: process.env.SENTRY_RELEASE } : {}),
  },
  turbopack: {
    debugIds: uploadsSourceMaps,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
      {
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
          { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'" },
        ],
      },
    ];
  },
};

export default nextConfig;
