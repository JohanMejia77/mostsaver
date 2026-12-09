/** A call in a stack trace, as Sentry reads it. */
export type StackFrame = {
  filename: string;
  function?: string;
  lineno?: number;
  colno?: number;
  in_app?: boolean;
};

/** Sentry keeps 50 frames; the calls nearest the error matter most. */
const MAX_FRAMES = 50;
const MAX_LINE_LENGTH = 1000;

// V8 (Chrome, Edge, Android browsers, Node.js): "    at fn (file:1:2)" or "    at file:1:2".
const V8_FRAME = /^\s*at (.+)$/;
// JavaScriptCore and SpiderMonkey (Safari, every browser on iOS, Firefox): "fn@file:1:2".
const GECKO_FRAME = /^\s*([^@]*)@(.+)$/;
const LINE_AND_COLUMN = /^(.*?):(\d+):(\d+)$/;
const LINE_ONLY = /^(.*?):(\d+)$/;

function locatedFrame(location: string, fn: string | undefined): StackFrame {
  const frame: StackFrame = { filename: location };
  const full = LINE_AND_COLUMN.exec(location);
  const lineOnly = full ? null : LINE_ONLY.exec(location);
  if (full) {
    frame.filename = full[1];
    frame.lineno = Number(full[2]);
    frame.colno = Number(full[3]);
  } else if (lineOnly) {
    frame.filename = lineOnly[1];
    frame.lineno = Number(lineOnly[2]);
  }
  if (fn) frame.function = fn;
  return frame;
}

function v8Frame(text: string): StackFrame {
  let fn: string | undefined;
  let location = text;
  const named = /^(.*?) \((.*)\)$/.exec(text);
  if (named) {
    fn = named[1];
    location = named[2];
  }
  if (fn?.startsWith("async ")) fn = fn.slice("async ".length);
  // "eval at fn (file:1:2), <anonymous>:3:4": the file the code was evaluated in.
  if (location.startsWith("eval at ")) {
    location = /\(([^()\s]+:\d+:\d+)\)/.exec(location)?.[1] ?? "<anonymous>";
  }
  // "native", "index 0" (Promise.all), "<anonymous>": no file to point at.
  if (!/:\d+$/.test(location) && !location.includes("/")) location = "<anonymous>";
  return locatedFrame(location, fn);
}

function geckoFrame(fnPart: string, location: string): StackFrame {
  // Firefox marks the callers an `await` came back to with "async*".
  const fn = fnPart.replace(/^async\*/, "").trim() || undefined;
  // Firefox: "file line 2 > eval:1:5" (or "> Function"): the file that ran it.
  const evaluated = / line \d+ > (?:eval|Function)\b/.exec(location);
  return locatedFrame(evaluated ? location.slice(0, evaluated.index) : location, fn);
}

/**
 * The frames of an `error.stack`, outermost call first as Sentry lists them,
 * from V8 (Chrome, Android, Node.js), JavaScriptCore (Safari, every browser on
 * iOS) and SpiderMonkey (Firefox). Lines that are not frames, such as the
 * message V8 puts first, are skipped.
 */
export function parseStack(stack: unknown): StackFrame[] {
  if (typeof stack !== "string" || !stack) return [];
  const lines = stack.split("\n", 200);
  const v8 = lines.some((line) => V8_FRAME.test(line));
  const frames: StackFrame[] = [];
  for (const line of lines) {
    if (frames.length === MAX_FRAMES) break;
    if (line.length > MAX_LINE_LENGTH) continue;
    if (v8) {
      const match = V8_FRAME.exec(line);
      if (match) frames.push(v8Frame(match[1].trim()));
    } else {
      const match = GECKO_FRAME.exec(line);
      if (match) frames.push(geckoFrame(match[1], match[2].trim()));
    }
  }
  return frames.reverse();
}

/**
 * Turbopack's debug-ID polyfill (on when the build uploads source maps, see
 * next.config.ts) files each bundle's ID in `globalThis._debugIds` under a
 * stack taken inside that bundle, whose innermost frame names the file.
 */
export function debugIdsByFile(registry: unknown): Map<string, string> {
  const files = new Map<string, string>();
  if (!registry || typeof registry !== "object") return files;
  for (const [stack, id] of Object.entries(registry)) {
    if (typeof id !== "string") continue;
    const frames = parseStack(stack);
    const own = frames[frames.length - 1];
    if (own) files.set(own.filename, id);
  }
  return files;
}

export type DebugImage = { type: "sourcemap"; code_file: string; debug_id: string };

/** The debug IDs of the files a stack went through: how Sentry finds their source maps. */
export function debugImages(frames: readonly StackFrame[], ids: ReadonlyMap<string, string>): DebugImage[] {
  const images = new Map<string, DebugImage>();
  for (const { filename } of frames) {
    const id = ids.get(filename);
    if (id && !images.has(filename)) images.set(filename, { type: "sourcemap", code_file: filename, debug_id: id });
  }
  return [...images.values()];
}
