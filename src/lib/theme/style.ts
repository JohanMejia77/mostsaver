import type { CSSProperties } from "react";
import type { NetworkId, NetworkTheme } from "@/lib/tools/types";

/** Decorative glows behind a network's hero (never under text). */
const NETWORK_GLOWS: Record<NetworkId, { a: string; b: string; c: string }> = {
  tiktok: { a: "#25F4EE", b: "#FE2C55", c: "#a7f3f0" },
  instagram: { a: "#F58529", b: "#DD2A7B", c: "#FEDA77" },
  facebook: { a: "#6FA8FF", b: "#0866FF", c: "#c7dcff" },
  x: { a: "#AAB8C2", b: "#657786", c: "#E1E8ED" },
};

/** CSS variables that recolour a page's accent: button, focus, glows. */
export function themeStyle(theme: NetworkTheme, network?: NetworkId): CSSProperties {
  const vars: Record<string, string> = {
    "--accent-from": theme.from,
    "--accent-via": theme.via ?? theme.from,
    "--accent-to": theme.to,
    "--accent-ink": theme.ink,
  };
  if (theme.lift !== undefined) vars["--accent-lift"] = `${Math.round(theme.lift * 100)}%`;
  if (network) {
    const glow = NETWORK_GLOWS[network];
    vars["--glow-a"] = glow.a;
    vars["--glow-b"] = glow.b;
    vars["--glow-c"] = glow.c;
  }
  return vars as CSSProperties;
}
