import { describe, expect, test } from "bun:test";
import {
  HAND_OVER_PREFIX,
  type HandOver,
  MAX_STORIES,
  STORY_BUTTON_VERSION,
  type ButtonNetwork,
  cdnFileName,
  downloadUrl,
  handOverResult,
  isMetaCdnUrl,
  readHandOver,
  storyButtonCode,
  storyButtonHref,
  storyPageUrl,
} from "./story-button";

const BACKS = {
  instagram: "https://mostsaver.example/es/instagram/descargar-historias",
  facebook: "https://mostsaver.example/es/facebook/descargar-historias",
};
const IG_CDN = "https://instagram.fmad1-1.fna.fbcdn.net";
const FB_CDN = "https://scontent.fmad1-1.fna.fbcdn.net";
const card = (n: string) => btoa(`S:_ISC:${n}`);

/**
 * Runs the whole bookmark on a fake page, with the browser's globals as
 * arguments. Off a story, both readers come back at once, before asking
 * anything: that is all these tests need.
 */
function pressBookmark(code: string, hostname: string, pathname = "/") {
  let assigned = "";
  const location = { hostname, pathname, assign: (url: string) => (assigned = url) };
  const document = { cookie: "", querySelectorAll: () => [] };
  const fetch = () => Promise.reject(new Error("no request expected"));
  new Function("location", "fetch", "document", "window", "require", code)(location, fetch, document, {}, undefined);
  return assigned;
}

const notStory = (network: ButtonNetwork) =>
  `${BACKS[network]}${HAND_OVER_PREFIX[network]}${encodeURIComponent(JSON.stringify({ e: "not_story", v: STORY_BUTTON_VERSION }))}`;

describe("the bookmark", () => {
  test("is one line of script, the same whichever tool it was saved from but for where it comes back off both sites", () => {
    const code = storyButtonCode(BACKS, "facebook");
    expect(code).not.toContain("\n");
    expect(code.startsWith("void ((backs, home) => {")).toBe(true);
    expect(code.endsWith(`})(${JSON.stringify(BACKS)}, "facebook");`)).toBe(true);
    // compiles as a script without running
    expect(() => new Function(code)).not.toThrow();
    const href = storyButtonHref(BACKS, "facebook");
    expect(href.startsWith("javascript:")).toBe(true);
    expect(decodeURIComponent(href.slice("javascript:".length))).toBe(code);
    expect(storyButtonCode(BACKS, "instagram")).toBe(code.replace(/"facebook"\);$/, '"instagram");'));
  });

  test("reads the story with the reader of the site it is pressed on, and comes back to that network's tool", () => {
    for (const home of ["instagram", "facebook"] as const) {
      const code = storyButtonCode(BACKS, home);
      expect(pressBookmark(code, "www.instagram.com"), home).toBe(notStory("instagram"));
      expect(pressBookmark(code, "www.facebook.com"), home).toBe(notStory("facebook"));
      expect(pressBookmark(code, "web.facebook.com"), home).toBe(notStory("facebook"));
      // anywhere else, the tool it was saved from says to open a story first
      expect(pressBookmark(code, "mostsaver.example"), home).toBe(notStory(home));
      expect(pressBookmark(code, "facebook.com.evil.example"), home).toBe(notStory(home));
    }
  });

  test("carries only the networks whose tool it knows", () => {
    const code = storyButtonCode({ instagram: BACKS.instagram }, "instagram");
    expect(code).not.toContain("#fb=");
    expect(pressBookmark(code, "www.facebook.com")).toBe(notStory("instagram"));
    expect(() => storyButtonCode({ instagram: BACKS.instagram }, "facebook")).toThrow();
  });
});

