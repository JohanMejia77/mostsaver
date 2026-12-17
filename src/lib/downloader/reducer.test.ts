import { describe, expect, test } from "bun:test";
import type { ResolveResult } from "@/lib/engines/types";
import {
  type DownloaderState,
  STALE_AFTER_MS,
  initialState,
  isStale,
  reducer,
} from "./reducer";

const single: ResolveResult = {
  status: "single",
  file: { url: "https://m/1", filename: "a.mp4", type: "video" },
};
const picker: ResolveResult = {
  status: "picker",
  items: [
    { type: "photo", url: "https://m/1" },
    { type: "photo", url: "https://m/2" },
    { type: "photo", url: "https://m/3" },
  ],
  audio: { url: "https://m/a", filename: "a.mp3", type: "audio" },
  suggestedTool: "tiktok-photo",
};
const loading = reducer(initialState, { type: "submit", url: "https://x.com/u/status/1" });

describe("reducer", () => {
  test("submit pasa a loading con el enlace", () => {
    expect(loading).toEqual({ phase: "loading", url: "https://x.com/u/status/1" });
  });

  test("submit mientras carga se ignora", () => {
    expect(reducer(loading, { type: "submit", url: "otro" })).toBe(loading);
  });

  test("resolved single", () => {
    expect(reducer(loading, { type: "resolved", result: single, at: 5 })).toEqual({
      phase: "single",
      file: single.file,
      resolvedAt: 5,
      url: "https://x.com/u/status/1",
    });
  });

  test("resolved single conserva audio cuando el motor lo entrega", () => {
    const audio = { url: "https://m/audio", filename: "a-audio.mp3", type: "audio" as const };
    expect(reducer(loading, { type: "resolved", result: { ...single, audio }, at: 5 })).toEqual({
      phase: "single",
      file: single.file,
      audio,
      resolvedAt: 5,
      url: "https://x.com/u/status/1",
    });
  });

  test("resolved picker empieza con todo seleccionado y conserva audio y sugerencia", () => {
    expect(reducer(loading, { type: "resolved", result: picker, at: 5 })).toEqual({
      phase: "picker",
      items: picker.items,
      audio: picker.audio,
      selected: [0, 1, 2],
      resolvedAt: 5,
      url: "https://x.com/u/status/1",
      suggestedTool: "tiktok-photo",
    });
  });

  test("resolved picker conserva el video de la publicación", () => {
    const slideshow = { url: "https://m/v", filename: "v.mp4", type: "video" as const };
    const state = reducer(loading, { type: "resolved", result: { ...picker, slideshow }, at: 5 });
    expect(state.phase === "picker" && state.slideshow).toEqual(slideshow);
  });

  test("resolved error", () => {
    expect(
      reducer(loading, {
        type: "resolved",
        result: { status: "error", code: "wrong_network", suggestedTool: "x-video" },
        at: 5,
      }),
    ).toEqual({ phase: "error", code: "wrong_network", suggestedTool: "x-video" });
  });

  test("una respuesta que llega fuera de loading se ignora", () => {
    const idle = reducer(loading, { type: "reset" });
    expect(reducer(idle, { type: "resolved", result: single, at: 5 })).toBe(idle);
  });

  test("failed tras un resultado (una actualización que falla) también muestra el error", () => {
    const s = reducer(loading, { type: "resolved", result: single, at: 5 });
    expect(reducer(s, { type: "failed" })).toEqual({ phase: "error", code: "engine_down" });
    expect(reducer(initialState, { type: "failed" })).toBe(initialState);
  });

  test("failed → error engine_down", () => {
    expect(reducer(loading, { type: "failed" })).toEqual({ phase: "error", code: "engine_down" });
  });

  test("toggle y selectAll", () => {
    const p = reducer(loading, { type: "resolved", result: picker, at: 5 }) as Extract<DownloaderState, { phase: "picker" }>;
    const without1 = reducer(p, { type: "toggle", index: 1 });
    expect(without1).toMatchObject({ selected: [0, 2] });
    expect(reducer(without1, { type: "toggle", index: 1 })).toMatchObject({ selected: [0, 1, 2] });
    expect(reducer(without1, { type: "selectAll" })).toMatchObject({ selected: [0, 1, 2] });
    expect(reducer(p, { type: "selectAll" })).toMatchObject({ selected: [] });
    expect(reducer(p, { type: "toggle", index: 9 })).toBe(p);
  });

  test("reset vuelve a idle", () => {
    expect(reducer(loading, { type: "reset" })).toEqual({ phase: "idle" });
  });

  test("refreshed renueva los enlaces y la hora sin perder la selección", () => {
    const p = reducer(loading, { type: "resolved", result: picker, at: 5 });
    const partial = reducer(p, { type: "toggle", index: 0 });
    const fresh: ResolveResult = {
      ...picker,
      items: picker.items.map((i, n) => ({ ...i, url: `https://m/new-${n}` })),
    };
    const refreshed = reducer(partial, { type: "refreshed", result: fresh, at: 900_000 });
    expect(refreshed).toMatchObject({ phase: "picker", selected: [1, 2], resolvedAt: 900_000 });
    expect((refreshed as Extract<DownloaderState, { phase: "picker" }>).items[0].url).toBe("https://m/new-0");
    const s = reducer(loading, { type: "resolved", result: single, at: 5 });
    expect(
      reducer(s, { type: "refreshed", result: { status: "error", code: "private_or_gone" }, at: 9 }),
    ).toEqual({ phase: "error", code: "private_or_gone" });
  });

  test("caduca a los 8 minutos", () => {
    expect(STALE_AFTER_MS).toBe(480_000);
    const s = reducer(loading, { type: "resolved", result: single, at: 0 });
    expect(isStale(s, 479_999)).toBe(false);
    expect(isStale(s, 480_000)).toBe(true);
    expect(isStale(loading, 10_000_000)).toBe(false);
  });

  test("lo que trae el botón de Instagram se muestra desde cualquier fase y no caduca", () => {
    const story = "https://www.instagram.com/stories/natgeo/1/";
    for (const from of [initialState, loading, { phase: "error", code: "login_required" } as DownloaderState]) {
      const s = reducer(from, { type: "handedOver", result: single, at: 0, url: story });
      expect(s).toEqual({ phase: "single", file: single.file, resolvedAt: 0, url: story, lasting: true });
      expect(isStale(s, 10_000_000)).toBe(false);
    }
    const p = reducer(initialState, { type: "handedOver", result: picker, at: 0, url: story });
    expect(p).toMatchObject({ phase: "picker", selected: [0, 1, 2], lasting: true });
  });
});
