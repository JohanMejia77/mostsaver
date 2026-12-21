import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NETWORKS } from "../../../src/lib/tools/registry";
import { errorCodeFor, failureClass } from "./errors";
import { FACEBOOK_MEDIA_UA, FACEBOOK_STORY_STDERR, expandFacebookUrl, needsFacebookRedirect, normalizeFacebookUrl } from "./facebook";
import { type YtdlpFormat, metaDuration, pickFacebookFormat, pickInstagramFormat, pickThumbnail } from "./formats";
import { FACEBOOK_HOSTS, isFacebookCdnUrl, isFacebookUrl, networkOf } from "./hosts";
import { MUX_FFMPEG_ARGS, createByteBudget, muxFileArgs, muxStreams } from "./mux";
import { relayFile, relayVideo } from "./relay";
import { FACEBOOK_EXTRACTORS, runYtdlp } from "./ytdlp";

const FB_CDN = "https://video.feyp1-1.fna.fbcdn.net/o1/v/t2/f2/";
const FB_IMG = "https://scontent.feyp1-1.fna.fbcdn.net/v/t15.5256-10/thumb.jpg";

function efgUrl(path: string, tag: string, bitrate?: number): string {
  const efg = Buffer.from(JSON.stringify({ vencode_tag: tag })).toString("base64");
  const extra = bitrate !== undefined ? `&bitrate=${bitrate}` : "";
  return `${FB_CDN}${path}?efg=${encodeURIComponent(efg)}${extra}`;
}

function fakeFetch(answer: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; headers: Headers }[] = [];
  const doFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, headers: new Headers(init?.headers) });
    return answer(url, init);
  }) as typeof fetch;
  return { doFetch, calls };
}

const bytesOf = async (stream: ReadableStream<Uint8Array>) => new Uint8Array(await new Response(stream).arrayBuffer());

describe("isFacebookUrl y isFacebookCdnUrl", () => {
  test("acepta solo Facebook por https y coincide con el registro de la web", () => {
    const facebook = NETWORKS.find((n) => n.id === "facebook");
    expect([...FACEBOOK_HOSTS].sort()).toEqual([...(facebook?.hosts ?? [])].sort());

    for (const url of [
      "https://www.facebook.com/share/r/1FCEBSJXpu/?mibextid=wwXIfr",
      "https://facebook.com/reel/1460786532926224/",
      "https://m.facebook.com/watch/?v=1460786532926224",
      "https://web.facebook.com/NASA/videos/916920438162629/",
      "https://fb.watch/abc123/",
    ]) {
      expect(isFacebookUrl(url), url).toBe(true);
      expect(networkOf(url), url).toBe("facebook");
    }

    for (const url of [
      "http://www.facebook.com/reel/1",
      "https://facebook.com.evil.com/reel/1",
      "https://user@www.facebook.com/reel/1",
      "https://www.facebook.com:8443/reel/1",
      "https://instagram.com/reel/1/",
      "https://x.com/u/status/1",
      "",
    ]) {
      expect(isFacebookUrl(url), url).toBe(false);
    }
    expect(networkOf("https://www.tiktok.com/@u/video/1")).toBe("tiktok");
    expect(networkOf("https://instagram.com/reel/1/")).toBe("instagram");
    expect(networkOf("https://x.com/u/status/1")).toBeNull();
  });

  test("solo subdominios de fbcdn.net por https", () => {
    expect(isFacebookCdnUrl(`${FB_CDN}video.mp4`)).toBe(true);
    expect(isFacebookCdnUrl(FB_IMG)).toBe(true);
    for (const url of [
      "http://video.fna.fbcdn.net/v.mp4",
      "https://fbcdn.net/v.mp4",
      "https://evilfbcdn.net/v.mp4",
      "https://video.fbcdn.net.evil.com/v.mp4",
      "https://user@video.fna.fbcdn.net/v.mp4",
      "https://video.fna.fbcdn.net:8443/v.mp4",
      "https://p16.tiktokcdn.com/v.mp4",
      "https://169.254.169.254/latest",
    ]) {
      expect(isFacebookCdnUrl(url), url).toBe(false);
    }
  });
});

