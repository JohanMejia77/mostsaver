import { describe, expect, test } from "bun:test";
import {
  HAND_OVER_PREFIX,
  type HandOver,
  MAX_STORIES,
  STORY_BUTTON_CORE,
  cdnFileName,
  downloadUrl,
  handOverResult,
  isInstagramCdnUrl,
  readHandOver,
  storyButtonCode,
  storyButtonHref,
  storyPageUrl,
} from "./story-button";

const BACK = "https://mostsaver.example/es/instagram/descargar-historias";
const CDN = "https://instagram.fmad1-1.fna.fbcdn.net";
const SIGNED_IN = "csrftoken=csrf-token; ds_user_id=123456; ig_nrcb=1";
const OWNER = "787132";
const QUERY = "PolarisStoriesV3ReelPageStandaloneQuery";
const PROVIDED = "__relay_internal__pv__PolarisCommunityNoteStoriesLabelEnabledrelayprovider";

type Answer = { status?: number; body?: string; redirectedTo?: string; throws?: boolean };
type Page = {
  hostname?: string;
  pathname: string;
  cookie?: string;
  /** The account's stories page, whose HTML carries the account's id. */
  storiesPage?: Answer;
  /** What GraphQL answers, sent as JSON; `graphqlAnswer` for a raw answer. */
  graphql?: unknown;
  graphqlAnswer?: Answer;
  /** Which of the page's own modules exist. */
  modules?: { parameters?: boolean; dtsg?: boolean };
};
type Sent = { url: string; init?: RequestInit };
type Core = (
  location: { hostname: string; pathname: string; assign: (url: string) => void },
  fetch: (url: string, init?: RequestInit) => Promise<unknown>,
  document: { cookie: string },
  back: string,
  require: (name: string) => unknown,
) => Promise<void>;

// The button runs from source text, as a bookmark does.
const core = new Function(`return (${STORY_BUTTON_CORE});`)() as Core;

function answer(a: Answer) {
  if (a.throws) throw new TypeError("Failed to fetch");
  if (a.redirectedTo) {
    return { ok: true, status: 200, redirected: true, url: a.redirectedTo, text: async () => "<html>Log in</html>" };
  }
  return new Response(a.body ?? "", { status: a.status ?? 200 });
}

/** The part of a stories page that names its account, as Instagram served it on 2026-11-24. */
function storiesPageHtml(id = OWNER) {
  return `<html><script>{"page_logging":{"name":"StoriesPage","params":{"page_id":"StoriesPage_${id}"}},"user_id":"${id}","preload":true}</script></html>`;
}

/** Meta's module loader on instagram.com: the query's parameters and the page's tokens. */
function pageModules({ parameters = true, dtsg = true }: Page["modules"] = {}) {
  return (name: string) => {
    if (name === `${QUERY}$Parameters` && parameters) {
      return {
        kind: "PreloadableConcreteRequest",
        params: {
          id: "doc-from-page",
          name: QUERY,
          providedVariables: { [PROVIDED]: { get: () => true }, __relay_internal__pv__Other: { get: () => "x" } },
        },
      };
    }
    if (name === "DTSGInitialData" && dtsg) return { token: "dtsg-token" };
    if (name === "LSD") return { token: "lsd-token" };
    throw new Error(`Requiring unknown module "${name}"`);
  };
}

/** GraphQL's answer: the account's reel when it has stories, and the authors the visitor cannot see. */
function graphql(items: unknown[] | null, user: Record<string, unknown> = {}, unviewable: unknown[] = []) {
  const reel = { id: OWNER, reel_type: "user_reel", user: { pk: OWNER, id: OWNER, username: "natgeo", is_private: false, ...user }, items };
  return {
    data: { xdt_api__v1__feed__reels_media: { reels_media: items ? [reel] : [], unviewable_authors_infos: unviewable } },
    extensions: { is_final: true },
  };
}

/** Runs the button on a fake instagram.com page and reads what it came back with, as the tool page does. */
async function press(page: Page) {
  const requests: Sent[] = [];
  let assigned = "";
  const fetch = async (url: string, init?: RequestInit) => {
    requests.push({ url, init });
    if (url.startsWith("/stories/")) return answer(page.storiesPage ?? { body: storiesPageHtml() });
    if (url === "/api/graphql") return answer(page.graphqlAnswer ?? { body: JSON.stringify(page.graphql ?? graphql(null)) });
    return answer({ status: 404, body: "<html>Page not found</html>" });
  };
  const location = {
    hostname: page.hostname ?? "www.instagram.com",
    pathname: page.pathname,
    assign: (url: string) => {
      assigned = url;
    },
  };
  await core(location, fetch, { cookie: page.cookie ?? SIGNED_IN }, BACK, pageModules(page.modules));
  expect(assigned.startsWith(`${BACK}${HAND_OVER_PREFIX}`)).toBe(true);
  return { handOver: readHandOver(assigned.slice(BACK.length)), requests };
}

