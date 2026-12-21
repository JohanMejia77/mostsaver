import type {
  MediaEngine,
  ResolveErrorCode,
  ResolveResult,
} from "@/lib/engines/types";
import { TOOLS, liveTools } from "@/lib/tools/registry";
import type { EngineId, Tool, ToolId, ToolKind } from "@/lib/tools/types";
import { classifyUrl } from "@/lib/url/classify";
import { extractUrl } from "@/lib/url/extract";
import { pickToolForUrl } from "@/lib/url/pick-tool";

const MAX_INPUT_LENGTH = 2048;

const HTTP_STATUS: Record<ResolveErrorCode, number> = {
  invalid_url: 422,
  wrong_network: 422,
  unsupported: 422,
  private_or_gone: 422,
  rate_limited: 429,
  engine_down: 503,
  tool_disabled: 503,
  login_required: 422,
};

export interface ResolveDeps {
  engines: Record<EngineId, MediaEngine>;
  disabledTools: ReadonlySet<ToolId>;
}

const TOOL_IDS = new Set<string>(TOOLS.map((t) => t.id));

function isToolId(value: string): value is ToolId {
  return TOOL_IDS.has(value);
}

/** Reads `DISABLED_TOOLS` ("tiktok-video,x-video"); unknown ids are ignored. */
export function parseDisabledTools(value: string | undefined): Set<ToolId> {
  const ids = (value ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(isToolId);
  return new Set(ids);
}

function fail(code: ResolveErrorCode, suggestedTool?: ToolId) {
  const result: ResolveResult = { status: "error", code };
  if (suggestedTool) result.suggestedTool = suggestedTool;
  return { http: HTTP_STATUS[code], result };
}

/**
 * What the engine actually returned, when it is clearly one kind: a story
 * when the engine says so, otherwise a photo or a video. Only an engine that
 * tells stories apart (the yt-dlp service) can say that what a story tool got
 * is something else.
 */
function contentKind(result: ResolveResult, tool: Tool): ToolKind | undefined {
  if (result.status === "error") return undefined;
  if (result.story) return "story";
  if (tool.kind === "story" && result.story === undefined) return undefined;
  if (result.status === "single") {
    if (result.file.type === "photo") return "photo";
    if (result.file.type === "video" || result.file.type === "gif") return "video";
    return undefined;
  }
  if (result.status === "picker") {
    if (result.items.every((i) => i.type === "photo")) return "photo";
    if (result.items.every((i) => i.type !== "photo")) return "video";
  }
  return undefined;
}

/** The network's tool for a kind (its story tool, its profile pictures), when it is live and not switched off. */
function kindToolFor(tool: Tool, kind: ToolKind, deps: ResolveDeps): Tool | undefined {
  return liveTools(tool.network).find((t) => t.kind === kind && !deps.disabledTools.has(t.id));
}

/**
 * Kinds a link names by its shape and that only their own tool reads: a story
 * (`/stories/…`) and an Instagram profile (`/<username>/`), which goes to its
 * profile picture.
 */
function ownToolKind(kind: ToolKind | "unknown"): kind is "story" | "profile" {
  return kind === "story" || kind === "profile";
}

/**
 * The whole decision behind POST /api/resolve, free of HTTP details so it can
 * be tested directly. Order: body and tool → kill switch → link → network →
 * stories and profiles routing → engine → suggestion when the content belongs
 * elsewhere (or `unsupported` for a story whose tool is hidden or off, when
 * only the engine could tell it was a story: TikTok's short links hide it).
 */
export async function resolveRequest(
  body: unknown,
  deps: ResolveDeps,
): Promise<{ http: number; result: ResolveResult }> {
  if (!body || typeof body !== "object") return fail("unsupported");
  const { url: input, tool: toolId } = body as { url?: unknown; tool?: unknown };
  if (typeof input !== "string" || typeof toolId !== "string") {
    return fail("unsupported");
  }
  const tool = liveTools().find((t) => t.id === toolId);
  if (!tool) return fail("unsupported");
  if (deps.disabledTools.has(tool.id)) return fail("tool_disabled");

  if (input.length > MAX_INPUT_LENGTH) return fail("invalid_url");
  const extracted = extractUrl(input);
  const classification = extracted ? classifyUrl(extracted) : { ok: false as const };
  if (!classification.ok) return fail("invalid_url");

  if (classification.network !== tool.network) {
    return fail("wrong_network", pickToolForUrl(classification)?.id);
  }

  // Pick the tool whose engine handles this link: a story or a profile goes to
  // its own tool, another link pasted in one of those goes to the tool it fits,
  // and a link whose kind uses a different engine (e.g. an Instagram Reel
  // pasted in instagram-photo) routes to that kind's engine.
  let engineTool: Tool = tool;
  let suggestedTool: ToolId | undefined;
  if (ownToolKind(classification.kind) && tool.kind !== classification.kind) {
    const ownTool = kindToolFor(tool, classification.kind, deps);
    if (!ownTool) return fail("unsupported");
    engineTool = ownTool;
    suggestedTool = ownTool.id;
  } else if (ownToolKind(tool.kind) && classification.kind !== tool.kind) {
    engineTool = pickToolForUrl(classification) ?? tool;
  } else if (
    classification.kind !== "unknown" &&
    classification.kind !== tool.kind &&
    !ownToolKind(tool.kind)
  ) {
    const kindTool = kindToolFor(tool, classification.kind, deps);
    if (kindTool && kindTool.engine !== tool.engine) {
      engineTool = kindTool;
    }
  }

  let result = await deps.engines[engineTool.engine].resolve({
    url: classification.url,
    tool: engineTool,
  });
  // Instagram photo carousels (/p/…) have no video formats in yt-dlp, and
  // Instagram occasionally rejects anonymous extractor requests: fall back
  // seamlessly to Cobalt before surfacing an error.
  if (
    result.status === "error" &&
    classification.network === "instagram" &&
    engineTool.engine === "ytdlp"
  ) {
    const fallback = await deps.engines.cobalt.resolve({
      url: classification.url,
      tool: engineTool,
    });
    if (fallback.status !== "error" || result.code === "engine_down") {
      result = fallback;
    }
  } else if (
    classification.network === "instagram" &&
    engineTool.engine === "cobalt" &&
    result.status === "single" &&
    result.file.type === "video"
  ) {
    // An Instagram /p/ video post pasted into instagram-photo: upgrade from
    // Cobalt's 720p progressive copy to full 1080p via yt-dlp when available.
    const reelTool = kindToolFor(tool, "video", deps);
    if (reelTool && reelTool.engine === "ytdlp") {
      const upgraded = await deps.engines.ytdlp.resolve({
        url: classification.url,
        tool: reelTool,
      });
      if (upgraded.status !== "error") {
        result = upgraded;
      }
    }
  }
  // A story or a profile pasted in another tool still points to its own tool
  // when it fails there (on Instagram and Facebook it asks for the MostSaver
  // button). An opaque short link (such as Facebook /share/…) that turns out
  // to be a story only reveals itself here, once the engine resolves it.
  if (result.status === "error") {
    if (result.code === "login_required" && !suggestedTool && engineTool.engine !== "browser" && tool.kind !== "story") {
      const storyTool = kindToolFor(tool, "story", deps);
      if (!storyTool) return fail("unsupported");
      suggestedTool = storyTool.id;
    }
    return fail(result.code, suggestedTool !== tool.id ? suggestedTool : undefined);
  }

  if (!suggestedTool) {
    // A link that says what it is (an Instagram reel in the story tool) is
    // judged like the tool that read it; a short link keeps the story tool's
    // caution, since only the engine can tell whether it was a story.
    const readAs = ownToolKind(tool.kind) && classification.kind !== tool.kind && classification.kind !== "unknown" ? engineTool : tool;
    const kind = contentKind(result, readAs);
    if (kind === "story" && tool.kind !== "story") {
      const storyTool = kindToolFor(tool, "story", deps);
      if (!storyTool) return fail("unsupported");
      suggestedTool = storyTool.id;
    } else if (kind && kind !== tool.kind) {
      suggestedTool = liveTools(tool.network).find((t) => t.kind === kind)?.id;
    }
  }
  if (suggestedTool && suggestedTool !== tool.id) result.suggestedTool = suggestedTool;
  return { http: 200, result };
}
