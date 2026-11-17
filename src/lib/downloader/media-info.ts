/** "1:05" or "1:02:03"; null when the file does not say how long it is (a live remux). */
export function formatDuration(seconds: number): string | null {
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const total = Math.max(1, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** "MP4" from "clip.mp4"; null when the name has no usable extension. */
export function formatLabel(filename: string): string | null {
  const match = /\.([a-z0-9]{2,5})$/i.exec(filename);
  return match ? match[1].toUpperCase() : null;
}

/** "1080 × 1920"; null until the browser knows the size. */
export function formatResolution(width: number, height: number): string | null {
  return width > 0 && height > 0 ? `${width} × ${height}` : null;
}