/** The GraphQL request's form fields. */
function sentForm(request: Sent | undefined) {
  return Object.fromEntries(new URLSearchParams(String(request?.init?.body)));
}

function videoItem(id: string, extra: Record<string, unknown> = {}) {
  return {
    id: `${id}_${OWNER}`,
    pk: id,
    media_type: 2,
    audience: null,
    video_versions: [
      { type: 101, width: 480, height: 854, url: `${CDN}/o1/v/t2/f2/m86/small-${id}.mp4?_nc_ht=x&oh=sig` },
      { type: 101, width: 720, height: 1280, url: `${CDN}/o1/v/t2/f2/m86/large-${id}.mp4?_nc_ht=x&oh=sig` },
    ],
    image_versions2: {
      candidates: [
        { width: 1080, height: 1920, url: `${CDN}/v/t51.2885-15/frame-${id}_n.jpg?stp=a&oh=sig` },
        { width: 320, height: 568, url: `${CDN}/v/t51.2885-15/frame-small-${id}_n.jpg?stp=b&oh=sig` },
      ],
    },
    ...extra,
  };
}

function photoItem(id: string, extra: Record<string, unknown> = {}) {
  return {
    id: `${id}_${OWNER}`,
    pk: id,
    media_type: 1,
    audience: null,
    video_versions: null,
    image_versions2: {
      candidates: [
        { width: 640, height: 1138, url: `${CDN}/v/t51.2885-15/mid-${id}_n.jpg?oh=sig` },
        { width: 1440, height: 2560, url: `${CDN}/v/t51.2885-15/big-${id}_n.jpg?oh=sig` },
      ],
    },
    ...extra,
  };
}

describe("the button on a story", () => {
  test("a public account's video story comes back with its largest video and picture, asked for as Instagram's web app asks", async () => {
    const { handOver, requests } = await press({
      pathname: "/stories/natgeo/3489000000000000001/",
      graphql: graphql([videoItem("3489000000000000002"), videoItem("3489000000000000001")]),
    });
    expect(handOver).toEqual({
      status: "stories",
      user: "natgeo",
      stories: [
        {
          type: "video",
          url: `${CDN}/o1/v/t2/f2/m86/large-3489000000000000001.mp4?_nc_ht=x&oh=sig`,
          thumb: `${CDN}/v/t51.2885-15/frame-3489000000000000001_n.jpg?stp=a&oh=sig`,
          id: "3489000000000000001",
        },
      ],
    });
    expect(requests.map((r) => r.url)).toEqual(["/stories/natgeo/", "/api/graphql"]);
    expect(requests[0].init?.credentials).toBe("include");
    const [, query] = requests;
    expect(query.init?.method).toBe("POST");
    expect(query.init?.credentials).toBe("include");
    expect(query.init?.headers).toMatchObject({
      "Content-Type": "application/x-www-form-urlencoded",
      "X-FB-Friendly-Name": QUERY,
      "X-FB-LSD": "lsd-token",
      "X-CSRFToken": "csrf-token",
      "X-IG-App-ID": "936619743392459",
    });
    const form = sentForm(query);
    expect(form).toMatchObject({ doc_id: "doc-from-page", fb_dtsg: "dtsg-token", lsd: "lsd-token", fb_api_req_friendly_name: QUERY });
    expect(JSON.parse(form.variables)).toEqual({
      media_id: null,
      reel_ids_arr: [OWNER],
      [PROVIDED]: true,
      __relay_internal__pv__Other: "x",
    });
  });

  test("a photo story comes back with its largest photo, from a link without a trailing slash", async () => {
    const { handOver } = await press({
      pathname: "/stories/natgeo/3489000000000000003",
      graphql: graphql([photoItem("3489000000000000003")]),
    });
    expect(handOver).toEqual({
      status: "stories",
      user: "natgeo",
      stories: [{ type: "photo", url: `${CDN}/v/t51.2885-15/big-3489000000000000003_n.jpg?oh=sig`, id: "3489000000000000003" }],
    });
  });

  test("the account's stories link brings back every story in the reel, up to the limit", async () => {
    const items = Array.from({ length: MAX_STORIES + 5 }, (_, n) => photoItem(String(3489000000000000100 + n * 10)));
    const { handOver } = await press({ pathname: "/stories/natgeo/", graphql: graphql(items) });
    expect(handOver?.status === "stories" && handOver.stories.length).toBe(MAX_STORIES);
  });

  test("without the query's module on the page, the query of 2026-11-24 is asked for", async () => {
    const { handOver, requests } = await press({
      pathname: "/stories/natgeo/",
      graphql: graphql([photoItem("3489000000000000003")]),
      modules: { parameters: false },
    });
    expect(handOver?.status).toBe("stories");
    const form = sentForm(requests[1]);
    expect(form.doc_id).toBe("39989351314045574");
    expect(JSON.parse(form.variables)).toEqual({ media_id: null, reel_ids_arr: [OWNER], [PROVIDED]: true });
  });

  test("an answer behind the `for (;;);` guard is read too", async () => {
    const { handOver } = await press({
      pathname: "/stories/natgeo/",
      graphqlAnswer: { body: `for (;;);${JSON.stringify(graphql([photoItem("3489000000000000003")]))}` },
    });
    expect(handOver?.status).toBe("stories");
  });
});

