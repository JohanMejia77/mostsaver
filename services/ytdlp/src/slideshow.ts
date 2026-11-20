/**
 * The video of a TikTok photo post: its photos one after another over its
 * whole sound, at 24 frames per second, in the photos' own shape (up to
 * 1080p), so no black bars frame them. The sound's length is split evenly
 * between the photos, and each photo hands over to the next with a horizontal
 * slide eased in and out, centred on the boundary between their shares, so
 * every photo is on screen for the same time.
 */

export const SLIDESHOW_FPS = 24;
/** 1080p at most: the short side up to 1080 pixels and the long one up to 1920. */
export const MAX_SHORT_SIDE = 1080;
export const MAX_LONG_SIDE = 1920;
/** Shapes this close (3 %) count as the same: such a photo fills the frame, losing at most 3 % of an edge. */
export const SAME_SHAPE = 0.03;
/** Without a sound, each photo stays this long. */
export const SILENT_PHOTO_SECONDS = 3;
/** The longest slide; a slide never takes more than this share of a photo's time. */
export const MAX_SLIDE_SECONDS = 0.5;
export const SLIDE_SHARE = 0.3;
/** Below this many frames per photo there is no room for a slide: photos cut. */
const MIN_FRAMES_FOR_SLIDE = 3;
/** TikTok's sounds last 10 minutes at most: a longer file is not a post's sound. */
export const MAX_VIDEO_SECONDS = 600;

export interface SlideshowPlan {
  /** Frames in the whole video: the sound's length at 24 fps. */
  frames: number;
  /** Per photo, in order, the frames it stays still. */
  holds: number[];
  /** Frames of each slide between two photos (0: they cut). */
  slide: number;
}

/** A photo's size in pixels, as ffprobe reads it. */
export interface PhotoSize {
  width: number;
  height: number;
}

/**
 * The video's frame and how each photo goes into it: "fill" when the photo
 * has the frame's shape, "blur" when it does not (then it is shown whole over
 * a blurred copy of itself, never over black).
 */
export interface SlideshowLayout {
  width: number;
  height: number;
  fit: ("fill" | "blur")[];
}

/**
 * Frame counts for `count` photos over `seconds`. Counts come from rounded
 * cumulative times, so they add up to exactly `frames`.
 */
export function planSlideshow(seconds: number, count: number): SlideshowPlan {
  if (!(seconds > 0) || !Number.isInteger(count) || count < 1) throw new Error("invalid slideshow");
  const fps = SLIDESHOW_FPS;
  const frames = Math.max(count, Math.round(seconds * fps));
  const share = frames / count; // frames per photo
  const slide =
    count > 1 && share >= MIN_FRAMES_FOR_SLIDE
      ? Math.max(1, Math.round(Math.min(MAX_SLIDE_SECONDS * fps, SLIDE_SHARE * share)))
      : 0;
  // Slide k (into photo k+1) starts half a slide before the boundary (k+1)·share.
  const starts = Array.from({ length: count - 1 }, (_, k) => Math.round((k + 1) * share - slide / 2));
  const holds = Array.from({ length: count }, (_, k) => {
    const from = k === 0 ? 0 : starts[k - 1] + slide;
    const to = k === count - 1 ? frames : starts[k];
    return to - from;
  });
  return { frames, holds, slide };
}

const shapeOf = (size: PhotoSize) => size.width / size.height;
const sameShape = (a: number, b: number) => Math.abs(a / b - 1) <= SAME_SHAPE;
const even = (value: number) => Math.max(2, 2 * Math.round(value / 2));

/**
 * The video takes the shape most of the photos share (the first photo's
 * shape on a tie) and the size of the largest of them, brought down to 1080p
 * and never enlarged. Photos of that shape fill the frame; the others are
 * shown whole over a blurred copy of themselves.
 */
export function planLayout(sizes: PhotoSize[]): SlideshowLayout {
  if (sizes.length === 0 || sizes.some((size) => !(size.width > 0 && size.height > 0))) {
    throw new Error("invalid photo sizes");
  }
  const groups: { shape: number; members: PhotoSize[] }[] = [];
  for (const size of sizes) {
    const group = groups.find((candidate) => sameShape(shapeOf(size), candidate.shape));
    if (group) group.members.push(size);
    else groups.push({ shape: shapeOf(size), members: [size] });
  }
  // Most members wins; on a tie the earlier group (the first photo's) stays.
  const chosen = groups.reduce((best, group) => (group.members.length > best.members.length ? group : best));
  const largest = chosen.members.reduce((best, size) =>
    size.width * size.height > best.width * best.height ? size : best,
  );
  const landscape = largest.width > largest.height;
  const [maxWidth, maxHeight] = landscape ? [MAX_LONG_SIDE, MAX_SHORT_SIDE] : [MAX_SHORT_SIDE, MAX_LONG_SIDE];
  const scale = Math.min(1, maxWidth / largest.width, maxHeight / largest.height);
  const width = even(largest.width * scale);
  const height = even(largest.height * scale);
  const frame = width / height;
  return { width, height, fit: sizes.map((size) => (sameShape(shapeOf(size), frame) ? "fill" : "blur")) };
}

