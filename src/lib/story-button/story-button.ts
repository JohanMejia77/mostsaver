import type { MediaFile, PickerItem, ResolveResult } from "@/lib/engines/types";
import type { ToolId } from "@/lib/tools/types";
import { INSTAGRAM_PROFILE_PATH } from "@/lib/url/instagram-profile";
import { FACEBOOK_CORE } from "./facebook";
import { INSTAGRAM_CORE } from "./instagram";
import { INSTAGRAM_PROFILE_CORE } from "./instagram-profile";
import { STORY_BUTTON_VERSION } from "./version";

export { STORY_BUTTON_VERSION };

/**
 * The MostSaver button: a bookmarklet the visitor keeps in their bookmarks and
 * presses on instagram.com or facebook.com, where they are signed in: on a
 * story, or on an Instagram profile for its picture. Both networks show these
 * only to signed-in accounts and have no API that hands other accounts'
 * content to a site, so the button reads it in the visitor's own browser,
 * with their own session, and comes back to the matching tool with the file
 * links in the URL fragment, which browsers never send to a server. The
 * session never leaves the network.
 *
 * One button serves every tool it reads for: saved from any of them, it
 * carries the address of each live one and picks by the page it is pressed
 * on (a story, a profile) and the site.
 */

export type ButtonNetwork = "instagram" | "facebook";

/** The tools the button reads for, in the order it looks for one on a site. */
export const BUTTON_TOOLS = ["instagram-story", "instagram-profile", "facebook-story"] as const satisfies readonly ToolId[];
export type ButtonTool = (typeof BUTTON_TOOLS)[number];

export function isButtonTool(value: string): value is ButtonTool {
  return (BUTTON_TOOLS as readonly string[]).includes(value);
}

export const BUTTON_TOOL_NETWORK: Record<ButtonTool, ButtonNetwork> = {
  "instagram-story": "instagram",
  "instagram-profile": "instagram",
  "facebook-story": "facebook",
};

/**
 * Version 1 kept to public stories and answered `private` for the rest, which
 * the visitor's account could see: the page then asks for the button again
 * (`outdated`). Versions 1 and 2 read no profile pictures, and answer
 * `not_story` on a profile too. Their stories and other answers are read like
 * version 3's.
 */
const PUBLIC_ONLY_VERSION = 1;
const STORIES_ONLY_VERSIONS: readonly unknown[] = [1, 2];

/** The fragment the button comes back with, per tool: the prefix and its JSON, URI-encoded. */
export const HAND_OVER_PREFIX: Record<ButtonTool, string> = {
  "instagram-story": "#ig=",
  "instagram-profile": "#igp=",
  "facebook-story": "#fb=",
};

/** At most this many stories come back at once (a whole reel or bucket, from a link without a story id). */
export const MAX_STORIES = 20;

/**
 * Why the button came back without what it was pressed on, per tool.
 * Instagram's `private` is an author whose stories the visitor's account
 * cannot see; Facebook leaves those out of its pages, so they come back as
 * `gone`. Facebook's adds a story with nothing to download (text only) and its
 * phone site, which carries no story data. A profile is `gone` when it does
 * not exist or hides from the visitor.
 */
export const BUTTON_ERRORS = {
  "instagram-story": ["signed_out", "private", "gone", "not_story", "failed"],
  "instagram-profile": ["signed_out", "gone", "not_profile", "failed"],
  "facebook-story": ["signed_out", "gone", "not_story", "no_media", "desktop_site", "failed"],
} as const satisfies Record<ButtonTool, readonly string[]>;
/**
 * What the page says about the button's answer: its errors, that the button
 * is outdated (a public-only one refused a story), or that a button from
 * before profile pictures was pressed off a story on Instagram, maybe on a
 * profile (`not_story_outdated`).
 */
export type ButtonError = (typeof BUTTON_ERRORS)[ButtonTool][number] | "outdated" | "not_story_outdated";

const CORES: Record<ButtonTool, (back: string) => string> = {
  "instagram-story": (back) =>
    `(${INSTAGRAM_CORE})(location, fetch.bind(window), document, ${back}, typeof require === "function" ? require : null)`,
  "instagram-profile": (back) =>
    `(${INSTAGRAM_PROFILE_CORE})(location, fetch.bind(window), document, ${back}, typeof require === "function" ? require : null)`,
  "facebook-story": (back) => `(${FACEBOOK_CORE})(location, fetch.bind(window), document, ${back})`,
};

/**
 * Which tool the button reads for, from where it is pressed: on instagram.com
 * a story goes to the story tool and a profile to the profile pictures, and
 * anything else to the tool it was saved from (`home`) when that is one of
 * Instagram's; on facebook.com, Facebook's story tool. A tool the button does
 * not know gives way to another it knows on the same site, then to `home`;
 * off both sites, `home` says what to open.
 */
