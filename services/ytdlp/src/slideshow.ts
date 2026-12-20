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
  const fill = `scale=w=${W}:h=${H}:force_original_aspect_ratio=increase:flags=lanczos:out_range=tv:out_color_matrix=bt709,crop=${W}:${H}`;
  if (layout.fit[k] === "fill") return `[${k}:v]${fill},setsar=1,format=yuv420p`;
  // A sigma=40 Gaussian blur removes all high spatial frequencies, so blurring at
  // 1/4 resolution with a proportionally scaled sigma produces an indistinguishable
  // frosted backdrop at a fraction of the CPU and filtergraph memory.
  const bw = even(Math.min(W, Math.max(32, W / 4)));
  const bh = even(Math.min(H, Math.max(32, H / 4)));
  const sigma = Math.max(1, Math.round(40 * (bw / W)));
  return (
    `[${k}:v]split=2[b${k}][f${k}];` +
    `[b${k}]scale=w=${bw}:h=${bh}:force_original_aspect_ratio=increase:flags=area:out_range=tv:out_color_matrix=bt709,crop=${bw}:${bh},gblur=sigma=${sigma},eq=brightness=-0.06,scale=${W}:${H}:flags=bilinear[bb${k}];` +
    `[f${k}]scale=w=${W}:h=${H}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos:out_range=tv:out_color_matrix=bt709[ff${k}];` +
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
 * ffmpeg's arguments for the video: local inputs only, compact H.264 High at
 * 24 fps (`veryfast` + CRF 24 + `aq-mode=2`, ~4× smaller than `ultrafast` with
 * crisp stills and clean BT.709 TV-range colors for QuickTime, iOS, Android,
 * and Windows), the sound copied when it is AAC or encoded to 128 kb/s AAC,
 * `+faststart` for instant playback, and progress lines on stdout.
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
    "veryfast",
    "-crf",
    "24",
    "-x264-params",
    "aq-mode=2",
    "-g",
    String(10 * SLIDESHOW_FPS),
    "-pix_fmt",
    "yuv420p",
    "-chroma_sample_location",
    "left",
    "-color_range",
    "tv",
    "-colorspace",
    "bt709",
    "-color_primaries",
    "bt709",
    "-color_trc",
    "bt709",
    "-frames:v",
    String(plan.frames),
    "-threads",
    String(options.threads),
    ...(files.audio ? (files.audio.aac ? ["-c:a", "copy"] : ["-c:a", "aac", "-b:a", "128k"]) : []),
    "-movflags",
    "+faststart",
    "-f",
    "mp4",
    "-y",
    files.output,
  ];
}

/** One ffmpeg run over part of the video: the photos it reads and its share of the plan. */
export interface SlideshowPass {
  /** The post's photos it reads, by index; after the first run, the first one only slides out. */
  photos: number[];
  /** Its part of the plan: its frames, a hold per photo it reads (0 for the one sliding out), the slide. */
  plan: SlideshowPlan;
}

/**
 * The video cut into runs of `perPass` photos each: ffmpeg decodes every
 * input of a run at once (about 11 MB a photo at 1080p), so a 35-photo post
 * made in one run held some 490 MB. A run after the first opens with the
 * slide out of the previous run's last photo, so the runs, one after another,
 * have exactly the frames of the whole video. When every photo fits in one
 * run, that run is the whole plan.
 */
export function planPasses(plan: SlideshowPlan, perPass: number): SlideshowPass[] {
  const count = plan.holds.length;
  const size = Math.max(1, Math.floor(perPass));
  const passes: SlideshowPass[] = [];
  for (let first = 0; first < count; first += size) {
    const last = Math.min(count, first + size) - 1;
    const lead = first > 0 && plan.slide > 0 ? 1 : 0;
    const photos = Array.from({ length: last - first + 1 + lead }, (_, n) => first - lead + n);
    const holds = photos.map((photo, n) => (n < lead ? 0 : plan.holds[photo]));
    const slides = plan.slide > 0 ? (photos.length - 1) * plan.slide : 0;
    passes.push({ photos, plan: { frames: holds.reduce((sum, hold) => sum + hold, 0) + slides, holds, slide: plan.slide } });
  }
  return passes;
}