describe("the button keeps to public stories", () => {
  test("a private account answers private, even when the visitor follows it", async () => {
    const { handOver } = await press({
      pathname: "/stories/someone/3489000000000000001/",
      graphql: graphql([videoItem("3489000000000000001")], { is_private: true }),
    });
    expect(handOver).toEqual({ status: "error", error: "private" });
  });

  test("an author the visitor cannot see answers private", async () => {
    const { handOver } = await press({
      pathname: "/stories/someone/",
      graphql: graphql(null, {}, [{ author_id: OWNER, reason: "PRIVATE" }]),
    });
    expect(handOver).toEqual({ status: "error", error: "private" });
  });

  test("a Close Friends story answers private; from the whole reel only the others come back", async () => {
    const items = [videoItem("3489000000000000001", { audience: "besties" }), photoItem("3489000000000000002")];
    const one = await press({ pathname: "/stories/natgeo/3489000000000000001/", graphql: graphql(items) });
    expect(one.handOver).toEqual({ status: "error", error: "private" });
    const all = await press({ pathname: "/stories/natgeo/", graphql: graphql(items) });
    expect(all.handOver?.status === "stories" && all.handOver.stories.map((s) => s.id)).toEqual(["3489000000000000002"]);
  });
});

describe("the button's errors", () => {
  test("a story no longer in the reel, an account without stories or one that does not exist is gone", async () => {
    const expired = await press({
      pathname: "/stories/natgeo/3489000000000000009/",
      graphql: graphql([videoItem("3489000000000000001")]),
    });
    expect(expired.handOver).toEqual({ status: "error", error: "gone" });
    const empty = await press({ pathname: "/stories/natgeo/", graphql: graphql(null) });
    expect(empty.handOver).toEqual({ status: "error", error: "gone" });
    const missing = await press({ pathname: "/stories/nobody/", storiesPage: { status: 404, body: "<html>Page not found</html>" } });
    expect(missing.handOver).toEqual({ status: "error", error: "gone" });
    expect(missing.requests).toHaveLength(1);
    const nameless = await press({ pathname: "/stories/nobody/", storiesPage: { body: "<html>Sorry, this page isn't available.</html>" } });
    expect(nameless.handOver).toEqual({ status: "error", error: "gone" });
    expect(nameless.requests).toHaveLength(1);
  });

  test("off a story, or off instagram.com, it says to open a story first", async () => {
    for (const page of [
      { pathname: "/" },
      { pathname: "/natgeo/" },
      { pathname: "/p/DfpvJ5tl7g4/" },
      { pathname: "/stories/highlights/18090946048123978/" },
      { pathname: "/stories/a_name_longer_than_thirty_letters/" },
      { hostname: "mostsaver.example", pathname: "/es/instagram/descargar-historias" },
      { hostname: "instagram.com.evil.example", pathname: "/stories/natgeo/1/" },
    ]) {
      const { handOver, requests } = await press(page);
      expect(handOver, page.pathname).toEqual({ status: "error", error: "not_story" });
      expect(requests).toHaveLength(0);
    }
  });

  test("signed out, or with an expired session, it asks to sign in", async () => {
    const pathname = "/stories/natgeo/3489000000000000001/";
    const noCookie = await press({ pathname, cookie: "csrftoken=abc" });
    expect(noCookie.handOver).toEqual({ status: "error", error: "signed_out" });
    expect(noCookie.requests).toHaveLength(0);
    const toLogin = await press({ pathname, storiesPage: { redirectedTo: "https://www.instagram.com/accounts/login/?next=%2Fstories%2Fnatgeo%2F" } });
    expect(toLogin.handOver).toEqual({ status: "error", error: "signed_out" });
  });

  test("anything else Instagram answers is a failure", async () => {
    const pathname = "/stories/natgeo/3489000000000000001/";
    const broken = await press({ pathname, graphqlAnswer: { status: 500, body: JSON.stringify({ message: "Something went wrong", status: "fail" }) } });
    expect(broken.handOver).toEqual({ status: "error", error: "failed" });
    const refused = await press({ pathname, graphql: { errors: [{ message: "A server error occurred" }], data: null } });
    expect(refused.handOver).toEqual({ status: "error", error: "failed" });
    const offline = await press({ pathname, graphqlAnswer: { throws: true } });
    expect(offline.handOver).toEqual({ status: "error", error: "failed" });
    const tokenless = await press({ pathname, modules: { dtsg: false } });
    expect(tokenless.handOver).toEqual({ status: "error", error: "failed" });
    expect(tokenless.requests.map((r) => r.url)).toEqual(["/stories/natgeo/"]);
    const shapeless = await press({ pathname, graphql: graphql([{ id: `3489000000000000001_${OWNER}`, pk: "3489000000000000001" }]) });
    expect(shapeless.handOver).toEqual({ status: "error", error: "failed" });
  });
});