const ROUTE = String.raw`const site = /(?:^|\.)instagram\.com$/.test(location.hostname) ? "instagram" : /(?:^|\.)facebook\.com$/.test(location.hostname) ? "facebook" : "";
  const wanted = site === "instagram" ? (/^\/stories\//.test(location.pathname) ? "instagram-story" : ${INSTAGRAM_PROFILE_PATH}.test(location.pathname) ? "instagram-profile" : home) : site === "facebook" ? "facebook-story" : home;
  const tool = backs[wanted] && (!site || wanted.indexOf(site + "-") === 0) ? wanted : Object.keys(backs).find((key) => key.indexOf(site + "-") === 0) || home;`;

/**
 * The button's script, on one line: each tool it knows (`backs`, the tool
 * page to come back to, without query or fragment) runs its own reader where
 * it belongs (see ROUTE).
 */
export function storyButtonCode(backs: Partial<Record<ButtonTool, string>>, home: ButtonTool): string {
  const tools = BUTTON_TOOLS.filter((tool) => backs[tool]);
  if (!backs[home]) throw new Error(`The button has no page to come back to for ${home}`);
  const run = tools
    .map((tool) => `if (tool === ${JSON.stringify(tool)}) ${CORES[tool](`backs[${JSON.stringify(tool)}]`)};`)
    .join(" ");
  const backsJson = JSON.stringify(Object.fromEntries(tools.map((tool) => [tool, backs[tool]])));
  const code = `void ((backs, home) => { ${ROUTE} ${run} })(${backsJson}, ${JSON.stringify(home)});`;
  return code.replace(/\s*\n\s*/g, " ");
}

/** The bookmark's address: what the visitor drags to the bookmarks bar or pastes into a bookmark. */
export function storyButtonHref(backs: Partial<Record<ButtonTool, string>>, home: ButtonTool): string {
  return `javascript:${encodeURIComponent(storyButtonCode(backs, home))}`;
}

export type HandedStory = {
  type: "video" | "photo";
  /** The file on the network's CDN. */
  url: string;
  /** A video's picture, on the CDN too. */
  thumb?: string;
  /** The story's id, as in its link: a number on Instagram, the card's base64 id on Facebook. */
  id: string;
};

export type HandOver =
  | {
      status: "stories";
      network: ButtonNetwork;
      /** Whose stories, as their link names them: an Instagram username, a Facebook story bucket's id. */
      owner: string;
      stories: HandedStory[];
    }
  | {
      status: "profile";
      /** The account's username. */
      owner: string;
      /** Its profile picture, on Instagram's CDN, at the largest size Instagram gave. */
      picture: string;
    }
  | {
      status: "error";
      error: ButtonError;
      /**
       * The page refused what the button handed over (a link off Meta's file
       * servers, an unknown version or error…), rather than the button
       * failing on the network's page: the error reports tell them apart.
       */
      invalid?: true;
    };

/** Meta's file servers: scontent-….cdninstagram.com and scontent.….fna.fbcdn.net, Facebook's and Instagram's alike. */
const CDN_DOMAINS = ["cdninstagram.com", "fbcdn.net"];
const MAX_URL_LENGTH = 4096;

