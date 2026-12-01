"use client";

import { useEffect, useRef } from "react";
import type { StoryVideo as StoryVideoFile } from "@/lib/story-button/video";

/** How much of the video is on screen before it starts by itself. */
const VISIBLE_TO_PLAY = 0.35;

/**
 * The MostSaver button's explainer, where other tools have their link field.
 * It has no sound and nothing loads but its poster until it plays. It starts
 * by itself, muted and once, when it comes into view, unless the visitor asks
 * for reduced motion; its own controls pause and replay it.
 */
export function StoryVideo({ video, label }: { video: StoryVideoFile; label: string }) {
  const ref = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        element.play().catch(() => {});
      },
      { threshold: VISIBLE_TO_PLAY },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [video.src]);

  return (
    <video
      ref={ref}
      src={video.src}
      poster={video.poster}
      width={video.width}
      height={video.height}
      muted
      loop
      playsInline
      controls
      preload="none"
      aria-label={label}
      className="block h-auto w-full max-w-[340px] rounded-[2rem] bg-surface-high shadow-[0_24px_60px_-28px_rgb(74_58_128/0.35)] lg:max-w-[300px]"
    />
  );
}
