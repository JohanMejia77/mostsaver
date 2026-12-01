import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Agent skills and their scratch space are not app code.
    ".agents/**",
    ".claude/**",
    ".superpowers/**",
    // The design kit's own files, copied unchanged.
    "public/assets/**",
    // HyperFrames video sources (compositions rendered to public/videos/), not app code.
    "video/**",
  ]),
  {
    rules: {
      // Pages link with plain <a> on purpose: every navigation is a full
      // document load, so the design kit's motion layer and moments mount on
      // each page (see src/components/site/kit-motion.tsx).
      "@next/next/no-html-link-for-pages": "off",
    },
  },
]);

export default eslintConfig;
