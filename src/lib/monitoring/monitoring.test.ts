import { describe, expect, test } from "bun:test";
import { createPageReporter } from "./client";
import { parseDsn } from "./dsn";
import { type SentryEvent, toEnvelope } from "./event";
import { createReporter } from "./reporter";
import { safePath, scrubText } from "./scrub";
import { debugIdsByFile, debugImages, parseStack } from "./stack";
import { createThrottle } from "./throttle";

const DSN = "https://abc123@o1.ingest.us.sentry.io/4500000000000001";
const ID_A = "6c8a5b3e-1f2d-4c7a-9e0b-2a4d6f8e1c3b";
const ID_B = "0d1e2f3a-4b5c-4d6e-8f70-81a2b3c4d5e6";

const CHROME_STACK = [
  "TypeError: Cannot read properties of undefined (reading 'url')",
  "    at onDownload (https://mostsaver.com/_next/static/chunks/0f3a1b2c.js:1:2345)",
  "    at async Promise.all (index 0)",
  "    at https://mostsaver.com/_next/static/chunks/0f3a1b2c.js:1:999",
  "    at HTMLButtonElement.<anonymous> (https://mostsaver.com/es/descargar-historias-instagram?u=1#ig=%7B%22u%22%3A%22natgeo%22%7D:12:5)",
  "    at chrome-extension://abcdefghijklmnop/content.js:3:4",
].join("\n");

const SAFARI_STACK = [
  "onDownload@https://mostsaver.com/_next/static/chunks/0f3a1b2c.js:1:2345",
  "@https://mostsaver.com/_next/static/chunks/0f3a1b2c.js:1:999",
  "forEach@[native code]",
  "global code@https://mostsaver.com/es:1:10",
].join("\n");

const FIREFOX_STACK = [
  "onDownload@https://mostsaver.com/_next/static/chunks/0f3a1b2c.js:1:2345",
  "async*run@https://mostsaver.com/_next/static/chunks/0f3a1b2c.js:1:999",
  "@https://mostsaver.com/_next/static/chunks/4d5e.js line 2 > eval:1:5",
].join("\n");

const NODE_STACK = [
  "Error: boom",
  "    at render (/app/.next/server/chunks/ssr/src_app_page_abc._.js:1:200)",
  "    at async Promise.all (index 1)",
  "    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)",
  "    at Object.run (/app/node_modules/next/dist/compiled/next-server/app-page-turbo.runtime.prod.js:2:3000)",
].join("\n");

type Sent = { url: string; init: RequestInit; lines: string[] };

function fakeSentry(answer: () => Response = () => new Response("{}")) {
  const sent: Sent[] = [];
  const doFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    sent.push({ url: String(input), init: init ?? {}, lines: String(init?.body).trimEnd().split("\n") });
    return answer();
  }) as typeof fetch;
  const events = () => sent.map((request) => JSON.parse(request.lines[2]) as SentryEvent);
  return { sent, doFetch, events };
}

function reporterWith(sentry: ReturnType<typeof fakeSentry>, extra: { now?: () => number; serverDebugIds?: () => unknown } = {}) {
  const dsn = parseDsn(DSN);
  if (!dsn) throw new Error("DSN");
  return createReporter({ dsn, environment: "production", release: "mostsaver@20261209.1200", fetch: sentry.doFetch, ...extra });
}

const page = { host: "mostsaver.com", userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)" };

describe("parseDsn", () => {
  test("la dirección de sobres y la clave pública", () => {
    expect(parseDsn(DSN)).toEqual({
      publicKey: "abc123",
      envelopeUrl: "https://o1.ingest.us.sentry.io/api/4500000000000001/envelope/",
    });
    expect(parseDsn("https://k@sentry.example.com/base/7")?.envelopeUrl).toBe("https://sentry.example.com/base/api/7/envelope/");
  });

  test("nada si falta o no es un DSN", () => {
    for (const value of [undefined, "", "  ", "nope", "https://o1.ingest.sentry.io/1", "https://k@host/abc", "ftp://k@host/1"]) {
      expect(parseDsn(value), String(value)).toBeNull();
    }
  });
});

