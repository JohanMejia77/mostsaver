import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  cacheComponents: true,
  partialPrefetching: true,
  // The root layout lives under [lang], so URLs that match no route get
  // src/app/global-not-found.tsx.
  experimental: {
    globalNotFound: true,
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