/** The runs' videos, listed by name in an ffconcat file in their folder, and the post's sound. */
export interface JoinFiles {
  list: string;
  audio?: { path: string; aac: boolean };
  output: string;
}

/** The ffconcat file for `joinArgs`: the runs' videos by name, in order, in the list's own folder. */
export function joinList(names: string[]): string {
  return ["ffconcat version 1.0", ...names.map((name) => `file ${name}`), ""].join("\n");
}

/** Keyframe interval (in output frames) for slideshow seeking: 10 s at 24 fps. */
export const SLIDESHOW_KEYINT = 10 * SLIDESHOW_FPS;

/**
 * Compact encoding plan for a slideshow pass: every hold is encoded as 1 frame
 * and later expanded with bit-exact H.264 P-skip slices (`h264-skip.ts`),
 * while slide transitions keep all their frames.
 */
export interface CompactSlideshowPlan {
  /** Number of unique frames FFmpeg actually encodes for this pass. */
  frames: number;
  /** Compact frame index -> total output frames for that hold (including the encoded frame). */
  holdCounts: Map<number, number>;
  /** Compact frame indices where x264 forces an IDR keyframe (always starts with 0). */
  keyframes: number[];
  /** True when P-skip expansion removes at least one redundant hold frame. */
  expandable: boolean;
}

export function planCompactSlideshow(plan: SlideshowPlan): CompactSlideshowPlan {
  const { holds, slide } = plan;
  const count = holds.length;
  const holdCounts = new Map<number, number>();
  const keyframes: number[] = [];
  let compactIdx = 0;
  let outputSinceKf = 0;

  for (let k = 0; k < count; k += 1) {
    const hold = holds[k];
    if (hold > 0) {
      holdCounts.set(compactIdx, hold);
      // Always keyframe frame 0, any photo held >= 1 s (crisp I-frame quality &
      // instant seeking to every photo), or whenever >= 10 s elapsed since last IDR.
      if (compactIdx === 0 || hold >= SLIDESHOW_FPS || outputSinceKf >= SLIDESHOW_KEYINT) {
        keyframes.push(compactIdx);
        outputSinceKf = 0;
      }
      compactIdx += 1;
      outputSinceKf += hold;
    }
    if (slide > 0 && k < count - 1) {
      if (compactIdx === 0) {
        keyframes.push(0);
        outputSinceKf = 0;
      }
      compactIdx += slide;
      outputSinceKf += slide;
    }
  }

  return {
    frames: compactIdx,
    holdCounts,
    keyframes,
    expandable: compactIdx < plan.frames,
  };
}

/**
 * Compact filter graph: emits only 1 frame per hold (to be expanded via
 * H.264 P-skip slices) and all `slide` frames per transition, then assigns
 * monotonic 1/24 s timestamps after `concat` so 1-frame holds never collide.
 */
export function compactSlideshowGraph(plan: SlideshowPlan, layout: SlideshowLayout): string {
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
  const segments: string[] = [];
  holds.forEach((hold, k) => {
    if (hold > 0) {
      parts.push(`${take(k)}settb=1/${fps},setpts=0[h${k}]`);
      segments.push(`[h${k}]`);
    }
    if (slide > 0 && k < count - 1) {
      parts.push(
        `${take(k)}${take(k + 1)}hstack=inputs=2,loop=loop=${slide - 1}:size=1:start=0,crop=w=${W}:h=${H}:y=0:x='${easedOffset(W, slide)}'[s${k}]`,
      );
      segments.push(`[s${k}]`);
    }
  });
  if (segments.length === 1) {
    // A single 1-frame segment needs `loop=0` before `fps=24` so ffmpeg never drops it.
    parts.push(`${segments[0]}loop=loop=0:size=1:start=0,settb=1/${fps},setpts=N,fps=${fps}[video]`);
  } else {
    parts.push(`${segments.join("")}concat=n=${segments.length}:v=1:a=0,settb=1/${fps},setpts=N,fps=${fps}[video]`);
  }
  return parts.join(";");
}

/**
 * ffmpeg arguments for a compact Annex-B H.264 pass (`superfast` CRF 23,
 * `mbtree=1`, `rc-lookahead=5`, `bframes=0`, `ref=1`, `weightp=0`, `slices=1`):
 * emits `pic_order_cnt_type=2` single-slice High-profile frames ready for
 * zero-loss P-skip expansion (`h264-skip.ts`) at 5×–50× lower CPU and ~45 %
 * lower peak RAM than encoding every static frame.
 */
