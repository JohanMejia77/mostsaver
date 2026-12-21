"use client";

import { type Ref, useEffect, useRef, useSyncExternalStore } from "react";
import {
  DEFAULT_STORY_VIDEO_BROWSER,
  detectStoryVideoBrowser,
  type StoryVideoBrowser,
  type StoryVideoFile,
  type StoryVideos,
} from "@/lib/story-button/video";

/** How much of a video is on screen before it starts by itself. */
const VISIBLE_TO_PLAY = 0.35;

const subscribeNever = () => () => {};

function clientBrowser(): StoryVideoBrowser {
  return detectStoryVideoBrowser(navigator.userAgent);
}

/**
 * The MostSaver button's explainer, where other tools have their link field:
 * on a touch screen the phone flow (vertical), elsewhere the computer flow
 * (horizontal), picked by the same `pointer: coarse` query as the panel's
 * hint, so the page renders both and CSS shows one. Chrome is served by
 * default (matching static HTML) and Safari is selected automatically on the
 * client when the visitor uses Safari on macOS, iOS or iPadOS. Neither has
 * sound, and nothing loads but a poster until one plays. The one on screen
 * starts by itself, muted and once, when it comes into view, unless the
 * visitor asks for reduced motion; its own controls pause and replay it.
 */
export function StoryVideo({ videos, label }: { videos: StoryVideos; label: string }) {
  const browser = useSyncExternalStore(subscribeNever, clientBrowser, () => DEFAULT_STORY_VIDEO_BROWSER);
  const active = videos[browser];
  const phone = useRef<HTMLVideoElement>(null);
  const desktop = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
    const elements = [phone.current, desktop.current].filter(
      (element): element is HTMLVideoElement => element !== null,
    );
    const pauseAll = () => {
      for (const element of elements) element.pause();
    };
    const onMotionChange = (event: MediaQueryListEvent) => {
      if (event.matches) pauseAll();
    };
    reducedMotion.addEventListener("change", onMotionChange);
    if (reducedMotion.matches) {
      pauseAll();
      return () => reducedMotion.removeEventListener("change", onMotionChange);
    }
    // A hidden video never intersects, so only the one shown starts.
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          observer.unobserve(entry.target);
          (entry.target as HTMLVideoElement).play().catch(() => {});
        }
      },
      { threshold: VISIBLE_TO_PLAY },
    );
    for (const element of elements) observer.observe(element);
    return () => {
      observer.disconnect();
      reducedMotion.removeEventListener("change", onMotionChange);
    };
  }, [active.phone.src, active.desktop.src]);

  return (
    <>
      <Video
        key={active.phone.src}
        ref={phone}
        file={active.phone}
        label={label}
        className="hidden max-w-[340px] pointer-coarse:block lg:max-w-[300px]"
      />
      <Video
        key={active.desktop.src}
        ref={desktop}
        file={active.desktop}
        label={label}
        className="block pointer-coarse:hidden"
      />
    </>
  );
}

function Video({
  ref,
  file,
  label,
  className,
}: {
  ref: Ref<HTMLVideoElement>;
  file: StoryVideoFile;
  label: string;
  className: string;
}) {
  return (
    <video
      ref={ref}
      src={file.src}
      poster={file.poster}
      width={file.width}
      height={file.height}
      muted
      loop
      playsInline
      controls
      preload="none"
      aria-label={label}
      className={`h-auto w-full rounded-[2rem] bg-surface-high shadow-[0_24px_60px_-28px_var(--raised-shadow)] ${className}`}
    />
  );
}
