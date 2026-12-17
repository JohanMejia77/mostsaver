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
  /** A picture of a video, when its source gives one (a TikTok/Facebook video or an Instagram/Facebook story). */
  thumb?: string;
  /** True when the media service prepares/transcodes the file on demand (`?prepare=1` progress stream). */
  prepare?: true;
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
  | ({ status: "single"; file: MediaFile; audio?: MediaFile; suggestedTool?: ToolId } & StoryFlag)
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

/**
 * Why an engine gave no answer about the post (`engine_down` or
 * `rate_limited`), in fixed words for the error reports
 * (src/lib/monitoring/server.ts): never the link.
 */
export type EngineFailure = {
  reason:
    /** The site has no address or key for the engine. */
    | "not_configured"
    /** The request failed: the engine is down or restarting. */
    | "unreachable"
    /** No answer in time. */
    | "timeout"
    /** An answer that is not JSON, such as a proxy's 502 page. */
    | "bad_response"
    /** JSON the adapter does not know. */
    | "unexpected_answer"
    /** The engine could not get the post from the network (Cobalt's `error.api.fetch.fail`…). */
    | "engine_error"
    /** The engine, or the network, is turning requests away. */
    | "rate_limited";
  /** The engine's own error code, in Cobalt's vocabulary, for `engine_error` and `rate_limited`. */
  code?: string;
  /** The HTTP status of an answer that is not JSON. */
  status?: number;
  tool: ToolId;
};
