import { describe, expect, test } from "bun:test";
import { serveApp } from "./server";

async function rawRequest(port: number, request: string): Promise<string> {
  let out = "";
  await new Promise<void>((resolve, reject) => {
    Bun.connect({
      hostname: "127.0.0.1",
      port,
      socket: {
        open(socket) {
          socket.write(request);
        },
        data(_socket, chunk) {
          out += new TextDecoder().decode(chunk);
        },
        close() {
          resolve();
        },
        error(_socket, error) {
          reject(error);
        },
      },
    });
  });
  return out;
}

describe("serveApp (HTTP/1.1)", () => {
  test("envía Content-Length en la red para un flujo por trozos, sin chunked", async () => {
    const server = await serveApp({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("HELLO"));
            setTimeout(() => {
              controller.enqueue(new TextEncoder().encode("WORLD"));
              controller.close();
            }, 15);
          },
        });
        return new Response(body, {
          headers: {
            "Content-Type": "video/mp4",
            "Content-Length": "10",
            "Content-Disposition": 'attachment; filename="tiktok-1.mp4"',
          },
        });
      },
    });
    try {
      const wire = await rawRequest(server.port, "GET /ytdlp/tunnel?id=1 HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
      const [head, body] = wire.split("\r\n\r\n");
      expect(head).toMatch(/^HTTP\/1\.1 200 OK\r\n/);
      expect(head.toLowerCase()).toContain("content-length: 10");
      expect(head.toLowerCase()).not.toContain("transfer-encoding");
      expect(body).toBe("HELLOWORLD");
    } finally {
      server.stop(true);
    }
  });

  test("un flujo sin Content-Length (progreso NDJSON o conversión al vuelo) sale por trozos al instante", async () => {
    const server = await serveApp({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        const encoder = new TextEncoder();
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode('{"progress":0.2}\n'));
            setTimeout(() => {
              controller.enqueue(encoder.encode('{"ready":true}\n'));
              controller.close();
            }, 40);
          },
        });
        return new Response(body, { headers: { "Content-Type": "application/x-ndjson" } });
      },
    });
    try {
      const response = await fetch(`http://127.0.0.1:${server.port}/ytdlp/tunnel?id=1&prepare=1`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-length")).toBeNull();
      const reader = response.body!.getReader();
      const t0 = performance.now();
      const first = await reader.read();
      const firstAt = performance.now() - t0;
      const second = await reader.read();
      const secondAt = performance.now() - t0;
      expect(new TextDecoder().decode(first.value)).toBe('{"progress":0.2}\n');
      expect(new TextDecoder().decode(second.value)).toBe('{"ready":true}\n');
      expect(secondAt - firstAt).toBeGreaterThanOrEqual(25);
    } finally {
      server.stop(true);
    }
  });

  test("un fallo a mitad de descarga rompe la conexión tanto con Content-Length como sin él", async () => {
    const server = await serveApp({
      port: 0,
      hostname: "127.0.0.1",
      fetch(request) {
        const url = new URL(request.url);
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("PART"));
            setTimeout(() => controller.error(new Error("boom")), 15);
          },
        });
        const headers: Record<string, string> = { "Content-Type": "video/mp4" };
        if (url.pathname === "/sized") headers["Content-Length"] = "100";
        return new Response(body, { headers });
      },
    });
    try {
      for (const path of ["/sized", "/chunked"]) {
        const response = await fetch(`http://127.0.0.1:${server.port}${path}`);
        expect(response.status).toBe(200);
        await expect(response.text()).rejects.toThrow();
      }
    } finally {
      server.stop(true);
    }
  });

  test("si el visitante corta antes de las cabeceras o a mitad del archivo, se cancela la petición y el flujo", async () => {
    let abortedEarly = false;
    let cancelledStream = false;
    const server = await serveApp({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(request) {
        const url = new URL(request.url);
        if (url.pathname === "/wait") {
          request.signal.addEventListener("abort", () => (abortedEarly = true));
          await Bun.sleep(500);
          return new Response("late");
        }
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("PART"));
          },
          pull() {
            return new Promise(() => {});
          },
          cancel() {
            cancelledStream = true;
          },
        });
        return new Response(body, { headers: { "Content-Length": "1000" } });
      },
    });
    try {
      const early = new AbortController();
      setTimeout(() => early.abort(), 30);
      await fetch(`http://127.0.0.1:${server.port}/wait`, { signal: early.signal }).catch(() => {});
      for (let waited = 0; !abortedEarly && waited < 1000; waited += 10) await Bun.sleep(10);
      expect(abortedEarly).toBe(true);

      const mid = new AbortController();
      const res = await fetch(`http://127.0.0.1:${server.port}/stream`, { signal: mid.signal });
      await res.body!.getReader().read();
      mid.abort();
      for (let waited = 0; !cancelledStream && waited < 1000; waited += 10) await Bun.sleep(10);
      expect(cancelledStream).toBe(true);
    } finally {
      server.stop(true);
    }
  });

  test("un tiempo de espera ocioso corta peticiones atascadas, y server.timeout lo amplía", async () => {
    const server = await serveApp({
      port: 0,
      hostname: "127.0.0.1",
      idleTimeout: 0.08,
      async fetch(request, timeouts) {
        const url = new URL(request.url);
        if (url.pathname === "/extended") timeouts.timeout(request, 1);
        await Bun.sleep(180);
        return new Response("ok", { headers: { "Content-Length": "2" } });
      },
    });
    try {
      await expect(fetch(`http://127.0.0.1:${server.port}/stalled`)).rejects.toThrow();
      const ok = await fetch(`http://127.0.0.1:${server.port}/extended`);
      expect(ok.status).toBe(200);
      expect(await ok.text()).toBe("ok");
    } finally {
      server.stop(true);
    }
  });

  test("cuerpos por encima de maxRequestBodySize responden 413 y keep-alive reutiliza la conexión", async () => {
    let fetchCalls = 0;
    const server = await serveApp({
      port: 0,
      hostname: "127.0.0.1",
      maxRequestBodySize: 64,
      async fetch(request) {
        fetchCalls += 1;
        if (request.method === "POST") return Response.json({ body: await request.text() });
        return new Response("ok", { headers: { "Content-Length": "2" } });
      },
    });
    try {
      const big = await fetch(`http://127.0.0.1:${server.port}/`, { method: "POST", body: "x".repeat(128) });
      expect(big.status).toBe(413);
      expect(fetchCalls).toBe(0);

      const small = await fetch(`http://127.0.0.1:${server.port}/`, { method: "POST", body: '{"url":"ok"}' });
      expect(small.status).toBe(200);
      expect(await small.json()).toEqual({ body: '{"url":"ok"}' });

      // Two sequential requests on one keep-alive socket, plus the healthcheck format.
      const wire = await rawRequest(
        server.port,
        "GET /health HTTP/1.1\r\nHost: localhost\r\n\r\nGET /health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
      );
      expect(wire.match(/HTTP\/1\.1 200 OK/g)).toHaveLength(2);
    } finally {
      server.stop(true);
    }
  });
});
