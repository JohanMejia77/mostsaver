"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { rememberPendingUrl } from "@/lib/downloader/pending";
import { parseShareFromLocation } from "@/lib/pwa/share";
import type { ToolId } from "@/lib/tools/types";
import { classifyUrl } from "@/lib/url/classify";
import { extractUrl } from "@/lib/url/extract";
import { pickToolForUrl } from "@/lib/url/pick-tool";

const subscribeNever = () => () => {};

/**
 * The landing's one field: it recognises the network of any pasted link and
 * opens the right tool with the link already in place (handed over through
 * sessionStorage, never the URL).
 */
export function UniversalInput({
  labels,
  toolHrefs,
}: {
  labels: {
    inputLabel: string;
    placeholder: string;
    submit: string;
    paste: string;
    hint: string;
    invalid: string;
    unsupported: string;
  };
  toolHrefs: Partial<Record<ToolId, string>>;
}) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const statusId = useId();
  const canPaste = useSyncExternalStore(
    subscribeNever,
    () => typeof navigator.clipboard?.readText === "function",
    () => false,
  );

  function go(raw: string) {
    const url = extractUrl(raw);
    const classification = url ? classifyUrl(url) : null;
    if (!classification?.ok) {
      setError(labels.invalid);
      inputRef.current?.focus();
      return;
    }
    const tool = pickToolForUrl(classification);
    const href = tool ? toolHrefs[tool.id] : undefined;
    if (!href) {
      setError(labels.unsupported);
      return;
    }
    rememberPendingUrl(classification.url.href);
    window.location.assign(href);
  }

  // Handle links shared to MostSaver from mobile apps via Web Share Target
  // (`#share=...` written locally by `sw.js`, or `?share_*` fallback), clearing
  // the address bar immediately so shared links never remain in history.
  useEffect(() => {
    function consumeShare() {
      const shared = parseShareFromLocation(window.location.hash, window.location.search);
      if (!shared) return;
      window.history.replaceState(null, "", window.location.pathname);
      if (!shared.input) return;
      setValue(shared.input);
      go(shared.input);
    }
    consumeShare();
    window.addEventListener("hashchange", consumeShare);
    return () => window.removeEventListener("hashchange", consumeShare);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs on mount/hashchange with stable props
  }, []);

  async function onPaste() {
    try {
      const text = await navigator.clipboard.readText();
      setValue(text.trim());
      go(text);
    } catch {
      inputRef.current?.focus();
    }
  }

  return (
    <form
      id="paste"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        go(value);
      }}
      className="grid gap-3"
    >
      <label htmlFor={inputId} className="text-sm font-medium text-ink-soft">
        {labels.inputLabel}
      </label>
      <div className="field-glass flex h-14 items-center rounded-full ps-5 pe-1.5">
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          inputMode="url"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="go"
          placeholder={labels.placeholder}
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            setError(null);
          }}
          aria-invalid={error !== null}
          aria-describedby={statusId}
          className="h-full min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-muted-ink"
        />
        {canPaste ? (
          <button type="button" onClick={onPaste} className="btn btn-glass inline-flex h-11 shrink-0 items-center rounded-full px-4 text-sm font-medium">
            {labels.paste}
          </button>
        ) : null}
      </div>
      <button type="submit" className="btn btn-xl btn-accent inline-flex h-14 items-center justify-center rounded-full px-8 text-base font-medium lg:h-16 lg:text-lg">
        {labels.submit}
      </button>
      <p id={statusId} role="status" className="min-h-6 text-sm text-ink-soft">
        {error ?? labels.hint}
      </p>
    </form>
  );
}