describe("parseStack", () => {
  test("V8: marcos de fuera hacia dentro, sin la línea del mensaje", () => {
    const frames = parseStack(CHROME_STACK);
    expect(frames).toHaveLength(5);
    expect(frames[4]).toEqual({ filename: "https://mostsaver.com/_next/static/chunks/0f3a1b2c.js", function: "onDownload", lineno: 1, colno: 2345 });
    expect(frames[3]).toEqual({ filename: "<anonymous>", function: "Promise.all" });
    expect(frames[2]).toEqual({ filename: "https://mostsaver.com/_next/static/chunks/0f3a1b2c.js", lineno: 1, colno: 999 });
    expect(frames[0].filename).toBe("chrome-extension://abcdefghijklmnop/content.js");
  });

  test("V8: el archivo de un eval", () => {
    const [frame] = parseStack("Error: x\n    at eval (eval at compile (https://mostsaver.com/_next/static/chunks/x.js:1:50), <anonymous>:1:1)");
    expect(frame).toEqual({ filename: "https://mostsaver.com/_next/static/chunks/x.js", function: "eval", lineno: 1, colno: 50 });
  });

  test("Safari y Firefox", () => {
    expect(parseStack(SAFARI_STACK)).toEqual([
      { filename: "https://mostsaver.com/es", function: "global code", lineno: 1, colno: 10 },
      { filename: "[native code]", function: "forEach" },
      { filename: "https://mostsaver.com/_next/static/chunks/0f3a1b2c.js", lineno: 1, colno: 999 },
      { filename: "https://mostsaver.com/_next/static/chunks/0f3a1b2c.js", function: "onDownload", lineno: 1, colno: 2345 },
    ]);
    const firefox = parseStack(FIREFOX_STACK);
    expect(firefox[0]).toEqual({ filename: "https://mostsaver.com/_next/static/chunks/4d5e.js" });
    expect(firefox[1]).toEqual({ filename: "https://mostsaver.com/_next/static/chunks/0f3a1b2c.js", function: "run", lineno: 1, colno: 999 });
  });

  test("Node.js, y como mucho 50 marcos, los más cercanos al error", () => {
    expect(parseStack(NODE_STACK).map((frame) => frame.filename)).toEqual([
      "/app/node_modules/next/dist/compiled/next-server/app-page-turbo.runtime.prod.js",
      "node:internal/process/task_queues",
      "<anonymous>",
      "/app/.next/server/chunks/ssr/src_app_page_abc._.js",
    ]);
    const deep = ["Error: deep", ...Array.from({ length: 80 }, (_, i) => `    at f${i} (/app/a.js:${i + 1}:1)`)].join("\n");
    const frames = parseStack(deep);
    expect(frames).toHaveLength(50);
    expect(frames[49].function).toBe("f0");
  });

  test("nada que no sea una pila", () => {
    expect(parseStack(undefined)).toEqual([]);
    expect(parseStack(42)).toEqual([]);
    expect(parseStack("just a message")).toEqual([]);
  });
});

describe("debug IDs", () => {
  test("el archivo de cada ID es el primer marco de su pila", () => {
    const ids = debugIdsByFile({
      "Error\n    at https://mostsaver.com/_next/static/chunks/0f3a1b2c.js:1:23\n    at loadChunk (https://mostsaver.com/_next/static/chunks/turbopack.js:1:5)": ID_A,
      "@https://mostsaver.com/_next/static/chunks/4d5e.js:1:9\nloadChunk@https://mostsaver.com/_next/static/chunks/turbopack.js:1:5": ID_B,
      broken: 7,
    });
    expect(ids.get("https://mostsaver.com/_next/static/chunks/0f3a1b2c.js")).toBe(ID_A);
    expect(ids.get("https://mostsaver.com/_next/static/chunks/4d5e.js")).toBe(ID_B);
    const images = debugImages(parseStack(CHROME_STACK), ids);
    expect(images).toEqual([{ type: "sourcemap", code_file: "https://mostsaver.com/_next/static/chunks/0f3a1b2c.js", debug_id: ID_A }]);
  });
});

