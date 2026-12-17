import type { EngineId } from "@/lib/tools/types";
import { createCobaltEngine } from "./cobalt";
import { createMockEngine } from "./mock";
import type { EngineFailure, MediaEngine, ResolveErrorCode } from "./types";

export type * from "./types";

type Env = Record<string, string | undefined>;

function failingEngine(code: ResolveErrorCode, onFailure?: (failure: EngineFailure) => void): MediaEngine {
  return {
    resolve: async ({ tool }) => {
      onFailure?.({ reason: "not_configured", tool: tool.id });
      return { status: "error", code };
    },
  };
}

/** Who hears why an engine gave no answer: the resolve route, which reports it (src/lib/monitoring/server.ts). */
export type EngineHooks = {
  onFailure?: (engine: "cobalt" | "ytdlp", failure: EngineFailure) => void;
};

/**
 * Engines by id. `MEDIA_ENGINE=mock` answers offline for development and
 * tests. The yt-dlp service (TikTok videos, photo posts and stories, plus
 * Facebook videos/reels in full DASH resolution) speaks Cobalt's API, pickers
 * included, so it uses the same adapter with its own address and key.
 * Instagram and Facebook show stories only to a signed-in session, and the
 * visitor's own browser reads them with the MostSaver button, so `browser`
 * always answers `login_required`, in tests as well. There is no stories
 * service (spec §10).
 */
export function getEngines(env: Env, hooks: EngineHooks = {}): Record<EngineId, MediaEngine> {
  const browser = failingEngine("login_required");
  if (env.MEDIA_ENGINE === "mock") {
    const mock = createMockEngine();
    return { cobalt: mock, ytdlp: mock, browser };
  }

  const onCobaltFailure = (failure: EngineFailure) => hooks.onFailure?.("cobalt", failure);
  const cobalt =
    env.COBALT_API_URL && env.COBALT_API_KEY
      ? createCobaltEngine({
          apiUrl: env.COBALT_API_URL,
          apiKey: env.COBALT_API_KEY,
          fetchAudio: true,
          onFailure: onCobaltFailure,
        })
      : failingEngine("engine_down", onCobaltFailure);

  const onYtdlpFailure = (failure: EngineFailure) => hooks.onFailure?.("ytdlp", failure);
  const ytdlp =
    env.YTDLP_API_URL && env.YTDLP_API_KEY
      ? createCobaltEngine({ apiUrl: env.YTDLP_API_URL, apiKey: env.YTDLP_API_KEY, onFailure: onYtdlpFailure })
      : failingEngine("engine_down", onYtdlpFailure);

  return { cobalt, ytdlp, browser };
}