/** How long the video lasts: the sound's whole length, or a few seconds per photo without one. */
export function videoSeconds(soundSeconds: number | undefined, count: number): number {
  return soundSeconds && soundSeconds > 0 ? soundSeconds : count * SILENT_PHOTO_SECONDS;
}

export interface SlideshowFiles {
  /** The photos, in order, as local files. */
  photos: string[];
  /** The sound as a local file, and whether it is AAC already (then it is copied as it is). */
  audio?: { path: string; aac: boolean };
  /** Where the MP4 is written; it must be seekable for +faststart. */
  output: string;
}

/** Eased progress of a slide's frame n: (n+1)/(slide+1) through a smoothstep, never 0 or 1. */
function easedOffset(width: number, slide: number): string {
  const u = `((n+1)/${slide + 1})`;
  return `${width}*${u}*${u}*(3-2*${u})`;
}

/** One photo made into one frame of the video, once: filled, or whole over a blurred copy of itself. */
function compose(k: number, layout: SlideshowLayout): string {
  const { width: W, height: H } = layout;
  const fill = `scale=w=${W}:h=${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H}`;
  if (layout.fit[k] === "fill") return `[${k}:v]${fill},setsar=1,format=yuv420p`;
  return (
    `[${k}:v]split=2[b${k}][f${k}];` +
    `[b${k}]${fill},gblur=sigma=40,eq=brightness=-0.06[bb${k}];` +
    `[f${k}]scale=w=${W}:h=${H}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos[ff${k}];` +
    `[bb${k}][ff${k}]overlay=x=(W-w)/2:y=(H-h)/2,setsar=1,format=yuv420p`
  );
}

/**
 * The filter graph: each photo is composed once; a still stretch repeats that
 * frame (no redrawing), and a slide moves a frame-wide window across the two
 * photos side by side.
 */
export function slideshowGraph(plan: SlideshowPlan, layout: SlideshowLayout): string {
  const { holds, slide } = plan;
  const count = holds.length;
  if (layout.fit.length !== count) throw new Error("one layout per photo");
  const W = layout.width;
  const H = layout.height;
  const fps = SLIDESHOW_FPS;
  const parts: string[] = [];
  const uses = holds.map((hold, k) => (hold > 0 ? 1 : 0) + (slide > 0 ? (k > 0 ? 1 : 0) + (k < count - 1 ? 1 : 0) : 0));
  holds.forEach((_, k) => {
    if (uses[k] === 0) return;
    const outs = Array.from({ length: uses[k] }, (_, u) => `[p${k}u${u}]`).join("");
    parts.push(`${compose(k, layout)},split=${uses[k]}${outs}`);
  });
  const taken = holds.map(() => 0);
  const take = (k: number) => `[p${k}u${taken[k]++}]`;
  // Repeat one frame `count` times at exactly 24 fps (refcounted copies, no redrawing).
  const repeat = (count: number) => `loop=loop=${count - 1}:size=1:start=0,settb=1/${fps},setpts=N`;
  const segments: string[] = [];
  holds.forEach((hold, k) => {
    if (hold > 0) {
      parts.push(`${take(k)}${repeat(hold)}[h${k}]`);
      segments.push(`[h${k}]`);
    }
    if (slide > 0 && k < count - 1) {
      parts.push(
        `${take(k)}${take(k + 1)}hstack=inputs=2,${repeat(slide)},crop=w=${W}:h=${H}:y=0:x='${easedOffset(W, slide)}'[s${k}]`,
      );
      segments.push(`[s${k}]`);
    }
  });
  // fps= only states the rate the timestamps already have; an output -r would shift every frame by one.
  parts.push(`${segments.join("")}concat=n=${segments.length}:v=1:a=0,fps=${fps}[video]`);
  return parts.join(";");
}

/**
 * ffmpeg's arguments for the video: local inputs only, H.264 at 24 fps
 * (ultrafast: still photos need few bits, and it plays everywhere), the sound
 * copied when it is AAC or turned into AAC, `+faststart` for phones' players,
 * and progress lines on stdout ("frame=…").
 */
export function slideshowArgs(
  plan: SlideshowPlan,
  layout: SlideshowLayout,
  files: SlideshowFiles,
  options: { threads: number },
): string[] {
  const count = plan.holds.length;
  if (files.photos.length !== count) throw new Error("one file per photo");
  const input = (path: string) => ["-protocol_whitelist", "file", "-i", path];
  return [
    "-hide_banner",
    "-nostdin",
    "-loglevel",
    "error",
    "-nostats",
    "-progress",
    "pipe:1",
    ...files.photos.flatMap(input),
    ...(files.audio ? input(files.audio.path) : []),
    "-filter_complex_threads",
    "1",
    "-filter_complex",
    slideshowGraph(plan, layout),
    "-map",
    "[video]",
    ...(files.audio ? ["-map", `${count}:a:0`] : []),
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-crf",
    "20",
    "-g",
    String(10 * SLIDESHOW_FPS),
    "-pix_fmt",
    "yuv420p",
    "-frames:v",
    String(plan.frames),
    "-threads",
    String(options.threads),
    ...(files.audio ? (files.audio.aac ? ["-c:a", "copy"] : ["-c:a", "aac", "-b:a", "192k"]) : []),
    "-movflags",
    "+faststart",
    "-f",
    "mp4",
    "-y",
    files.output,
  ];
}
