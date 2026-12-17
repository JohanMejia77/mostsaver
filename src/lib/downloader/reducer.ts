import type {
  MediaFile,
  PickerItem,
  ResolveErrorCode,
  ResolveResult,
} from "@/lib/engines/types";
import type { ToolId } from "@/lib/tools/types";

/**
 * Cobalt keeps a tunnel for 600 s (TUNNEL_LIFESPAN in infra/); a result older
 * than this is resolved again before downloading.
 */
export const STALE_AFTER_MS = 480_000;

export type DownloaderState =
  | { phase: "idle" }
  | { phase: "loading"; url: string }
  | {
      phase: "single";
      file: MediaFile;
      audio?: MediaFile;
      resolvedAt: number;
      url: string;
      suggestedTool?: ToolId;
      lasting?: true;
    }
  | {
      phase: "picker";
      items: PickerItem[];
      audio?: MediaFile;
      /** The items as one video over the audio, when the engine makes one. */
      slideshow?: MediaFile;
      selected: number[];
      resolvedAt: number;
      url: string;
      suggestedTool?: ToolId;
      /**
       * Links that last for days and cannot be resolved again: what the
       * MostSaver button brought back from Instagram or Facebook
       * (src/lib/story-button/).
       */
      lasting?: true;
    }
  | { phase: "error"; code: ResolveErrorCode; suggestedTool?: ToolId };

export type DownloaderAction =
  | { type: "submit"; url: string }
  | { type: "resolved"; result: ResolveResult; at: number }
  | { type: "refreshed"; result: ResolveResult; at: number }
  /** The MostSaver button came back with a story read in the visitor's own browser. */
  | { type: "handedOver"; result: ResolveResult; at: number; url: string }
  | { type: "failed" }
  | { type: "toggle"; index: number }
  | { type: "selectAll" }
  | { type: "reset" };

export const initialState: DownloaderState = { phase: "idle" };

function fromResult(result: ResolveResult, at: number, url: string): DownloaderState {
  const suggestion = result.suggestedTool ? { suggestedTool: result.suggestedTool } : {};
  switch (result.status) {
    case "single":
      return {
        phase: "single",
        file: result.file,
        ...(result.audio ? { audio: result.audio } : {}),
        resolvedAt: at,
        url,
        ...suggestion,
      };
    case "picker":
      return {
        phase: "picker",
        items: result.items,
        ...(result.audio ? { audio: result.audio } : {}),
        ...(result.slideshow ? { slideshow: result.slideshow } : {}),
        selected: result.items.map((_, i) => i),
        resolvedAt: at,
        url,
        ...suggestion,
      };
    case "error":
      return { phase: "error", code: result.code, ...suggestion };
  }
}

export function reducer(state: DownloaderState, action: DownloaderAction): DownloaderState {
  switch (action.type) {
    case "submit":
      return state.phase === "loading" ? state : { phase: "loading", url: action.url };

    case "resolved":
      return state.phase === "loading" ? fromResult(action.result, action.at, state.url) : state;

    case "refreshed": {
      if (state.phase !== "single" && state.phase !== "picker") return state;
      const next = fromResult(action.result, action.at, state.url);
      if (
        next.phase === "picker" &&
        state.phase === "picker" &&
        next.items.length === state.items.length
      ) {
        return { ...next, selected: state.selected };
      }
      return next;
    }

    case "handedOver": {
      const next = fromResult(action.result, action.at, action.url);
      return next.phase === "single" || next.phase === "picker" ? { ...next, lasting: true } : next;
    }

    case "failed":
      // a first resolve, or the silent refresh of an expired result, failed
      return state.phase === "loading" || state.phase === "single" || state.phase === "picker"
        ? { phase: "error", code: "engine_down" }
        : state;

    case "toggle": {
      if (state.phase !== "picker") return state;
      if (action.index < 0 || action.index >= state.items.length) return state;
      const selected = state.selected.includes(action.index)
        ? state.selected.filter((i) => i !== action.index)
        : [...state.selected, action.index].sort((a, b) => a - b);
      return { ...state, selected };
    }

    case "selectAll": {
      if (state.phase !== "picker") return state;
      const all = state.selected.length === state.items.length;
      return { ...state, selected: all ? [] : state.items.map((_, i) => i) };
    }

    case "reset":
      return initialState;
  }
}

export function isStale(state: DownloaderState, now: number): boolean {
  if (state.phase !== "single" && state.phase !== "picker") return false;
  if (state.lasting) return false;
  return now - state.resolvedAt >= STALE_AFTER_MS;
}
