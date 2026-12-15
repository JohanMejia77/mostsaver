/**
 * Checks every live tool against real public links: resolves each link through
 * the site's /api/resolve, then fetches the first bytes of the file it returns
 * (the first item of a picker, its audio when it has one, and its video after
 * having it made).
 *
 *   bun run check:tools                       # the site on http://localhost:3000
 *   CHECK_BASE_URL=https://mostsaver.example.com bun run check:tools
 *   bun run check:tools tiktok-story <link> [<link>…]   # only these links
 *
 * Links live in scripts/check-links.json (tool id → public links). Stories
 * expire after 24 hours, so story tools have no fixed links: pass live ones on
 * the command line. Instagram and Facebook stories, and Instagram profile
 * pictures, are read in the visitor's own browser with the MostSaver button
 * (src/lib/story-button/), so /api/resolve only answers `login_required` and
 * this script cannot check them. Requests are spaced 3.2 s apart to stay under the site's 20 per minute
 * limit. Exits 1 when anything fails.
 */
import { BUTTON_TOOL_NETWORK, isButtonTool } from "../src/lib/story-button/story-button";
import links from "./check-links.json";

type Result =
  | { status: "single"; file: { url: string; filename: string; prepare?: boolean }; story?: boolean; suggestedTool?: string }
  | {
      status: "picker";
      items: { url: string }[];
      audio?: { url: string };
      slideshow?: { url: string };
      story?: boolean;
      suggestedTool?: string;
    }
  | { status: "error"; code: string };

const [argTool, ...argLinks] = process.argv.slice(2);
if (argTool && argLinks.length === 0) {
  console.error("Usage: bun run check:tools [<tool id> <link> [<link>…]]");
  process.exit(2);
}
if (argTool && isButtonTool(argTool)) {
  const site = `${BUTTON_TOOL_NETWORK[argTool]}.com`;
  console.error(`${argTool} is read in the visitor's browser with the MostSaver button: test it signed in to ${site}.`);
  process.exit(2);
}
const toCheck: Record<string, string[]> = argTool ? { [argTool]: argLinks } : links;

const base = (process.env.CHECK_BASE_URL ?? "http://localhost:3000").replace(/\/+$/, "");
const GAP_MS = 3200;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Reads the first chunk of the file and stops: Cobalt tunnels answer 403 to a Range header. */
async function firstBytes(url: string): Promise<string> {
  const response = await fetch(url);
  const reader = response.body?.getReader();
  const chunk = reader ? await reader.read() : undefined;
  await reader?.cancel();
  const size = chunk?.value?.byteLength ?? 0;
  const type = response.headers.get("content-type") ?? "?";
  const rawLength = response.headers.get("content-length")?.trim() ?? "";
  const contentLength = /^[1-9]\d*$/.test(rawLength) ? Number(rawLength) : undefined;
  if (!response.ok || size === 0) throw new Error(`HTTP ${response.status}, ${size} bytes`);
  if (!contentLength) throw new Error(`HTTP ${response.status} ${type}, missing Content-Length`);
  const human = contentLength >= 1e6 ? `${(contentLength / 1e6).toFixed(1)} MB` : `${Math.round(contentLength / 1e3)} KB`;
  return `${response.status} ${type} (${human})`;
}

/** Has the media service make a photo post's video, waits until it is ready and says how big and how long it took. */
async function preparedVideo(url: string): Promise<string> {
  const started = Date.now();
  const response = await fetch(`${url}&prepare=1`);
  const lines = (await response.text()).trim().split("\n");
  const last = JSON.parse(lines.at(-1) || "{}") as { ready?: boolean; size?: number; error?: string };
  if (!response.ok || !last.ready) throw new Error(`video ${last.error ?? `HTTP ${response.status}`}`);
  return `${((last.size ?? 0) / 1e6).toFixed(1)} MB in ${((Date.now() - started) / 1000).toFixed(1)} s`;
}

const rows: { tool: string; link: string; result: string; detail: string }[] = [];
let first = true;
for (const [tool, urls] of Object.entries(toCheck)) {
  for (const url of urls) {
    if (!first) await pause(GAP_MS);
    first = false;
    let result = "FAIL";
    let detail = "";
    try {
      const response = await fetch(`${base}/api/resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, tool }),
      });
      const data = (await response.json().catch(() => null)) as Result | null;
      if (!data || typeof data !== "object") {
        detail = `HTTP ${response.status}, no JSON answer (is the site up?)`;
      } else if (data.status === "error") {
        detail = data.code;
      } else {
        const fileUrl = data.status === "single" ? data.file.url : data.items[0]?.url;
        const count = data.status === "picker" ? `${data.items.length} items${data.audio ? " + audio" : ""}` : "1 file";
        // A story, and content the site points to another tool, still download: say so.
        const notes = [data.story ? "story" : "", data.suggestedTool ? `suggests ${data.suggestedTool}` : ""].filter(Boolean);
        const prepared = data.status === "single" && data.file.prepare ? `prepared ${await preparedVideo(fileUrl)}, ` : "";
        detail = `${data.status}, ${count}, ${notes.map((note) => `${note}, `).join("")}${prepared}${await firstBytes(fileUrl)}`;
        // The sound of a photo post has its own path (an MP3 relay or ffmpeg): it is checked too.
        if (data.status === "picker" && data.audio) detail += `; audio ${await firstBytes(data.audio.url)}`;
        // So is the post as one video, made by ffmpeg on request.
        if (data.status === "picker" && data.slideshow) {
          detail += `; video ${await preparedVideo(data.slideshow.url)}, ${await firstBytes(data.slideshow.url)}`;
        }
        result = "OK";
      }
    } catch (error) {
      detail = error instanceof Error ? error.message : String(error);
    }
    rows.push({ tool, link: url.length > 64 ? `${url.slice(0, 61)}...` : url, result, detail });
    console.log(`${result.padEnd(4)} ${tool.padEnd(16)} ${url}  ${detail}`);
  }
}

console.table(rows);
const failed = rows.filter((row) => row.result !== "OK").length;
console.log(failed === 0 ? `All ${rows.length} links passed.` : `${failed} of ${rows.length} links failed.`);
process.exit(failed === 0 && rows.length > 0 ? 0 : 1);
