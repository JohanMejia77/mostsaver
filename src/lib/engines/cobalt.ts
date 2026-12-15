import { downloadUrl, isMetaCdnUrl } from "@/lib/story-button/story-button";
import type {
  EngineFailure,
  MediaEngine,
  MediaFile,
  MediaType,
  PickerItem,
  ResolveErrorCode,
  ResolveResult,
} from "./types";

/** How long the site waits for an engine. The yt-dlp service answers within less. */
export const COBALT_TIMEOUT_MS = 20_000;

export interface CobaltConfig {
  /** Cobalt's processing endpoint, reachable only from inside the server. */
  apiUrl: string;
  apiKey: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Told why, when the engine gives no answer about the post (`engine_down`, `rate_limited`). */
  onFailure?: (failure: EngineFailure) => void;
}

type Failure = Omit<EngineFailure, "tool">;

/** A call that brought back nothing to map, and why. */
class CallFailure extends Error {
  constructor(readonly failure: Failure) {
    super(failure.reason);
  }
}

const EXTENSION_TYPES: Record<string, MediaType> = {
  mp4: "video",
  webm: "video",
  mov: "video",
  mkv: "video",
  jpg: "photo",
  jpeg: "photo",
  png: "photo",
  webp: "photo",
  heic: "photo",
  gif: "gif",
  mp3: "audio",
  m4a: "audio",
  ogg: "audio",
  opus: "audio",
  wav: "audio",
};

function typeFromFilename(filename: string): MediaType {
  const extension = filename.includes(".")
    ? filename.split(".").pop()?.toLowerCase()
    : undefined;
  return (extension && EXTENSION_TYPES[extension]) || "video";
}

/** Cobalt error codes look like `error.api.content.post.private`. */
function mapErrorCode(code: unknown): ResolveErrorCode {
  if (typeof code !== "string") return "engine_down";
  if (code.startsWith("error.api.content.") || code === "error.api.fetch.empty") {
    return "private_or_gone";
  }
  if (code.startsWith("error.api.link.") || code.startsWith("error.api.service.")) {
    return "unsupported";
  }
  if (code === "error.api.rate_exceeded" || code === "error.api.fetch.rate") {
    return "rate_limited";
  }
  return "engine_down";
}

/** An error code as it may go in a report: Cobalt's vocabulary, or "unknown". */
function reportedCode(code: unknown): string {
  return typeof code === "string" && /^error\.api\.[a-z0-9._-]{1,60}$/i.test(code) ? code : "unknown";
}

type Mapped = { result: ResolveResult; failure?: Failure };

function unexpectedAnswer(): Mapped {
  return { result: { status: "error", code: "engine_down" }, failure: { reason: "unexpected_answer" } };
}

type CobaltPickerEntry = { type?: unknown; url?: unknown; thumb?: unknown };

function toPickerItem(entry: CobaltPickerEntry): PickerItem | null {
  const type = entry.type;
  if (type !== "photo" && type !== "video" && type !== "gif") return null;
  if (typeof entry.url !== "string") return null;
  const directMeta = isMetaCdnUrl(entry.url);
  const url = directMeta ? downloadUrl(entry.url) : entry.url;
  const item: PickerItem = { type, url };
  if (typeof entry.thumb === "string") item.thumb = entry.thumb;
  else if (directMeta && type === "photo") item.thumb = entry.url;
  return item;
}

/** Only the yt-dlp service says whether a post is a story; Cobalt never does. */
function storyFlag(data: Record<string, unknown>): { story?: boolean } {
  return typeof data.story === "boolean" ? { story: data.story } : {};
}

