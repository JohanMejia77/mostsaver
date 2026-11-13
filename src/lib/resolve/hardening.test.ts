import { describe, expect, test } from "bun:test";
import { rateLimitKey } from "./client-key";
import { readCappedText } from "./read-body";

function streamRequest(chunks: string[], headers: Record<string, string> = {}) {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Request("http://localhost/api/resolve", { method: "POST", body, headers, duplex: "half" } as RequestInit);
}

describe("readCappedText", () => {
  test("lee un cuerpo pequeño", async () => {
    expect(await readCappedText(streamRequest(['{"url":', '"x"}']), 64)).toBe('{"url":"x"}');
  });

  test("corta un cuerpo por trozos que supera el límite, sin Content-Length", async () => {
    expect(await readCappedText(streamRequest(["a".repeat(40), "b".repeat(40)]), 64)).toBeNull();
  });

  test("rechaza un Content-Length declarado mayor que el límite", async () => {
    expect(await readCappedText(streamRequest(["{}"], { "content-length": "999999" }), 64)).toBeNull();
  });

  test("cuenta bytes, no caracteres", async () => {
    expect(await readCappedText(streamRequest(["ñ".repeat(40)]), 64)).toBeNull();
  });
});

describe("rateLimitKey", () => {
  test("IPv4 tal cual", () => {
    expect(rateLimitKey("203.0.113.7")).toBe("203.0.113.7");
  });

  test("IPv6 agrupa por /64", () => {
    expect(rateLimitKey("2001:db8:1:2:aaaa::1")).toBe("2001:db8:1:2::/64");
    expect(rateLimitKey("2001:db8:1:2:ffff:ffff:ffff:ffff")).toBe("2001:db8:1:2::/64");
    expect(rateLimitKey("2001:DB8::5")).toBe("2001:db8:0:0::/64");
  });

  test("IPv4 dentro de IPv6 se trata como IPv4", () => {
    expect(rateLimitKey("::ffff:203.0.113.7")).toBe("203.0.113.7");
  });

  test("valores raros caen en una clave estable", () => {
    expect(rateLimitKey("")).toBe("unknown");
    expect(rateLimitKey("not-an-ip")).toBe("not-an-ip");
  });
});
