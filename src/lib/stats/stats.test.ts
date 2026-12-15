import { describe, expect, test } from "bun:test";
import { LEGAL_PAGES, getTool, legalPath, networkPath, toolPath } from "@/lib/tools/registry";
import { MAX_HITS, createTracker, referrerHost, type TrackerEnv } from "./client";
import { createCountryLookup, createLazyCountryLookup } from "./country";
import { type Hit, isPagePath, parseHit } from "./hit";
import { createSender, umamiBody } from "./umami";

const SITE = "mostsaver.com";
const TIKTOK = toolPath("es", getTool("tiktok-video"));
const page = (extra: Record<string, unknown> = {}) => ({ v: 1, type: "page", path: TIKTOK, ...extra });
const event = (name: string, data: unknown) => ({ v: 1, type: "event", path: TIKTOK, name, data });

describe("isPagePath", () => {
  test("las páginas del sitio, tal como el sitio las escribe", () => {
    for (const path of ["/es", "/en", TIKTOK, networkPath("es", "tiktok"), legalPath("es", LEGAL_PAGES[1])]) {
      expect(isPagePath(path)).toBe(true);
    }
  });

  test("nada más: 404, redirecciones, imágenes, consultas, fragmentos o enlaces en la dirección", () => {
    for (const path of [
      "/",
      "/xx",
      "/es/x",
      `${TIKTOK}/`,
      `${TIKTOK}?u=1`,
      `${TIKTOK}#ig=%7B%7D`,
      `/es/${"tiktok"}//descargar-videos`,
      `${TIKTOK}/opengraph-image`,
      "/es/https:/www.tiktok.com/@someone/video/123",
      "/es/tiktok/no-existe",
    ]) {
      expect(isPagePath(path)).toBe(false);
    }
  });
});

describe("parseHit", () => {
  test("una vista de página con su origen, idioma y pantalla", () => {
    expect(parseHit(page({ referrer: "WWW.Google.com", language: "es-MX", screen: "390x844" }), SITE)).toEqual({
      path: TIKTOK,
      referrer: "www.google.com",
      language: "es-MX",
      screen: "390x844",
    });
  });

  test("el origen es solo un nombre de host, y nunca el propio sitio", () => {
    for (const referrer of ["https://www.tiktok.com/@someone", "mostsaver.com", "www.mostsaver.com", "[::1]", "a b", 7]) {
      expect(parseHit(page({ referrer }), SITE)).toEqual({ path: TIKTOK });
    }
  });

  test("un idioma o una pantalla que no lo son se quedan fuera, no la vista", () => {
    expect(parseHit(page({ language: "https://x.com", screen: "big" }), SITE)).toEqual({ path: TIKTOK });
  });

  test("los eventos de las herramientas, con sus palabras fijas", () => {
    const resolve = { tool: "tiktok-video", result: "private_or_gone" } as const;
    expect(parseHit(event("resolve", resolve), SITE)?.event).toEqual({ name: "resolve", data: resolve });
    expect(parseHit(event("download", { tool: "tiktok-photo", file: "slideshow" }), SITE)?.event?.name).toBe("download");
    expect(parseHit(event("button", { tool: "instagram-story", result: "signed_out" }), SITE)?.event?.name).toBe("button");
    expect(parseHit({ ...event("resolve", resolve), referrer: "google.com" }, SITE)?.referrer).toBeUndefined();
  });

  test("cualquier otro evento, herramienta, resultado o campo se rechaza", () => {
    for (const body of [
      event("visit", { tool: "tiktok-video", result: "ok" }),
      event("resolve", { tool: "tiktok-video", result: "ok", url: "https://www.tiktok.com/@u/video/1" }),
      event("resolve", { tool: "youtube-video", result: "ok" }),
      event("resolve", { tool: "tiktok-video", result: "https://www.tiktok.com/@u/video/1" }),
      event("download", { tool: "tiktok-video", file: "zip" }),
      event("button", { tool: "tiktok-video", result: "ok" }),
      event("button", { tool: "instagram-story", result: "stolen" }),
      event("resolve", null),
      { ...page(), v: 2 },
      { ...page(), type: "click" },
      "page",
      null,
    ]) {
      expect(parseHit(body, SITE)).toBeNull();
    }
  });
});

