"use client";

import { useEffect, useRef } from "react";

/**
 * Cold-launch splash overlay for installed standalone PWAs (Desktop, Android,
 * and iOS hand-off). Hidden (`display: none`) for regular browser visits so it
 * adds zero LCP/CLS overhead; `SPLASH_INIT_SCRIPT` in `<head>` activates
 * `html[data-pwa-splash="on"]` before first paint only once per standalone
 * session, and this component removes the attribute as soon as the CSS fade
 * finishes (with a safety timer fallback).
 */
export function PwaSplash() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (root.dataset.pwaSplash !== "on") return;

    const finish = () => {
      delete root.dataset.pwaSplash;
    };

    const el = ref.current;
    const onAnimationEnd = (event: AnimationEvent) => {
      if (event.target === el) finish();
    };
    el?.addEventListener("animationend", onAnimationEnd);
    const fallback = window.setTimeout(finish, 1100);

    return () => {
      el?.removeEventListener("animationend", onAnimationEnd);
      window.clearTimeout(fallback);
    };
  }, []);

  return (
    <div ref={ref} className="pwa-splash" aria-hidden="true">
      <div className="pwa-splash__brand">
        <svg className="pwa-splash__icon" viewBox="0 0 64 64" width="84" height="84">
          <defs>
            <linearGradient id="pwa-splash-grad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#B4524A" />
              <stop offset=".55" stopColor="#8E4BB5" />
              <stop offset="1" stopColor="#5341CD" />
            </linearGradient>
          </defs>
          <rect width="64" height="64" rx="18" fill="url(#pwa-splash-grad)" />
          <path
            d="M32 14v24m-10-10 10 10 10-10M18 46h28"
            fill="none"
            stroke="#fff"
            strokeWidth="5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <span className="pwa-splash__name">MostSaver</span>
      </div>
    </div>
  );
}
