import { describe, expect, test } from "bun:test";
import { readHead } from "./thumbnail";

/** A fetch that sends `chunks` blocks of `size` bytes and records when it is cut short. */
function serving(chunks: number, size: number, init: ResponseInit = {}) {
  const state = { aborted: false, sent: 0 };
  const fake = (async (_: RequestInfo | URL, request?: RequestInit) => {
    request?.signal?.addEventListener("abort", () => (state.aborted = true));
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (state.sent < chunks) {
          state.sent += 1;
          controller.enqueue(new Uint8Array(size));
        } else controller.close();
      },
    });
    return new Response(body, init);
  }) as unknown as typeof fetch;
  return { fake, state };
}

describe("readHead", () => {
  test("para de leer en cuanto un intento da resultado", async () => {
    const { fake, state } = serving(100, 10, { headers: { "content-type": "video/webm" } });
    const seen: Array<[number, string]> = [];
    const result = await readHead(
      "https://media.example/tunnel?id=1",
      async (head) => {
        seen.push([head.size, head.type]);
        return "frame";
      },
      { fetch: fake, steps: [30, 60] },
    );
    expect(result).toBe("frame");
    expect(seen).toEqual([[30, "video/webm"]]);
    expect(state.aborted).toBe(true);
    expect(state.sent).toBeLessThan(10);
  });

  test("si un paso no basta, lee hasta el siguiente", async () => {
    const { fake } = serving(100, 10);
    const sizes: number[] = [];
    const result = await readHead(
      "u",
      async (head) => {
        sizes.push(head.size);
        return head.size >= 60 ? "frame" : null;
      },
      { fetch: fake, steps: [30, 60] },
    );
    expect(result).toBe("frame");
    expect(sizes).toEqual([30, 60]);
  });

  test("sin resultado en el último paso, no hay miniatura y la lectura se corta", async () => {
    const { fake, state } = serving(100, 10);
    expect(await readHead("u", async () => null, { fetch: fake, steps: [30, 60] })).toBeNull();
    expect(state.aborted).toBe(true);
    expect(state.sent).toBeLessThan(10);
  });

  test("un archivo más corto que el primer paso se intenta entero, una vez", async () => {
    const { fake } = serving(2, 10);
    const sizes: number[] = [];
    await readHead(
      "u",
      async (head) => {
        sizes.push(head.size);
        return null;
      },
      { fetch: fake, steps: [30, 60] },
    );
    expect(sizes).toEqual([20]);
  });

  test("un error del túnel, de la red o un archivo vacío no dan miniatura", async () => {
    const never = async () => "frame";
    expect(await readHead("u", never, { fetch: serving(1, 10, { status: 404 }).fake })).toBeNull();
    expect(await readHead("u", never, { fetch: serving(0, 10).fake })).toBeNull();
    const down = (async () => {
      throw new TypeError("network");
    }) as unknown as typeof fetch;
    expect(await readHead("u", never, { fetch: down })).toBeNull();
  });

  test("al abortar, falla en vez de devolver nada", async () => {
    const abort = new AbortController();
    const hanging = ((_: RequestInfo | URL, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      })) as typeof fetch;
    const pending = readHead("u", async () => "frame", { fetch: hanging, signal: abort.signal });
    abort.abort();
    await expect(pending).rejects.toThrow();
  });
});
