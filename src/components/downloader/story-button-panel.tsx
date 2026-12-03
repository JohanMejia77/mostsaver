"use client";

import { type MouseEvent, type Ref, useEffect, useId, useRef, useState } from "react";
import type { Dictionary } from "@/lib/i18n/types";
import { buttonLabels } from "@/lib/story-button/labels";
import { type ButtonTool, storyButtonHref } from "@/lib/story-button/story-button";
import { BookmarkGlyph } from "./glyphs";

type Labels = Dictionary["storyButton"];

/** How long "Code copied" stays on the button. */
const COPIED_MS = 2500;

/**
 * Where a result would appear, on a tool whose content only a signed-in
 * session sees (Instagram and Facebook stories, Instagram profile pictures):
 * why the visitor has to be signed in to the network, and the three steps with
 * the MostSaver button. On a computer the button is dragged to the bookmarks
 * bar; on a phone its code is copied into a bookmark. With a story or profile
 * link handed over, the second step opens it. The button is the same on every
 * tool that uses it: it knows each one's page (`paths`) and comes back to this
 * one off both sites.
 */
export function StoryButtonPanel({
  labels,
  tool,
  paths,
  storyUrl,
  headingRef,
}: {
  labels: Labels;
  tool: ButtonTool;
  /** The page of each tool the button reads for, in this language. */
  paths: Partial<Record<ButtonTool, string>>;
  /** The story or profile handed over, when there is one. */
  storyUrl?: string;
  headingRef: Ref<HTMLHeadingElement>;
}) {
  const own = buttonLabels(labels, tool);
  const buttonRef = useRef<HTMLAnchorElement>(null);
  const codeRef = useRef<HTMLTextAreaElement>(null);
  const copiedTimer = useRef<number | undefined>(undefined);
  const [href, setHref] = useState<string | null>(null);
  const [clicked, setClicked] = useState(false);
  const [copy, setCopy] = useState<"idle" | "copied" | "manual">("idle");
  const hintId = useId();
  const pathsKey = JSON.stringify(paths);

  // React refuses `javascript:` links, so the bookmark's address is set on the
  // element itself. It comes back to these pages on whatever host serves them.
  useEffect(() => {
    const backs = Object.fromEntries(
      Object.entries(JSON.parse(pathsKey) as Record<string, string>).map(([key, path]) => [key, window.location.origin + path]),
    );
    const code = storyButtonHref(backs, tool);
    buttonRef.current?.setAttribute("href", code);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the address exists only in the browser
    setHref(code);
  }, [tool, pathsKey]);

  useEffect(() => () => window.clearTimeout(copiedTimer.current), []);

  useEffect(() => {
    if (copy !== "manual") return;
    codeRef.current?.focus();
    codeRef.current?.select();
  }, [copy]);

  /** The button is meant to be dragged (or copied): a press here only says so. */
  function onButtonClick(event: MouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    setClicked(true);
  }

  async function onCopy() {
    if (!href) return;
    try {
      await navigator.clipboard.writeText(href);
      setCopy("copied");
      window.clearTimeout(copiedTimer.current);
      copiedTimer.current = window.setTimeout(() => setCopy("idle"), COPIED_MS);
    } catch {
      setCopy("manual");
    }
  }

  return (
    <div
      data-state="button"
      // Beside the explainer video, which is taller, the frame keeps its own height.
      className="hero-art relative min-h-[220px] scroll-mt-[calc(var(--nav)+16px)] overflow-hidden rounded-[2rem] lg:col-span-6 lg:col-start-7 lg:self-start"
      style={{ background: "var(--ground-bg)" }}
    >
      <div className="grid gap-5 p-5 sm:p-8">
        <div className="grid gap-2">
          <h2 ref={headingRef} tabIndex={-1} className="text-base font-medium text-ink outline-none sm:text-lg">
            {own.title}
          </h2>
          <p className="max-w-[52ch] text-[15px] leading-6 text-ink-soft">{own.body}</p>
        </div>
        <ol className="grid gap-5 rounded-3xl bg-white p-4 shadow-[0_24px_60px_-28px_rgb(74_58_128/0.35)] sm:p-5">
          {own.steps.map((step, index) => (
            <li key={step} className="flex gap-3">
              <span
                aria-hidden="true"
                className="btn-accent inline-flex size-7 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold tabular-nums"
              >
                {index + 1}
              </span>
              <div className="grid min-w-0 flex-1 gap-3 pt-0.5">
                <p className="text-[15px] leading-6 text-ink">{step}</p>
                {index === 0 ? (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        ref={buttonRef}
                        onClick={onButtonClick}
                        aria-describedby={hintId}
                        className="btn btn-accent inline-flex h-12 cursor-grab items-center gap-2 rounded-full px-5 text-[15px] font-medium active:cursor-grabbing"
                      >
                        <BookmarkGlyph />
                        MostSaver
                      </a>
                      <button
                        type="button"
                        onClick={onCopy}
                        className="btn btn-glass inline-flex h-12 items-center rounded-full border-[var(--line)] px-5 text-[15px] font-medium"
                      >
                        <span aria-live="polite">{copy === "copied" ? labels.copied : labels.copy}</span>
                      </button>
                    </div>
                    <p id={hintId} className="text-[13px] leading-5 text-muted-ink">
                      <span aria-live="polite" className="pointer-coarse:hidden">
                        {clicked ? own.clicked : labels.dragHint}
                      </span>
                      <span className="hidden pointer-coarse:inline">{own.phoneHint}</span>
                    </p>
                    {copy === "manual" && href ? (
                      <textarea
                        ref={codeRef}
                        readOnly
                        rows={3}
                        value={href}
                        aria-label={labels.copy}
                        onFocus={(event) => event.currentTarget.select()}
                        className="field-glass w-full resize-none rounded-2xl p-3 font-mono text-[12px] leading-4 text-ink"
                      />
                    ) : null}
                  </>
                ) : null}
                {index === 1 && storyUrl ? (
                  <a href={storyUrl} rel="noopener" className="link inline-flex min-h-11 items-center text-[15px] font-medium text-ink">
                    {own.open}
                  </a>
                ) : null}
              </div>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
