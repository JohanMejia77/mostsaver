import { describe, expect, test } from "bun:test";
import { INSTAGRAM_CORE } from "./instagram";
import { HAND_OVER_PREFIX, MAX_STORIES, readHandOver } from "./story-button";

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
const core = new Function(`return (${INSTAGRAM_CORE});`)() as Core;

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
  expect(assigned.startsWith(`${BACK}${HAND_OVER_PREFIX["instagram-story"]}`)).toBe(true);
  return { handOver: readHandOver("instagram-story", assigned.slice(BACK.length)), requests };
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
      network: "instagram",
      owner: "natgeo",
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
      network: "instagram",
      owner: "natgeo",
      stories: [{ type: "photo", url: `${CDN}/v/t51.2885-15/big-3489000000000000003_n.jpg?oh=sig`, id: "3489000000000000003" }],
    });
  });

  test("the account's stories link brings back every story in the reel, up to the limit", async () => {
    const items = Array.from({ length: MAX_STORIES + 5 }, (_, n) => photoItem(String(3489000000000000100 + n * 10)));
    const { handOver } = await press({ pathname: "/stories/natgeo/", graphql: graphql(items) });
    expect(handOver?.status === "stories" && handOver.stories.length).toBe(MAX_STORIES);
  });

  test("without the query's module on the page, the fallback query of 2026-12-21 is asked for", async () => {
    const { handOver, requests } = await press({
      pathname: "/stories/natgeo/",
      graphql: graphql([photoItem("3489000000000000003")]),
      modules: { parameters: false },
    });
    expect(handOver?.status).toBe("stories");
    const form = sentForm(requests[1]);
    expect(form.doc_id).toBe("29794010376906065");
    expect(JSON.parse(form.variables)).toEqual({
      media_id: null,
      reel_ids_arr: [OWNER],
      [PROVIDED]: true,
      __relay_internal__pv__PolarisLegalReportEnabledrelayprovider: false,
    });
  });

  test("an answer behind the `for (;;);` guard is read too", async () => {
    const { handOver } = await press({
      pathname: "/stories/natgeo/",
      graphqlAnswer: { body: `for (;;);${JSON.stringify(graphql([photoItem("3489000000000000003")]))}` },
    });
    expect(handOver?.status).toBe("stories");
  });
});

describe("the button brings what the visitor's account can see", () => {
  test("a private account the visitor follows comes back like a public one", async () => {
    const { handOver } = await press({
      pathname: "/stories/someone/3489000000000000001/",
      graphql: graphql([videoItem("3489000000000000001")], { username: "someone", is_private: true }),
    });
    expect(handOver).toMatchObject({
      status: "stories",
      owner: "someone",
      stories: [{ type: "video", url: `${CDN}/o1/v/t2/f2/m86/large-3489000000000000001.mp4?_nc_ht=x&oh=sig`, id: "3489000000000000001" }],
    });
  });

  test("a Close Friends story comes back on its own, and with the rest of the reel", async () => {
    const items = [videoItem("3489000000000000001", { audience: "besties" }), photoItem("3489000000000000002")];
    const one = await press({ pathname: "/stories/natgeo/3489000000000000001/", graphql: graphql(items) });
    expect(one.handOver?.status === "stories" && one.handOver.stories.map((s) => s.id)).toEqual(["3489000000000000001"]);
    const all = await press({ pathname: "/stories/natgeo/", graphql: graphql(items, { is_private: true }) });
    expect(all.handOver?.status === "stories" && all.handOver.stories.map((s) => s.id)).toEqual([
      "3489000000000000001",
      "3489000000000000002",
    ]);
  });

  test("an author whose stories the visitor's account cannot see answers private", async () => {
    const { handOver } = await press({
      pathname: "/stories/someone/",
      graphql: graphql(null, {}, [{ author_id: OWNER, reason: "PRIVATE" }]),
    });
    expect(handOver).toEqual({ status: "error", error: "private" });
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
