"use client";

import { useEffect, useLayoutEffect } from "react";
import {
  THEME_STORAGE_KEY,
  applySchemeToDocument,
  nextScheme,
  parseStoredScheme,
  readStoredScheme,
  systemScheme,
  writeStoredScheme,
} from "@/lib/theme/color-scheme";

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

/**
 * Mounted once in the root layout: reconciles `<meta name="color-scheme">` and
 * `<meta name="theme-color">` synchronously on hydration commit (deduplicating
 * React 19's hoisted meta if the blocking `<head>` script mutated it) and keeps
 * tabs in sync via the `storage` event.
 */
export function ThemeSync() {
  useIsomorphicLayoutEffect(() => {
    applySchemeToDocument(readStoredScheme());

    function onStorage(event: StorageEvent) {
      if (event.key !== THEME_STORAGE_KEY && event.key !== null) return;
      applySchemeToDocument(parseStoredScheme(event.newValue));
    }

    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  return null;
}

/**
 * Two-state color-scheme toggle: follows the system by default (`light dark`)
 * and lets the visitor pin the opposite scheme (`light` or `dark`). Toggling
 * back to the system's current scheme clears the stored override so the site
 * tracks future OS changes again.
 *
 * Both icons and their visually hidden action labels stay in the markup and
 * switch via CSS (`.if-light` / `.if-dark`), so SSR, hydration, and live OS
 * changes never flash or fall out of sync.
 */
export function ThemeToggle({
  labels,
}: {
  labels: { toDark: string; toLight: string };
}) {
  function onToggle() {
    const next = nextScheme(readStoredScheme(), systemScheme());
    writeStoredScheme(next.stored);
    applySchemeToDocument(next.stored);
  }

  return (
    <button
      type="button"
      onClick={onToggle}
      className="inline-flex size-11 items-center justify-center rounded-full text-ink-soft transition-colors hover:bg-surface-container hover:text-ink"
    >
      <span className="if-light inline-flex items-center justify-center">
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M20.354 15.354A9 9 0 0 1 8.646 3.646 9.003 9.003 0 0 0 12 21a9.003 9.003 0 0 0 8.354-5.646Z" />
        </svg>
        <span className="sr-only">{labels.toDark}</span>
      </span>
      <span className="if-dark inline-flex items-center justify-center">
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
        </svg>
        <span className="sr-only">{labels.toLight}</span>
      </span>
    </button>
  );
}
