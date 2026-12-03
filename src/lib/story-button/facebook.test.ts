import { describe, expect, test } from "bun:test";
import { FACEBOOK_CORE } from "./facebook";
import { HAND_OVER_PREFIX, MAX_STORIES, readHandOver } from "./story-button";

const BACK = "https://mostsaver.example/es/facebook/descargar-historias";
const CDN = "https://scontent.fmad1-1.fna.fbcdn.net";
const BUCKET = "170300091126641";
const OTHER_BUCKET = "165128064984632";

/** A story card's id, as Facebook writes it in links and in the page: base64 of `S:_ISC:<number>`. */
const card = (n: string) => btoa(`S:_ISC:${n}`);

type Answer = { status?: number; body?: string; url?: string; throws?: boolean };
type Element = { id: string; width?: number; height?: number };
type Page = {
  hostname?: string;
  pathname: string;
  /** Elements with a `data-id` on the page: the viewer's card on screen, and anything else. */
  onScreen?: Element[];
  /** What facebook.com answers to the button's request; by default the page of the buckets given. */
  answer?: Answer;
  buckets?: unknown[];
};
type Sent = { url: string; init?: RequestInit };
type Core = (
  location: { hostname: string; pathname: string; assign: (url: string) => void },
  fetch: (url: string, init?: RequestInit) => Promise<unknown>,
  document: { querySelectorAll: (selector: string) => unknown[] },
  back: string,
) => Promise<void>;

// The button runs from source text, as a bookmark does.
const core = new Function(`return (${FACEBOOK_CORE});`)() as Core;

const hd = (n: string) => `${CDN}/o1/v/t2/f2/m366/AQMhd-${n}.mp4?_nc_cat=109&efg=eyJ2&oh=00_sig&oe=6B126C5F&tag=dash_h264-basic-gen2_720p`;
const sd = (n: string) => `${CDN}/o1/v/t2/f2/m412/AQMsd-${n}.mp4?_nc_cat=109&oh=00_sig&oe=6B125A05&tag=sve_sd`;
const thumb = (n: string) => `${CDN}/v/t15.5256-10/thumb-${n}_n.jpg?stp=dst-jpg_tt6&oh=00_sig&oe=6B1252E6`;
const photo = (n: string) => `${CDN}/v/t39.30808-6/photo-${n}_n.jpg?stp=ae6_dst-jpg&oh=00_sig&oe=6B1250A2`;

/** A card's audience and the rest of its info, as the viewer's query brought them on 2026-11-29. */
function cardInfo(n: string, info: Record<string, unknown> = {}) {
  return {
    story_card_id: n,
    story_audience_mode: "DEFAULT",
    has_explicit_privacy_row: false,
    bucket: { audience_mode: "PUBLIC", id: BUCKET },
    story_thumbnail: { uri: thumb(n) },
    ...info,
  };
}

function videoCard(n: string, info: Record<string, unknown> = {}, media: Record<string, unknown> = {}) {
  return {
    id: card(n),
    story_card_info: cardInfo(n, info),
    post_id: n,
    attachments: [
      {
        media: {
          __typename: "Video",
          id: `9${n}`,
          width: 1080,
          height: 1920,
          playable_url: sd(n),
          videoDeliveryLegacyFields: null,
          videoDeliveryResponseFragment: {
            videoDeliveryResponseResult: {
              progressive_urls: [
                { progressive_url: sd(n), failure_reason: null, metadata: { quality: "SD" } },
                { progressive_url: hd(n), failure_reason: null, metadata: { quality: "HD" } },
              ],
            },
          },
          preferred_thumbnail: { image: { uri: thumb(n) } },
          previewImage: { uri: `${thumb(n)}&preview` },
          ...media,
        },
      },
    ],
  };
}

function photoCard(n: string, info: Record<string, unknown> = {}) {
  return {
    id: card(n),
    story_card_info: cardInfo(n, info),
    post_id: n,
    attachments: [
      {
        media: {
          __typename: "Photo",
          id: `9${n}`,
          image: { uri: photo(n), width: 1080, height: 1920 },
          previewImage: { uri: `${photo(n)}&preview` },
          accessibility_caption: "May be an image of text",
        },
      },
    ],
  };
}

/** A text story: a coloured background and words, nothing to download. */
function textCard(n: string) {
  return {
    id: card(n),
    story_card_info: cardInfo(n),
    attachments: [],
    message: { text: "Good morning" },
    story_default_background: { color: "FF2B2D34" },
  };
}

