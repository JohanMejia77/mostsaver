import { NETWORKS } from "@/lib/tools/registry";
import type { NetworkId, ToolKind } from "@/lib/tools/types";
import { INSTAGRAM_PROFILE_PATH } from "./instagram-profile";

export type Classification =
  | { ok: true; url: URL; network: NetworkId; kind: ToolKind | "unknown" }
  | { ok: false };

const NETWORK_BY_HOST = new Map<string, NetworkId>(
  NETWORKS.flatMap((n) => n.hosts.map((host) => [host, n.id] as const)),
);

function segmentsOf(url: URL): string[] {
  return url.pathname.split("/").filter(Boolean);
}

function kindFor(network: NetworkId, url: URL): ToolKind | "unknown" {
  const segments = segmentsOf(url);
  switch (network) {
    case "instagram": {
      if (segments[0] === "stories") return "story";
      // A profile, or one of its tabs: /someone/ or /someone/reels/
      if (INSTAGRAM_PROFILE_PATH.test(url.pathname)) return "profile";
      // Links can carry the author first: /someone/reel/<id>/
      const head = segments.slice(0, 2);
      if (head.some((s) => s === "reel" || s === "reels" || s === "tv")) {
        return "video";
      }
      return "unknown"; // /p/ posts can be photos, videos or carousels
    }
    case "tiktok":
      if (segments.includes("photo")) return "photo";
      if (segments.includes("video")) return "video";
      return "unknown"; // short links (vm., vt., /t/) hide the type
    case "facebook":
      return segments.includes("stories") ? "story" : "video";
    case "x":
      return "video";
  }
}

/**
 * Accepts only `https` links whose host is exactly one of a network's hosts,
 * with no credentials and no explicit port. Everything else is rejected
 * before any engine is called, which also keeps the site from being used to
 * reach internal addresses.
 */
export function classifyUrl(input: string): Classification {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return { ok: false };
  }
  if (url.protocol !== "https:") return { ok: false };
  if (url.username || url.password || url.port) return { ok: false };

  const network = NETWORK_BY_HOST.get(url.hostname.toLowerCase());
  if (!network) return { ok: false };

  return { ok: true, url, network, kind: kindFor(network, url) };
}
