import { describe, expect, test } from "bun:test";
import {
  BUTTON_TOOLS,
  type ButtonTool,
  HAND_OVER_PREFIX,
  type HandOver,
  MAX_STORIES,
  STORY_BUTTON_VERSION,
  cdnFileName,
  downloadUrl,
  handOverPageUrl,
  handOverResult,
  isButtonTool,
  isMetaCdnUrl,
  readHandOver,
  storyButtonCode,
  storyButtonHref,
} from "./story-button";

const BACKS = {
  "instagram-story": "https://mostsaver.example/es/instagram/descargar-historias",
  "instagram-profile": "https://mostsaver.example/es/instagram/descargar-foto-de-perfil",
  "facebook-story": "https://mostsaver.example/es/facebook/descargar-historias",
} satisfies Record<ButtonTool, string>;
const IG_CDN = "https://instagram.fmad1-1.fna.fbcdn.net";
const FB_CDN = "https://scontent.fmad1-1.fna.fbcdn.net";
const card = (n: string) => btoa(`S:_ISC:${n}`);

/**
 * Runs the whole bookmark on a fake page, with the browser's globals as
 * arguments. Signed out, every reader comes back at once, before asking
 * anything: that is all these tests need.
 */
function pressBookmark(code: string, hostname: string, pathname = "/") {
  let assigned = "";
  const location = { hostname, pathname, assign: (url: string) => (assigned = url) };
  const document = { cookie: "", querySelectorAll: () => [] };
  const fetch = () => Promise.reject(new Error("no request expected"));
  new Function("location", "fetch", "document", "window", "require", code)(location, fetch, document, {}, undefined);
  return { now: () => assigned, settled: () => new Promise<string>((done) => setTimeout(() => done(assigned), 0)) };
}
const pressed = (code: string, hostname: string, pathname = "/") => pressBookmark(code, hostname, pathname).now();

/** What a reader of this version comes back to its tool with when it has nothing to read. */
const answer = (tool: ButtonTool, error: string, backs: Partial<Record<ButtonTool, string>> = BACKS) =>
  `${backs[tool]}${HAND_OVER_PREFIX[tool]}${encodeURIComponent(JSON.stringify({ e: error, v: STORY_BUTTON_VERSION }))}`;
const notStory = (tool: ButtonTool) => answer(tool, "not_story");
const notProfile = () => answer("instagram-profile", "not_profile");
const signedOut = (tool: ButtonTool) => answer(tool, "signed_out");

