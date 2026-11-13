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

/** What the engine actually returned, when it is clearly one kind. */
function contentKind(result: ResolveResult): ToolKind | undefined {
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

/**
 * The whole decision behind POST /api/resolve, free of HTTP details so it can
 * be tested directly. Order: body and tool → kill switch → link → network →
 * stories routing → engine → suggestion when the content belongs elsewhere.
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

  // Pick the tool whose engine handles this link.
  let engineTool: Tool = tool;
  let suggestedTool: ToolId | undefined;
  if (classification.kind === "story" && tool.kind !== "story") {
    const storyTool = liveTools(tool.network).find(
      (t) => t.kind === "story" && !deps.disabledTools.has(t.id),
    );
    if (!storyTool) return fail("unsupported");
    engineTool = storyTool;
    suggestedTool = storyTool.id;
  } else if (tool.kind === "story" && classification.kind !== "story") {
    engineTool = pickToolForUrl(classification) ?? tool;
  }

  const result = await deps.engines[engineTool.engine].resolve({
    url: classification.url,
    tool: engineTool,
  });
  if (result.status === "error") return fail(result.code);

  if (!suggestedTool && tool.kind !== "story") {
    const kind = contentKind(result);
    if (kind && kind !== tool.kind) {
      suggestedTool = liveTools(tool.network).find((t) => t.kind === kind)?.id;
    }
  }
  if (suggestedTool && suggestedTool !== tool.id) result.suggestedTool = suggestedTool;
  return { http: 200, result };
}