describe("readHandOver", () => {
  const igStory = { t: "video", u: `${IG_CDN}/o1/v/large.mp4?oh=sig`, p: `${IG_CDN}/v/frame_n.jpg?oh=sig`, id: "3489000000000000001" };
  const fbStory = { t: "video", u: `${FB_CDN}/o1/v/t2/f2/m366/AQMhd.mp4?oh=sig`, p: `${FB_CDN}/v/t15.5256-10/t_n.jpg?oh=sig`, id: card("1829948501285239") };
  const fragment = (network: ButtonNetwork, data: unknown) =>
    `${HAND_OVER_PREFIX[network]}${encodeURIComponent(JSON.stringify(data))}`;

  test("ignores any other fragment, another network's included", () => {
    expect(readHandOver("instagram", "")).toBeNull();
    expect(readHandOver("instagram", "#downloader")).toBeNull();
    expect(readHandOver("instagram", "#igx=1")).toBeNull();
    expect(readHandOver("instagram", fragment("facebook", { v: 2, b: "1", i: [fbStory] }))).toBeNull();
    expect(readHandOver("facebook", fragment("instagram", { v: 2, u: "natgeo", i: [igStory] }))).toBeNull();
  });

  test("takes the button's stories and its known errors, per network", () => {
    expect(readHandOver("instagram", fragment("instagram", { v: 2, u: "nat.geo_1", i: [igStory] }))).toEqual({
      status: "stories",
      network: "instagram",
      owner: "nat.geo_1",
      stories: [{ type: "video", url: igStory.u, thumb: igStory.p, id: igStory.id }],
    });
    expect(readHandOver("facebook", fragment("facebook", { v: 2, b: "170300091126641", i: [fbStory] }))).toEqual({
      status: "stories",
      network: "facebook",
      owner: "170300091126641",
      stories: [{ type: "video", url: fbStory.u, thumb: fbStory.p, id: fbStory.id }],
    });
    expect(readHandOver("instagram", fragment("instagram", { v: 2, e: "signed_out" }))).toEqual({ status: "error", error: "signed_out" });
    expect(readHandOver("facebook", fragment("facebook", { v: 2, e: "desktop_site" }))).toEqual({ status: "error", error: "desktop_site" });
    expect(readHandOver("facebook", fragment("facebook", { v: 2, e: "no_media" }))).toEqual({ status: "error", error: "no_media" });
    expect(readHandOver("instagram", fragment("instagram", { v: 2, e: "private" }))).toEqual({ status: "error", error: "private" });
    // Instagram's button never says these; Facebook's no longer says private, and no button says outdated
    expect(readHandOver("instagram", fragment("instagram", { v: 2, e: "desktop_site" }))).toEqual({ status: "error", error: "failed" });
    expect(readHandOver("instagram", fragment("instagram", { v: 2, e: "something" }))).toEqual({ status: "error", error: "failed" });
    expect(readHandOver("facebook", fragment("facebook", { v: 2, e: "private" }))).toEqual({ status: "error", error: "failed" });
    expect(readHandOver("instagram", fragment("instagram", { v: 2, e: "outdated" }))).toEqual({ status: "error", error: "failed" });
  });

  test("a public-only button of version 1 still hands over its stories, and its private answer asks for the button again", () => {
    expect(readHandOver("instagram", fragment("instagram", { v: 1, u: "natgeo", i: [igStory] }))).toMatchObject({
      status: "stories",
      owner: "natgeo",
    });
    expect(readHandOver("facebook", fragment("facebook", { v: 1, b: "170300091126641", i: [fbStory] }))).toMatchObject({
      status: "stories",
      owner: "170300091126641",
    });
    for (const network of ["instagram", "facebook"] as const) {
      expect(readHandOver(network, fragment(network, { v: 1, e: "private" })), network).toEqual({ status: "error", error: "outdated" });
      expect(readHandOver(network, fragment(network, { v: 1, e: "signed_out" })), network).toEqual({ status: "error", error: "signed_out" });
    }
  });

  test("refuses anything it cannot trust whole", () => {
    const failed: HandOver = { status: "error", error: "failed" };
    const instagram: unknown[] = [
      { v: 3, u: "natgeo", i: [igStory] },
      { u: "natgeo", i: [igStory] },
      { v: 2, u: "nat geo", i: [igStory] },
      { v: 2, b: "123", i: [igStory] },
      { v: 2, u: "natgeo", i: [] },
      { v: 2, u: "natgeo", i: Array.from({ length: MAX_STORIES + 1 }, () => igStory) },
      { v: 2, u: "natgeo", i: [{ ...igStory, t: "audio" }] },
      { v: 2, u: "natgeo", i: [{ ...igStory, id: "12a" }] },
      { v: 2, u: "natgeo", i: [{ ...igStory, u: "https://evil.example/large.mp4" }] },
      { v: 2, u: "natgeo", i: [{ ...igStory, p: "javascript:alert(1)" }] },
      { v: 2, u: "natgeo", i: [{ ...igStory, u: "http://scontent.cdninstagram.com/a.mp4" }] },
      { v: 2, u: "natgeo", i: [igStory, "nope"] },
      [igStory],
    ];
    for (const data of instagram) expect(readHandOver("instagram", fragment("instagram", data)), JSON.stringify(data)).toEqual(failed);
    const facebook: unknown[] = [
      { v: 2, u: "natgeo", i: [fbStory] },
      { v: 2, b: "nba", i: [fbStory] },
      { v: 2, b: "170300091126641", i: [{ ...fbStory, id: "3489000000000000001" }] },
      { v: 2, b: "170300091126641", i: [{ ...fbStory, id: btoa("S:_ISC:abc") }] },
      { v: 2, b: "170300091126641", i: [{ ...fbStory, id: `${card("1")}/x` }] },
      { v: 2, b: "170300091126641", i: [{ ...fbStory, u: "https://video.example/a.mp4" }] },
      { v: 2, b: "170300091126641", i: Array.from({ length: MAX_STORIES + 1 }, () => fbStory) },
    ];
    for (const data of facebook) expect(readHandOver("facebook", fragment("facebook", data)), JSON.stringify(data)).toEqual(failed);
    expect(readHandOver("instagram", `${HAND_OVER_PREFIX.instagram}%7Bnot-json`)).toEqual(failed);
    expect(readHandOver("facebook", `${HAND_OVER_PREFIX.facebook}%E0%A4%A`)).toEqual(failed);
  });
});

