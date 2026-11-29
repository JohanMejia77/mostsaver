/** Interface glyphs: one line set, inline, in the text colour. */
type GlyphProps = { size?: number; className?: string };

const base = (size: number) => ({
  viewBox: "0 0 24 24",
  width: size,
  height: size,
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.75,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
});

export function DownloadGlyph({ size = 18, className }: GlyphProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M12 4v11m-5-5 5 5 5-5M5 19h14" />
    </svg>
  );
}

export function CheckGlyph({ size = 16, className }: GlyphProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  );
}

export function PlayGlyph({ size = 22, className }: GlyphProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M8 5.5v13l10.5-6.5z" fill="currentColor" />
    </svg>
  );
}

export function ImageGlyph({ size = 22, className }: GlyphProps) {
  return (
    <svg {...base(size)} className={className}>
      <rect x="3.5" y="4.5" width="17" height="15" rx="3" />
      <path d="m4 17 5-5 4 4 2.5-2.5L20 18" />
      <circle cx="15.5" cy="9" r="1.5" />
    </svg>
  );
}

export function AudioGlyph({ size = 22, className }: GlyphProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M9 17.5V6l10-2v11.5" />
      <circle cx="6.5" cy="17.5" r="2.5" />
      <circle cx="16.5" cy="15.5" r="2.5" />
    </svg>
  );
}

export function LinkGlyph({ size = 18, className }: GlyphProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
      <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
    </svg>
  );
}

export function BookmarkGlyph({ size = 18, className }: GlyphProps) {
  return (
    <svg {...base(size)} className={className}>
      <path d="M7.5 4.5h9a1 1 0 0 1 1 1v14l-5.5-3.6-5.5 3.6v-14a1 1 0 0 1 1-1z" />
    </svg>
  );
}
