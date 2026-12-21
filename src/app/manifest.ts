import type { MetadataRoute } from "next";
import en from "@/lib/i18n/dictionaries/en.json";
import { buildManifest } from "@/lib/pwa/manifest";

/** Root Web App Manifest fallback (`/manifest.webmanifest`). */
export default function manifest(): MetadataRoute.Manifest {
  return buildManifest(null, en);
}
