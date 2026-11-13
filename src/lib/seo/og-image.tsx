import { ImageResponse } from "next/og";
import type { NetworkTheme } from "@/lib/tools/types";

export const OG_SIZE = { width: 1200, height: 630 };

/** The share card: the page's headline on its accent gradient, the wordmark at the foot. */
export function renderOgImage({
  title,
  kicker,
  theme,
}: {
  title: string;
  kicker: string;
  theme: NetworkTheme;
}) {
  const stops = [theme.from, theme.via, theme.to].filter(Boolean).join(", ");
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: 72,
          background: `linear-gradient(135deg, ${stops})`,
          color: theme.ink,
        }}
      >
        <div style={{ display: "flex", fontSize: 30, letterSpacing: "-0.01em", opacity: 0.85 }}>{kicker}</div>
        <div style={{ display: "flex", fontSize: 76, lineHeight: 1.05, letterSpacing: "-0.035em", maxWidth: 980 }}>
          {title}
        </div>
        <div style={{ display: "flex", fontSize: 34, letterSpacing: "-0.02em" }}>TodoSaver</div>
      </div>
    ),
    OG_SIZE,
  );
}
