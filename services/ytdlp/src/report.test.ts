import { describe, expect, test } from "bun:test";
import { createFailureReporter } from "./report";

const DSN = "https://abc123@o1.ingest.us.sentry.io/4500000000000001";

function fakeSentry() {
  const bodies: string[] = [];
  const urls: string[] = [];
  const doFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    urls.push(String(input));
    bodies.push(String(init?.body));
    return new Response("{}");
  }) as typeof fetch;
  const events = () => bodies.map((body) => JSON.parse(body.trimEnd().split("\n")[2]) as Record<string, unknown>);
  return { urls, doFetch, events };
}

describe("createFailureReporter", () => {
  test("sin SENTRY_DSN no hay nada que enviar", () => {
    expect(createFailureReporter({ dsn: undefined })).toBeNull();
    expect(createFailureReporter({ dsn: "not a dsn" })).toBeNull();
  });

  test("cada línea de fallo, como mensaje agrupado por la línea", async () => {
    const sentry = fakeSentry();
    const report = createFailureReporter({ dsn: DSN, release: "r1", fetch: sentry.doFetch });
    report?.("ytdlp: download failed: exit 1, error.api.fetch.fail (HTTP 403)");
    await Bun.sleep(0);
    expect(sentry.urls).toEqual(["https://o1.ingest.us.sentry.io/api/4500000000000001/envelope/"]);
    expect(sentry.events()[0]).toMatchObject({
      platform: "node",
      level: "error",
      release: "r1",
      message: { formatted: "ytdlp: download failed: exit 1, error.api.fetch.fail (HTTP 403)" },
      fingerprint: ["ytdlp: download failed: exit 1, error.api.fetch.fail (HTTP 403)"],
      tags: { runtime: "server", service: "ytdlp" },
    });
  });

  test("ni reintentos que funcionaron ni líneas ajenas; una de cada tipo cada 10 minutos", async () => {
    let clock = 0;
    const sentry = fakeSentry();
    const report = createFailureReporter({ dsn: DSN, fetch: sentry.doFetch, now: () => clock });
    report?.("ytdlp: resolve retried: error.api.fetch.fail (HTTP 429)");
    report?.("something else");
    report?.("ytdlp: resolve failed: timeout");
    report?.("ytdlp: resolve failed: timeout");
    report?.("ytdlp: resolve failed: timeout");
    report?.("ytdlp: video not ready in time");
    clock = 10 * 60_000;
    report?.("ytdlp: resolve failed: timeout");
    await Bun.sleep(0);
    const events = sentry.events();
    expect(events.map((event) => (event.message as { formatted: string }).formatted)).toEqual([
      "ytdlp: resolve failed: timeout",
      "ytdlp: video not ready in time",
      "ytdlp: resolve failed: timeout",
    ]);
    expect(events[2].extra).toEqual({ held_back: 2 });
  });
});