function bucket(id: string, cards: unknown[], audience = "PUBLIC") {
  return {
    __typename: "StoryBucket",
    __isStoryBucket: "DirectMessageThreadBucket",
    id,
    story_bucket_owner: { __typename: "User", id: "100044399530411", name: "NBA" },
    story_bucket_type: "ADMINED_ADDITIONAL_PROFILE_STORY",
    audience_mode: audience,
    unified_stories_with_notes: { edges: cards.map((node) => ({ node })) },
  };
}

/** One of the page's JSON blocks, nested as Facebook nests its prefetched queries. */
function block(data: unknown) {
  const payload = {
    require: [
      [
        "ScheduledServerJS",
        "handle",
        null,
        [
          {
            __bbox: {
              require: [
                [
                  "RelayPrefetchedStreamCache",
                  "next",
                  [],
                  ["adp_StoriesSuspenseContentPaneRootWithEntryPointQueryRelayPreloader_6b0c", { __bbox: { complete: false, result: { data } } }],
                ],
              ],
            },
          },
        ],
      ],
    ],
  };
  return `<script type="application/json" data-content-len="1" data-sjs>${JSON.stringify(payload)}</script>`;
}

/**
 * A story page as Facebook served it on 2026-11-29: the visitor's own data,
 * each bucket in full next to a copy holding only its cards' ids (no
 * audience), and the next buckets of the visitor's tray.
 */
function storyPage(buckets: unknown[]) {
  const stubs = buckets.map((one) => {
    const full = one as ReturnType<typeof bucket>;
    return { id: full.id, unified_stories_with_notes: { edges: full.unified_stories_with_notes.edges.map((edge) => ({ node: { id: (edge.node as { id: string }).id } })) } };
  });
  return [
    "<!DOCTYPE html><html><head>",
    '<script type="application/json" data-sjs>{"require":[["CometSSRMergedContentInjector"]]}</script>',
    block({ viewer: { actor: { id: "100004467646870", name: "Visitor" } } }),
    "</head><body>",
    block({ initialBucket: stubs[0] ?? null }),
    ...buckets.map((one) => block({ bucket: one, me: { id: "100004467646870" } })),
    '<script type="application/json" data-sjs>{"not json',
    "</script>",
    "</body></html>",
  ].join("");
}

/** The answer to a request, as fetch gives it after following redirects. */
function answer(a: Answer, url: string) {
  if (a.throws) throw new TypeError("Failed to fetch");
  return { ok: (a.status ?? 200) < 400, status: a.status ?? 200, url: a.url ?? url, redirected: Boolean(a.url), text: async () => a.body ?? "" };
}

/** Runs the button on a fake facebook.com page and reads what it came back with, as the tool page does. */
async function press(page: Page) {
  const requests: Sent[] = [];
  let assigned = "";
  const fetch = async (url: string, init?: RequestInit) => {
    requests.push({ url, init });
    const body = storyPage(page.buckets ?? []);
    return answer(page.answer ?? { body }, `https://www.facebook.com${url}`);
  };
  const location = {
    hostname: page.hostname ?? "www.facebook.com",
    pathname: page.pathname,
    assign: (url: string) => {
      assigned = url;
    },
  };
  const document = {
    querySelectorAll: (selector: string) => {
      expect(selector).toBe("[data-id]");
      return (page.onScreen ?? []).map((element) => ({
        getAttribute: (name: string) => (name === "data-id" ? element.id : null),
        getBoundingClientRect: () => ({ width: element.width ?? 367, height: element.height ?? 653 }),
      }));
    },
  };
  await core(location, fetch, document, BACK);
  expect(assigned.startsWith(`${BACK}${HAND_OVER_PREFIX["facebook-story"]}`)).toBe(true);
  return { handOver: readHandOver("facebook-story", assigned.slice(BACK.length)), requests };
}

const NBA = bucket(BUCKET, [videoCard("1829948501285239"), videoCard("1835122380867477"), photoCard("1008594962303056")]);