describe("isMetaCdnUrl", () => {
  test("only https links on Meta's file servers", () => {
    expect(isMetaCdnUrl("https://scontent-mad1-1.cdninstagram.com/v/a.jpg")).toBe(true);
    expect(isMetaCdnUrl("https://instagram.fmad1-1.fna.fbcdn.net/o1/v/a.mp4?oh=1")).toBe(true);
    expect(isMetaCdnUrl("https://scontent.fnva1-1.fna.fbcdn.net/o1/v/t2/f2/m366/a.mp4?oh=1")).toBe(true);
    expect(isMetaCdnUrl("https://cdninstagram.com/a.jpg")).toBe(false);
    expect(isMetaCdnUrl("https://scontent.cdninstagram.com.evil.example/a.jpg")).toBe(false);
    expect(isMetaCdnUrl("https://evilfbcdn.net/a.jpg")).toBe(false);
    expect(isMetaCdnUrl("http://scontent.cdninstagram.com/a.jpg")).toBe(false);
    expect(isMetaCdnUrl("https://user:pass@scontent.cdninstagram.com/a.jpg")).toBe(false);
    expect(isMetaCdnUrl("https://scontent.cdninstagram.com:8443/a.jpg")).toBe(false);
    expect(isMetaCdnUrl(`https://scontent.cdninstagram.com/${"a".repeat(5000)}`)).toBe(false);
    expect(isMetaCdnUrl(42)).toBe(false);
  });
});

