import type {
  MediaEngine,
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

type CobaltPickerEntry = { type?: unknown; url?: unknown; thumb?: unknown };

function toPickerItem(entry: CobaltPickerEntry): PickerItem | null {
  const type = entry.type;
  if (type !== "photo" && type !== "video" && type !== "gif") return null;
  if (typeof entry.url !== "string") return null;
  const item: PickerItem = { type, url: entry.url };
  if (typeof entry.thumb === "string") item.thumb = entry.thumb;
  return item;
}

/** Only the yt-dlp service says whether a post is a story; Cobalt never does. */
function storyFlag(data: Record<string, unknown>): { story?: boolean } {
  return typeof data.story === "boolean" ? { story: data.story } : {};
}

function mapResponse(data: Record<string, unknown>): ResolveResult {
  switch (data.status) {
    case "tunnel":
    case "redirect": {
      if (typeof data.url !== "string") break;
      const filename = typeof data.filename === "string" ? data.filename : "file";
      return {
        status: "single",
        file: { url: data.url, filename, type: typeFromFilename(filename) },
        ...storyFlag(data),
      };
    }
    case "picker": {
      if (!Array.isArray(data.picker)) break;
      const items = data.picker
        .map((entry) => toPickerItem(entry as CobaltPickerEntry))
        .filter((item): item is PickerItem => item !== null);
      if (items.length === 0) return { status: "error", code: "private_or_gone" };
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
      return result;
    }
    case "error": {
      const error = data.error as { code?: unknown } | undefined;
      return { status: "error", code: mapErrorCode(error?.code) };
    }
  }
  return { status: "error", code: "engine_down" };
}

/**
 * Talks to a self-hosted Cobalt instance (https://github.com/imputnet/cobalt).
 * Files are always tunneled through Cobalt so the browser downloads them from
 * our media domain, never from the network directly.
 */
export function createCobaltEngine(config: CobaltConfig): MediaEngine {
  const doFetch = config.fetch ?? fetch;
  const timeoutMs = config.timeoutMs ?? COBALT_TIMEOUT_MS;

  return {
    async resolve({ url }) {
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error("cobalt timeout"));
        }, timeoutMs);
      });

      const request = (async () => {
        const response = await doFetch(config.apiUrl, {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            Authorization: `Api-Key ${config.apiKey}`,
          },
          body: JSON.stringify({
            url: url.href,
            alwaysProxy: true,
            filenameStyle: "basic",
            videoQuality: "max",
            tiktokFullAudio: true,
          }),
          signal: controller.signal,
        });
        const data: unknown = await response.json();
        return data;
      })();

      try {
        const data = await Promise.race([request, timeout]);
        if (!data || typeof data !== "object") {
          return { status: "error", code: "engine_down" };
        }
        return mapResponse(data as Record<string, unknown>);
      } catch {
        // Network failure, timeout or a body that is not JSON (e.g. a 502 page).
        return { status: "error", code: "engine_down" };
      } finally {
        clearTimeout(timer);
        request.catch(() => {});
      }
    },
  };
}