export function compactSlideshowArgs(
  plan: SlideshowPlan,
  layout: SlideshowLayout,
  files: { photos: string[]; output: string },
  options: { threads: number },
): string[] {
  const count = plan.holds.length;
  if (files.photos.length !== count) throw new Error("one file per photo");
  const compact = planCompactSlideshow(plan);
  const input = (path: string) => ["-protocol_whitelist", "file", "-i", path];
  const forceKeyFrames =
    compact.keyframes.length > 1
      ? ["-force_key_frames", `expr:${compact.keyframes.map((frame) => `eq(n,${frame})`).join("+")}`]
      : [];
  return [
    "-hide_banner",
    "-nostdin",
    "-loglevel",
    "error",
    "-nostats",
    "-progress",
    "pipe:1",
    ...files.photos.flatMap(input),
    "-filter_complex_threads",
    "1",
    "-filter_complex",
    compactSlideshowGraph(plan, layout),
    "-map",
    "[video]",
    "-c:v",
    "libx264",
    "-preset",
    "superfast",
    "-crf",
    "23",
    "-x264-params",
    `aq-mode=2:bframes=0:ref=1:weightp=0:rc-lookahead=5:mbtree=1:scenecut=0:keyint=${SLIDESHOW_KEYINT}:min-keyint=1:slices=1:chromaloc=0:colorprim=bt709:transfer=bt709:colormatrix=bt709:fullrange=off:sar=1/1`,
    ...forceKeyFrames,
    "-pix_fmt",
    "yuv420p",
    "-chroma_sample_location",
    "left",
    "-color_range",
    "tv",
    "-colorspace",
    "bt709",
    "-color_primaries",
    "bt709",
    "-color_trc",
    "bt709",
    "-frames:v",
    String(compact.frames),
    "-threads",
    String(options.threads),
    "-f",
    "h264",
    "-y",
    files.output,
  ];
}

/**
 * ffmpeg arguments to wrap the expanded constant-24-fps Annex-B H.264 stream
 * with the optional audio track into a `+faststart` MP4 without re-encoding
 * video (`-c:v copy`). Local files only.
 */
export function muxSlideshowArgs(files: { video: string; audio?: { path: string; aac: boolean }; output: string }): string[] {
  const input = (path: string) => ["-protocol_whitelist", "file", "-i", path];
  return [
    "-hide_banner",
    "-nostdin",
    "-loglevel",
    "error",
    "-nostats",
    "-r",
    String(SLIDESHOW_FPS),
    "-f",
    "h264",
    ...input(files.video),
    ...(files.audio ? input(files.audio.path) : []),
    "-map",
    "0:v:0",
    ...(files.audio ? ["-map", "1:a:0"] : []),
    "-c:v",
    "copy",
    ...(files.audio ? (files.audio.aac ? ["-c:a", "copy"] : ["-c:a", "aac", "-b:a", "128k"]) : []),
    "-movflags",
    "+faststart",
    "-f",
    "mp4",
    "-y",
    files.output,
  ];
}

/**
 * ffmpeg's arguments to put the runs' videos one after another without
 * encoding them again (each run opens with a keyframe), under the sound,
 * copied when it is AAC or turned into AAC, with `+faststart`. Local files
 * only, and the concat demuxer's safe mode: plain names in the list's folder.
 */
export function joinArgs(files: JoinFiles): string[] {
  const input = (path: string) => ["-protocol_whitelist", "file", "-i", path];
  return [
    "-hide_banner",
    "-nostdin",
    "-loglevel",
    "error",
    "-nostats",
    "-f",
    "concat",
    ...input(files.list),
    ...(files.audio ? input(files.audio.path) : []),
    "-map",
    "0:v",
    ...(files.audio ? ["-map", "1:a:0"] : []),
    "-c:v",
    "copy",
    ...(files.audio ? (files.audio.aac ? ["-c:a", "copy"] : ["-c:a", "aac", "-b:a", "128k"]) : []),
    "-movflags",
    "+faststart",
    "-f",
    "mp4",
    "-y",
    files.output,
  ];
}