describe("the bookmark", () => {
  test("is one line of script, the same whichever tool it was saved from but for where it comes back off both sites", () => {
    const code = storyButtonCode(BACKS, "facebook-story");
    expect(code).not.toContain("\n");
    expect(code.startsWith("void ((backs, home) => {")).toBe(true);
    expect(code.endsWith(`})(${JSON.stringify(BACKS)}, "facebook-story");`)).toBe(true);
    // compiles as a script without running
    expect(() => new Function(code)).not.toThrow();
    const href = storyButtonHref(BACKS, "facebook-story");
    expect(href.startsWith("javascript:")).toBe(true);
    expect(decodeURIComponent(href.slice("javascript:".length))).toBe(code);
    expect(storyButtonCode(BACKS, "instagram-profile")).toBe(code.replace(/"facebook-story"\);$/, '"instagram-profile");'));
  });

  test("on a story or a profile, reads it with that tool's reader and comes back to that tool", async () => {
    for (const home of BUTTON_TOOLS) {
      const code = storyButtonCode(BACKS, home);
      expect(pressed(code, "www.instagram.com", "/stories/natgeo/3489000000000000001/"), home).toBe(signedOut("instagram-story"));
      expect(pressed(code, "www.instagram.com", "/stories/natgeo/"), home).toBe(signedOut("instagram-story"));
      expect(pressed(code, "www.instagram.com", "/nasa/"), home).toBe(signedOut("instagram-profile"));
      expect(pressed(code, "instagram.com", "/nat.geo_1/tagged/"), home).toBe(signedOut("instagram-profile"));
      // Facebook's reader asks the story's page first, which fails here
      const facebook = await pressBookmark(code, "www.facebook.com", `/stories/170300091126641/${card("1")}/`).settled();
      expect(facebook, home).toBe(answer("facebook-story", "failed"));
    }
  });

  test("elsewhere on a site, comes back to the tool it was saved from there, or to the site's story tool", () => {
    const fromProfile = storyButtonCode(BACKS, "instagram-profile");
    expect(pressed(fromProfile, "www.instagram.com", "/")).toBe(notProfile());
    expect(pressed(fromProfile, "www.instagram.com", "/explore/")).toBe(notProfile());
    expect(pressed(fromProfile, "www.instagram.com", "/p/Cabc/")).toBe(notProfile());
    for (const home of ["instagram-story", "facebook-story"] as const) {
      const code = storyButtonCode(BACKS, home);
      expect(pressed(code, "www.instagram.com", "/"), home).toBe(notStory("instagram-story"));
      expect(pressed(code, "www.instagram.com", "/direct/inbox/"), home).toBe(notStory("instagram-story"));
    }
    for (const home of BUTTON_TOOLS) {
      const code = storyButtonCode(BACKS, home);
      expect(pressed(code, "www.facebook.com"), home).toBe(notStory("facebook-story"));
      expect(pressed(code, "web.facebook.com", "/nasa/"), home).toBe(notStory("facebook-story"));
    }
  });

  test("off both sites, the tool it was saved from says what to open", () => {
    for (const home of BUTTON_TOOLS) {
      const code = storyButtonCode(BACKS, home);
      const expected = home === "instagram-profile" ? notProfile() : notStory(home);
      expect(pressed(code, "mostsaver.example"), home).toBe(expected);
      expect(pressed(code, "mostsaver.example", "/nasa/"), home).toBe(expected);
      expect(pressed(code, "facebook.com.evil.example"), home).toBe(expected);
      expect(pressed(code, "instagram.com.evil.example", "/stories/natgeo/"), home).toBe(expected);
    }
  });

  test("carries only the tools it knows, and a tool it does not know gives way to one it knows", () => {
    const storiesOnly = { "instagram-story": BACKS["instagram-story"] };
    const code = storyButtonCode(storiesOnly, "instagram-story");
    expect(code).not.toContain("#fb=");
    expect(code).not.toContain("#igp=");
    // a profile reads as "open a story", as a button saved before 2026-12-02 does
    expect(pressed(code, "www.instagram.com", "/nasa/")).toBe(answer("instagram-story", "not_story", storiesOnly));
    expect(pressed(code, "www.facebook.com")).toBe(answer("instagram-story", "not_story", storiesOnly));
    expect(() => storyButtonCode(storiesOnly, "facebook-story")).toThrow();

    const profileOnly = { "instagram-profile": BACKS["instagram-profile"] };
    const profileCode = storyButtonCode(profileOnly, "instagram-profile");
    expect(profileCode).not.toContain("#ig=");
    expect(pressed(profileCode, "www.instagram.com", "/stories/natgeo/")).toBe(answer("instagram-profile", "not_profile", profileOnly));
    expect(pressed(profileCode, "www.instagram.com", "/nasa/")).toBe(answer("instagram-profile", "signed_out", profileOnly));
  });

  test("isButtonTool", () => {
    expect(BUTTON_TOOLS.every(isButtonTool)).toBe(true);
    expect(isButtonTool("instagram-photo")).toBe(false);
    expect(isButtonTool("instagram")).toBe(false);
  });
});