describe("the bookmark", () => {
  test("is one line of script that comes back to the page it was saved from", () => {
    const code = storyButtonCode(BACK);
    expect(code).not.toContain("\n");
    expect(code.startsWith("void (async (location, fetch, document, back, require) =>")).toBe(true);
    expect(code.endsWith(`(location, fetch.bind(window), document, "${BACK}", typeof require === "function" ? require : null);`)).toBe(true);
    // compiles as a script without running
    expect(() => new Function(code)).not.toThrow();
    const href = storyButtonHref(BACK);
    expect(href.startsWith("javascript:")).toBe(true);
    expect(decodeURIComponent(href.slice("javascript:".length))).toBe(code);
  });
});

describe("readHandOver", () => {
  const story = { t: "video", u: `${CDN}/o1/v/large.mp4?oh=sig`, p: `${CDN}/v/frame_n.jpg?oh=sig`, id: "3489000000000000001" };
  const fragment = (data: unknown) => `${HAND_OVER_PREFIX}${encodeURIComponent(JSON.stringify(data))}`;

  test("ignores any other fragment", () => {
    expect(readHandOver("")).toBeNull();
    expect(readHandOver("#downloader")).toBeNull();
    expect(readHandOver("#igx=1")).toBeNull();
  });

  test("takes the button's stories and its known errors", () => {
    expect(readHandOver(fragment({ v: 1, u: "nat.geo_1", i: [story] }))).toEqual({
      status: "stories",
      user: "nat.geo_1",
      stories: [{ type: "video", url: story.u, thumb: story.p, id: story.id }],
    });
    expect(readHandOver(fragment({ v: 1, e: "signed_out" }))).toEqual({ status: "error", error: "signed_out" });
    expect(readHandOver(fragment({ v: 1, e: "something" }))).toEqual({ status: "error", error: "failed" });
  });

  test("refuses anything it cannot trust whole", () => {
    const failed: HandOver = { status: "error", error: "failed" };
    const variants: unknown[] = [
      { v: 2, u: "natgeo", i: [story] },
      { u: "natgeo", i: [story] },
      { v: 1, u: "nat geo", i: [story] },
      { v: 1, u: "natgeo", i: [] },
      { v: 1, u: "natgeo", i: Array.from({ length: MAX_STORIES + 1 }, () => story) },
      { v: 1, u: "natgeo", i: [{ ...story, t: "audio" }] },
      { v: 1, u: "natgeo", i: [{ ...story, id: "12a" }] },
      { v: 1, u: "natgeo", i: [{ ...story, u: "https://evil.example/large.mp4" }] },
      { v: 1, u: "natgeo", i: [{ ...story, p: "javascript:alert(1)" }] },
      { v: 1, u: "natgeo", i: [{ ...story, u: "http://scontent.cdninstagram.com/a.mp4" }] },
      { v: 1, u: "natgeo", i: [story, "nope"] },
      [story],
    ];
    for (const data of variants) expect(readHandOver(fragment(data)), JSON.stringify(data)).toEqual(failed);
    expect(readHandOver(`${HAND_OVER_PREFIX}%7Bnot-json`)).toEqual(failed);
    expect(readHandOver(`${HAND_OVER_PREFIX}%E0%A4%A`)).toEqual(failed);
  });
});

