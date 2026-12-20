import http from "node:http";
import type { AddressInfo } from "node:net";
import type { IdleTimeouts } from "./app";

export interface ServeOptions {
  port: number;
  hostname?: string;
  /** Seconds without activity before an in-flight request is aborted and closed. */
  idleTimeout?: number;
  /** Maximum request body size in bytes; larger bodies answer 413. */
  maxRequestBodySize?: number;
  fetch: (request: Request, server: IdleTimeouts) => Promise<Response> | Response;
}

export interface RunningServer {
  readonly port: number;
  stop(closeActiveConnections?: boolean): void;
}

const noop = () => {};

function waitForDrain(res: http.ServerResponse): Promise<boolean> {
  return new Promise((resolve) => {
    if (res.destroyed || res.writableEnded) {
      resolve(false);
      return;
    }
    const done = (ok: boolean) => {
      res.off("drain", onDrain);
      res.off("close", onClose);
      res.off("error", onClose);
      resolve(ok);
    };
    const onDrain = () => done(true);
    const onClose = () => done(false);
    res.once("drain", onDrain);
    res.once("close", onClose);
    res.once("error", onClose);
  });
}

function plainError(res: http.ServerResponse, status: number, text: string) {
  if (res.headersSent || res.destroyed) return;
  res.writeHead(status, {
    "Content-Type": "text/plain",
    "Content-Length": String(Buffer.byteLength(text)),
    Connection: "close",
  });
  res.end(text);
}

/**
 * HTTP/1.1 server for the yt-dlp service on `node:http`.
 *
 * `Bun.serve` drops `Content-Length` and forces `Transfer-Encoding: chunked`
 * whenever a `Response` wraps a `ReadableStream`, so browsers could never show
 * total download size or progress. `node:http` streams chunks with backpressure
 * while preserving `Content-Length`, and destroys the socket on mid-stream
 * failure so an incomplete download never looks finished.
 */