describe("readHandOver", () => {
  const igStory = { t: "video", u: `${IG_CDN}/o1/v/large.mp4?oh=sig`, p: `${IG_CDN}/v/frame_n.jpg?oh=sig`, id: "3489000000000000001" };
  const fbStory = { t: "video", u: `${FB_CDN}/o1/v/t2/f2/m366/AQMhd.mp4?oh=sig`, p: `${FB_CDN}/v/t15.5256-10/t_n.jpg?oh=sig`, id: card("1829948501285239") };
  const picture = "https://scontent.cdninstagram.com/v/t51.2885-19/29090066_159271188110124_1152068159029641216_n.jpg?_nc_cat=1&oh=00_sig&oe=6B169FA9";
  const fragment = (tool: ButtonTool, data: unknown) => `${HAND_OVER_PREFIX[tool]}${encodeURIComponent(JSON.stringify(data))}`;
  const v = STORY_BUTTON_VERSION;

  test("ignores any other fragment, another tool's included", () => {
    expect(readHandOver("instagram-story", "")).toBeNull();
    expect(readHandOver("instagram-story", "#downloader")).toBeNull();
    expect(readHandOver("instagram-story", "#igx=1")).toBeNull();
    expect(readHandOver("instagram-story", fragment("facebook-story", { v, b: "1", i: [fbStory] }))).toBeNull();
    expect(readHandOver("instagram-story", fragment("instagram-profile", { v, u: "nasa", p: picture }))).toBeNull();
    expect(readHandOver("instagram-profile", fragment("instagram-story", { v, u: "natgeo", i: [igStory] }))).toBeNull();
    expect(readHandOver("facebook-story", fragment("instagram-story", { v, u: "natgeo", i: [igStory] }))).toBeNull();
  });

  test("takes the button's stories and its known errors, per tool", () => {
    expect(readHandOver("instagram-story", fragment("instagram-story", { v, u: "nat.geo_1", i: [igStory] }))).toEqual({
      status: "stories",
      network: "instagram",
      owner: "nat.geo_1",
      stories: [{ type: "video", url: igStory.u, thumb: igStory.p, id: igStory.id }],
    });
    expect(readHandOver("facebook-story", fragment("facebook-story", { v, b: "170300091126641", i: [fbStory] }))).toEqual({
      status: "stories",
      network: "facebook",
      owner: "170300091126641",
      stories: [{ type: "video", url: fbStory.u, thumb: fbStory.p, id: fbStory.id }],
    });
    expect(readHandOver("instagram-story", fragment("instagram-story", { v, e: "signed_out" }))).toEqual({ status: "error", error: "signed_out" });
    expect(readHandOver("instagram-story", fragment("instagram-story", { v, e: "not_story" }))).toEqual({ status: "error", error: "not_story" });
    expect(readHandOver("facebook-story", fragment("facebook-story", { v, e: "desktop_site" }))).toEqual({ status: "error", error: "desktop_site" });
    expect(readHandOver("facebook-story", fragment("facebook-story", { v, e: "no_media" }))).toEqual({ status: "error", error: "no_media" });
    expect(readHandOver("instagram-story", fragment("instagram-story", { v, e: "private" }))).toEqual({ status: "error", error: "private" });
    // Instagram's button never says these; Facebook's no longer says private, and no button says outdated
    expect(readHandOver("instagram-story", fragment("instagram-story", { v, e: "desktop_site" }))).toEqual({ status: "error", error: "failed", invalid: true });
    expect(readHandOver("instagram-story", fragment("instagram-story", { v, e: "not_profile" }))).toEqual({ status: "error", error: "failed", invalid: true });
    expect(readHandOver("instagram-story", fragment("instagram-story", { v, e: "something" }))).toEqual({ status: "error", error: "failed", invalid: true });
    expect(readHandOver("facebook-story", fragment("facebook-story", { v, e: "private" }))).toEqual({ status: "error", error: "failed", invalid: true });
    expect(readHandOver("instagram-story", fragment("instagram-story", { v, e: "outdated" }))).toEqual({ status: "error", error: "failed", invalid: true });
    expect(readHandOver("instagram-story", fragment("instagram-story", { v, e: "not_story_outdated" }))).toEqual({ status: "error", error: "failed", invalid: true });
  });

  test("takes a profile picture and the profile reader's errors", () => {
    expect(readHandOver("instagram-profile", fragment("instagram-profile", { v, u: "nasa", p: picture }))).toEqual({
      status: "profile",
      owner: "nasa",
      picture,
    });
    for (const error of ["signed_out", "gone", "not_profile", "failed"] as const) {
      expect(readHandOver("instagram-profile", fragment("instagram-profile", { v, e: error })), error).toEqual({ status: "error", error });
    }
    for (const error of ["not_story", "private", "outdated", "desktop_site", "nope"]) {
      expect(readHandOver("instagram-profile", fragment("instagram-profile", { v, e: error })), error).toEqual({ status: "error", error: "failed", invalid: true });
    }
  });

  test("buttons from before profile pictures still hand over their stories; their answers off a story ask for the button again", () => {
    for (const old of [1, 2]) {
      expect(readHandOver("instagram-story", fragment("instagram-story", { v: old, u: "natgeo", i: [igStory] })), `v${old}`).toMatchObject({
        status: "stories",
        owner: "natgeo",
      });
      expect(readHandOver("facebook-story", fragment("facebook-story", { v: old, b: "170300091126641", i: [fbStory] })), `v${old}`).toMatchObject({
        status: "stories",
        owner: "170300091126641",
      });
      // pressed off a story on Instagram, maybe on a profile, which they cannot read
      expect(readHandOver("instagram-story", fragment("instagram-story", { v: old, e: "not_story" })), `v${old}`).toEqual({
        status: "error",
        error: "not_story_outdated",
      });
      // Facebook has no profile pictures: its not_story stays
      expect(readHandOver("facebook-story", fragment("facebook-story", { v: old, e: "not_story" })), `v${old}`).toEqual({
        status: "error",
        error: "not_story",
      });
      for (const tool of ["instagram-story", "facebook-story"] as const) {
        expect(readHandOver(tool, fragment(tool, { v: old, e: "signed_out" })), `${tool} v${old}`).toEqual({ status: "error", error: "signed_out" });
      }
    }
    // a public-only button's private answer asks for the button again
    for (const tool of ["instagram-story", "facebook-story"] as const) {
      expect(readHandOver(tool, fragment(tool, { v: 1, e: "private" })), tool).toEqual({ status: "error", error: "outdated" });
    }
    expect(readHandOver("instagram-story", fragment("instagram-story", { v: 2, e: "private" }))).toEqual({ status: "error", error: "private" });
  });

  test("refuses anything it cannot trust whole", () => {
    const failed: HandOver = { status: "error", error: "failed", invalid: true };
    const instagram: unknown[] = [
      { v: 4, u: "natgeo", i: [igStory] },
      { v: 0, u: "natgeo", i: [igStory] },
      { u: "natgeo", i: [igStory] },
      { v, u: "nat geo", i: [igStory] },
      { v, b: "123", i: [igStory] },
      { v, u: "natgeo", i: [] },
      { v, u: "natgeo", i: Array.from({ length: MAX_STORIES + 1 }, () => igStory) },
      { v, u: "natgeo", i: [{ ...igStory, t: "audio" }] },
      { v, u: "natgeo", i: [{ ...igStory, id: "12a" }] },
      { v, u: "natgeo", i: [{ ...igStory, u: "https://evil.example/large.mp4" }] },
      { v, u: "natgeo", i: [{ ...igStory, p: "javascript:alert(1)" }] },
      { v, u: "natgeo", i: [{ ...igStory, u: "http://scontent.cdninstagram.com/a.mp4" }] },
      { v, u: "natgeo", i: [igStory, "nope"] },
      [igStory],
    ];
    for (const data of instagram) expect(readHandOver("instagram-story", fragment("instagram-story", data)), JSON.stringify(data)).toEqual(failed);
    const facebook: unknown[] = [
      { v, u: "natgeo", i: [fbStory] },
      { v, b: "nba", i: [fbStory] },
      { v, b: "170300091126641", i: [{ ...fbStory, id: "3489000000000000001" }] },
      { v, b: "170300091126641", i: [{ ...fbStory, id: btoa("S:_ISC:abc") }] },
      { v, b: "170300091126641", i: [{ ...fbStory, id: `${card("1")}/x` }] },
      { v, b: "170300091126641", i: [{ ...fbStory, u: "https://video.example/a.mp4" }] },
      { v, b: "170300091126641", i: Array.from({ length: MAX_STORIES + 1 }, () => fbStory) },
    ];
    for (const data of facebook) expect(readHandOver("facebook-story", fragment("facebook-story", data)), JSON.stringify(data)).toEqual(failed);
    const profile: unknown[] = [
      // only a button that reads profile pictures comes back here
      { v: 2, u: "nasa", p: picture },
      { v: 1, e: "signed_out" },
      { u: "nasa", p: picture },
      { v, u: "na sa", p: picture },
      { v, u: "a".repeat(31), p: picture },
      { v, u: 7, p: picture },
      { v, u: "nasa" },
      { v, u: "nasa", p: "https://evil.example/a.jpg" },
      { v, u: "nasa", p: "http://scontent.cdninstagram.com/a.jpg" },
      { v, u: "nasa", p: "javascript:alert(1)" },
      { v, u: "nasa", i: [igStory] },
      [picture],
    ];
    for (const data of profile) expect(readHandOver("instagram-profile", fragment("instagram-profile", data)), JSON.stringify(data)).toEqual(failed);
    expect(readHandOver("instagram-story", `${HAND_OVER_PREFIX["instagram-story"]}%7Bnot-json`)).toEqual(failed);
    expect(readHandOver("facebook-story", `${HAND_OVER_PREFIX["facebook-story"]}%E0%A4%A`)).toEqual(failed);
    expect(readHandOver("instagram-profile", `${HAND_OVER_PREFIX["instagram-profile"]}%7Bnot-json`)).toEqual(failed);
  });
});

