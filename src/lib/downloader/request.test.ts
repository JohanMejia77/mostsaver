import { describe, expect, test } from "bun:test";
import { requestResolve } from "./request";

describe("requestResolve", () => {
  test("devuelve el resultado del servidor", async () => {
    const fake = (async () =>
      new Response(JSON.stringify({ status: "error", code: "invalid_url" }), { status: 422 })) as unknown as typeof fetch;
    expect(await requestResolve("x", "x-video", { fetch: fake })).toEqual({ status: "error", code: "invalid_url" });
  });

  test("una conexión que no responde se corta a tiempo", async () => {
    const hanging = ((_: RequestInfo | URL, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("timeout", "TimeoutError")));
      })) as typeof fetch;
    const started = Date.now();
    await expect(requestResolve("x", "x-video", { fetch: hanging, timeoutMs: 20 })).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(1000);
  });

  test("una respuesta que no es un resultado falla", async () => {
    const fake = (async () => new Response("null")) as unknown as typeof fetch;
    await expect(requestResolve("x", "x-video", { fetch: fake })).rejects.toThrow();
  });
});