describe("the button on a story", () => {
  test("a shared link's video story comes back with its HD video and its picture, asked for as a document", async () => {
    const { handOver, requests } = await press({
      pathname: `/stories/${BUCKET}/${card("1829948501285239")}/`,
      buckets: [NBA],
    });
    expect(handOver).toEqual({
      status: "stories",
      network: "facebook",
      owner: BUCKET,
      stories: [{ type: "video", url: hd("1829948501285239"), thumb: thumb("1829948501285239"), id: card("1829948501285239") }],
    });
    // The card's own page, by its number: Facebook leads it to the bucket the card is in.
    expect(requests.map((r) => r.url)).toEqual(["/1829948501285239"]);
    expect(requests[0].init).toEqual({ credentials: "include", headers: { Accept: "text/html" } });
  });

  test("the card on screen wins over the address, which keeps the first card while the viewer moves on", async () => {
    const { handOver, requests } = await press({
      pathname: `/stories/${BUCKET}/${card("1829948501285239")}/`,
      onScreen: [{ id: card("1008594962303056") }],
      buckets: [NBA],
    });
    expect(handOver).toEqual({
      status: "stories",
      network: "facebook",
      owner: BUCKET,
      stories: [{ type: "photo", url: photo("1008594962303056"), id: card("1008594962303056") }],
    });
    expect(requests.map((r) => r.url)).toEqual(["/1008594962303056"]);
  });

  test("a story open in the viewer is read whatever the address, and only from its own account's bucket", async () => {
    const other = bucket(OTHER_BUCKET, [photoCard("1172168765708689")]);
    const { handOver } = await press({
      pathname: "/",
      onScreen: [
        { id: "not-a-card" },
        { id: card("1835122380867477"), width: 0, height: 0 },
        { id: card("1172168765708689") },
      ],
      buckets: [NBA, other],
    });
    expect(handOver).toMatchObject({ status: "stories", owner: OTHER_BUCKET, stories: [{ type: "photo", id: card("1172168765708689") }] });
  });

  test("a card id written with %3D in the address is read too", async () => {
    const { handOver } = await press({
      pathname: `/stories/${BUCKET}/${encodeURIComponent(card("1835122380867477"))}/`,
      buckets: [NBA],
    });
    expect(handOver).toMatchObject({ status: "stories", stories: [{ type: "video", url: hd("1835122380867477") }] });
  });

  test("a bucket's link without a card brings back its stories, up to the limit", async () => {
    const many = bucket(
      BUCKET,
      Array.from({ length: MAX_STORIES + 5 }, (_, n) => photoCard(String(1008594962303000 + n))),
    );
    const { handOver, requests } = await press({ pathname: `/stories/${BUCKET}/`, buckets: [many] });
    expect(handOver?.status === "stories" && handOver.stories.length).toBe(MAX_STORIES);
    expect(requests.map((r) => r.url)).toEqual([`/stories/${BUCKET}/`]);
  });

  test("without an HD file the SD one comes back, and older pages' fields still work", async () => {
    const n = "1835122380867477";
    const sdOnly = bucket(BUCKET, [
      videoCard(n, {}, {
        videoDeliveryResponseFragment: {
          videoDeliveryResponseResult: { progressive_urls: [{ progressive_url: sd(n), metadata: { quality: "SD" } }] },
        },
      }),
    ]);
    const first = await press({ pathname: `/stories/${BUCKET}/${card(n)}/`, buckets: [sdOnly] });
    expect(first.handOver).toMatchObject({ status: "stories", stories: [{ url: sd(n), thumb: thumb(n) }] });
    const legacy = bucket(BUCKET, [
      videoCard(n, {}, {
        videoDeliveryResponseFragment: null,
        videoDeliveryLegacyFields: { browser_native_hd_url: hd(n), browser_native_sd_url: sd(n) },
        preferred_thumbnail: null,
      }),
    ]);
    const second = await press({ pathname: `/stories/${BUCKET}/${card(n)}/`, buckets: [legacy] });
    expect(second.handOver).toMatchObject({ status: "stories", stories: [{ url: hd(n), thumb: `${thumb(n)}&preview` }] });
  });
});

describe("the button brings every story the page carries, whatever its audience", () => {
  test("stories for friends, friends and connections or a custom list come back like public ones", async () => {
    for (const audience of ["FRIENDS", "FRIENDS_AND_CONNECTIONS", "CUSTOM", "SOMETHING_NEW"]) {
      const { handOver } = await press({
        pathname: `/stories/${BUCKET}/${card("1829948501285239")}/`,
        buckets: [bucket(BUCKET, [videoCard("1829948501285239", { bucket: { audience_mode: audience, id: BUCKET } })], audience)],
      });
      expect(handOver, audience).toMatchObject({
        status: "stories",
        owner: BUCKET,
        stories: [{ type: "video", url: hd("1829948501285239"), id: card("1829948501285239") }],
      });
    }
  });

  test("Close Friends, subscribers-only cards and cards with their own audience come back, alone or with the whole bucket", async () => {
    const cards = [
      videoCard("1", { story_audience_mode: "CLOSE_FRIENDS" }),
      videoCard("2", { story_audience_mode: "SUBSCRIBERS" }),
      videoCard("3", { has_explicit_privacy_row: true }),
      videoCard("4", { bucket: { audience_mode: "FRIENDS", id: BUCKET } }),
      photoCard("5", { story_audience_mode: null }),
      photoCard("6"),
    ];
    for (const n of ["1", "2", "3", "4"]) {
      const { handOver } = await press({ pathname: `/stories/${BUCKET}/${card(n)}/`, buckets: [bucket(BUCKET, cards, "FRIENDS")] });
      expect(handOver, n).toMatchObject({ status: "stories", stories: [{ type: "video", url: hd(n), id: card(n) }] });
    }
    const all = await press({ pathname: `/stories/${BUCKET}/`, buckets: [bucket(BUCKET, cards, "CUSTOM")] });
    expect(all.handOver?.status === "stories" && all.handOver.stories.map((s) => s.id)).toEqual(
      ["1", "2", "3", "4", "5", "6"].map(card),
    );
  });
});