describe("expandFacebookUrl", () => {
  test("detecta qué enlaces requieren redirección y normaliza /reels/<id>", () => {
    expect(needsFacebookRedirect("https://www.facebook.com/share/r/1FCEBSJXpu/")).toBe(true);
    expect(needsFacebookRedirect("https://www.facebook.com/share/v/abc/")).toBe(true);
    expect(needsFacebookRedirect("https://fb.watch/xyz/")).toBe(true);
    expect(needsFacebookRedirect("https://www.facebook.com/reel/1460786532926224/")).toBe(false);
    expect(needsFacebookRedirect("https://www.facebook.com/NASA/videos/916920438162629/")).toBe(false);
    expect(normalizeFacebookUrl("https://www.facebook.com/reels/1460786532926224/?a=1")).toBe(
      "https://www.facebook.com/reel/1460786532926224/?a=1",
    );
  });

  test("expande /share/r/ y fb.watch siguiendo Location y Link dentro de Facebook", async () => {
    const share = fakeFetch(() =>
      new Response(null, {
        status: 302,
        headers: { location: "https://www.facebook.com/reel/1460786532926224/?mibextid=wwXIfr" },
      }),
    );
    expect(
      await expandFacebookUrl("https://www.facebook.com/share/r/1FCEBSJXpu/?mibextid=wwXIfr", {
        timeoutMs: 2000,
        fetch: share.doFetch,
      }),
    ).toEqual({
      ok: true,
      url: "https://www.facebook.com/reel/1460786532926224/?mibextid=wwXIfr",
    });
    expect(share.calls).toHaveLength(1);

    const viaLink = fakeFetch(() =>
      new Response("<html></html>", {
        status: 200,
        headers: { link: '<https://www.facebook.com/reels/1460786532926224/>; rel="canonical"' },
      }),
    );
    expect(
      await expandFacebookUrl("https://fb.watch/abc/", { timeoutMs: 2000, fetch: viaLink.doFetch }),
    ).toEqual({
      ok: true,
      url: "https://www.facebook.com/reel/1460786532926224/",
    });
  });

  test("enlaces directos no hacen peticiones de red", async () => {
    const { doFetch, calls } = fakeFetch(() => new Response("never"));
    expect(
      await expandFacebookUrl("https://www.facebook.com/reels/1460786532926224/", {
        timeoutMs: 2000,
        fetch: doFetch,
      }),
    ).toEqual({ ok: true, url: "https://www.facebook.com/reel/1460786532926224/" });
    expect(calls).toHaveLength(0);
  });

  test("bloquea redirecciones fuera de Facebook (SSRF), muros de login y enlaces borrados", async () => {
    const ssrf = fakeFetch(() =>
      new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data" } }),
    );
    const blocked = await expandFacebookUrl("https://www.facebook.com/share/r/evil/", {
      timeoutMs: 2000,
      fetch: ssrf.doFetch,
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(errorCodeFor(blocked.stderr)).toBe("error.api.link.unsupported");
    expect(ssrf.calls).toHaveLength(1);

    const login = fakeFetch(() =>
      new Response(null, { status: 302, headers: { location: "https://www.facebook.com/login/?next=..." } }),
    );
    const loginRes = await expandFacebookUrl("https://www.facebook.com/share/r/priv/", {
      timeoutMs: 2000,
      fetch: login.doFetch,
    });
    expect(loginRes.ok).toBe(false);
    if (!loginRes.ok) expect(errorCodeFor(loginRes.stderr)).toBe("error.api.content.video.unavailable");

    const gone = fakeFetch(() => new Response("<html>unavailable</html>", { status: 200 }));
    const goneRes = await expandFacebookUrl("https://www.facebook.com/share/r/missing/", {
      timeoutMs: 2000,
      fetch: gone.doFetch,
    });
    expect(goneRes.ok).toBe(false);
    if (!goneRes.ok) expect(errorCodeFor(goneRes.stderr)).toBe("error.api.content.video.unavailable");

    const busy = fakeFetch(() => new Response("rate limit", { status: 503 }));
    const busyRes = await expandFacebookUrl("https://fb.watch/busy/", {
      timeoutMs: 2000,
      fetch: busy.doFetch,
    });
    expect(busyRes.ok).toBe(false);
    if (!busyRes.ok) expect(failureClass(busyRes.stderr)).toBe("error.api.fetch.fail (HTTP 503)");
  });

  test("detecta historias de Facebook desde /share/ (redirección directa, login.php?next= o Link) y directas", async () => {
    const storyUrl = "https://www.facebook.com/stories/122102758395574045/UzpfSVNDOjE0ODk2NjcwODkzMjU3NTU=/?view_single=1";

    const directShare = fakeFetch(() => new Response(null, { status: 302, headers: { location: storyUrl } }));
    const r1 = await expandFacebookUrl("https://www.facebook.com/share/1LzVayN3Yn/?mibextid=wwXIfr", {
      timeoutMs: 2000,
      fetch: directShare.doFetch,
    });
    expect(r1).toEqual({ ok: false, stderr: FACEBOOK_STORY_STDERR });
    if (!r1.ok) expect(errorCodeFor(r1.stderr)).toBe("error.api.content.story.login_required");

    const loginStory = fakeFetch(() =>
      new Response(null, {
        status: 302,
        headers: { location: `https://www.facebook.com/login.php?next=${encodeURIComponent(storyUrl)}` },
      }),
    );
    const r2 = await expandFacebookUrl("https://www.facebook.com/share/1LzVayN3Yn/", {
      timeoutMs: 2000,
      fetch: loginStory.doFetch,
    });
    expect(r2).toEqual({ ok: false, stderr: FACEBOOK_STORY_STDERR });

    const viaLink = fakeFetch(() =>
      new Response("<html></html>", {
        status: 200,
        headers: { link: `<${storyUrl}>; rel="canonical"` },
      }),
    );
    const r3 = await expandFacebookUrl("https://fb.watch/story/", { timeoutMs: 2000, fetch: viaLink.doFetch });
    expect(r3).toEqual({ ok: false, stderr: FACEBOOK_STORY_STDERR });

    const { doFetch, calls } = fakeFetch(() => new Response("never"));
    expect(await expandFacebookUrl(storyUrl, { timeoutMs: 2000, fetch: doFetch })).toEqual({
      ok: false,
      stderr: FACEBOOK_STORY_STDERR,
    });
    expect(calls).toHaveLength(0);
  });
});

describe("pickFacebookFormat", () => {
  const f = (over: Partial<YtdlpFormat>): YtdlpFormat => ({
    format_id: "x",
    url: `${FB_CDN}x.mp4`,
    ext: "mp4",
    protocol: "https",
    ...over,
  });

  test("elige DASH H.264 1080p + audio frente al progresivo hd 720p", () => {
    const formats: YtdlpFormat[] = [
      f({ format_id: "aud", url: `${FB_CDN}a.m4a`, ext: "m4a", vcodec: "none", acodec: "mp4a.40.5", tbr: 54 }),
      f({ format_id: "sd", url: efgUrl("sd.mp4", "xpv_progressive.FACEBOOK..C3.360.sve_sd", 300_000) }),
      f({
        format_id: "hd",
        url: efgUrl("hd.mp4", "xpv_progressive.FACEBOOK..C3.720.dash_h264-basic-gen2_720p", 967_829),
      }),
      f({ format_id: "av1_1080", url: `${FB_CDN}av1.mp4`, width: 1080, height: 1920, vcodec: "av01.0.08M.08", acodec: "none", tbr: 1500 }),
      f({ format_id: "avc_1080", url: `${FB_CDN}1080.mp4`, width: 1080, height: 1920, vcodec: "avc1.640028", acodec: "none", tbr: 1200 }),
    ];
    const picked = pickFacebookFormat(formats);
    expect(picked?.kind).toBe("mux");
    if (picked?.kind !== "mux") return;
    expect(picked.video.format_id).toBe("avc_1080");
    expect(picked.audio.format_id).toBe("aud");
  });

  test("si la mayor resolución en Facebook solo existe en AV1/VP9, la marca para transcodificar a H.264 sin perder calidad", () => {
    // 1080p AV1 DASH vs 720p H.264 progressive hd -> transcodes 1080p AV1 + audio; without transcode falls back to hd H.264.
    const av1DashFormats = [
      f({ format_id: "aud", url: `${FB_CDN}a.m4a`, ext: "m4a", vcodec: "none", acodec: "mp4a.40.5", tbr: 54 }),
      f({ format_id: "sd", url: efgUrl("sd.mp4", "xpv_progressive.FACEBOOK..C3.360.sve_sd", 300_000) }),
      f({
        format_id: "hd",
        url: efgUrl("hd.mp4", "xpv_progressive.FACEBOOK..C3.720.dash_h264-basic-gen2_720p", 967_829),
      }),
      f({ format_id: "v1080", url: `${FB_CDN}1080.mp4`, width: 1080, height: 1920, vcodec: "av01.0.08M.08", acodec: "none", tbr: 882 }),
    ];
    const transcodedDash = pickFacebookFormat(av1DashFormats);
    expect(transcodedDash?.kind).toBe("transcode");
    if (transcodedDash?.kind === "transcode") {
      expect(transcodedDash.video.format_id).toBe("v1080");
      expect(transcodedDash.audio?.format_id).toBe("aud");
    }
    const fallbackDash = pickFacebookFormat(av1DashFormats, { allowTranscode: false });
    expect(fallbackDash?.kind).toBe("progressive");
    if (fallbackDash?.kind === "progressive") expect(fallbackDash.video.format_id).toBe("hd");

    // Equal resolution (640): H.264 sd (sve_sd) beats unknown/VP9 hd (compressed_source) and VP9 DASH -> no transcode.
    const vp9VsSdH264 = pickFacebookFormat([
      f({ format_id: "aud", ext: "m4a", vcodec: "none", acodec: "mp4a.40.5", tbr: 6 }),
      f({ format_id: "sd", url: efgUrl("sd.mp4", "xpv_progressive.FACEBOOK..C3.640.sve_sd", 285_000) }),
      f({ format_id: "hd", url: efgUrl("hd.mp4", "xpv_progressive.FACEBOOK..C3.640.compressed_source", 285_000) }),
      f({ format_id: "vp9_360", width: 640, height: 360, vcodec: "vp09.00.21.08", acodec: "none", tbr: 43 }),
    ]);
    expect(vp9VsSdH264?.kind).toBe("progressive");
    if (vp9VsSdH264?.kind === "progressive") expect(vp9VsSdH264.video.format_id).toBe("sd");

    // AV1 progressive hd 720p (av1_compressed_source) vs H.264 sd 360p -> transcodes 720p progressive; without transcode picks sd.
    const av1ProgFormats = [
      f({ format_id: "sd", url: efgUrl("sd.mp4", "xpv_progressive.FACEBOOK..C3.360.sve_sd") }),
      f({ format_id: "hd", url: efgUrl("hd.mp4", "xpv_progressive.FACEBOOK..C3.720.av1_compressed_source") }),
    ];
    const transcodedProg = pickFacebookFormat(av1ProgFormats);
    expect(transcodedProg?.kind).toBe("transcode");
    if (transcodedProg?.kind === "transcode") {
      expect(transcodedProg.video.format_id).toBe("hd");
      expect(transcodedProg.audio).toBeUndefined();
    }
    const fallbackProg = pickFacebookFormat(av1ProgFormats, { allowTranscode: false });
    expect(fallbackProg?.kind).toBe("progressive");
    if (fallbackProg?.kind === "progressive") expect(fallbackProg.video.format_id).toBe("sd");
  });

  test("en DASH sin progresivo elige la mayor resolución (transcode si es AV1); con allowTranscode=false prefiere H.264", () => {
    const mixedDash = [
      f({ format_id: "aud", ext: "m4a", vcodec: "none", acodec: "mp4a.40.5", tbr: 64 }),
      f({ format_id: "av1_1080", width: 1920, height: 1080, vcodec: "av01.0.08M.08", acodec: "none", tbr: 2000 }),
      f({ format_id: "avc_720", width: 1280, height: 720, vcodec: "avc1.64001f", acodec: "none", tbr: 1500 }),
    ];
    const bestRes = pickFacebookFormat(mixedDash);
    expect(bestRes?.kind).toBe("transcode");
    if (bestRes?.kind === "transcode") expect(bestRes.video.format_id).toBe("av1_1080");

    const h264Fallback = pickFacebookFormat(mixedDash, { allowTranscode: false });
    expect(h264Fallback?.kind).toBe("mux");
    if (h264Fallback?.kind === "mux") expect(h264Fallback.video.format_id).toBe("avc_720");

    const av1Only = pickFacebookFormat(
      [
        f({ format_id: "aud", ext: "m4a", vcodec: "none", acodec: "mp4a.40.5", tbr: 64 }),
        f({ format_id: "av1_720", width: 1280, height: 720, vcodec: "av01.0.05M.08", acodec: "none", tbr: 900 }),
        f({ format_id: "av1_1080", width: 1920, height: 1080, vcodec: "av01.0.08M.08", acodec: "none", tbr: 1800 }),
      ],
      { allowTranscode: false },
    );
    expect(av1Only?.kind).toBe("mux");
    if (av1Only?.kind === "mux") expect(av1Only.video.format_id).toBe("av1_1080");
  });

  test("si el progresivo H.264 iguala la resolución de DASH H.264 con buena tasa de bits, evita remuxar", () => {
    const picked = pickFacebookFormat([
      f({ format_id: "aud", ext: "m4a", vcodec: "none", acodec: "mp4a.40.5", tbr: 64 }),
      f({ format_id: "hd", url: efgUrl("hd.mp4", "xpv_progressive.FACEBOOK..C3.1280.dash_h264-basic-gen2_720p", 1_500_000) }),
      f({ format_id: "avc_720", width: 1280, height: 720, vcodec: "avc1.64001f", acodec: "none", tbr: 1500 }),
    ]);
    expect(picked?.kind).toBe("progressive");
    if (picked?.kind === "progressive") expect(picked.video.format_id).toBe("hd");
  });

  test("sin etiquetas de códec en progresivo (solo sd y hd), elige hd progresivo", () => {
    const picked = pickFacebookFormat([
      f({ format_id: "sd", url: `${FB_CDN}sd.mp4` }),
      f({ format_id: "hd", url: `${FB_CDN}hd.mp4` }),
    ]);
    expect(picked?.kind).toBe("progressive");
    if (picked?.kind === "progressive") expect(picked.video.format_id).toBe("hd");
  });

  test("video mudo (DASH sin audio): H.264 → video_only, AV1 de mayor resolución → transcode; audio fuera de fbcdn usa progresivo", () => {
    const silentH264 = pickFacebookFormat([
      f({ format_id: "hd", url: efgUrl("hd.mp4", "xpv_progressive.FACEBOOK..C3.720.dash_h264-basic-gen2_720p") }),
      f({ format_id: "v1080", width: 1080, height: 1920, vcodec: "avc1.640028", acodec: "none", tbr: 900 }),
    ]);
    expect(silentH264?.kind).toBe("video_only");

    const silentAv1Formats = [
      f({ format_id: "hd", url: efgUrl("hd.mp4", "xpv_progressive.FACEBOOK..C3.720.dash_h264-basic-gen2_720p") }),
      f({ format_id: "v1080", width: 1080, height: 1920, vcodec: "av01.0.08M.08", acodec: "none", tbr: 900 }),
    ];
    expect(pickFacebookFormat(silentAv1Formats)).toMatchObject({ kind: "transcode", video: { format_id: "v1080" } });
    expect(pickFacebookFormat(silentAv1Formats, { allowTranscode: false })?.kind).toBe("progressive");

    const offCdnAudio = pickFacebookFormat([
      f({ format_id: "aud", url: "https://evil.example/a.m4a", vcodec: "none", acodec: "mp4a.40.5" }),
      f({ format_id: "hd", url: efgUrl("hd.mp4", "xpv_progressive.FACEBOOK..C3.720.dash_h264-basic-gen2_720p") }),
      f({ format_id: "v1080", width: 1080, height: 1920, vcodec: "avc1.640028", acodec: "none", tbr: 900 }),
    ]);
    expect(offCdnAudio?.kind).toBe("progressive");
  });

  test("ignora HLS y URLs fuera de fbcdn.net", () => {
    expect(
      pickFacebookFormat([
        f({ format_id: "hls", url: `${FB_CDN}manifest.m3u8`, protocol: "m3u8_native", vcodec: "h264", acodec: "aac" }),
        f({ format_id: "evil", url: "https://evil.example/video.mp4", vcodec: "h264", acodec: "aac" }),
      ]),
    ).toBeNull();
  });

  test("pickThumbnail con facebook acepta solo *.fbcdn.net", () => {
    expect(pickThumbnail([{ url: FB_IMG }], "facebook")).toEqual({ url: FB_IMG, ext: "jpg" });
    expect(pickThumbnail([{ url: "https://p16.tiktokcdn.com/a.jpg" }], "facebook")).toBeNull();
  });

  test("pickInstagramFormat: 720p H.264 directo (dash_baseline) y 1080p VP9 → transcode con audio AAC", () => {
    const IG_CDN = "https://scontent-iad3-1.cdninstagram.com/o1/v/t2/f2/";
    const igEfg = (path: string, tag: string) =>
      `${IG_CDN}${path}?efg=${encodeURIComponent(Buffer.from(JSON.stringify({ vencode_tag: tag })).toString("base64"))}`;

    // 720p progressive H.264 (dash_baseline_1_v1) beats equal-res 720p VP9 DASH -> no wasted transcode.
    const direct720 = pickInstagramFormat([
      { format_id: "aud", url: `${IG_CDN}a.m4a`, ext: "m4a", vcodec: "none", acodec: "mp4a.40.5", tbr: 64 },
      { format_id: "1", url: igEfg("p720.mp4", "xpv_progressive.INSTAGRAM.CLIPS.C3.720.dash_baseline_1_v1"), ext: "mp4", width: 720, height: 1280 },
      { format_id: "vp9_720", url: `${IG_CDN}vp9.mp4`, ext: "mp4", width: 720, height: 1280, vcodec: "vp09.00.31.08", acodec: "none", tbr: 900 },
    ]);
    expect(direct720?.kind).toBe("progressive");
    if (direct720?.kind === "progressive") expect(direct720.video.format_id).toBe("1");

    // 1080p VP9 DASH beats 720p progressive -> transcode; with allowTranscode: false falls back to 720p progressive.
    const reel1080: YtdlpFormat[] = [
      { format_id: "aud", url: `${IG_CDN}a.m4a`, ext: "m4a", vcodec: "none", acodec: "mp4a.40.5", tbr: 68 },
      { format_id: "1", url: igEfg("p720.mp4", "xpv_progressive.INSTAGRAM.CLIPS.C3.720.dash_baseline_1_v1"), ext: "mp4", width: 720, height: 1280 },
      { format_id: "vp9_1080", url: `${IG_CDN}1080.mp4`, ext: "mp4", width: 1080, height: 1920, vcodec: "vp09.00.41.08", acodec: "none", tbr: 4220 },
    ];
    const picked = pickInstagramFormat(reel1080);
    expect(picked?.kind).toBe("transcode");
    if (picked?.kind === "transcode") {
      expect(picked.video.format_id).toBe("vp9_1080");
      expect(picked.audio?.format_id).toBe("aud");
    }
    expect(pickInstagramFormat(reel1080, { allowTranscode: false })?.kind).toBe("progressive");

    expect(pickThumbnail([{ url: `${IG_CDN}cover.jpg` }], "instagram")).toEqual({ url: `${IG_CDN}cover.jpg`, ext: "jpg" });
    expect(pickThumbnail([{ url: FB_IMG }], "instagram")).toEqual({ url: FB_IMG, ext: "jpg" });
    expect(pickThumbnail([{ url: "https://p16.tiktokcdn.com/a.jpg" }], "instagram")).toBeNull();

    // metaDuration reads duration_s from Instagram efg query param when yt-dlp omits top-level duration.
    const efgWithDur = encodeURIComponent(
      Buffer.from(JSON.stringify({ vencode_tag: "ig-xpvds.clips.igwww-C3.dash_r2evevp9", duration_s: 179 })).toString("base64"),
    );
    expect(metaDuration([{ format_id: "vp9", url: `${IG_CDN}1080.mp4?efg=${efgWithDur}` }])).toBe(179);
    expect(metaDuration([{ format_id: "plain", url: `${IG_CDN}1080.mp4` }])).toBeUndefined();
  });
});

describe("errores y runYtdlp para Facebook", () => {
  const dir = mkdtempSync(join(tmpdir(), "fb-ytdlp-test-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const script = (name: string, body: string) => {
    const path = join(dir, name);
    writeFileSync(path, `#!/bin/sh\n${body}\n`);
    chmodSync(path, 0o755);
    return path;
  };

  test("mapea errores de Facebook y razones de mux", () => {
    expect(errorCodeFor("ERROR: [facebook] 999: Cannot parse data; please report")).toBe("error.api.fetch.empty");
    expect(errorCodeFor("ERROR: [facebook] 1: This video is only available for registered users")).toBe(
      "error.api.content.video.unavailable",
    );
    expect(failureClass("mux: ffmpeg failed")).toBe("mux: ffmpeg failed");
    expect(failureClass("mux: https://video.fna.fbcdn.net/x")).toBe("error.api.fetch.fail");
  });

  test("runYtdlp usa solo facebook,facebook:reel, expande /share/r/ y lee thumbnail y entries", async () => {
    const argsFile = join(dir, "fb-args.txt");
    const bin = script(
      "fb-ok.sh",
      `printf '%s' "$*" > "${argsFile}"\nprintf '%s' '{"entries":[{"id":"1460786532926224","thumbnail":"${FB_IMG}","formats":[{"format_id":"hd","url":"${FB_CDN}hd.mp4"}]}]}'`,
    );
    const { doFetch } = fakeFetch(() =>
      new Response(null, { status: 302, headers: { location: "https://www.facebook.com/reel/1460786532926224/" } }),
    );
    const result = await runYtdlp("https://www.facebook.com/share/r/1FCEBSJXpu/", {
      bin,
      timeoutMs: 5000,
      pluginDir: "/app/plugins",
      fetch: doFetch,
    });
    expect(result).toEqual({
      ok: true,
      info: {
        id: "1460786532926224",
        formats: [{ format_id: "hd", url: `${FB_CDN}hd.mp4` }],
        thumbnails: [{ id: "thumbnail", url: FB_IMG }],
      },
    });
    const passed = readFileSync(argsFile, "utf8");
    expect(passed).toContain(`--use-extractors ${FACEBOOK_EXTRACTORS}`);
    expect(passed).not.toContain("--plugin-dirs");
    expect(passed).not.toContain("generic");
    expect(passed).not.toContain("impersonate");
    expect(passed).toMatch(/-- https:\/\/www\.facebook\.com\/reel\/1460786532926224\/$/);
  });

  test("runYtdlp detecta un enlace /share/ que redirige a /stories/ sin ejecutar yt-dlp", async () => {
    const marker = join(dir, "should-not-run");
    const bin = script("fb-story-never.sh", `echo ran > "${marker}"; exit 9`);
    const { doFetch } = fakeFetch(() =>
      new Response(null, {
        status: 302,
        headers: {
          location: "https://www.facebook.com/stories/122102758395574045/UzpfSVNDOjE0ODk2NjcwODkzMjU3NTU=/?view_single=1",
        },
      }),
    );
    const result = await runYtdlp("https://www.facebook.com/share/1LzVayN3Yn/?mibextid=wwXIfr", {
      bin,
      timeoutMs: 5000,
      pluginDir: "/app/plugins",
      fetch: doFetch,
    });
    expect(result).toEqual({ ok: false, stderr: FACEBOOK_STORY_STDERR });
    expect(() => readFileSync(marker)).toThrow();
  });
});

describe("relevos de Facebook CDN", () => {
  test("relayFile y relayVideo con cdn facebook envían facebookexternalhit y rechazan otros hosts", async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
    const photoFetch = fakeFetch(() => new Response(jpeg, { headers: { "content-type": "image/jpeg", "content-length": "8" } }));
    const photoDl = relayFile(FB_IMG, { kind: "photo", cdn: "facebook", maxBytes: 1024, maxMs: 2000, fetch: photoFetch.doFetch });
    expect(await bytesOf(photoDl.stdout)).toEqual(jpeg);
    expect(await photoDl.exited).toBe(0);
    expect(photoFetch.calls[0]?.headers.get("user-agent")).toBe(FACEBOOK_MEDIA_UA);

    const mp4 = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]);
    const vidFetch = fakeFetch(() => new Response(mp4, { headers: { "content-type": "video/mp4", "content-length": "12" } }));
    const vidDl = relayVideo({
      urls: [`${FB_CDN}hd.mp4`],
      cdn: "facebook",
      cookie: "secret=1",
      maxBytes: 1024,
      maxMs: 2000,
      fetch: vidFetch.doFetch,
    });
    expect(await bytesOf(vidDl.stdout)).toEqual(mp4);
    expect(await vidDl.size).toBe(12);
    expect(await vidDl.exited).toBe(0);
    expect(vidFetch.calls[0]?.headers.get("user-agent")).toBe(FACEBOOK_MEDIA_UA);
    expect(vidFetch.calls[0]?.headers.get("cookie")).toBeNull();

    const rejected = relayVideo({
      urls: ["https://v16.tiktokcdn.com/v.mp4"],
      cdn: "facebook",
      maxBytes: 1024,
      maxMs: 2000,
      fetch: vidFetch.doFetch,
    });
    expect((await bytesOf(rejected.stdout)).byteLength).toBe(0);
    expect(await rejected.stderr).toBe("relay: off cdn");
  });
});