/** The answer, and why there is none about the post when the engine failed (not when the post is gone or the link unsupported). */
function mapResponse(data: Record<string, unknown>): Mapped {
  switch (data.status) {
    case "tunnel":
    case "redirect": {
      if (typeof data.url !== "string") break;
      const filename = typeof data.filename === "string" ? data.filename : "file";
      const url = data.status === "redirect" && isMetaCdnUrl(data.url) ? downloadUrl(data.url) : data.url;
      const file: MediaFile = { url, filename, type: typeFromFilename(filename) };
      if (typeof data.thumb === "string") file.thumb = data.thumb;
      if (data.prepare === true) file.prepare = true;
      return {
        result: {
          status: "single",
          file,
          ...storyFlag(data),
        },
      };
    }
    case "picker": {
      if (!Array.isArray(data.picker)) break;
      const items = data.picker
        .map((entry) => toPickerItem(entry as CobaltPickerEntry))
        .filter((item): item is PickerItem => item !== null);
      if (items.length === 0) return { result: { status: "error", code: "private_or_gone" } };
      const result: ResolveResult = { status: "picker", items, ...storyFlag(data) };
      if (typeof data.audio === "string") {
        result.audio = {
          url: data.audio,
          filename:
            typeof data.audioFilename === "string" ? data.audioFilename : "audio.mp3",
          type: "audio",
        };
      }
      // Only the yt-dlp service sends it: a TikTok photo post as one video.
      if (typeof data.slideshow === "string") {
        result.slideshow = {
          url: data.slideshow,
          filename:
            typeof data.slideshowFilename === "string" ? data.slideshowFilename : "video.mp4",
          type: "video",
        };
      }
      return { result };
    }
    case "error": {
      const error = data.error as { code?: unknown } | undefined;
      const code = mapErrorCode(error?.code);
      const result: ResolveResult = { status: "error", code };
      if (code === "engine_down") return { result, failure: { reason: "engine_error", code: reportedCode(error?.code) } };
      if (code === "rate_limited") return { result, failure: { reason: "rate_limited", code: reportedCode(error?.code) } };
      return { result };
    }
  }
  return unexpectedAnswer();
}

/**
 * Talks to a self-hosted Cobalt instance (https://github.com/imputnet/cobalt)
 * or our compatible yt-dlp service. Files from X and TikTok stay tunneled
 * through our media domain; progressive Meta files (Facebook/Instagram CDN,
 * which honor `&dl=1` as attachments) download straight from Meta's CDN.
 */
export function createCobaltEngine(config: CobaltConfig): MediaEngine {
  const doFetch = config.fetch ?? fetch;
  const timeoutMs = config.timeoutMs ?? COBALT_TIMEOUT_MS;

  return {
    async resolve({ url, tool }) {
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new CallFailure({ reason: "timeout" }));
        }, timeoutMs);
      });

      const request = (async () => {
        let response: Response;
        try {
          response = await doFetch(config.apiUrl, {
            method: "POST",
            headers: {
              Accept: "application/json",
              "Content-Type": "application/json",
              Authorization: `Api-Key ${config.apiKey}`,
            },
            body: JSON.stringify({
              url: url.href,
              alwaysProxy: tool.network !== "instagram",
              filenameStyle: "basic",
              videoQuality: "max",
              tiktokFullAudio: true,
            }),
            signal: controller.signal,
          });
        } catch {
          throw new CallFailure({ reason: "unreachable" });
        }
        try {
          return (await response.json()) as unknown;
        } catch {
          // A body that is not JSON, such as a 502 page.
          throw new CallFailure({ reason: "bad_response", status: response.status });
        }
      })();

      let mapped: Mapped;
      try {
        const data = await Promise.race([request, timeout]);
        mapped = data && typeof data === "object" ? mapResponse(data as Record<string, unknown>) : unexpectedAnswer();
      } catch (error) {
        mapped = {
          result: { status: "error", code: "engine_down" },
          failure: error instanceof CallFailure ? error.failure : { reason: "unreachable" },
        };
      } finally {
        clearTimeout(timer);
        request.catch(() => {});
      }
      if (mapped.failure) config.onFailure?.({ ...mapped.failure, tool: tool.id });
      return mapped.result;
    },
  };
}