describe("downloads", () => {
  test("dl=1 is appended as text, leaving the signed query as it was", () => {
    const signed = `${IG_CDN}/v/a_n.jpg?stp=dst-jpg_e35&_nc_ohc=x%2By&efg=eyJ%3D&oh=00_AY&oe=6A1B`;
    expect(downloadUrl(signed)).toBe(`${signed}&dl=1`);
    expect(downloadUrl(`${IG_CDN}/v/a_n.jpg`)).toBe(`${IG_CDN}/v/a_n.jpg?dl=1`);
    expect(downloadUrl(`${IG_CDN}/v/a_n.jpg?dl=1`)).toBe(`${IG_CDN}/v/a_n.jpg?dl=1`);
  });

  test("the file keeps the CDN's own name, or the network's when it has none", () => {
    expect(cdnFileName(`${IG_CDN}/v/t51.2885-15/901047692_1871_n.jpg?oh=1`, "photo", "instagram")).toBe("901047692_1871_n.jpg");
    expect(cdnFileName(`${IG_CDN}/o1/v/t2/f2/m86/AQN5p3tgf-E_x.mp4?oh=1`, "video", "instagram")).toBe("AQN5p3tgf-E_x.mp4");
    expect(cdnFileName(`${FB_CDN}/o1/v/t2/f2/m366/AQMK2ORfmyAif2Wl3c1kr9WE-s2w.mp4?oh=1`, "video", "facebook")).toBe("AQMK2ORfmyAif2Wl3c1kr9WE-s2w.mp4");
    expect(cdnFileName(`${IG_CDN}/o1/v/`, "video", "instagram")).toBe("instagram-story.mp4");
    expect(cdnFileName(`${FB_CDN}/v/a%20b.jpg`, "photo", "facebook")).toBe("facebook-story.jpg");
  });

  test("one story is a single file with its picture; several are a picker", () => {
    const video = { type: "video" as const, url: `${FB_CDN}/o1/a.mp4?oh=1`, thumb: `${FB_CDN}/v/a_n.jpg?oh=1`, id: card("1") };
    const photo = { type: "photo" as const, url: `${FB_CDN}/v/b_n.jpg?oh=2`, id: card("2") };
    const handOver = (stories: (typeof video | typeof photo)[]) =>
      ({ status: "stories", network: "facebook", owner: "1", stories }) as const;
    expect(handOverResult(handOver([video]))).toEqual({
      status: "single",
      file: { url: `${FB_CDN}/o1/a.mp4?oh=1&dl=1`, filename: "a.mp4", type: "video", thumb: video.thumb },
      story: true,
    });
    expect(handOverResult(handOver([video, photo]))).toEqual({
      status: "picker",
      items: [
        { type: "video", url: `${FB_CDN}/o1/a.mp4?oh=1&dl=1`, thumb: video.thumb },
        { type: "photo", url: `${FB_CDN}/v/b_n.jpg?oh=2&dl=1`, thumb: photo.url },
      ],
      story: true,
    });
  });

  test("the story's own link on its network", () => {
    const one = { status: "stories" as const, network: "instagram" as const, owner: "natgeo", stories: [{ type: "photo" as const, url: "x", id: "7" }] };
    expect(storyPageUrl(one)).toBe("https://www.instagram.com/stories/natgeo/7/");
    expect(storyPageUrl({ ...one, stories: [...one.stories, ...one.stories] })).toBe("https://www.instagram.com/stories/natgeo/");
    const fb = { status: "stories" as const, network: "facebook" as const, owner: "170300091126641", stories: [{ type: "photo" as const, url: "x", id: card("1008594962303056") }] };
    expect(storyPageUrl(fb)).toBe(`https://www.facebook.com/stories/170300091126641/${card("1008594962303056")}/`);
    expect(storyPageUrl({ ...fb, stories: [...fb.stories, ...fb.stories] })).toBe("https://www.facebook.com/stories/170300091126641/");
  });
});