describe("scrub", () => {
  test("corta todo lo que parece un enlace", () => {
    expect(scrubText("Failed for https://www.tiktok.com/@u/video/1?lang=es now")).toBe("Failed for [link] now");
    expect(scrubText("bad www.instagram.com/stories/natgeo/1")).toBe("bad [link]");
    expect(scrubText("got tiktok.com/@u/video/1 and scontent.cdninstagram.com/v/t51/a.mp4?oh=x")).toBe("got [link] and [link]");
    expect(scrubText("Cannot read properties of undefined (reading 'url')")).toBe("Cannot read properties of undefined (reading 'url')");
    expect(scrubText("x".repeat(500))).toHaveLength(300);
  });

  test("solo rutas con la forma del sitio", () => {
    expect(safePath("/es/descargar-video-tiktok")).toBe("/es/descargar-video-tiktok");
    expect(safePath("/zh-CN")).toBe("/zh-CN");
    expect(safePath("/")).toBe("/");
    expect(safePath("/https://www.tiktok.com/@u/video/1")).toBe("/…");
    expect(safePath("/es/@natgeo")).toBe("/…");
  });
});

describe("throttle", () => {
  test("una por tipo cada periodo, con las retenidas; y un tope por hora", () => {
    let clock = 0;
    const throttle = createThrottle({ perKeyMs: 1000, maxPerHour: 3, now: () => clock });
    expect(throttle.take("a")).toEqual({ send: true, held: 0 });
    expect(throttle.take("a")).toEqual({ send: false });
    expect(throttle.take("a")).toEqual({ send: false });
    clock = 1000;
    expect(throttle.take("a")).toEqual({ send: true, held: 2 });
    expect(throttle.take("b")).toEqual({ send: true, held: 0 });
    expect(throttle.take("c")).toEqual({ send: false });
    clock = 3_600_000;
    expect(throttle.take("c")).toEqual({ send: true, held: 1 });
  });
});

