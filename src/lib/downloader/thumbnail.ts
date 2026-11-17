/**
 * How much of a video is read before trying to draw its first frame. Most
 * files give it in the first step; a long or high-bitrate one needs more. Past
 * the last step there is no thumbnail.
 */
export const HEAD_STEPS = [384 * 1024, 1024 * 1024, 2 * 1024 * 1024];

/** How long one try may take to decode a frame before it counts as failed. */
const FRAME_WAIT_MS = 2500;
/** The thumbnail's longest side, in pixels. */
const MAX_EDGE = 960;

export interface VideoThumbnail {
  /** An object URL of the frame, to be revoked by whoever shows it. */
  url: string;
  /** The video's own size and length, not the thumbnail's. */
  width: number;
  height: number;
  duration: number;
}

/**
 * Reads the start of the file behind a download link in growing steps and
 * hands what has arrived to `attempt` until it gives a result; then the
 * transfer stops. Null when no step works, the file ends first or it cannot
 * be read. Rejects only when `signal` aborts.
 */
export async function readHead<T>(
  url: string,
  attempt: (head: Blob) => Promise<T | null>,
  options: { signal?: AbortSignal; steps?: readonly number[]; fetch?: typeof fetch } = {},
): Promise<T | null> {
  const doFetch = options.fetch ?? fetch;
  const steps = options.steps ?? HEAD_STEPS;
  // Ends the transfer once there is a result or no step is left, and when the caller aborts.
  const controller = new AbortController();
  const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
  try {
    const response = await doFetch(url, { signal });
    if (!response.ok || !response.body) return null;
    const type = response.headers.get("content-type") ?? "video/mp4";

    const reader = response.body.getReader();
    const chunks: BlobPart[] = [];
    let size = 0;
    let step = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (value) {
        chunks.push(value);
        size += value.byteLength;
      }
      if (!done && size < steps[step]) continue;
      if (size === 0) return null;
      const result = await attempt(new Blob(chunks, { type }));
      if (result !== null || done) return result;
      step += 1;
      if (step >= steps.length) return null;
    }
  } catch (failure) {
    if (options.signal?.aborted) throw failure;
    return null;
  } finally {
    controller.abort();
  }
}

/**
 * The first frame of a video, drawn from the start of its file, with the size
 * and length the file declares. Null when the browser cannot decode a frame
 * from what it was given (too little of the file, or a format it does not play).
 */
export function grabFrame(head: Blob, signal?: AbortSignal): Promise<VideoThumbnail | null> {
  return new Promise((resolve) => {
    const source = URL.createObjectURL(head);
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";

    let settled = false;
    const finish = (result: VideoThumbnail | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", giveUp);
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(source);
      resolve(result);
    };
    const giveUp = () => finish(null);
    const timer = setTimeout(giveUp, FRAME_WAIT_MS);
    signal?.addEventListener("abort", giveUp, { once: true });
    video.addEventListener("error", giveUp, { once: true });
    video.addEventListener(
      "loadeddata",
      () => {
        const { videoWidth: width, videoHeight: height, duration } = video;
        const canvas = document.createElement("canvas");
        const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(height * scale);
        const context = canvas.getContext("2d");
        if (!context || !canvas.width || !canvas.height) return giveUp();
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(
          (image) => {
            if (settled || !image) return giveUp();
            finish({ url: URL.createObjectURL(image), width, height, duration });
          },
          "image/jpeg",
          0.82,
        );
      },
      { once: true },
    );
    video.src = source;
    // Phones load no frame until a video plays; muted and inline, it may.
    video.play().catch(() => {});
  });
}

/** The thumbnail of the video behind a download link, or null when it has none to show. */
export function loadThumbnail(url: string, signal?: AbortSignal): Promise<VideoThumbnail | null> {
  return readHead(url, (head) => grabFrame(head, signal), { signal });
}
