import { liveTools } from "@/lib/tools/registry";
import type { NetworkId, Tool, ToolKind } from "@/lib/tools/types";
import type { Classification } from "./classify";

/** What an unclassifiable link most likely is on each network. */
const FALLBACK_KIND: Record<NetworkId, ToolKind> = {
  tiktok: "video",
  instagram: "photo",
  facebook: "video",
  x: "video",
};

/** The live tool that fits a classified link, or undefined if none is live. */
export function pickToolForUrl(
  c: Extract<Classification, { ok: true }>,
): Tool | undefined {
  const kind = c.kind === "unknown" ? FALLBACK_KIND[c.network] : c.kind;
  return liveTools(c.network).find((t) => t.kind === kind);
}
