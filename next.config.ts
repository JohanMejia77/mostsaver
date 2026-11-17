import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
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