describe("muxStreams", () => {
  const dir = mkdtempSync(join(tmpdir(), "fb-mux-test-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const script = (name: string, body: string) => {
    const path = join(dir, name);
    writeFileSync(path, `#!/bin/sh\n${body}\n`);
    chmodSync(path, 0o755);
    return path;
  };

  const vidUrl = `${FB_CDN}video.mp4`;
  const audUrl = `${FB_CDN}audio.m4a`;

  test("rechaza pistas fuera de fbcdn.net, errores HTTP, HTML y truncamientos sin entregar archivo válido", async () => {
    const neverFfmpeg = script("never", `echo called > "${join(dir, "never-mux")}"; exit 9`);
    const okBytes = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]);

    const offCdn = muxStreams({
      videoUrl: "https://evil.example/v.mp4",
      audioUrl: audUrl,
      ffmpeg: neverFfmpeg,
      maxBytes: 1024,
      maxMs: 2000,
      fetch: fakeFetch(() => new Response(okBytes)).doFetch,
    });
    expect((await bytesOf(offCdn.stdout)).byteLength).toBe(0);
    expect(await offCdn.exited).toBe(1);
    expect(await offCdn.stderr).toBe("mux: off cdn");
    expect(() => readFileSync(join(dir, "never-mux"))).toThrow();

    const httpErr = muxStreams({
      videoUrl: vidUrl,
      audioUrl: audUrl,
      ffmpeg: neverFfmpeg,
      maxBytes: 1024,
      maxMs: 2000,
      fetch: fakeFetch((u) => (u === audUrl ? new Response("Forbidden", { status: 403 }) : new Response(okBytes))).doFetch,
    });
    expect((await bytesOf(httpErr.stdout)).byteLength).toBe(0);
    expect(await httpErr.exited).toBe(1);
    expect(await httpErr.stderr).toBe("mux: HTTP 403");

    const htmlErr = muxStreams({
      videoUrl: vidUrl,
      audioUrl: audUrl,
      ffmpeg: neverFfmpeg,
      maxBytes: 1024,
      maxMs: 2000,
      fetch: fakeFetch(() => new Response("<!doctype html>nope", { headers: { "content-type": "video/mp4" } })).doFetch,
    });
    expect((await bytesOf(htmlErr.stdout)).byteLength).toBe(0);
    expect(await htmlErr.stderr).toBe("mux: not media");

    const tooBig = muxStreams({
      videoUrl: vidUrl,
      audioUrl: audUrl,
      ffmpeg: neverFfmpeg,
      maxBytes: 100,
      maxMs: 2000,
      fetch: fakeFetch(() => new Response(okBytes, { headers: { "content-length": "60" } })).doFetch,
    });
    expect((await bytesOf(tooBig.stdout)).byteLength).toBe(0);
    expect(await tooBig.stderr).toBe("mux: too large");
  });

  test("pasa video por pipe:0 y audio por pipe:3 a ffmpeg con sus argumentos, y detecta fallo de ffmpeg o truncamiento", async () => {
    const argsPath = join(dir, "mux-args.txt");
    const fakeFfmpeg = script(
      "fake-ffmpeg",
      `printf '%s' "$*" > "${argsPath}"\nv=$(cat)\na=$(cat <&3)\nprintf 'V:%s|A:%s' "$v" "$a"`,
    );
    const { doFetch, calls } = fakeFetch((u) =>
      new Response(u === vidUrl ? "VIDDATA" : "AUDDATA", {
        headers: { "content-type": "video/mp4", "content-length": "7" },
      }),
    );
    const dl = muxStreams({
      videoUrl: vidUrl,
      audioUrl: audUrl,
      ffmpeg: fakeFfmpeg,
      maxBytes: 1024,
      maxMs: 5000,
      fetch: doFetch,
    });
    const out = new TextDecoder().decode(await bytesOf(dl.stdout));
    expect(out).toBe("V:VIDDATA|A:AUDDATA");
    expect(await dl.size).toBeUndefined();
    expect(await dl.exited).toBe(0);
    expect(await dl.stderr).toBe("");
    expect(readFileSync(argsPath, "utf8")).toBe(MUX_FFMPEG_ARGS.join(" "));
    expect(calls.every((c) => c.headers.get("user-agent") === FACEBOOK_MEDIA_UA)).toBe(true);

    const truncated = muxStreams({
      videoUrl: vidUrl,
      audioUrl: audUrl,
      ffmpeg: fakeFfmpeg,
      maxBytes: 1024,
      maxMs: 5000,
      fetch: fakeFetch((u) =>
        new Response(u === vidUrl ? "SHORT" : "AUDDATA", {
          headers: { "content-type": "video/mp4", "content-length": u === vidUrl ? "50" : "7" },
        }),
      ).doFetch,
    });
    await bytesOf(truncated.stdout);
    expect(await truncated.exited).toBe(1);
    expect(await truncated.stderr).toBe("mux: truncated");

    const broken = script("broken-ffmpeg", "cat > /dev/null; cat <&3 > /dev/null; exit 2");
    const failed = muxStreams({
      videoUrl: vidUrl,
      audioUrl: audUrl,
      ffmpeg: broken,
      maxBytes: 1024,
      maxMs: 5000,
      fetch: doFetch,
    });
    await bytesOf(failed.stdout);
    expect(await failed.exited).toBe(1);
    expect(await failed.stderr).toBe("mux: ffmpeg failed");
  });

  test.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))(
    "con ffmpeg real, une DASH video 1080p y audio AAC por tuberías en un MP4 reproducible",
    async () => {
      const vPath = join(dir, "dash-v.mp4");
      const aPath = join(dir, "dash-a.m4a");
      const outPath = join(dir, "muxed.mp4");
      expect(
        Bun.spawnSync([
          "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
          "-f", "lavfi", "-i", "color=c=blue:s=1080x1920:d=1:r=24",
          "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+frag_keyframe+empty_moov", "-f", "mp4", vPath,
        ]).exitCode,
      ).toBe(0);
      expect(
        Bun.spawnSync([
          "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
          "-f", "lavfi", "-i", "sine=frequency=440:duration=1",
          "-c:a", "aac", "-b:a", "64k", "-movflags", "+frag_keyframe+empty_moov", "-f", "mp4", aPath,
        ]).exitCode,
      ).toBe(0);
      const vBytes = readFileSync(vPath);
      const aBytes = readFileSync(aPath);
      const { doFetch } = fakeFetch((u) => {
        const body = u === vidUrl ? vBytes : aBytes;
        return new Response(body, {
          headers: { "content-type": u === vidUrl ? "video/mp4" : "audio/mp4", "content-length": String(body.byteLength) },
        });
      });
      const dl = muxStreams({
        videoUrl: vidUrl,
        audioUrl: audUrl,
        ffmpeg: "ffmpeg",
        maxBytes: 16 << 20,
        maxMs: 15_000,
        fetch: doFetch,
      });
      const muxed = await bytesOf(dl.stdout);
      expect(await dl.exited).toBe(0);
      expect(muxed.byteLength).toBeGreaterThan(1000);
      writeFileSync(outPath, muxed);
      const probe = Bun.spawnSync([
        "ffprobe", "-v", "error", "-show_entries", "stream=codec_type,width,height", "-of", "json", outPath,
      ]);
      expect(probe.exitCode).toBe(0);
      const streams = (JSON.parse(probe.stdout.toString()) as { streams: { codec_type: string; width?: number; height?: number }[] }).streams;
      expect(streams.find((s) => s.codec_type === "video")).toMatchObject({ width: 1080, height: 1920 });
      expect(streams.find((s) => s.codec_type === "audio")).toBeTruthy();

      // Buffered mode (tmpDir + budget): produces +faststart MP4 with exact size and cleans up afterwards.
      const muxTmp = mkdtempSync(join(dir, "buf-real-"));
      const budget = createByteBudget(16 << 20);
      const buffered = muxStreams({
        videoUrl: vidUrl,
        audioUrl: audUrl,
        ffmpeg: "ffmpeg",
        maxBytes: 16 << 20,
        maxMs: 15_000,
        tmpDir: muxTmp,
        maxBufferedBytes: 16 << 20,
        budget,
        fetch: doFetch,
      });
      const bufferedBytes = await bytesOf(buffered.stdout);
      expect(await buffered.exited).toBe(0);
      expect(await buffered.size).toBe(bufferedBytes.byteLength);
      expect(readdirSync(muxTmp)).toEqual([]);
      expect(budget.used()).toBe(0);
      const fastPath = join(dir, "muxed-faststart.mp4");
      writeFileSync(fastPath, bufferedBytes);
      const fastProbe = Bun.spawnSync([
        "ffprobe", "-v", "error", "-show_entries", "stream=codec_type,width,height", "-of", "json", fastPath,
      ]);
      expect(fastProbe.exitCode).toBe(0);
      const fastStreams = (JSON.parse(fastProbe.stdout.toString()) as { streams: { codec_type: string; width?: number; height?: number }[] }).streams;
      expect(fastStreams.find((s) => s.codec_type === "video")).toMatchObject({ width: 1080, height: 1920 });
      expect(fastStreams.find((s) => s.codec_type === "audio")).toBeTruthy();
    },
  );

  test("modo en memoria temporal calcula tamaño exacto, limpia el archivo y recurre a pipes si no cabe", async () => {
    const muxTmp = mkdtempSync(join(dir, "buf-fake-"));
    const argsFile = join(dir, "mux-file-args.txt");
    // Writes its muxed payload to the last argument (outputPath) when `-y` is passed, else stdout.
    const hybridFfmpeg = script(
      "hybrid-ffmpeg",
      `printf '%s' "$*" > "${argsFile}"\nv=$(cat)\na=$(cat <&3)\nfor last; do :; done\nif [ "$last" = "pipe:1" ]; then printf 'PIPE:%s|%s' "$v" "$a"; else printf 'FILE:%s|%s' "$v" "$a" > "$last"; fi`,
    );
    const { doFetch } = fakeFetch((u) =>
      new Response(u === vidUrl ? "VIDDATA" : "AUDDATA", {
        headers: { "content-type": "video/mp4", "content-length": "7" },
      }),
    );

    // 1. Fits within cap + budget -> muxes to tmpDir, reports exact size, cleans up tmp file and budget.
    const budget = createByteBudget(1024 * 1024);
    const ok = muxStreams({
      videoUrl: vidUrl,
      audioUrl: audUrl,
      ffmpeg: hybridFfmpeg,
      maxBytes: 1024,
      maxMs: 5000,
      tmpDir: muxTmp,
      maxBufferedBytes: 1024,
      budget,
      fetch: doFetch,
    });
    const out = new TextDecoder().decode(await bytesOf(ok.stdout));
    expect(out).toBe("FILE:VIDDATA|AUDDATA");
    expect(await ok.size).toBe(Buffer.byteLength(out));
    expect(await ok.exited).toBe(0);
    expect(readdirSync(muxTmp)).toEqual([]);
    expect(budget.used()).toBe(0);
    const recordedArgs = readFileSync(argsFile, "utf8");
    expect(recordedArgs).toBe(muxFileArgs(recordedArgs.split(" ").at(-1)!).join(" "));

    // 2. Exceeds maxBufferedBytes -> falls back cleanly to streaming pipes (size undefined).
    const overCap = muxStreams({
      videoUrl: vidUrl,
      audioUrl: audUrl,
      ffmpeg: hybridFfmpeg,
      maxBytes: 1024,
      maxMs: 5000,
      tmpDir: muxTmp,
      maxBufferedBytes: 10,
      budget,
      fetch: doFetch,
    });
    expect(new TextDecoder().decode(await bytesOf(overCap.stdout))).toBe("PIPE:VIDDATA|AUDDATA");
    expect(await overCap.size).toBeUndefined();
    expect(await overCap.exited).toBe(0);
    expect(readdirSync(muxTmp)).toEqual([]);

    // 3. Shared budget exhausted -> falls back to streaming pipes instead of failing.
    const tightBudget = createByteBudget(1024);
    const overBudget = muxStreams({
      videoUrl: vidUrl,
      audioUrl: audUrl,
      ffmpeg: hybridFfmpeg,
      maxBytes: 1024,
      maxMs: 5000,
      tmpDir: muxTmp,
      maxBufferedBytes: 1024,
      budget: tightBudget,
      fetch: doFetch,
    });
    expect(new TextDecoder().decode(await bytesOf(overBudget.stdout))).toBe("PIPE:VIDDATA|AUDDATA");
    expect(await overBudget.size).toBeUndefined();
    expect(await overBudget.exited).toBe(0);
    expect(tightBudget.used()).toBe(0);

    // 4. Visitor cancels mid-stream -> temp file deleted and budget released.
    const bigFfmpeg = script(
      "big-ffmpeg",
      `cat > /dev/null; cat <&3 > /dev/null\nfor last; do :; done\nhead -c 262144 /dev/zero > "$last"`,
    );
    const cancelled = muxStreams({
      videoUrl: vidUrl,
      audioUrl: audUrl,
      ffmpeg: bigFfmpeg,
      maxBytes: 1024,
      maxMs: 5000,
      tmpDir: muxTmp,
      maxBufferedBytes: 1024,
      budget,
      fetch: doFetch,
    });
    const reader = cancelled.stdout.getReader();
    const first = await reader.read();
    expect(first.value?.byteLength).toBeGreaterThan(0);
    expect(await cancelled.size).toBe(262144);
    await reader.cancel();
    expect(await cancelled.exited).toBe(1);
    expect(readdirSync(muxTmp)).toEqual([]);
    expect(budget.used()).toBe(0);
  });

  test("muxStreams con cdn tiktok compite espejos v16/v19, envía cookies solo a .tiktok.com y remuxa video + audio", async () => {
    const V16 = "https://v16-webapp-prime.tiktok.com/video/tos/alisg/v/media-video-hvc1/";
    const V19 = "https://v19-webapp-prime.tiktok.com/video/tos/alisg/v/media-video-hvc1/";
    const A16 = "https://v16-webapp-prime.tiktok.com/video/tos/alisg/a/media-audio-und-mp4a/";
    const A19 = "https://v19-webapp-prime.tiktok.com/video/tos/alisg/a/media-audio-und-mp4a/";
    const A_CDN = "https://v16m-default.tiktokcdn-us.com/audio.m4a";
    const fakeFfmpeg = script("tt-mux-ffmpeg", `v=$(cat)\na=$(cat <&3)\nprintf 'TT:%s+%s' "$v" "$a"`);

    const seen: { url: string; cookie: string | null; referer: string | null }[] = [];
    let slowVideoAborted = false;
    const doFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const h = new Headers(init?.headers);
      seen.push({ url, cookie: h.get("cookie"), referer: h.get("referer") });
      if (url === V16) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            slowVideoAborted = true;
            reject(new DOMException("aborted", "AbortError"));
          });
        });
      }
      if (url === V19) {
        return new Response("HEVCVIDEO", { headers: { "content-type": "video/mp4", "content-length": "9" } });
      }
      if (url === A16) return new Response("Forbidden", { status: 403 });
      if (url === A19) return new Response(null, { status: 302, headers: { location: A_CDN } });
      if (url === A_CDN) {
        return new Response("AACAUDIO", { headers: { "content-type": "audio/mp4", "content-length": "8" } });
      }
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;

    const dl = muxStreams({
      videoUrls: [V16, V19],
      audioUrls: [A16, A19],
      cdn: "tiktok",
      headers: { Referer: "https://www.tiktok.com/@u/video/1" },
      cookie: "tt_chain_token=secret==",
      ffmpeg: fakeFfmpeg,
      maxBytes: 1024,
      maxMs: 5000,
      fetch: doFetch,
    });
    expect(new TextDecoder().decode(await bytesOf(dl.stdout))).toBe("TT:HEVCVIDEO+AACAUDIO");
    expect(await dl.exited).toBe(0);
    expect(slowVideoAborted).toBe(true);
    expect(seen.find((s) => s.url === V19)?.cookie).toBe("tt_chain_token=secret==");
    expect(seen.find((s) => s.url === A19)?.cookie).toBe("tt_chain_token=secret==");
    // Redirect off .tiktok.com to tiktokcdn-us.com must NOT receive TikTok cookies.
    expect(seen.find((s) => s.url === A_CDN)?.cookie).toBeNull();
    expect(seen.find((s) => s.url === V19)?.referer).toBe("https://www.tiktok.com/@u/video/1");
  });
});
