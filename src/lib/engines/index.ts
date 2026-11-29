import type { EngineId } from "@/lib/tools/types";
import { createCobaltEngine } from "./cobalt";
import { createMockEngine } from "./mock";
import type { MediaEngine, ResolveErrorCode } from "./types";

export type * from "./types";

type Env = Record<string, string | undefined>;

function failingEngine(code: ResolveErrorCode): MediaEngine {
  return { resolve: async () => ({ status: "error", code }) };
}

/**
 * Engines by id. `MEDIA_ENGINE=mock` answers offline for development and
 * tests. The yt-dlp service (TikTok videos, photo posts and stories) speaks
 * Cobalt's API, pickers included, so it uses the same adapter with its own
 * address and key. There is no stories service: Facebook serves stories only
 * to a logged-in session and its story tool stays hidden (spec §10), so
 * `stories` reports `unsupported`. Instagram stories need a signed-in session
 * too, and the visitor's own browser reads them with the MostSaver button, so
 * `browser` always answers `login_required`, in tests as well.
 */
export function getEngines(env: Env): Record<EngineId, MediaEngine> {
  const browser = failingEngine("login_required");
  if (env.MEDIA_ENGINE === "mock") {
    const mock = createMockEngine();
    return { cobalt: mock, stories: mock, ytdlp: mock, browser };
  }

  const cobalt =
    env.COBALT_API_URL && env.COBALT_API_KEY
      ? createCobaltEngine({
          apiUrl: env.COBALT_API_URL,
          apiKey: env.COBALT_API_KEY,
        })
      : failingEngine("engine_down");

  const ytdlp =
    env.YTDLP_API_URL && env.YTDLP_API_KEY
      ? createCobaltEngine({ apiUrl: env.YTDLP_API_URL, apiKey: env.YTDLP_API_KEY })
      : failingEngine("engine_down");

  return { cobalt, stories: failingEngine("unsupported"), ytdlp, browser };
}
