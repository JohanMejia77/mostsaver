import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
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
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