export function serveApp(options: ServeOptions): Promise<RunningServer> {
  const defaultIdleMs = (options.idleTimeout ?? 60) * 1000;
  const maxBody = options.maxRequestBodySize ?? 0;

  const server = http.createServer((req, res) => {
    void handle(req, res);
  });
  // Disable Node/Bun's fixed 5-minute request timeout: slow downloads run up
  // to 15 minutes and slideshow renders up to 12. Keep idle sockets alive for
  // 65 s (> Caddy's 60 s keepalive) so reverse-proxy requests reuse pooled
  // connections without repeated Docker DNS lookups.
  server.requestTimeout = 0;
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 70_000;

  async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
    res.on("error", () => {});
    req.on("error", () => {});

    const abort = new AbortController();
    let idleMs = defaultIdleMs;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    const clearIdle = () => {
      if (idleTimer !== undefined) {
        clearTimeout(idleTimer);
        idleTimer = undefined;
      }
    };
    const abortConnection = () => {
      req.socket?.destroy();
      if (!res.destroyed) res.destroy();
    };
    const touch = () => {
      clearIdle();
      if (idleMs <= 0 || res.destroyed || res.writableFinished) return;
      idleTimer = setTimeout(() => {
        abort.abort();
        abortConnection();
      }, idleMs);
    };

    res.on("close", () => {
      clearIdle();
      if (!res.writableFinished) abort.abort();
    });
    touch();

    try {
      const host = req.headers.host || "localhost";
      let url: string;
      try {
        url = new URL(req.url ?? "/", `http://${host}`).href;
      } catch {
        plainError(res, 400, "Bad request");
        return;
      }

      const method = req.method ?? "GET";
      const hasBody = method !== "GET" && method !== "HEAD";
      if (hasBody && maxBody > 0 && Number(req.headers["content-length"]) > maxBody) {
        plainError(res, 413, "Payload too large");
        return;
      }

      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (value === undefined) continue;
        if (Array.isArray(value)) {
          for (const item of value) headers.append(key, item);
        } else {
          headers.set(key, value);
        }
      }

      let reqEnded = !hasBody || req.readableEnded;
      let bodyTooLarge = false;
      let detachBody = noop;
      if (hasBody && !reqEnded) {
        req.once("end", () => {
          reqEnded = true;
        });
      }
      const body = hasBody
        ? new ReadableStream<Uint8Array>({
            pull(controller) {
              if (reqEnded) {
                controller.close();
                return;
              }
              if (detachBody === noop) {
                let received = 0;
                const onData = (chunk: Buffer | Uint8Array) => {
                  touch();
                  received += chunk.byteLength;
                  if (maxBody > 0 && received > maxBody) {
                    bodyTooLarge = true;
                    detachBody();
                    req.pause();
                    controller.error(new Error("payload too large"));
                    return;
                  }
                  controller.enqueue(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
                  if (controller.desiredSize !== null && controller.desiredSize <= 0) req.pause();
                };
                const onEnd = () => {
                  reqEnded = true;
                  detachBody();
                  controller.close();
                };
                const onError = (err: Error) => {
                  detachBody();
                  controller.error(err);
                };
                detachBody = () => {
                  req.off("data", onData);
                  req.off("end", onEnd);
                  req.off("error", onError);
                };
                req.on("data", onData);
                req.on("end", onEnd);
                req.on("error", onError);
              }
              req.resume();
            },
            cancel() {
              detachBody();
              req.pause();
            },
          })
        : undefined;

      const request = new Request(url, {
        method,
        headers,
        body,
        signal: abort.signal,
      });
      const timeouts: IdleTimeouts = {
        timeout(_request, seconds) {
          idleMs = seconds * 1000;
          touch();
        },
      };

      let response: Response;
      try {
        response = await options.fetch(request, timeouts);
      } catch {
        if (bodyTooLarge) {
          plainError(res, 413, "Payload too large");
        } else if (!res.headersSent) {
          plainError(res, 500, "Internal server error");
        } else {
          abortConnection();
        }
        return;
      }

      if (bodyTooLarge) {
        detachBody();
        response.body?.cancel().catch(() => {});
        plainError(res, 413, "Payload too large");
        return;
      }
      if (abort.signal.aborted || res.destroyed) {
        detachBody();
        response.body?.cancel().catch(() => {});
        return;
      }
      if (!reqEnded) detachBody();

      const outHeaders: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        outHeaders[key] = value;
      });
      // Unconsumed request bytes cannot share a keep-alive connection safely.
      if (!reqEnded) outHeaders.connection = "close";

      const rawLength = response.headers.get("content-length")?.trim();
      const declaredLength =
        rawLength !== undefined && /^\d+$/.test(rawLength) && Number.isSafeInteger(Number(rawLength))
          ? Number(rawLength)
          : undefined;

      req.socket?.setNoDelay?.(true);
      res.writeHead(response.status, outHeaders);
      res.flushHeaders?.();
      touch();

      if (!response.body || method === "HEAD") {
        response.body?.cancel().catch(() => {});
        res.end();
        return;
      }

      const reader = response.body.getReader();
      const onAbort = () => {
        reader.cancel().catch(() => {});
      };
      abort.signal.addEventListener("abort", onAbort, { once: true });
      let written = 0;
      try {
        for (;;) {
          if (abort.signal.aborted || res.destroyed) {
            await reader.cancel().catch(() => {});
            return;
          }
          const { done, value } = await reader.read();
          if (done) break;
          touch();
          if (abort.signal.aborted || res.destroyed) {
            await reader.cancel().catch(() => {});
            return;
          }
          if (declaredLength !== undefined && written + value.byteLength > declaredLength) {
            await reader.cancel().catch(() => {});
            abortConnection();
            return;
          }
          written += value.byteLength;
          if (!res.write(value)) {
            const drained = await waitForDrain(res);
            if (!drained) {
              await reader.cancel().catch(() => {});
              return;
            }
            touch();
          }
        }
        if (abort.signal.aborted || res.destroyed) return;
        if (declaredLength !== undefined && written !== declaredLength) {
          abortConnection();
          return;
        }
        res.end();
      } catch {
        await reader.cancel().catch(() => {});
        abortConnection();
      } finally {
        abort.signal.removeEventListener("abort", onAbort);
      }
    } finally {
      clearIdle();
    }
  }

  return new Promise<RunningServer>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, options.hostname ?? "0.0.0.0", () => {
      server.off("error", reject);
      const port = (server.address() as AddressInfo).port;
      resolve({
        port,
        stop(closeActiveConnections = false) {
          if (closeActiveConnections) server.closeAllConnections?.();
          server.close();
        },
      });
    });
  });
}
