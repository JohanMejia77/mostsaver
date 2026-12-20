import { describe, expect, test } from "bun:test";
import { PrepareError, prepareUrl, prepareVideo, prewarmVideo } from "./prepare";

const VIDEO = "https://media.example.com/ytdlp/tunnel?id=abc";

/** A progress stream that sends each line after a short pause, like the media service. */
function stream(lines: string[], options: { status?: number } = {}) {
  const requested: { url: string; init?: RequestInit }[] = [];
  let cancelled = false;
  const doFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requested.push({ url: String(input), init });
    const encoder = new TextEncoder();
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        await Bun.sleep(2);
        if (sent >= lines.length) {
          controller.close();
          return;
        }
        controller.enqueue(encoder.encode(lines[sent++]));
      },
      cancel() {
        cancelled = true;
      },
    });
    return new Response(body, { status: options.status ?? 200 });
  }) as typeof fetch;
  return { doFetch, requested, cancelled: () => cancelled };
}

describe("prepareVideo", () => {
  test("pide el túnel con prepare=1, avisa del progreso y termina cuando el video está listo", async () => {
    expect(prepareUrl(VIDEO)).toBe(`${VIDEO}&prepare=1`);
    const { doFetch, requested, cancelled } = stream([
      '{"progress":0}\n',
      '{"progress":0.25}\n{"progr',
      'ess":0.8}\n',
      '{"ready":true,"size":1234}\n',
    ]);
    const seen: number[] = [];
    await prepareVideo(VIDEO, { fetch: doFetch, onProgress: (fraction) => seen.push(fraction) });
    expect(requested[0].url).toBe(`${VIDEO}&prepare=1`);
    expect(seen).toEqual([0, 0.25, 0.8]);
    // The progress stream is closed once the video is ready, freeing the tunnel for the download.
    for (let waited = 0; !cancelled() && waited < 500; waited += 10) await Bun.sleep(10);
    expect(cancelled()).toBe(true);
  });

  const failureOf = (attempt: Promise<void>) => attempt.then(() => null, (error: unknown) => error as PrepareError);

  test("un error del servicio llega como PrepareError con su motivo", async () => {
    for (const [line, reason] of [
      ['{"error":"busy"}\n', "busy"],
      ['{"error":"failed"}\n', "failed"],
    ] as const) {
      const { doFetch } = stream(['{"progress":0.1}\n', line]);
      const failure = await prepareVideo(VIDEO, { fetch: doFetch }).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(PrepareError);
      expect((failure as PrepareError).reason).toBe(reason);
    }
  });

  test("demasiadas peticiones o sin servicio → busy o failed; un final sin ready → failed", async () => {
    expect((await failureOf(prepareVideo(VIDEO, { fetch: stream([], { status: 429 }).doFetch })))?.reason).toBe("busy");
    expect((await failureOf(prepareVideo(VIDEO, { fetch: stream([], { status: 404 }).doFetch })))?.reason).toBe("failed");
    const cut = await failureOf(prepareVideo(VIDEO, { fetch: stream(['{"progress":0.5}\n']).doFetch }));
    expect(cut?.reason).toBe("failed");
  });

  test("las líneas que no son JSON se ignoran", async () => {
    const { doFetch } = stream(["hola\n", '{"ready":true}\n']);
    await expect(prepareVideo(VIDEO, { fetch: doFetch })).resolves.toBeUndefined();
  });

  test("prewarmVideo añade prewarm=1 y devuelve deferred cuando el servidor está ocupado con otro usuario", async () => {
    expect(prepareUrl(VIDEO, { prewarm: true })).toBe(`${VIDEO}&prepare=1&prewarm=1`);
    const deferred = stream(['{"deferred":true}\n']);
    expect(await prewarmVideo(VIDEO, { fetch: deferred.doFetch })).toBe("deferred");
    expect(deferred.requested[0].url).toBe(`${VIDEO}&prepare=1&prewarm=1`);

    const ready = stream(['{"progress":0.4}\n', '{"ready":true}\n']);
    const seen: number[] = [];
    expect(await prewarmVideo(VIDEO, { fetch: ready.doFetch, onProgress: (f) => seen.push(f) })).toBe("ready");
    expect(seen).toEqual([0.4]);
  });
});
