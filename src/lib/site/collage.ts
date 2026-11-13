import { NETWORKS } from "@/lib/tools/registry";
import type { NetworkId, ToolId } from "@/lib/tools/types";

export type CollageType = "video" | "photo" | "gif" | "audio";

/** One result card in the landing's collage, and the tool that produces it. */
export interface CollagePiece {
  tool: ToolId;
  network: NetworkId;
  file: string;
  type: CollageType;
  thumbs?: number;
}

/** What each tool hands back. A piece shows only while its tool is live. */
const POOL: CollagePiece[] = [
  { tool: "tiktok-video", network: "tiktok", file: "video.mp4", type: "video" },
  { tool: "tiktok-photo", network: "tiktok", file: "audio.mp3", type: "audio" },
  { tool: "tiktok-photo", network: "tiktok", file: "foto-2.jpg", type: "photo", thumbs: 2 },
  { tool: "instagram-photo", network: "instagram", file: "foto-1.jpg", type: "photo", thumbs: 3 },
  { tool: "instagram-reel", network: "instagram", file: "reel.mp4", type: "video" },
  { tool: "facebook-video", network: "facebook", file: "video.mp4", type: "video" },
  { tool: "facebook-video", network: "facebook", file: "reel.mp4", type: "video" },
  { tool: "x-video", network: "x", file: "clip.gif", type: "gif" },
  { tool: "x-video", network: "x", file: "video.mp4", type: "video" },
];

/** The three places in a set: top left, right, bottom right (the pause disc's corner). */
const PLACES = [
  "left-[5%] top-[6%] w-[54%]",
  "right-[4%] top-[30%] w-[46%]",
  "right-[4%] bottom-[4%] w-[50%]",
];

/** Three sets of three pieces, taking each network's live pieces in turn. */
export function collageSets(isLive: (tool: ToolId) => boolean): (CollagePiece & { place: string })[][] {
  const byNetwork = NETWORKS.map((network) =>
    POOL.filter((piece) => piece.network === network.id && isLive(piece.tool)),
  ).filter((pieces) => pieces.length > 0);
  const pool: CollagePiece[] = [];
  for (let i = 0; byNetwork.some((pieces) => i < pieces.length); i++) {
    for (const pieces of byNetwork) if (pieces[i]) pool.push(pieces[i]);
  }
  if (pool.length === 0) return [];
  return [0, 1, 2].map((set) =>
    PLACES.map((place, slot) => ({ ...pool[(set * 3 + slot) % pool.length], place })),
  );
}