/** An https link on Meta's file servers, without credentials or a port: the only links a page takes from the button. */
export function isMetaCdnUrl(value: unknown): value is string {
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

/** A Facebook story card's id: base64 of `S:_ISC:<number>`, as its link and the page name it. */
function isFacebookCardId(value: string): boolean {
  if (!/^[A-Za-z0-9]{4,100}={0,2}$/.test(value)) return false;
  try {
    return /^S:_ISC:\d{1,25}$/.test(atob(value));
  } catch {
    return false;
  }
}

/** An Instagram username: up to 30 letters, digits, periods and underscores. */
const isInstagramUsername = (value: string) => /^[\w.]{1,30}$/.test(value);

const OWNER: Record<ButtonNetwork, { key: "u" | "b"; valid: (value: string) => boolean }> = {
  instagram: { key: "u", valid: isInstagramUsername },
  facebook: { key: "b", valid: (value) => /^\d{1,25}$/.test(value) },
};

const STORY_ID: Record<ButtonNetwork, (value: string) => boolean> = {
  instagram: (value) => /^\d{1,25}$/.test(value),
  facebook: isFacebookCardId,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const FAILED: HandOver = { status: "error", error: "failed", invalid: true };

/** A known error of the tool, or `failed` (refused) for one it does not know. */
function buttonError(tool: ButtonTool, error: unknown): HandOver {
  const known = (BUTTON_ERRORS[tool] as readonly unknown[]).includes(error);
  return known ? { status: "error", error: error as ButtonError } : FAILED;
}

function readStories(tool: ButtonTool, data: Record<string, unknown>): HandOver {
  const network = BUTTON_TOOL_NETWORK[tool];
  if (data.v !== STORY_BUTTON_VERSION && !STORIES_ONLY_VERSIONS.includes(data.v)) return FAILED;
  if (data.v === PUBLIC_ONLY_VERSION && data.e === "private") return { status: "error", error: "outdated" };
  if (network === "instagram" && STORIES_ONLY_VERSIONS.includes(data.v) && data.e === "not_story") {
    return { status: "error", error: "not_story_outdated" };
  }
  if ("e" in data) return buttonError(tool, data.e);
  const owner = data[OWNER[network].key];
  const list = data.i;
  if (typeof owner !== "string" || !OWNER[network].valid(owner)) return FAILED;
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_STORIES) return FAILED;
  const stories: HandedStory[] = [];
  for (const entry of list) {
    if (!isRecord(entry)) return FAILED;
    const { t: type, u: url, p: thumb, id } = entry;
    if (type !== "video" && type !== "photo") return FAILED;
    if (!isMetaCdnUrl(url) || typeof id !== "string" || !STORY_ID[network](id)) return FAILED;
    if (thumb !== undefined && !isMetaCdnUrl(thumb)) return FAILED;
    stories.push({ type, url, id, ...(thumb ? { thumb } : {}) });
  }
  return { status: "stories", network, owner, stories };
}

/** Only a button that reads profile pictures (version 3 on) comes back to their tool. */
function readProfile(data: Record<string, unknown>): HandOver {
  if (data.v !== STORY_BUTTON_VERSION) return FAILED;
  if ("e" in data) return buttonError("instagram-profile", data.e);
  const { u: owner, p: picture } = data;
  if (typeof owner !== "string" || !isInstagramUsername(owner) || !isMetaCdnUrl(picture)) return FAILED;
  return { status: "profile", owner, picture };
}

/**
 * What the button handed over to a tool in the page's fragment
 * (`location.hash`), checked entry by entry: null when the fragment is not the
 * button's for that tool, `failed` when it is but cannot be trusted whole (a
 * link off Meta's file servers, an unknown type, too many stories, an unknown
 * version), `outdated` when a public-only button refused a story, and
 * `not_story_outdated` when a button from before profile pictures was pressed
 * off a story on Instagram.
 */
export function readHandOver(tool: ButtonTool, hash: string): HandOver | null {
  const prefix = HAND_OVER_PREFIX[tool];
  if (!hash.startsWith(prefix)) return null;
  let data: unknown;
  try {
    data = JSON.parse(decodeURIComponent(hash.slice(prefix.length)));
  } catch {
    return FAILED;
  }
  if (!isRecord(data)) return FAILED;
  return tool === "instagram-profile" ? readProfile(data) : readStories(tool, data);
}

/** Where on its network the handed-over content lives: the story's own link (or the account's stories when several came back), or the profile. */
export function handOverPageUrl(handOver: Exclude<HandOver, { status: "error" }>): string {
  if (handOver.status === "profile") return `https://www.instagram.com/${handOver.owner}/`;
  const [first] = handOver.stories;
  const id = handOver.stories.length === 1 ? `${first.id}/` : "";
  return `https://www.${handOver.network}.com/stories/${handOver.owner}/${id}`;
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

/** The name the CDN gives the download: the last part of the link's path, or `fallback` when it has none. */
function cdnName(url: string, fallback: string): string {
  const name = new URL(url).pathname.split("/").pop() ?? "";
  return /^[\w.-]{1,200}$/.test(name) ? name : fallback;
}

/** A story's file name, as the CDN gives it. */
export function cdnFileName(url: string, type: HandedStory["type"], network: ButtonNetwork): string {
  return cdnName(url, `${network}-story.${type === "video" ? "mp4" : "jpg"}`);
}

/**
 * What the button brought, as a result the downloader shows like any other:
 * one story or a profile picture as a single file, several stories as a
 * picker. Their links download straight from the network's CDN, without our
 * server.
 */
export function handOverResult(handOver: Exclude<HandOver, { status: "error" }>): ResolveResult {
  if (handOver.status === "profile") {
    const file: MediaFile = {
      url: downloadUrl(handOver.picture),
      filename: cdnName(handOver.picture, `${handOver.owner}.jpg`),
      type: "photo",
    };
    return { status: "single", file };
  }
  const { network, stories } = handOver;
  if (stories.length === 1) {
    const [story] = stories;
    const file: MediaFile = {
      url: downloadUrl(story.url),
      filename: cdnFileName(story.url, story.type, network),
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