describe("the button's errors", () => {
  test("a card no longer up, a number that leads elsewhere or a bucket without stories is gone", async () => {
    const expired = await press({ pathname: `/stories/${BUCKET}/${card("1999999999999999")}/`, buckets: [NBA] });
    expect(expired.handOver).toEqual({ status: "error", error: "gone" });
    // Facebook's error page for a number that is no story names WebBloks modules, as its desktop pages do.
    const errorPage = await press({
      pathname: `/stories/${BUCKET}/${card("1999999999999999")}/`,
      answer: {
        body: '<html><script type="application/json" data-sjs>{"rootView":"CometErrorRoot.react","rdfds":{"m":["MSGWebBloksEntryPoint.react"]}}</script></html>',
      },
    });
    expect(errorPage.handOver).toEqual({ status: "error", error: "gone" });
    const elsewhere = await press({ pathname: `/stories/${OTHER_BUCKET}/`, buckets: [NBA] });
    expect(elsewhere.handOver).toEqual({ status: "error", error: "gone" });
    const empty = await press({ pathname: `/stories/${BUCKET}/`, buckets: [bucket(BUCKET, [])] });
    expect(empty.handOver).toEqual({ status: "error", error: "gone" });
  });

  test("off a story, or off facebook.com, it says to open a story first", async () => {
    for (const page of [
      { pathname: "/" },
      { pathname: "/nba" },
      { pathname: "/watch/", onScreen: [{ id: "123" }] },
      { pathname: `/stories/${BUCKET}/not-a-card/` },
      { pathname: `/stories/${BUCKET}/${btoa("S:_ISC:abc")}/` },
      { hostname: "mostsaver.example", pathname: `/stories/${BUCKET}/` },
      { hostname: "facebook.com.evil.example", pathname: `/stories/${BUCKET}/${card("1")}/` },
      { hostname: "www.instagram.com", pathname: "/stories/natgeo/", onScreen: [{ id: card("1") }] },
    ]) {
      const { handOver, requests } = await press(page);
      expect(handOver, `${page.hostname ?? ""}${page.pathname}`).toEqual({ status: "error", error: "not_story" });
      expect(requests).toHaveLength(0);
    }
  });

  test("signed out, or held at a checkpoint, it asks to sign in", async () => {
    const pathname = `/stories/${BUCKET}/${card("1829948501285239")}/`;
    for (const url of [
      "https://www.facebook.com/login/?next=https%3A%2F%2Fwww.facebook.com%2F1829948501285239",
      "https://www.facebook.com/login.php?next=x",
      "https://web.facebook.com/checkpoint/1501092823525282/",
    ]) {
      const { handOver } = await press({ pathname, answer: { url, body: "<html>Log in to Facebook</html>" } });
      expect(handOver, url).toEqual({ status: "error", error: "signed_out" });
    }
  });

  test("on the phone site, which carries no story data, it asks for the desktop site", async () => {
    const { handOver } = await press({
      pathname: `/stories/${BUCKET}/${card("1829948501285239")}/`,
      answer: { body: '<html><script>window.WebLiteBootloader=(function(){})();window.WebBloksRuntime=1;</script>Tap to view story</html>' },
    });
    expect(handOver).toEqual({ status: "error", error: "desktop_site" });
  });

  test("a text story has nothing to download; a card whose file is missing is a failure", async () => {
    const text = await press({ pathname: `/stories/${BUCKET}/${card("7")}/`, buckets: [bucket(BUCKET, [textCard("7")])] });
    expect(text.handOver).toEqual({ status: "error", error: "no_media" });
    const fileless = bucket(BUCKET, [
      videoCard("8", {}, { videoDeliveryResponseFragment: null, playable_url: null }),
    ]);
    const broken = await press({ pathname: `/stories/${BUCKET}/${card("8")}/`, buckets: [fileless] });
    expect(broken.handOver).toEqual({ status: "error", error: "failed" });
    const offline = await press({ pathname: `/stories/${BUCKET}/${card("8")}/`, answer: { throws: true } });
    expect(offline.handOver).toEqual({ status: "error", error: "failed" });
  });
});
