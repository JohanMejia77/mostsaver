import type { MediaEngine, PickerItem } from "./types";

function placeholderPhoto(n: number, hue: number): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="480" viewBox="0 0 360 480"><rect width="360" height="480" fill="hsl(${hue} 70% 80%)"/><text x="180" y="250" font-family="sans-serif" font-size="64" text-anchor="middle" fill="hsl(${hue} 50% 30%)">${n}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/**
 * Offline engine for development and tests. The link decides the answer:
 * `picker` → three photos with audio (and, on TikTok, the post as a video),
 * `one-photo` → the same with a single photo, `private` → private_or_gone,
 * `down` → engine_down, anything else → one video.
 * On TikTok it also says whether the post is a story, as the yt-dlp service
 * does: only links with `story` in them are.
 */
export function createMockEngine(): MediaEngine {
  return {
    async resolve({ url }) {
      const href = url.href;
      const tiktok = url.hostname.endsWith("tiktok.com");
      const story = tiktok ? { story: href.includes("story") } : {};
      if (href.includes("private")) {
        return { status: "error", code: "private_or_gone" };
      }
      if (href.includes("down")) {
        return { status: "error", code: "engine_down" };
      }
      if (
        url.hostname.endsWith("facebook.com") &&
        /^\/share(?:\/|$)/i.test(url.pathname) &&
        href.includes("story")
      ) {
        return { status: "error", code: "login_required" };
      }
      const photos = href.includes("picker") ? 3 : href.includes("one-photo") ? 1 : 0;
      if (photos > 0) {
        const items: PickerItem[] = Array.from({ length: photos }, (_, index) => index + 1).map((n) => {
          const photo = placeholderPhoto(n, n * 110);
          return { type: "photo", url: photo, thumb: photo };
        });
        return {
          status: "picker",
          items,
          audio: {
            url: "https://media.invalid/tunnel?id=mock-audio",
            filename: "mock-audio.mp3",
            type: "audio",
          },
          // Only the yt-dlp service turns photo posts into a video, and only on TikTok.
          ...(tiktok
            ? {
                slideshow: {
                  url: "https://media.invalid/tunnel?id=mock-slideshow",
                  filename: "mock-slideshow.mp4",
                  type: "video" as const,
                },
              }
            : {}),
          ...story,
        };
      }
      return {
        status: "single",
        file: {
          url: "https://media.invalid/tunnel?id=mock",
          filename: "mock-video.mp4",
          type: "video",
        },
        audio: {
          url: "https://media.invalid/tunnel?id=mock-audio",
          filename: "mock-video-audio.mp3",
          type: "audio",
        },
        ...story,
      };
    },
  };
}