describe("umamiBody", () => {
  const site = { website: "6c8a5b3e-1f2d-4c7a-9e0b-2a4d6f8e1c3b", hostname: SITE };
  const visitor = { ip: "203.0.113.7", userAgent: "Mozilla/5.0" };

  test("una vista: la ruta, el host de origen como dirección y quién la envía", () => {
    const hit: Hit = { path: TIKTOK, referrer: "www.google.com", language: "es-MX", screen: "390x844" };
    expect(umamiBody(hit, visitor, site)).toEqual({
      type: "event",
      payload: { ...site, url: TIKTOK, referrer: "https://www.google.com/", language: "es-MX", screen: "390x844", ...visitor },
    });
  });

  test("un evento lleva su nombre y sus datos; sin IP, Umami no recibe ninguna", () => {
    const hit: Hit = { path: TIKTOK, event: { name: "download", data: { tool: "tiktok-video", file: "video" } } };
    const { payload } = umamiBody(hit, { userAgent: "Mozilla/5.0" }, site);
    expect(payload).toMatchObject({ url: TIKTOK, name: "download", data: { tool: "tiktok-video", file: "video" } });
    expect("ip" in payload).toBe(false);
    expect("country" in (payload.data as Record<string, unknown>)).toBe(false);
  });

  test("los eventos de herramientas añaden el país al dato sin añadirlo a las vistas de página", () => {
    const withCountry = { ...visitor, country: "CO" };
    const resolve: Hit = { path: TIKTOK, event: { name: "resolve", data: { tool: "tiktok-video", result: "ok" } } };
    const download: Hit = { path: TIKTOK, event: { name: "download", data: { tool: "tiktok-video", file: "video" } } };
    const button: Hit = { path: TIKTOK, event: { name: "button", data: { tool: "instagram-story", result: "ok" } } };
    expect(umamiBody(resolve, withCountry, site).payload.data).toEqual({
      tool: "tiktok-video",
      result: "ok",
      country: "CO",
    });
    expect(umamiBody(download, withCountry, site).payload.data).toEqual({
      tool: "tiktok-video",
      file: "video",
      country: "CO",
    });
    expect(umamiBody(button, withCountry, site).payload.data).toEqual({
      tool: "instagram-story",
      result: "ok",
      country: "CO",
    });
    // Does not mutate the original hit's data object.
    expect("country" in resolve.event!.data).toBe(false);
    // Page views never receive a data object.
    const view = umamiBody({ path: TIKTOK }, withCountry, site).payload;
    expect("data" in view).toBe(false);
    expect("country" in view).toBe(false);
  });
});

describe("country lookup (GeoLite2-Country)", () => {
  const lookup = createCountryLookup();

  test("resuelve el código ISO de país para IPv4, IPv6 e IPv4 mapeado en IPv6", () => {
    expect(lookup("8.8.8.8")).toBe("US");
    expect(lookup("2001:4860:4860::8888")).toBe("US");
    expect(lookup("::ffff:8.8.8.8")).toBe("US");
    expect(lookup("190.144.0.1")).toBe("CO");
    expect(lookup("83.44.0.1")).toBe("ES");
    expect(lookup("189.203.0.1")).toBe("MX");
    // Anycast IP without `country` falls back to `registered_country`.
    expect(lookup("1.1.1.1")).toBe("AU");
  });

  test("IPs locales, privadas, reservadas o inválidas devuelven undefined", () => {
    for (const ip of [
      "127.0.0.1",
      "::1",
      "10.0.0.1",
      "192.168.1.1",
      "203.0.113.7",
      "fe80::1%eth0",
      "8.8.8.8garbage",
      "unknown",
      "",
    ]) {
      expect(lookup(ip), ip).toBeUndefined();
    }
  });

  test("la carga diferida avisa una sola vez si falta la base y nunca lanza", () => {
    let failures = 0;
    const missing = createLazyCountryLookup({
      dbPath: "/nonexistent/GeoLite2-Country.mmdb.gz",
      onFailure: () => {
        failures += 1;
      },
    });
    // Invalid IP does not even attempt to open the file.
    expect(missing("unknown")).toBeUndefined();
    expect(failures).toBe(0);
    // First valid IP attempts open, reports once; later calls degrade silently.
    expect(missing("8.8.8.8")).toBeUndefined();
    expect(missing("190.144.0.1")).toBeUndefined();
    expect(failures).toBe(1);
  });
});

