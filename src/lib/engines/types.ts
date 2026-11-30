import type { Tool, ToolId } from "@/lib/tools/types";

/** Stable error codes the UI translates. Order is irrelevant. */
export const RESOLVE_ERROR_CODES = [
  "invalid_url",
  "wrong_network",
  "private_or_gone",
  "rate_limited",
  "engine_down",
  "tool_disabled",
  "unsupported",
  /** Only a signed-in session sees it (Instagram and Facebook stories): the visitor's own browser fetches it. */
  "login_required",
] as const;

export type ResolveErrorCode = (typeof RESOLVE_ERROR_CODES)[number];

export type MediaType = "video" | "photo" | "gif" | "audio";

export type MediaFile = {
  url: string;
  filename: string;
  type: MediaType;
  /** A picture of a video, when its source gives one (an Instagram or Facebook story). */
  thumb?: string;
};

export type PickerItem = {
  type: "video" | "photo" | "gif";
  url: string;
  thumb?: string;
};

/**
 * Whether the content is a story: true or false when the engine knows (the
 * yt-dlp service, for every TikTok post), absent when it does not say (Cobalt).
 */
type StoryFlag = { story?: boolean };

export type ResolveResult =
  | ({ status: "single"; file: MediaFile; suggestedTool?: ToolId } & StoryFlag)
  | ({
      status: "picker";
      items: PickerItem[];
      audio?: MediaFile;
      /** The items as one video over the audio (TikTok photo posts), made when it is first asked for. */
      slideshow?: MediaFile;
      suggestedTool?: ToolId;
    } & StoryFlag)
  | { status: "error"; code: ResolveErrorCode; suggestedTool?: ToolId };

export interface MediaEngine {
  resolve(input: { url: URL; tool: Tool }): Promise<ResolveResult>;
}
