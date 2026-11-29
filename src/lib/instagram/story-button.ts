import type { MediaFile, PickerItem, ResolveResult } from "@/lib/engines/types";

/**
 * The MostSaver button for Instagram stories: a bookmarklet the visitor keeps
 * in their bookmarks and presses on a story at instagram.com, where they are
 * signed in. Instagram shows stories only to signed-in accounts and has no API
 * that hands other accounts' stories to a site, so the button reads the story
 * in the visitor's own browser, with their own session, and comes back to the
 * tool with the story's file links in the URL fragment, which browsers never
 * send to a server. The session never leaves instagram.com.
 */

/** Bumped when what the button hands over changes, so an older button can be told apart. */
export const STORY_BUTTON_VERSION = 1;

/** The fragment the button comes back with: `#ig=` and its JSON, URI-encoded. */
export const HAND_OVER_PREFIX = "#ig=";

/** At most this many stories come back at once (a whole reel, from /stories/user/). */
export const MAX_STORIES = 20;

/** Why the button came back without a story. */
export const BUTTON_ERRORS = ["signed_out", "private", "gone", "not_story", "failed"] as const;
export type ButtonError = (typeof BUTTON_ERRORS)[number];

/**
 * What the button does on instagram.com, as source text: an async function of
 * the page's location, fetch, document and module loader (`require`, Meta's)
 * and of the tool page to come back to, so tests can run it against a fake
 * page. It stays self-contained (no imports, nothing from this module, no
 * comments, a semicolon after every statement) because it runs inside
 * instagram.com, whose CSP blocks scripts from anywhere else, and its lines
 * are joined into one.
 *
 * It asks for the stories the way Instagram's own web app does (checked
 * 2026-11-24, when the REST routes yt-dlp and Cobalt use, web_profile_info and
 * feed/reels_media, answered 404 and 500 to a signed-in browser): the
 * account's id from its stories page (`"page_id":"StoriesPage_<id>"`), then
 * the GraphQL query `PolarisStoriesV3ReelPageStandaloneQuery`, whose document
 * id and provided variables it reads from the page's own modules, so a new
 * version of the query keeps working; the id of that day is the fallback.
 * Private accounts, authors the visitor cannot see and Close Friends stories
 * ("besties") come back as `private`: MostSaver keeps to public content even
 * when the visitor can see more. It only reads: nothing is marked as seen.
 */
export const STORY_BUTTON_CORE = String.raw`async (location, fetch, document, back, require) => {
  const send = (data) => {
    data.v = 1;
    location.assign(back + "#ig=" + encodeURIComponent(JSON.stringify(data)));
  };
  const signedIn = /(?:^|;\s*)ds_user_id=\d/.test(document.cookie);
  const path = /^\/stories\/([\w.]{1,30})(?:\/(\d{1,25}))?\/?$/.exec(location.pathname);
  if (!/(?:^|\.)instagram\.com$/.test(location.hostname) || !path || path[1] === "highlights") {
    send({ e: "not_story" });
    return;
  }
  const module = (name) => {
    try {
      return require(name) || null;
    } catch (error) {
      return null;
    }
  };
  const largest = (list) => (list || []).reduce((best, next) => (next && next.url && (!best || next.width * next.height > best.width * best.height) ? next : best), null);
  const idOf = (item) => String(item.id || item.pk || "").split("_")[0];
  try {
    if (!signedIn) throw "signed_out";
    const page = await fetch("/stories/" + path[1] + "/", { credentials: "include" });
    if (page.redirected && /\/accounts\/login/.test(page.url)) throw "signed_out";
    if (page.status === 404) throw "gone";
    const owner = /"page_id":"StoriesPage_(\d+)"/.exec(await page.text());
    if (!owner) throw "gone";
    const query = module("PolarisStoriesV3ReelPageStandaloneQuery$Parameters");
    const params = (query && query.params) || { id: "39989351314045574", name: "PolarisStoriesV3ReelPageStandaloneQuery", providedVariables: { __relay_internal__pv__PolarisCommunityNoteStoriesLabelEnabledrelayprovider: { get: () => true } } };
    const variables = { media_id: null, reel_ids_arr: [owner[1]] };
    Object.keys(params.providedVariables || {}).forEach((key) => {
      variables[key] = params.providedVariables[key].get();
    });
    const dtsg = module("DTSGInitialData");
    const lsd = module("LSD");
    if (!dtsg || !dtsg.token) throw "failed";
    const csrf = /(?:^|;\s*)csrftoken=([^;]+)/.exec(document.cookie);
    const response = await fetch("/api/graphql", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "X-FB-Friendly-Name": params.name, "X-FB-LSD": lsd ? lsd.token : "", "X-CSRFToken": csrf ? csrf[1] : "", "X-IG-App-ID": "936619743392459" },
      body: new URLSearchParams({ fb_dtsg: dtsg.token, lsd: lsd ? lsd.token : "", doc_id: params.id, fb_api_req_friendly_name: params.name, fb_api_caller_class: "RelayModern", server_timestamps: "true", variables: JSON.stringify(variables) }).toString(),
    });
    let json = null;
    try {
      json = JSON.parse((await response.text()).replace(/^for \(;;\);/, ""));
    } catch (error) {
      json = null;
    }
    const media = json && json.data && json.data.xdt_api__v1__feed__reels_media;
    if (!response.ok || !media) throw "failed";
    const reel = (media.reels_media || []).find((one) => String(one.id) === owner[1]);
    if (!reel) throw (media.unviewable_authors_infos || []).length ? "private" : "gone";
    if (reel.user && reel.user.is_private) throw "private";
    const found = (reel.items || []).filter((item) => !path[2] || idOf(item) === path[2]);
    if (!found.length) throw "gone";
    const open = found.filter((item) => item.audience !== "besties");
    if (!open.length) throw "private";
    const stories = [];
    for (const item of open.slice(0, 20)) {
      const picture = largest(item.image_versions2 && item.image_versions2.candidates);
      const video = largest(item.video_versions);
      if (video) stories.push({ t: "video", u: video.url, p: picture ? picture.url : undefined, id: idOf(item) });
      else if (picture) stories.push({ t: "photo", u: picture.url, id: idOf(item) });
    }
    if (!stories.length) throw "failed";
    send({ u: path[1], i: stories });
  } catch (error) {
    send({ e: typeof error === "string" ? error : "failed" });
  }
}`;

