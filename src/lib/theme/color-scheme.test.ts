import { describe, expect, test } from "bun:test";
import { nextScheme, parseStoredScheme } from "./color-scheme";

describe("parseStoredScheme", () => {
  test("solo acepta light y dark", () => {
    expect(parseStoredScheme("light")).toBe("light");
    expect(parseStoredScheme("dark")).toBe("dark");
    expect(parseStoredScheme("light dark")).toBeNull();
    expect(parseStoredScheme("")).toBeNull();
    expect(parseStoredScheme(null)).toBeNull();
    expect(parseStoredScheme(undefined)).toBeNull();
  });
});

describe("nextScheme", () => {
  test("con sistema claro, alterna entre oscuro guardado y volver al sistema", () => {
    expect(nextScheme(null, "light")).toEqual({ stored: "dark", meta: "dark" });
    expect(nextScheme("dark", "light")).toEqual({ stored: null, meta: "light dark" });
  });

  test("con sistema oscuro, alterna entre claro guardado y volver al sistema", () => {
    expect(nextScheme(null, "dark")).toEqual({ stored: "light", meta: "light" });
    expect(nextScheme("light", "dark")).toEqual({ stored: null, meta: "light dark" });
  });

  test("si el sistema cambia para coincidir con el guardado, pulsar vuelve al opuesto y lo guarda", () => {
    // Pinned dark while OS was light; OS later turns dark -> toggling picks light (opposite of rendered) and stores it.
    expect(nextScheme("dark", "dark")).toEqual({ stored: "light", meta: "light" });
    expect(nextScheme("light", "light")).toEqual({ stored: "dark", meta: "dark" });
  });
});
