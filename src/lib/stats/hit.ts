import { RESOLVE_ERROR_CODES, type ResolveErrorCode } from "@/lib/engines/types";
import { BUTTON_ERRORS, BUTTON_TOOLS, type ButtonError, type ButtonTool } from "@/lib/story-button/story-button";
import { liveTools } from "@/lib/tools/registry";
import { isKnownPath, redirectFor } from "@/lib/tools/routes";
import type { ToolId } from "@/lib/tools/types";
import { STATS_VERSION } from "./version";

// The usage statistics' protocol: what a page sends to /api/stats
// (src/lib/stats/client.ts) and what the server lets through to Umami. Every
// field is a fixed word or a page of the site: a link, a fragment, a query or
// anything typed never gets past parseHit.

/** What a download gave: a file of the result, every selected one at once, or a photo post's video. */
export type DownloadFile = "video" | "photo" | "gif" | "audio" | "slideshow" | "selection";

/** How reading a pasted link ended: a result, the server's error code, or no answer at all (`failed`). */
export type ResolveOutcome = "ok" | "failed" | ResolveErrorCode;
/** How the MostSaver button came back: with what it read, or why not. */
export type ButtonOutcome = "ok" | ButtonError;

/** A use of a tool, with its outcome in the site's own codes. */
export type StatEvent =
  | { name: "resolve"; data: { tool: ToolId; result: ResolveOutcome } }
  | { name: "download"; data: { tool: ToolId; file: DownloadFile } }
  | { name: "button"; data: { tool: ButtonTool; result: ButtonOutcome } };

/** A checked page view or event: what Umami gets, besides the visitor's address and browser. */
export type Hit = {
  /** A page the site serves, as its canonical path. */
  path: string;
  /** The host name the visitor came from, never this site's (page views only). */
  referrer?: string;
  /** The browser's language, as it reports it (`es-MX`). */
  language?: string;
  /** The screen's size in CSS pixels (`390x844`). */
  screen?: string;
  event?: StatEvent;
};

const RESOLVE_RESULTS: ReadonlySet<string> = new Set(["ok", "failed", ...RESOLVE_ERROR_CODES]);
const DOWNLOAD_FILES: ReadonlySet<string> = new Set<DownloadFile>(["video", "photo", "gif", "audio", "slideshow", "selection"]);
const BUTTON_RESULTS: ReadonlySet<string> = new Set([
  "ok",
  "outdated",
  "not_story_outdated",
  ...Object.values(BUTTON_ERRORS).flat(),
]);

const PAGE_PATH = /^(?:\/[A-Za-z0-9-]+){1,3}$/;
const LANGUAGE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8}){0,3}$/;
const SCREEN = /^\d{2,5}x\d{2,5}$/;
const HOST_LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const HOST = new RegExp(`^(?=.{1,253}$)(?:${HOST_LABEL}\\.)*${HOST_LABEL}$`);
const OG_IMAGE = "opengraph-image";

let liveIds: ReadonlySet<string> | undefined;
function isLiveTool(value: unknown): value is ToolId {
  liveIds ??= new Set(liveTools().map((tool) => tool.id));
  return typeof value === "string" && liveIds.has(value);
}

function isButtonTool(value: unknown): value is ButtonTool {
  return isLiveTool(value) && (BUTTON_TOOLS as readonly string[]).includes(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasKeys(value: Record<string, unknown>, keys: string[]): boolean {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => own.includes(key));
}

/**
 * A page a visitor can see, written as the site writes it: a landing, a hub,
 * a live tool or a legal page. A 404 (whose address anyone can type, a pasted
 * link included), a redirect, an image, or a path with a query, a fragment or
 * a trailing slash is not one.
 */
export function isPagePath(path: string): boolean {
  if (path.length > 120 || !PAGE_PATH.test(path)) return false;
  const segments = path.slice(1).split("/");
  if (segments.includes(OG_IMAGE)) return false;
  return isKnownPath(segments) && redirectFor(segments) === null;
}

const bareHost = (host: string) => host.toLowerCase().replace(/^www\./, "");

/** A host name to count as where a visitor came from: valid, and not this site. */
function referrerHost(value: unknown, siteHost: string): string | undefined {
  if (typeof value !== "string") return undefined;
  const host = value.toLowerCase();
  if (!HOST.test(host) || bareHost(host) === bareHost(siteHost)) return undefined;
  return host;
}

function parseEvent(name: unknown, data: unknown): StatEvent | null {
  if (!isRecord(data)) return null;
  switch (name) {
    case "resolve":
      return hasKeys(data, ["tool", "result"]) && isLiveTool(data.tool) && RESOLVE_RESULTS.has(String(data.result))
        ? { name, data: { tool: data.tool, result: data.result as ResolveOutcome } }
        : null;
    case "download":
      return hasKeys(data, ["tool", "file"]) && isLiveTool(data.tool) && DOWNLOAD_FILES.has(String(data.file))
        ? { name, data: { tool: data.tool, file: data.file as DownloadFile } }
        : null;
    case "button":
      return hasKeys(data, ["tool", "result"]) && isButtonTool(data.tool) && BUTTON_RESULTS.has(String(data.result))
        ? { name, data: { tool: data.tool, result: data.result as ButtonOutcome } }
        : null;
    default:
      return null;
  }
}

/**
 * What a page sent, checked field by field, or null when it is not a hit of
 * this version: a page view of a known page, or a known event on one. A
 * malformed optional field (language, screen, referrer) is left out rather
 * than failing the hit.
 */
export function parseHit(body: unknown, siteHost: string): Hit | null {
  if (!isRecord(body) || body.v !== STATS_VERSION) return null;
  if (typeof body.path !== "string" || !isPagePath(body.path)) return null;
  const hit: Hit = { path: body.path };
  if (body.type === "event") {
    const event = parseEvent(body.name, body.data);
    if (!event) return null;
    hit.event = event;
  } else if (body.type === "page") {
    const referrer = referrerHost(body.referrer, siteHost);
    if (referrer) hit.referrer = referrer;
  } else {
    return null;
  }
  if (typeof body.language === "string" && body.language.length <= 35 && LANGUAGE.test(body.language)) {
    hit.language = body.language;
  }
  if (typeof body.screen === "string" && SCREEN.test(body.screen)) hit.screen = body.screen;
  return hit;
}