describe("isMetaCdnUrl", () => {
  test("only https links on Meta's file servers", () => {
    expect(isMetaCdnUrl("https://scontent-mad1-1.cdninstagram.com/v/a.jpg")).toBe(true);
    expect(isMetaCdnUrl("https://scontent.cdninstagram.com/v/t51.2885-19/a_n.jpg?oh=1")).toBe(true);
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

  test("a profile picture is a single photo under the CDN's name, or the username's", () => {
    const picture = "https://scontent.cdninstagram.com/v/t51.2885-19/29090066_1591_n.jpg?_nc_cat=1&oh=00_sig";
    expect(handOverResult({ status: "profile", owner: "nasa", picture })).toEqual({
      status: "single",
      file: { url: `${picture}&dl=1`, filename: "29090066_1591_n.jpg", type: "photo" },
    });
    const nameless = "https://scontent.cdninstagram.com/v/";
    expect(handOverResult({ status: "profile", owner: "nasa", picture: nameless })).toMatchObject({ file: { filename: "nasa.jpg" } });
  });

  test("where the content lives on its network", () => {
    const one = { status: "stories" as const, network: "instagram" as const, owner: "natgeo", stories: [{ type: "photo" as const, url: "x", id: "7" }] };
    expect(handOverPageUrl(one)).toBe("https://www.instagram.com/stories/natgeo/7/");
    expect(handOverPageUrl({ ...one, stories: [...one.stories, ...one.stories] })).toBe("https://www.instagram.com/stories/natgeo/");
    const fb = { status: "stories" as const, network: "facebook" as const, owner: "170300091126641", stories: [{ type: "photo" as const, url: "x", id: card("1008594962303056") }] };
    expect(handOverPageUrl(fb)).toBe(`https://www.facebook.com/stories/170300091126641/${card("1008594962303056")}/`);
    expect(handOverPageUrl({ ...fb, stories: [...fb.stories, ...fb.stories] })).toBe("https://www.facebook.com/stories/170300091126641/");
    expect(handOverPageUrl({ status: "profile", owner: "nat.geo_1", picture: "x" })).toBe("https://www.instagram.com/nat.geo_1/");
  });
});