describe("isInstagramCdnUrl", () => {
  test("only https links on Instagram's file servers", () => {
    expect(isInstagramCdnUrl("https://scontent-mad1-1.cdninstagram.com/v/a.jpg")).toBe(true);
    expect(isInstagramCdnUrl("https://instagram.fmad1-1.fna.fbcdn.net/o1/v/a.mp4?oh=1")).toBe(true);
    expect(isInstagramCdnUrl("https://cdninstagram.com/a.jpg")).toBe(false);
    expect(isInstagramCdnUrl("https://scontent.cdninstagram.com.evil.example/a.jpg")).toBe(false);
    expect(isInstagramCdnUrl("https://evilfbcdn.net/a.jpg")).toBe(false);
    expect(isInstagramCdnUrl("http://scontent.cdninstagram.com/a.jpg")).toBe(false);
    expect(isInstagramCdnUrl("https://user:pass@scontent.cdninstagram.com/a.jpg")).toBe(false);
    expect(isInstagramCdnUrl("https://scontent.cdninstagram.com:8443/a.jpg")).toBe(false);
    expect(isInstagramCdnUrl(`https://scontent.cdninstagram.com/${"a".repeat(5000)}`)).toBe(false);
    expect(isInstagramCdnUrl(42)).toBe(false);
  });
});

describe("downloads", () => {
  test("dl=1 is appended as text, leaving the signed query as it was", () => {
    const signed = `${CDN}/v/a_n.jpg?stp=dst-jpg_e35&_nc_ohc=x%2By&efg=eyJ%3D&oh=00_AY&oe=6A1B`;
    expect(downloadUrl(signed)).toBe(`${signed}&dl=1`);
    expect(downloadUrl(`${CDN}/v/a_n.jpg`)).toBe(`${CDN}/v/a_n.jpg?dl=1`);
    expect(downloadUrl(`${CDN}/v/a_n.jpg?dl=1`)).toBe(`${CDN}/v/a_n.jpg?dl=1`);
  });

  test("the file keeps the CDN's own name", () => {
    expect(cdnFileName(`${CDN}/v/t51.2885-15/901047692_1871_n.jpg?oh=1`, "photo")).toBe("901047692_1871_n.jpg");
    expect(cdnFileName(`${CDN}/o1/v/t2/f2/m86/AQN5p3tgf-E_x.mp4?oh=1`, "video")).toBe("AQN5p3tgf-E_x.mp4");
    expect(cdnFileName(`${CDN}/o1/v/`, "video")).toBe("instagram-story.mp4");
    expect(cdnFileName(`${CDN}/v/a%20b.jpg`, "photo")).toBe("instagram-story.jpg");
  });

  test("one story is a single file with its picture; several are a picker", () => {
    const video = { type: "video" as const, url: `${CDN}/o1/a.mp4?oh=1`, thumb: `${CDN}/v/a_n.jpg?oh=1`, id: "1" };
    const photo = { type: "photo" as const, url: `${CDN}/v/b_n.jpg?oh=2`, id: "2" };
    expect(handOverResult([video])).toEqual({
      status: "single",
      file: { url: `${CDN}/o1/a.mp4?oh=1&dl=1`, filename: "a.mp4", type: "video", thumb: video.thumb },
      story: true,
    });
    expect(handOverResult([video, photo])).toEqual({
      status: "picker",
      items: [
        { type: "video", url: `${CDN}/o1/a.mp4?oh=1&dl=1`, thumb: video.thumb },
        { type: "photo", url: `${CDN}/v/b_n.jpg?oh=2&dl=1`, thumb: photo.url },
      ],
      story: true,
    });
  });

  test("the story's own link on Instagram", () => {
    const one = { status: "stories" as const, user: "natgeo", stories: [{ type: "photo" as const, url: "x", id: "7" }] };
    expect(storyPageUrl(one)).toBe("https://www.instagram.com/stories/natgeo/7/");
    expect(storyPageUrl({ ...one, stories: [...one.stories, ...one.stories] })).toBe("https://www.instagram.com/stories/natgeo/");
  });
});