describe("reporter: errores del servidor", () => {
  test("un sobre con el error, sus causas, la pila y nada más", async () => {
    const sentry = fakeSentry();
    const reporter = reporterWith(sentry);
    const cause = Object.assign(new Error("connect ECONNREFUSED"), { stack: "Error: connect ECONNREFUSED\n    at connect (/app/.next/server/chunks/a.js:1:2)" });
    const error = Object.assign(new TypeError("could not fetch https://www.tiktok.com/@u/video/1", { cause }), { stack: NODE_STACK });
    await reporter.captureError(error, { mechanism: "onrequesterror", tags: { route: "/[lang]/[section]" } });

    expect(sentry.sent).toHaveLength(1);
    const [request] = sentry.sent;
    expect(request.url).toBe("https://o1.ingest.us.sentry.io/api/4500000000000001/envelope/");
    expect(new Headers(request.init.headers).get("x-sentry-auth")).toBe("Sentry sentry_version=7, sentry_key=abc123, sentry_client=mostsaver.monitoring/1.0.0");
    expect(request.lines).toHaveLength(3);
    expect(JSON.parse(request.lines[1])).toEqual({ type: "event" });
    const [event] = sentry.events();
    expect(JSON.parse(request.lines[0]).event_id).toBe(event.event_id);
    expect(Object.keys(event).sort()).toEqual(
      ["contexts", "environment", "event_id", "exception", "level", "platform", "release", "sdk", "tags", "timestamp"].sort(),
    );
    expect(event.platform).toBe("node");
    expect(event.tags).toEqual({ runtime: "server", route: "/[lang]/[section]" });
    const [rootCause, thrown] = event.exception?.values ?? [];
    expect(rootCause.value).toBe("connect ECONNREFUSED");
    expect(thrown.type).toBe("TypeError");
    expect(thrown.value).toBe("could not fetch [link]");
    expect(thrown.mechanism).toEqual({ type: "onrequesterror", handled: false });
    expect(thrown.stacktrace?.frames.map((frame) => frame.in_app)).toEqual([false, false, false, true]);
  });

  test("los debug IDs del servidor, y una por tipo cada 10 minutos con las retenidas", async () => {
    let clock = 1_800_000_000_000;
    const sentry = fakeSentry();
    const reporter = reporterWith(sentry, {
      now: () => clock,
      serverDebugIds: () => ({ "Error\n    at /app/.next/server/chunks/ssr/src_app_page_abc._.js:1:5": ID_A }),
    });
    const error = () => Object.assign(new Error("boom"), { stack: NODE_STACK });
    await reporter.captureError(error(), { mechanism: "onunhandledrejection" });
    await reporter.captureError(error(), { mechanism: "onunhandledrejection" });
    await reporter.captureError(error(), { mechanism: "onunhandledrejection" });
    expect(sentry.sent).toHaveLength(1);
    expect(sentry.events()[0].debug_meta).toEqual({
      images: [{ type: "sourcemap", code_file: "/app/.next/server/chunks/ssr/src_app_page_abc._.js", debug_id: ID_A }],
    });
    clock += 10 * 60_000;
    await reporter.captureError(error(), { mechanism: "onunhandledrejection" });
    expect(sentry.events()[1].extra).toEqual({ held_back: 2 });
    expect(sentry.events()[1].timestamp).toBe(clock / 1000);
  });

  test("lo que se lanza sin ser un Error", async () => {
    const sentry = fakeSentry();
    await reporterWith(sentry).captureError("a string from https://x.com/a", { mechanism: "onunhandledrejection" });
    expect(sentry.events()[0].exception?.values).toEqual([
      { type: "Error", value: "a string from [link]", mechanism: { type: "onunhandledrejection", handled: false } },
    ]);
  });

  test("mensajes con huella y nivel", async () => {
    const sentry = fakeSentry();
    await reporterWith(sentry).captureMessage("cobalt: timeout", {
      level: "warning",
      fingerprint: ["engine", "cobalt", "timeout", ""],
      tags: { engine: "cobalt", tool: "tiktok-video" },
    });
    const [event] = sentry.events();
    expect(event.message).toEqual({ formatted: "cobalt: timeout" });
    expect(event.level).toBe("warning");
    expect(event.fingerprint).toEqual(["engine", "cobalt", "timeout", ""]);
    expect(event.tags).toEqual({ runtime: "server", engine: "cobalt", tool: "tiktok-video" });
  });

  test("si Sentry pide esperar (429), espera; si falla, lo dice sin lanzar", async () => {
    let clock = 0;
    const sentry = fakeSentry(() => new Response("", { status: 429, headers: { "Retry-After": "120" } }));
    const failures: unknown[] = [];
    const dsn = parseDsn(DSN);
    if (!dsn) throw new Error("DSN");
    const reporter = createReporter({ dsn, environment: "production", fetch: sentry.doFetch, now: () => clock, onSendError: (reason) => failures.push(reason) });
    await reporter.captureMessage("a", { level: "error", fingerprint: ["a"] });
    await reporter.captureMessage("b", { level: "error", fingerprint: ["b"] });
    expect(sentry.sent).toHaveLength(1);
    clock = 120_000;
    await reporter.captureMessage("b", { level: "error", fingerprint: ["b"] });
    expect(sentry.sent).toHaveLength(2);
    expect(failures).toEqual([429, 429]);

    const offline = createReporter({
      dsn,
      environment: "production",
      fetch: (async () => {
        throw new TypeError("fetch failed");
      }) as unknown as typeof fetch,
      onSendError: (reason) => failures.push(reason),
    });
    await offline.captureMessage("c", { level: "error", fingerprint: ["c"] });
    expect(failures.at(-1)).toBe("network");
  });
});

