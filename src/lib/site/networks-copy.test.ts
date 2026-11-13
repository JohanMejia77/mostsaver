import { describe, expect, test } from "bun:test";
import { liveNetworkNames, withNetworks } from "./networks-copy";

describe("liveNetworkNames", () => {
  test("solo las redes con herramientas live, en orden de presentación", () => {
    expect(liveNetworkNames()).toEqual(["TikTok", "Instagram", "Facebook", "X"]);
  });
});

describe("withNetworks", () => {
  test("lista con «y» / «and» y con «o» / «or» según el idioma", () => {
    const names = ["TikTok", "Instagram", "Facebook", "X"];
    expect(withNetworks("de {networks}.", "es", names)).toBe("de TikTok, Instagram, Facebook y X.");
    expect(withNetworks("from {networks}.", "en", names)).toBe("from TikTok, Instagram, Facebook, and X.");
    expect(withNetworks("de {networksOr}", "es", ["Instagram", "X"])).toBe("de Instagram o X");
    expect(withNetworks("a {networksOr} link", "en", ["Instagram", "Facebook", "X"])).toBe(
      "a Instagram, Facebook, or X link",
    );
  });

  test("usa las redes live por defecto y deja intacto el texto sin marcas", () => {
    expect(withNetworks("{networks}", "es")).toBe("TikTok, Instagram, Facebook y X");
    expect(withNetworks("Sin marcas", "en")).toBe("Sin marcas");
  });
});
