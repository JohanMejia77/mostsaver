import type { MediaFile, PickerItem, ResolveResult } from "@/lib/engines/types";
import { FACEBOOK_CORE } from "./facebook";
import { INSTAGRAM_CORE } from "./instagram";

/**
 * The MostSaver button: a bookmarklet the visitor keeps in their bookmarks and
 * presses on a story at instagram.com or facebook.com, where they are signed
 * in. Both networks show stories only to signed-in accounts and have no API
 * that hands other accounts' stories to a site, so the button reads the story
 * in the visitor's own browser, with their own session, and comes back to the
 * network's story tool with the story's file links in the URL fragment, which
 * browsers never send to a server. The session never leaves the network.
 *
 * One button serves both networks: saved from either tool, it carries the
 * address of each live one and picks by the site it is pressed on.
 */

export const BUTTON_NETWORKS = ["instagram", "facebook"] as const;
export type ButtonNetwork = (typeof BUTTON_NETWORKS)[number];

export function isButtonNetwork(value: string): value is ButtonNetwork {
  return (BUTTON_NETWORKS as readonly string[]).includes(value);
}

/**
 * Bumped when what the button hands over changes, so an older button can be
 * told apart. Version 2 (2026-12-01) brings back every story the visitor's
 * account can see.
 */
export const STORY_BUTTON_VERSION = 2;

/**
 * Version 1 kept to public stories and answered `private` for the rest, which
 * the visitor's account could see: the page then asks for the button again
 * (`outdated`). Its stories and other answers are read like version 2's.
 */
const PUBLIC_ONLY_VERSION = 1;

/** The fragment the button comes back with, per network: the prefix and its JSON, URI-encoded. */
export const HAND_OVER_PREFIX: Record<ButtonNetwork, string> = { instagram: "#ig=", facebook: "#fb=" };

/** At most this many stories come back at once (a whole reel or bucket, from a link without a story id). */
export const MAX_STORIES = 20;

/**
 * Why the button came back without a story, per network. Instagram's
 * `private` is an author whose stories the visitor's account cannot see;
 * Facebook leaves those out of its pages, so they come back as `gone`.
 * Facebook's adds a story with nothing to download (text only) and its phone
 * site, which carries no story data.
 */
export const BUTTON_ERRORS = {
  instagram: ["signed_out", "private", "gone", "not_story", "failed"],
  facebook: ["signed_out", "gone", "not_story", "no_media", "desktop_site", "failed"],
} as const satisfies Record<ButtonNetwork, readonly string[]>;
/** What the page says about the button's answer: its errors, or that the button is outdated. */
export type ButtonError = (typeof BUTTON_ERRORS)[ButtonNetwork][number] | "outdated";

const CORES: Record<ButtonNetwork, { host: string; call: (back: string) => string }> = {
  instagram: {
    host: String.raw`/(?:^|\.)instagram\.com$/`,
    call: (back) =>
      `(${INSTAGRAM_CORE})(location, fetch.bind(window), document, ${back}, typeof require === "function" ? require : null)`,
  },
  facebook: {
    host: String.raw`/(?:^|\.)facebook\.com$/`,
    call: (back) => `(${FACEBOOK_CORE})(location, fetch.bind(window), document, ${back})`,
  },
};

/**
 * The button's script, on one line: each network it knows (`backs`, the tool
 * page to come back to on that network, without query or fragment) runs its
 * own reader on its own site. Anywhere else it goes back to `home`'s tool,
 * which says to open a story first.
 */
export function storyButtonCode(backs: Partial<Record<ButtonNetwork, string>>, home: ButtonNetwork): string {
  const networks = BUTTON_NETWORKS.filter((network) => backs[network]);
  if (!backs[home]) throw new Error(`The button has no page to come back to on ${home}`);
  const pick = networks
    .map((network) => `${CORES[network].host}.test(location.hostname) ? ${JSON.stringify(network)} : `)
    .join("");
  const run = networks
    .map((network) => `if (network === ${JSON.stringify(network)}) ${CORES[network].call(`backs.${network}`)};`)
    .join(" ");
  const backsJson = JSON.stringify(Object.fromEntries(networks.map((network) => [network, backs[network]])));
  const code = `void ((backs, home) => { const network = ${pick}home; ${run} })(${backsJson}, ${JSON.stringify(home)});`;
  return code.replace(/\s*\n\s*/g, " ");
}

/** The bookmark's address: what the visitor drags to the bookmarks bar or pastes into a bookmark. */
export function storyButtonHref(backs: Partial<Record<ButtonNetwork, string>>, home: ButtonNetwork): string {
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
  | { status: "error"; error: ButtonError };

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

const OWNER: Record<ButtonNetwork, { key: "u" | "b"; valid: (value: string) => boolean }> = {
  instagram: { key: "u", valid: (value) => /^[\w.]{1,30}$/.test(value) },
  facebook: { key: "b", valid: (value) => /^\d{1,25}$/.test(value) },
};

const STORY_ID: Record<ButtonNetwork, (value: string) => boolean> = {
  instagram: (value) => /^\d{1,25}$/.test(value),
  facebook: isFacebookCardId,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const FAILED: HandOver = { status: "error", error: "failed" };

/**
 * What the button handed over to a network's tool in the page's fragment
 * (`location.hash`), checked entry by entry: null when the fragment is not the
 * button's for that network, `failed` when it is but cannot be trusted whole
 * (a link off Meta's file servers, an unknown type, too many stories, an
 * unknown version), `outdated` when a public-only button refused a story.
 */
export function readHandOver(network: ButtonNetwork, hash: string): HandOver | null {
  const prefix = HAND_OVER_PREFIX[network];
  if (!hash.startsWith(prefix)) return null;
  let data: unknown;
  try {
    data = JSON.parse(decodeURIComponent(hash.slice(prefix.length)));
  } catch {
    return FAILED;
  }
  if (!isRecord(data) || (data.v !== STORY_BUTTON_VERSION && data.v !== PUBLIC_ONLY_VERSION)) return FAILED;
  if (data.v === PUBLIC_ONLY_VERSION && data.e === "private") return { status: "error", error: "outdated" };
  if ("e" in data) {
    const known = (BUTTON_ERRORS[network] as readonly unknown[]).includes(data.e);
    return { status: "error", error: known ? (data.e as ButtonError) : "failed" };
  }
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

/** The story's own link on its network, or the account's stories when several came back. */
export function storyPageUrl(handOver: Extract<HandOver, { status: "stories" }>): string {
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

/** The name the CDN gives the download: the last part of the link's path. */
export function cdnFileName(url: string, type: HandedStory["type"], network: ButtonNetwork): string {
  const name = new URL(url).pathname.split("/").pop() ?? "";
  return /^[\w.-]{1,200}$/.test(name) ? name : `${network}-story.${type === "video" ? "mp4" : "jpg"}`;
}

/**
 * The stories as a result the downloader shows like any other: one story as a
 * single file, several as a picker. Their links download straight from the
 * network's CDN, without our server.
 */
export function handOverResult(handOver: Extract<HandOver, { status: "stories" }>): ResolveResult {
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