describe("reporter: informes de las páginas", () => {
  const report = (extra: Record<string, unknown> = {}) => ({
    v: 1,
    kind: "error",
    mechanism: "onunhandledrejection",
    errors: [{ type: "TypeError", value: "Cannot read properties of undefined (reading 'url')", stack: CHROME_STACK }],
    debugIds: { "https://mostsaver.com/_next/static/chunks/0f3a1b2c.js": ID_A, "https://evil.example/x.js": ID_B },
    path: "/es/descargar-historias-instagram",
    lang: "es",
    ...extra,
  });

  test("los marcos del sitio por su dirección; lo demás solo por su tipo", async () => {
    const sentry = fakeSentry();
    await reporterWith(sentry).captureReport(report(), page);
    const [event] = sentry.events();
    expect(event.platform).toBe("javascript");
    expect(event.request).toEqual({
      url: "https://mostsaver.com/es/descargar-historias-instagram",
      headers: { "User-Agent": page.userAgent },
    });
    expect(event.tags).toEqual({ runtime: "browser", locale: "es", mechanism: "onunhandledrejection" });
    const frames = event.exception?.values[0].stacktrace?.frames ?? [];
    expect(frames.map((frame) => frame.filename)).toEqual([
      "<external>",
      "https://mostsaver.com/es/descargar-historias-instagram",
      "https://mostsaver.com/_next/static/chunks/0f3a1b2c.js",
      "<anonymous>",
      "https://mostsaver.com/_next/static/chunks/0f3a1b2c.js",
    ]);
    // What is certainly not the site's code; Sentry decides the rest after the source maps.
    expect(frames.map((frame) => frame.in_app)).toEqual([false, undefined, undefined, false, undefined]);
    expect(event.debug_meta).toEqual({
      images: [{ type: "sourcemap", code_file: "https://mostsaver.com/_next/static/chunks/0f3a1b2c.js", debug_id: ID_A }],
    });
  });

  test("nunca sale un enlace pegado, un fragmento, una consulta ni lo que leyó el botón", async () => {
    const sentry = fakeSentry();
    const link = "https://www.tiktok.com/@someone/video/7300000000000000001?lang=es";
    await reporterWith(sentry).captureReport(
      report({
        errors: [
          { type: "Error", value: `Failed to resolve ${link} for natgeo`, stack: `${CHROME_STACK}\n    at x (https://mostsaver.com/_next/static/chunks/a.js?token=SECRET#frag:1:1)` },
          { type: "Error", value: `cause: ${link}`, stack: SAFARI_STACK },
        ],
        debugIds: { "https://mostsaver.com/_next/static/chunks/0f3a1b2c.js?token=SECRET": ID_A },
        path: `/es/${link}`,
        lang: "es\"; DROP",
      }),
      page,
    );
    const body = String(sentry.sent[0].init.body);
    for (const leak of ["tiktok.com", "someone", "7300000000000000001", "#ig", "?u=", "token", "SECRET", "frag", "%7B", "chrome-extension"]) {
      expect(body, leak).not.toContain(leak);
    }
    const [event] = sentry.events();
    expect(event.request?.url).toBe("https://mostsaver.com/…");
    expect(event.tags?.locale).toBeUndefined();
  });

  test("errores que no pasan por los scripts del sitio no se envían", async () => {
    const sentry = fakeSentry();
    const reporter = reporterWith(sentry);
    const foreign = "TypeError: x\n    at chrome-extension://abc/content.js:1:2\n    at https://ads.example/tag.js:3:4";
    await reporter.captureReport(report({ errors: [{ type: "TypeError", value: "x", stack: foreign }] }), page);
    await reporter.captureReport(report({ errors: [{ type: "Error", value: "Script error." }] }), page);
    // The same scripts under another host are not the site's.
    await reporter.captureReport(report(), { host: "copy.example" });
    expect(sentry.sent).toHaveLength(0);
  });

  test("problemas en palabras fijas", async () => {
    const sentry = fakeSentry();
    const reporter = reporterWith(sentry);
    await reporter.captureReport({ v: 1, kind: "problem", problem: "story_button", tool: "instagram-story", code: "invalid", path: "/en/instagram-story-downloader", lang: "en" }, page);
    const [event] = sentry.events();
    expect(event.message).toEqual({ formatted: "MostSaver button failed: instagram-story, invalid" });
    expect(event.fingerprint).toEqual(["problem", "story_button", "instagram-story", "invalid"]);
    expect(event.tags).toEqual({ runtime: "browser", locale: "en", problem: "story_button", tool: "instagram-story", code: "invalid" });

    const refused = [
      { v: 1, kind: "problem", problem: "toString", tool: "instagram-story", code: "failed" },
      { v: 1, kind: "problem", problem: "story_button", tool: "https://x.com", code: "failed" },
      { v: 1, kind: "problem", problem: "story_button", tool: "instagram-story", code: "Failed!" },
      { v: 2, kind: "problem", problem: "story_button", tool: "instagram-story", code: "failed" },
      { v: 1, kind: "other" },
      { v: 1, kind: "error", errors: "nope" },
      { v: 1, kind: "error", errors: [] },
      null,
      [1, 2],
    ];
    for (const payload of refused) await reporter.captureReport(payload, page);
    await reporter.captureReport(report(), { host: "bad host/x" });
    expect(sentry.sent).toHaveLength(1);
  });
});