describe("createSender", () => {
  const site = { website: "6c8a5b3e-1f2d-4c7a-9e0b-2a4d6f8e1c3b", hostname: SITE };
  const visitor = { ip: "203.0.113.7", userAgent: "Mozilla/5.0 (Test)" };

  test("envía el cuerpo con el navegador del visitante, y dice por qué falló", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const failures: string[] = [];
    let status = 200;
    const sender = createSender({
      endpoint: "http://umami:3000/api/send",
      site,
      fetch: (async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return new Response("{}", { status });
      }) as unknown as typeof fetch,
      onFailure: (reason) => failures.push(reason),
    });
    await sender.send({ path: TIKTOK }, visitor);
    expect(calls[0].url).toBe("http://umami:3000/api/send");
    expect((calls[0].init.headers as Record<string, string>)["User-Agent"]).toBe(visitor.userAgent);
    expect(JSON.parse(String(calls[0].init.body)).payload.url).toBe(TIKTOK);
    status = 500;
    await sender.send({ path: TIKTOK }, visitor);
    expect(failures).toEqual(["HTTP 500"]);
  });

  test("Umami caído o lento", async () => {
    const failures: string[] = [];
    const down = createSender({
      endpoint: "http://umami:3000/api/send",
      site,
      fetch: (async () => {
        throw new TypeError("fetch failed");
      }) as unknown as typeof fetch,
      onFailure: (reason) => failures.push(reason),
    });
    await down.send({ path: TIKTOK }, visitor);
    const slow = createSender({
      endpoint: "http://umami:3000/api/send",
      site,
      timeoutMs: 5,
      fetch: ((_: string, init: RequestInit) =>
        new Promise((_resolve, reject) =>
          init.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
        )) as unknown as typeof fetch,
      onFailure: (reason) => failures.push(reason),
    });
    await slow.send({ path: TIKTOK }, visitor);
    expect(failures).toEqual(["unreachable", "timeout"]);
  });

  test("resuelve el país solo en eventos de herramientas y lo adjunta a payload.data", async () => {
    const payloads: Record<string, unknown>[] = [];
    const lookedUp: string[] = [];
    const realLookup = createCountryLookup();
    const sender = createSender({
      endpoint: "http://umami:3000/api/send",
      site,
      lookupCountry: (ip) => {
        lookedUp.push(ip);
        return realLookup(ip);
      },
      fetch: (async (_url: string, init: RequestInit) => {
        payloads.push(JSON.parse(String(init.body)).payload);
        return new Response("{}", { status: 200 });
      }) as unknown as typeof fetch,
    });

    const colombia = { ip: "190.144.0.1", userAgent: "Mozilla/5.0" };
    // Page view does not invoke lookupCountry.
    await sender.send({ path: TIKTOK }, colombia);
    expect(lookedUp).toEqual([]);
    expect("data" in payloads[0]).toBe(false);

    // Tool events resolve country and attach it to data.
    await sender.send({ path: TIKTOK, event: { name: "resolve", data: { tool: "tiktok-video", result: "ok" } } }, colombia);
    await sender.send({ path: TIKTOK, event: { name: "download", data: { tool: "tiktok-video", file: "video" } } }, colombia);
    await sender.send(
      { path: TIKTOK, event: { name: "button", data: { tool: "instagram-story", result: "ok" } } },
      { ip: "127.0.0.1", userAgent: "Mozilla/5.0" },
    );
    expect(lookedUp).toEqual(["190.144.0.1", "190.144.0.1", "127.0.0.1"]);
    expect(payloads[1].data).toEqual({ tool: "tiktok-video", result: "ok", country: "CO" });
    expect(payloads[2].data).toEqual({ tool: "tiktok-video", file: "video", country: "CO" });
    // Local IP omits country cleanly.
    expect(payloads[3].data).toEqual({ tool: "instagram-story", result: "ok" });
  });
});

describe("el contador de la página", () => {
  function fakePage(overrides: Partial<TrackerEnv> = {}) {
    const posted: Record<string, unknown>[] = [];
    let path = TIKTOK;
    const env: TrackerEnv = {
      post: (body) => posted.push(JSON.parse(body)),
      path: () => path,
      host: () => SITE,
      referrer: () => "https://www.google.com/search?q=descargar+tiktok",
      language: () => "es-MX",
      screen: () => "390x844",
      automated: () => false,
      ...overrides,
    };
    return { tracker: createTracker(env), posted, go: (next: string) => (path = next) };
  }

  test("la primera vista dice de qué host viene; las siguientes no, y una ruta repetida no se cuenta", () => {
    const { tracker, posted, go } = fakePage();
    tracker.page();
    tracker.page();
    go("/es");
    tracker.page();
    expect(posted).toEqual([
      { v: 1, type: "page", path: TIKTOK, referrer: "www.google.com", language: "es-MX", screen: "390x844" },
      { v: 1, type: "page", path: "/es", language: "es-MX", screen: "390x844" },
    ]);
  });

  test("un evento lleva la ruta de su página", () => {
    const { tracker, posted } = fakePage();
    tracker.event({ name: "resolve", data: { tool: "tiktok-video", result: "ok" } });
    expect(posted[0]).toMatchObject({ type: "event", path: TIKTOK, name: "resolve", data: { tool: "tiktok-video", result: "ok" } });
  });

  test("un navegador manejado por un programa no cuenta, y una página envía como mucho 50", () => {
    const robot = fakePage({ automated: () => true });
    robot.tracker.page();
    expect(robot.posted).toHaveLength(0);
    const busy = fakePage();
    for (let n = 0; n < MAX_HITS + 10; n += 1) busy.tracker.event({ name: "download", data: { tool: "tiktok-video", file: "video" } });
    expect(busy.posted).toHaveLength(MAX_HITS);
  });

  test("referrerHost: solo el host, nunca el propio sitio", () => {
    expect(referrerHost("https://l.facebook.com/l.php?u=https%3A%2F%2Fx.com", SITE)).toBe("l.facebook.com");
    expect(referrerHost("android-app://com.google.android.gm/", SITE)).toBe("com.google.android.gm");
    expect(referrerHost("https://www.mostsaver.com/es", SITE)).toBeUndefined();
    expect(referrerHost("", SITE)).toBeUndefined();
  });
});
