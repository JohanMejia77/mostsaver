/**
 * Runs after `next build` (Dockerfile): uploads the build's source maps to
 * Sentry, so error reports (src/lib/monitoring) point at the source instead of
 * minified code, then deletes the browser's, which visitors must never get.
 * The build writes them, and gives every script a debug ID, only when
 * SENTRY_AUTH_TOKEN is set (next.config.ts): a BuildKit secret in the
 * Dockerfile, never in a layer.
 *
 *   export SENTRY_AUTH_TOKEN=… SENTRY_ORG=… SENTRY_PROJECT=… SENTRY_RELEASE=…
 *   bun run build && bun scripts/upload-source-maps.ts
 *
 * A failed upload does not fail the build: the site works the same, and its
 * reports keep the minified names. Leaving a source map for the browser does.
 * Styles inlined into the pages (experimental.inlineCss) keep a comment naming
 * their map, now gone: only the browser's developer tools ask for it, and the
 * pages' payloads are not rewritten for it.
 */
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const SERVER = ".next/server";
const BROWSER = ".next/static";
// The comment that points a script or a style sheet at its source map: on a
// line of its own, so it is never text inside the code.
const MAP_COMMENT = /^(?:\/\/# sourceMappingURL=[^\s'"`]+|\/\*# sourceMappingURL=[^\s'"`*]+ ?\*\/)[ \t]*\r?\n?/gm;

async function upload(): Promise<void> {
  const { SENTRY_AUTH_TOKEN: token, SENTRY_ORG: org, SENTRY_PROJECT: project, SENTRY_RELEASE: release } = process.env;
  if (!token) {
    console.log("[source maps] no SENTRY_AUTH_TOKEN: nothing to upload");
    return;
  }
  if (!org || !project) {
    console.warn("[source maps] SENTRY_ORG and SENTRY_PROJECT are needed to upload: nothing uploaded");
    return;
  }
  // The upload tool reports its own use to Sentry unless told not to.
  process.env.SENTRY_CLI_NO_TELEMETRY = "1";
  const { createSentrySDK } = await import("sentry");
  const sdk = createSentrySDK({ token, org, project, url: process.env.SENTRY_URL || undefined });
  for (const directory of [SERVER, join(BROWSER, "chunks")]) {
    try {
      // Turbopack gave the scripts and their maps a debug ID, which the upload
      // keeps. It writes one into the few files without (the routes' entry
      // files in .next/server), which the image does not ship: it copies
      // .next/standalone, made by the build.
      const result = await sdk.sourcemap.upload({ directory, release: release || undefined, allowEmpty: true });
      const files = (result as { filesUploaded?: unknown } | undefined)?.filesUploaded;
      console.log(`[source maps] ${directory}: ${typeof files === "number" ? `${files} scripts uploaded` : "uploaded"}`);
    } catch (error) {
      console.warn(`[source maps] ${directory}: upload failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

/** Deletes the browser's source maps, and the comments pointing at them (a 404 in the browser's tools otherwise). */
async function removeBrowserMaps(): Promise<void> {
  let removed = 0;
  for (const entry of await readdir(BROWSER, { recursive: true })) {
    const file = join(BROWSER, entry);
    if (entry.endsWith(".map")) {
      await rm(file);
      removed += 1;
    } else if (entry.endsWith(".js") || entry.endsWith(".css")) {
      const text = await readFile(file, "utf8");
      const clean = text.replace(MAP_COMMENT, "");
      if (clean !== text) await writeFile(file, clean);
    }
  }
  if (removed > 0) console.log(`[source maps] ${removed} source maps removed from ${BROWSER}`);
}

try {
  await upload();
} catch (error) {
  console.warn(`[source maps] upload failed: ${error instanceof Error ? error.message : String(error)}`);
}
await removeBrowserMaps();
