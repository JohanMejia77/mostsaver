import { describe, expect, test } from "bun:test";
import { formatDuration, formatLabel, formatResolution } from "./media-info";

describe("formatDuration", () => {
  test("minutos y segundos", () => {
    expect(formatDuration(65.4)).toBe("1:05");
    expect(formatDuration(9)).toBe("0:09");
  });
  test("un video de menos de un segundo no dura 0:00", () => {
    expect(formatDuration(0.3)).toBe("0:01");
  });
  test("con horas", () => {
    expect(formatDuration(3723)).toBe("1:02:03");
  });
  test("sin duración conocida", () => {
    expect(formatDuration(Infinity)).toBeNull();
    expect(formatDuration(NaN)).toBeNull();
    expect(formatDuration(0)).toBeNull();
  });
});

test("formatLabel lee la extensión", () => {
  expect(formatLabel("tiktok-123.mp4")).toBe("MP4");
  expect(formatLabel("photo.JPEG")).toBe("JPEG");
  expect(formatLabel("file")).toBeNull();
});

test("formatResolution espera a tener tamaño", () => {
  expect(formatResolution(1080, 1920)).toBe("1080 × 1920");
  expect(formatResolution(0, 0)).toBeNull();
});