describe("informes desde la página", () => {
  function pageReporter(status = 204, registry?: Record<string, unknown>) {
    const posted: Record<string, unknown>[] = [];
    const reporter = createPageReporter({
      post: async (body) => {
        posted.push(JSON.parse(body) as Record<string, unknown>);
        return status;
      },
      page: () => ({ path: "/es", lang: "es" }),
      debugIds: () => registry,
    });
    return { posted, reporter };
  }

  const chromeError = () => Object.assign(new TypeError("Cannot read properties of undefined (reading 'url')"), { stack: CHROME_STACK });

  test("el error con sus causas y los debug IDs de sus scripts", async () => {
    const { posted, reporter } = pageReporter(204, {
      "Error\n    at https://mostsaver.com/_next/static/chunks/0f3a1b2c.js:1:23": ID_A,
      "Error\n    at https://mostsaver.com/_next/static/chunks/other.js:1:23": ID_B,
    });
    const error = chromeError();
    error.cause = new Error("inner");
    reporter.reportError(error, "onerror");
    await Bun.sleep(0);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ v: 1, kind: "error", mechanism: "onerror", path: "/es", lang: "es" });
    expect(posted[0].errors).toMatchObject([{ type: "TypeError", stack: CHROME_STACK }, { type: "Error", value: "inner" }]);
    expect(posted[0].debugIds).toEqual({ "https://mostsaver.com/_next/static/chunks/0f3a1b2c.js": ID_A });
  });

  test("ni repetidos, ni cancelaciones, ni errores sin pila; y cinco por página", async () => {
    const { posted, reporter } = pageReporter();
    reporter.reportError(chromeError(), "onerror");
    reporter.reportError(chromeError(), "onerror");
    reporter.reportError(Object.assign(new Error("aborted"), { name: "AbortError" }), "onunhandledrejection");
    reporter.reportError("a string", "onunhandledrejection");
    reporter.reportError({ message: "no stack" }, "onunhandledrejection");
    for (let i = 0; i < 10; i++) reporter.reportProblem("story_button", "instagram-story", "failed");
    await Bun.sleep(0);
    expect(posted).toHaveLength(5);
    expect(posted[1]).toEqual({ v: 1, kind: "problem", problem: "story_button", tool: "instagram-story", code: "failed", path: "/es", lang: "es" });
  });

  test("si el servidor dice que son demasiados (429), la página deja de enviar", async () => {
    const { posted, reporter } = pageReporter(429);
    reporter.reportProblem("video_prepare", "tiktok-photo", "failed");
    await Bun.sleep(0);
    reporter.reportProblem("story_button", "facebook-story", "failed");
    await Bun.sleep(0);
    expect(posted).toHaveLength(1);
  });

  test("lo que envía la página cabe en los 16 KB del servidor", () => {
    const huge = Object.assign(new Error("m".repeat(5000)), { stack: "s".repeat(20_000) });
    let error: Error = huge;
    for (let i = 0; i < 5; i++) error = Object.assign(new Error("m".repeat(5000), { cause: error }), { stack: "s".repeat(20_000) });
    let body = "";
    const reporter = createPageReporter({
      post: async (json) => {
        body = json;
        return 204;
      },
      page: () => ({ path: "/es", lang: "es" }),
      debugIds: () => undefined,
    });
    reporter.reportError(error, "onerror");
    expect(new TextEncoder().encode(body).byteLength).toBeLessThan(16 * 1024);
  });
});

describe("toEnvelope", () => {
  test("tres líneas: cabecera, cabecera del elemento y evento", () => {
    const event: SentryEvent = {
      event_id: "a".repeat(32),
      timestamp: 1,
      platform: "node",
      level: "error",
      environment: "production",
      sdk: { name: "mostsaver.monitoring", version: "1.0.0" },
    };
    expect(toEnvelope(event, new Date(0))).toBe(
      `{"event_id":"${"a".repeat(32)}","sent_at":"1970-01-01T00:00:00.000Z"}\n{"type":"event"}\n${JSON.stringify(event)}\n`,
    );
  });
});