/** The button's script for a tool page (`back`, without query or fragment), on one line. */
export function storyButtonCode(back: string): string {
  const core = STORY_BUTTON_CORE.replace(/\s*\n\s*/g, " ");
  return `void (${core})(location, fetch.bind(window), document, ${JSON.stringify(back)}, typeof require === "function" ? require : null);`;
}

/** The bookmark's address: what the visitor drags to the bookmarks bar or pastes into a bookmark. */
export function storyButtonHref(back: string): string {
  return `javascript:${encodeURIComponent(storyButtonCode(back))}`;
}

export type HandedStory = {
  type: "video" | "photo";
  /** The file on Instagram's CDN. */
  url: string;
  /** A video's picture, on the CDN too. */
  thumb?: string;
  /** The story's id, as in its link (/stories/user/<id>/). */
  id: string;
};

export type HandOver =
  | { status: "stories"; user: string; stories: HandedStory[] }
  | { status: "error"; error: ButtonError };

/** Instagram's file servers: scontent-….cdninstagram.com and instagram.….fna.fbcdn.net. */
const CDN_DOMAINS = ["cdninstagram.com", "fbcdn.net"];
const USERNAME = /^[\w.]{1,30}$/;
const STORY_ID = /^\d{1,25}$/;
const MAX_URL_LENGTH = 4096;

/** An https link on Instagram's file servers, without credentials or a port: the only links a page takes from the button. */
export function isInstagramCdnUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > MAX_URL_LENGTH) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  const host = url.hostname.toLowerCase();
  return CDN_DOMAINS.some((domain) => host.endsWith(`.${domain}`));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const FAILED: HandOver = { status: "error", error: "failed" };

/**
 * What the button handed over in a page's fragment (`location.hash`), checked
 * entry by entry: null when the fragment is not the button's, `failed` when it
 * is but cannot be trusted whole (a link off Instagram's file servers, an
 * unknown type, too many stories, another version).
 */
export function readHandOver(hash: string): HandOver | null {
  if (!hash.startsWith(HAND_OVER_PREFIX)) return null;
  let data: unknown;
  try {
    data = JSON.parse(decodeURIComponent(hash.slice(HAND_OVER_PREFIX.length)));
  } catch {
    return FAILED;
  }
  if (!isRecord(data) || data.v !== STORY_BUTTON_VERSION) return FAILED;
  if ("e" in data) {
    const known = (BUTTON_ERRORS as readonly unknown[]).includes(data.e);
    return { status: "error", error: known ? (data.e as ButtonError) : "failed" };
  }
  const { u: user, i: list } = data;
  if (typeof user !== "string" || !USERNAME.test(user)) return FAILED;
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_STORIES) return FAILED;
  const stories: HandedStory[] = [];
  for (const entry of list) {
    if (!isRecord(entry)) return FAILED;
    const { t: type, u: url, p: thumb, id } = entry;
    if (type !== "video" && type !== "photo") return FAILED;
    if (!isInstagramCdnUrl(url) || typeof id !== "string" || !STORY_ID.test(id)) return FAILED;
    if (thumb !== undefined && !isInstagramCdnUrl(thumb)) return FAILED;
    stories.push({ type, url, id, ...(thumb ? { thumb } : {}) });
  }
  return { status: "stories", user, stories };
}

/** The story's own link on Instagram, or the account's stories when several came back. */
export function storyPageUrl(handOver: Extract<HandOver, { status: "stories" }>): string {
  const [first] = handOver.stories;
  const id = handOver.stories.length === 1 ? `${first.id}/` : "";
  return `https://www.instagram.com/stories/${handOver.user}/${id}`;
}

/**
 * The CDN sends a file as an attachment, under its own name, when asked with
 * `dl=1`. The parameter is appended as text: rewriting the query could change
 * how the signed parameters are encoded and void the link.
 */
export function downloadUrl(url: string): string {
  if (/[?&]dl=1(?:&|$)/.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}dl=1`;
}

/** The name the CDN gives the download: the last part of the link's path. */
export function cdnFileName(url: string, type: HandedStory["type"]): string {
  const name = new URL(url).pathname.split("/").pop() ?? "";
  return /^[\w.-]{1,200}$/.test(name) ? name : `instagram-story.${type === "video" ? "mp4" : "jpg"}`;
}

/**
 * The stories as a result the downloader shows like any other: one story as a
 * single file, several as a picker. Their links download straight from
 * Instagram's CDN, without our server.
 */
export function handOverResult(stories: HandedStory[]): ResolveResult {
  if (stories.length === 1) {
    const [story] = stories;
    const file: MediaFile = {
      url: downloadUrl(story.url),
      filename: cdnFileName(story.url, story.type),
      type: story.type,
      ...(story.thumb ? { thumb: story.thumb } : {}),
    };
    return { status: "single", file, story: true };
  }
  const items: PickerItem[] = stories.map((story) => {
    const thumb = story.thumb ?? (story.type === "photo" ? story.url : undefined);
    return { type: story.type, url: downloadUrl(story.url), ...(thumb ? { thumb } : {}) };
  });
  return { status: "picker", items, story: true };
}
