"use client";

import {
  type MouseEvent,
  type ReactNode,
  useEffect,
  useId,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { rememberPendingUrl, takePendingUrl } from "@/lib/downloader/pending";
import { PrepareError, type PrepareOutcome, prepareVideo, prewarmVideo } from "@/lib/downloader/prepare";
import { type DownloaderState, isStale, initialState, reducer } from "@/lib/downloader/reducer";
import { requestResolve } from "@/lib/downloader/request";
import { reportProblem } from "@/lib/monitoring/client";
import { trackEvent } from "@/lib/stats/client";
import type { DownloadFile } from "@/lib/stats/hit";
import type { ResolveResult } from "@/lib/engines/types";
import { formatMessage } from "@/lib/i18n/format";
import type { Dictionary } from "@/lib/i18n/types";
import { buttonLabels } from "@/lib/story-button/labels";
import {
  type ButtonError,
  type ButtonTool,
  handOverPageUrl,
  handOverResult,
  readHandOver,
} from "@/lib/story-button/story-button";
import type { StoryVideos } from "@/lib/story-button/video";
import { getTool } from "@/lib/tools/registry";
import type { ToolId } from "@/lib/tools/types";
import { classifyUrl } from "@/lib/url/classify";
import { extractUrl } from "@/lib/url/extract";
import { BusyLabel } from "./busy-label";
import { type DownloadTarget, PickerResult, SingleResult, type VideoState } from "./result-panels";
import { StoryButtonPanel } from "./story-button-panel";
import { StoryVideo } from "./story-video";

type PrewarmHandle = {
  url: string;
  controller: AbortController;
  status: "running" | "ready" | "deferred" | "failed";
  progress: number;
  promise: Promise<PrepareOutcome>;
};

const MULTI_DOWNLOAD_GAP_MS = 700;

type Labels = Dictionary["downloader"];

/**
 * A tool read by the MostSaver button: which one, the button's texts, the page
 * of every tool the button reads for, and the button's explainer videos (the
 * phone flow and the computer flow) with their accessible name.
 */
export type StoryButton = {
  tool: ButtonTool;
  labels: Dictionary["storyButton"];
  paths: Partial<Record<ButtonTool, string>>;
  video: { files: StoryVideos; label: string };
};

function startDownload(href: string) {
  const link = document.createElement("a");
  link.href = href;
  link.rel = "noopener noreferrer";
  link.referrerPolicy = "no-referrer";
  document.body.append(link);
  link.click();
  link.remove();
}

function hrefFor(result: ResolveResult, target: DownloadTarget): string | undefined {
  if (target.kind === "single") return result.status === "single" ? result.file.url : undefined;
  if (target.kind === "audio") {
    return result.status === "single" || result.status === "picker" ? result.audio?.url : undefined;
  }
  return result.status === "picker" ? result.items[target.index]?.url : undefined;
}

/** What a download link gives, as the usage statistics name it. */
function downloadFile(state: DownloaderState, target: DownloadTarget): DownloadFile | undefined {
  if (target.kind === "audio") return "audio";
  if (target.kind === "single") return state.phase === "single" ? state.file.type : undefined;
  return state.phase === "picker" ? state.items[target.index]?.type : undefined;
}

const subscribeNever = () => () => {};

/**
 * What the button's tool reads (a story, a profile) in what the visitor typed
 * or pasted, as a link to open it. Facebook `/share/…` links also count once
 * handed over to `facebook-story`: Facebook redirects them straight to the
 * story in a signed-in browser.
 */
function ownLink(tool: ButtonTool, text: string): string | undefined {
  const url = extractUrl(text);
  const classification = url ? classifyUrl(url) : null;
  if (!classification?.ok) return undefined;
  const { network, kind } = getTool(tool);
  if (classification.network !== network) return undefined;
  if (classification.kind === kind) return classification.url.href;
  if (tool === "facebook-story" && /^\/share(?:\/|$)/i.test(classification.url.pathname)) {
    return classification.url.href;
  }
  return undefined;
}

/** Why a network sends a link to the MostSaver button, in words for the tool it belongs to: stories or profile pictures. */
function loginRequiredText(labels: Labels, tool: ToolId | undefined): string {
  return tool && getTool(tool).kind === "profile" ? labels.loginRequiredProfile : labels.errors.login_required;
}

/**
 * Focuses the heading of the hero's frame (a result, or the MostSaver button's
 * steps). Beside the form the frame opens in view, and moving the page would
 * only jolt it. It is brought up when it opens below the form (a phone, a
 * tablet), in the lower half of the screen or past it, or under the header.
 */
function bringIntoView(heading: HTMLElement | null) {
  heading?.focus({ preventScroll: true });
  const frame = heading?.closest<HTMLElement>(".hero-art");
  if (!frame) return;
  const top = frame.getBoundingClientRect().top;
  const clear = parseFloat(getComputedStyle(frame).scrollMarginTop) || 0;
  if (top >= clear && top <= window.innerHeight / 2) return;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  frame.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
}

/**
 * The tool's one client island: the form in the hero's text column and, once
 * a link resolves, the result with its preview in the hero's frame. A tool
 * read by the MostSaver button (`storyButton`: Instagram and Facebook stories,
 * Instagram profile pictures) has no form, since a pasted link cannot read
 * them: its text column shows the button's explainer video (the phone flow on
 * touch screens, the computer flow elsewhere), and its frame the button's steps
 * until the button comes back with what it read.
 */
export function Downloader({
  toolId,
  networkName,
  labels,
  toolLinks,
  storyButton,
  children,
}: {
  toolId: ToolId;
  /** The tool's network, as messages name it. */
  networkName: string;
  labels: Labels;
  toolLinks: Partial<Record<ToolId, { href: string; name: string }>>;
  storyButton?: StoryButton;
  children: ReactNode;
}) {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [input, setInput] = useState("");
  const buttonTool = storyButton?.tool;
  // Why the MostSaver button came back without anything, until the next action.
  const [buttonError, setButtonError] = useState<ButtonError | null>(null);
  // A story or profile link handed over to the button's tool (from the landing
  // or another tool): the steps open it on its network, where the button reads it.
  const [pendingStory, setPendingStory] = useState<string | null>(null);
  // "Descargar otro" on the button's tool takes focus back to its steps.
  const focusSteps = useRef(false);
  const busy = useRef(false);
  // One silent refresh at a time: a second tap while it runs is ignored.
  const refreshing = useRef(false);
  const [refreshingNow, setRefreshingNow] = useState(false);
  // An on-demand video (slideshow or transcoded HD video), while the server makes it: one at a time, stopped by a new link.
  const [video, setVideo] = useState<VideoState>({ phase: "idle" });
  const videoRun = useRef<AbortController | null>(null);
  // Silent background pre-warm for single prepared videos while the user views the preview card.
  // Clicking Download attaches to this in-flight stream instead of aborting and reopening it.
  const prewarmRun = useRef<PrewarmHandle | null>(null);
  const prewarmListener = useRef<((fraction: number) => void) | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLHeadingElement>(null);
  const stepsRef = useRef<HTMLHeadingElement>(null);
  const inputId = useId();
  const statusId = useId();
  const canPaste = useSyncExternalStore(
    subscribeNever,
    () => typeof navigator.clipboard?.readText === "function",
    () => false,
  );

  function stopPrewarm() {
    prewarmListener.current = null;
    if (!prewarmRun.current) return;
    prewarmRun.current.controller.abort();
    prewarmRun.current = null;
  }

  function stopVideo() {
    stopPrewarm();
    videoRun.current?.abort();
    videoRun.current = null;
    setVideo({ phase: "idle" });
  }

  useEffect(() => () => {
    prewarmRun.current?.controller.abort();
    videoRun.current?.abort();
  }, []);

  // A single prepared video has only one action (Download): quietly warm the
  // server's render while the user sees the thumbnail so clicking Download
  // attaches directly to the running stream (or starts immediately if already ready).
  // When other users are actively encoding, the server answers `deferred` so
  // background previews never steal CPU/RAM slots.
  const prewarmUrl = state.phase === "single" && state.file.prepare ? state.file.url : null;
  useEffect(() => {
    if (!prewarmUrl) return;
    const controller = new AbortController();
    const handle: PrewarmHandle = {
      url: prewarmUrl,
      controller,
      status: "running",
      progress: 0,
      promise: Promise.resolve("deferred"),
    };
    const promise = prewarmVideo(prewarmUrl, {
      signal: controller.signal,
      onProgress: (fraction) => {
        handle.progress = fraction;
        if (prewarmRun.current === handle) prewarmListener.current?.(fraction);
      },
    }).then(
      (outcome) => {
        handle.status = outcome;
        if (outcome === "ready") handle.progress = 1;
        return outcome;
      },
      (error) => {
        handle.status = "failed";
        throw error;
      },
    );
    // Prevent unhandled rejection when nobody clicks Download while prewarm fails/aborts.
    promise.catch(() => {});
    handle.promise = promise;
    prewarmRun.current = handle;
    return () => {
      if (prewarmRun.current === handle) {
        prewarmListener.current = null;
        prewarmRun.current = null;
      }
      controller.abort();
    };
  }, [prewarmUrl]);

  async function resolve(raw: string) {
    const url = raw.trim();
    if (busy.current) return;
    if (!url) {
      inputRef.current?.focus();
      return;
    }
    busy.current = true;
    stopVideo();
    setButtonError(null);
    dispatch({ type: "submit", url });
    try {
      const result = await requestResolve(url, toolId);
      trackEvent({ name: "resolve", data: { tool: toolId, result: result.status === "error" ? result.code : "ok" } });
      dispatch({ type: "resolved", result, at: Date.now() });
    } catch {
      trackEvent({ name: "resolve", data: { tool: toolId, result: "failed" } });
      dispatch({ type: "failed" });
    } finally {
      busy.current = false;
    }
  }

  // A link handed over from the landing page or another tool resolves at once;
  // on the button's tool, a story or profile link is kept for its steps
  // instead, since no server can read it.
  useEffect(() => {
    const pending = takePendingUrl();
    if (!pending) return;
    if (buttonTool) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-off hand-over read from storage on mount
      setPendingStory(ownLink(buttonTool, pending) ?? null);
      return;
    }
    setInput(pending);
    void resolve(pending);
    // resolve only reads refs and stable values; the network is fixed per page
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The MostSaver button comes back to this page with what it read on the
  // network in the fragment (#ig=…, #igp=… or #fb=…), which no server
  // receives. It is read once and cleared from the address bar, also when the
  // button is pressed on this very page and only the fragment changes.
  useEffect(() => {
    if (!buttonTool) return;
    const tool = buttonTool;
    function takeHandOver() {
      const handOver = readHandOver(tool, window.location.hash);
      if (!handOver) return;
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
      setPendingStory(null);
      trackEvent({ name: "button", data: { tool, result: handOver.status === "error" ? handOver.error : "ok" } });
      if (handOver.status === "error") {
        dispatch({ type: "reset" });
        setButtonError(handOver.error);
        // The button failed on the network's page, or handed over what the
        // page refused: both mean Instagram or Facebook changed something.
        if (handOver.error === "failed") reportProblem("story_button", tool, handOver.invalid ? "invalid" : "failed");
        return;
      }
      const url = handOverPageUrl(handOver);
      setButtonError(null);
      dispatch({ type: "handedOver", result: handOverResult(handOver), at: Date.now(), url });
    }
    takeHandOver();
    window.addEventListener("hashchange", takeHandOver);
    return () => window.removeEventListener("hashchange", takeHandOver);
  }, [buttonTool]);

  const hasResult = state.phase === "single" || state.phase === "picker";
  useEffect(() => {
    if (hasResult) bringIntoView(resultRef.current);
    else if (focusSteps.current) {
      focusSteps.current = false;
      bringIntoView(stepsRef.current);
    }
  }, [hasResult]);

  // A story link handed over to the button's tool brings up its steps.
  const askedToSignIn = pendingStory !== null;
  useEffect(() => {
    if (askedToSignIn) bringIntoView(stepsRef.current);
  }, [askedToSignIn]);

  /** Tunnels expire: a result older than 8 minutes is resolved again first. */
  async function refresh(): Promise<ResolveResult | null> {
    if (state.phase !== "single" && state.phase !== "picker") return null;
    refreshing.current = true;
    setRefreshingNow(true);
    try {
      const result = await requestResolve(state.url, toolId);
      dispatch({ type: "refreshed", result, at: Date.now() });
      return result.status === "error" ? null : result;
    } catch {
      dispatch({ type: "failed" });
      return null;
    } finally {
      refreshing.current = false;
      setRefreshingNow(false);
    }
  }

  function onDownload(event: MouseEvent<HTMLAnchorElement>, target: DownloadTarget) {
    if (refreshing.current) {
      event.preventDefault();
      return;
    }
    // If the user opted for MP3 audio instead of the prepared video, cancel any
    // speculative background video prewarm so MP3 extraction gets full priority.
    if (target.kind === "audio") stopPrewarm();
    const file = downloadFile(state, target);
    if (file) trackEvent({ name: "download", data: { tool: toolId, file } });
    if (!isStale(state, Date.now())) return;
    event.preventDefault();
    void refresh().then((fresh) => {
      const href = fresh ? hrefFor(fresh, target) : undefined;
      if (href) startDownload(href);
    });
  }

  async function onDownloadSelected() {
    if (state.phase !== "picker" || state.selected.length === 0 || refreshing.current) return;
    trackEvent({ name: "download", data: { tool: toolId, file: "selection" } });
    const indexes = state.selected;
    let items = state.items;
    if (isStale(state, Date.now())) {
      const fresh = await refresh();
      if (!fresh || fresh.status !== "picker") return;
      items = fresh.items;
    }
    indexes.forEach((index, n) => {
      const href = items[index]?.url;
      if (href) setTimeout(() => startDownload(href), n * MULTI_DOWNLOAD_GAP_MS);
    });
  }

  /**
   * Prepares an on-demand video on the media service (a photo-post slideshow
   * or a transcoded high-resolution video): the button shows how far it has
   * got and the download starts by itself once it is ready. A result older
   * than 8 minutes is resolved again first, as with any download.
   */
  async function onDownloadVideo() {
    const isSlideshow = state.phase === "picker" && Boolean(state.slideshow);
    const isPreparedSingle = state.phase === "single" && Boolean(state.file.prepare);
    if ((!isSlideshow && !isPreparedSingle) || refreshing.current || videoRun.current) return;
    const run = new AbortController();
    videoRun.current = run;
    // Kept for a failure, so the button's fill and label fade out where they stopped.
    let reached = 0;
    try {
      let href =
        state.phase === "picker" ? (state.slideshow?.url ?? "") : state.file.url;
      let needsPrepare = true;
      let fileKind: DownloadFile = state.phase === "picker" ? "slideshow" : state.file.type;
      const stale = isStale(state, Date.now());
      const warm = !stale && isPreparedSingle && prewarmRun.current?.url === href ? prewarmRun.current : null;
      if (warm?.status === "ready") {
        // Background prewarm already finished: start the download immediately.
        prewarmRun.current = null;
        startDownload(href);
        trackEvent({ name: "download", data: { tool: toolId, file: fileKind } });
        setVideo({ phase: "started" });
        return;
      }
      if (!warm) stopPrewarm();
      reached = warm?.status === "running" ? warm.progress : 0;
      setVideo({ phase: "preparing", progress: reached });
      if (stale) {
        const fresh = await refresh();
        if (isSlideshow) {
          if (!fresh || fresh.status !== "picker" || !fresh.slideshow) throw new PrepareError("failed");
          href = fresh.slideshow.url;
        } else {
          if (!fresh || fresh.status !== "single") throw new PrepareError("failed");
          href = fresh.file.url;
          fileKind = fresh.file.type;
          needsPrepare = Boolean(fresh.file.prepare);
        }
      }
      if (needsPrepare) {
        let ready = false;
        if (warm && warm.status === "running") {
          const onRunAbort = () => warm.controller.abort();
          run.signal.addEventListener("abort", onRunAbort, { once: true });
          prewarmListener.current = (progress) => {
            reached = progress;
            if (!run.signal.aborted) setVideo({ phase: "preparing", progress });
          };
          try {
            const outcome = await warm.promise;
            if (outcome === "ready") ready = true;
          } finally {
            prewarmListener.current = null;
            run.signal.removeEventListener("abort", onRunAbort);
            if (prewarmRun.current === warm) prewarmRun.current = null;
          }
        }
        if (!ready && !run.signal.aborted) {
          await prepareVideo(href, {
            signal: run.signal,
            onProgress: (progress) => {
              reached = progress;
              if (!run.signal.aborted) setVideo({ phase: "preparing", progress });
            },
          });
        }
      }
      if (run.signal.aborted) return;
      startDownload(href);
      trackEvent({ name: "download", data: { tool: toolId, file: fileKind } });
      setVideo({ phase: "started" });
    } catch (failure) {
      if (run.signal.aborted) return;
      const reason = failure instanceof PrepareError ? failure.reason : "failed";
      setVideo({ phase: "failed", reason, progress: reached });
      // The media service could not make it (not a busy one, nor a dropped connection).
      if (failure instanceof PrepareError && failure.reason === "failed") reportProblem("video_prepare", toolId, "failed");
    } finally {
      if (videoRun.current === run) videoRun.current = null;
    }
  }

  async function onPaste() {
    try {
      const text = await navigator.clipboard.readText();
      const url = extractUrl(text) ?? text.trim();
      setInput(url);
      inputRef.current?.focus();
      if (url) void resolve(url);
    } catch {
      inputRef.current?.focus();
    }
  }

  function startOver() {
    stopVideo();
    setButtonError(null);
    dispatch({ type: "reset" });
    if (buttonTool) {
      // The steps come back in the result's place once it is gone.
      focusSteps.current = true;
      return;
    }
    setInput("");
    inputRef.current?.focus();
  }

  const suggestion =
    state.phase !== "idle" && state.phase !== "loading" && state.suggestedTool
      ? toolLinks[state.suggestedTool]
      : undefined;
  // The video's progress shows on its button; this region only says when it starts, ends or fails.
  const hasPreparedVideo =
    state.phase === "picker" || (state.phase === "single" && Boolean(state.file.prepare));
  const videoStatus =
    !hasPreparedVideo
      ? ""
      : video.phase === "preparing"
        ? labels.videoStatusPreparing
        : video.phase === "started"
          ? labels.videoStarted
          : video.phase === "failed"
            ? video.reason === "busy"
              ? labels.videoBusy
              : labels.videoFailed
            : "";
  const buttonErrors: Partial<Record<ButtonError, string>> | undefined = storyButton
    ? buttonLabels(storyButton.labels, storyButton.tool).errors
    : undefined;
  // A button from before profile pictures, pressed off a story on Instagram:
  // the line points to the profile pictures' tool, when there is one.
  const profileTool = toolLinks["instagram-profile"];
  const shownButtonError = buttonError === "not_story_outdated" && !profileTool ? "not_story" : buttonError;
  const statusText =
    state.phase === "loading"
      ? labels.loading
      : refreshingNow
        ? labels.refreshing
      : shownButtonError && buttonErrors
        ? (buttonErrors[shownButtonError] ?? buttonErrors.failed ?? "")
      : pendingStory
        ? formatMessage(loginRequiredText(labels, buttonTool), { network: networkName })
      : state.phase === "error"
        ? state.code === "login_required"
          ? formatMessage(loginRequiredText(labels, state.suggestedTool ?? toolId), { network: networkName })
          : formatMessage(labels.errors[state.code], { network: networkName })
        : videoStatus || (hasResult ? labels.readyTitle : "");
  // Every change is announced, but the line shows only what nothing else on
  // screen says: the button says it is searching, the result's heading that it
  // is ready, the video's own note why the video failed.
  const statusShownElsewhere =
    state.phase === "loading" ||
    (hasResult && !refreshingNow && video.phase !== "preparing" && video.phase !== "started");
  const pendingUrl = state.phase === "loading" ? state.url : input;
  const statusLine = statusText ? (
    // keyed by its words: each new message fades in
    <p key={statusText} className={statusShownElsewhere ? "sr-only" : "fade-in"}>
      {statusText}
    </p>
  ) : null;

  // On a computer the frame beside the form stays empty until a link resolves:
  // the words and the form stand centered until then, and glide to their
  // column as the result comes in (globals.css, "tool-grid"). The button's
  // tools always show its steps there, so they never center.
  const centered = !storyButton && !hasResult;

  return (
    <div
      className="hero-grid tool-grid grid gap-8 lg:grid-cols-12 lg:gap-6"
      data-centered={centered ? "" : undefined}
    >
      <div className="hero-copy grid content-start gap-6 lg:col-span-5">
        {children}
        {storyButton ? (
          <div data-rise style={{ ["--rise" as string]: 2 }}>
            {/* Present from the start, so what the button comes back with is announced. */}
            <div id={statusId} role="status" className="text-sm leading-6 text-ink-soft [&>p:not(.sr-only)]:mb-5">
              {statusLine}
              {shownButtonError === "not_story_outdated" && profileTool ? (
                <p>
                  <a href={profileTool.href} className="link inline-flex min-h-11 items-center font-medium text-ink">
                    {formatMessage(labels.goTo, { tool: profileTool.name })}
                  </a>
                </p>
              ) : null}
            </div>
            <StoryVideo videos={storyButton.video.files} label={storyButton.video.label} />
          </div>
        ) : (
          <form
            id="downloader"
            data-rise
            style={{ ["--rise" as string]: 2 }}
            noValidate
            aria-busy={state.phase === "loading"}
            onSubmit={(event) => {
              event.preventDefault();
              void resolve(input);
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
                value={input}
                onChange={(event) => setInput(event.target.value)}
                aria-invalid={state.phase === "error" && state.code === "invalid_url"}
                aria-describedby={statusId}
                className="h-full min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-muted-ink"
              />
              {canPaste ? (
                <button
                  type="button"
                  onClick={onPaste}
                  className="btn btn-glass inline-flex h-11 shrink-0 items-center rounded-full px-4 text-sm font-medium"
                >
                  {labels.paste}
                </button>
              ) : null}
            </div>
            <button
              type="submit"
              className="btn btn-accent inline-flex h-14 items-center justify-center rounded-full px-8 text-base font-medium sm:justify-self-start"
            >
              <BusyLabel busy={state.phase === "loading"} busyLabel={labels.loading}>
                {labels.submit}
              </BusyLabel>
            </button>
            <div id={statusId} role="status" className="grid min-h-6 gap-1 text-sm text-ink-soft">
              {statusLine}
              {suggestion ? (
                <p>
                  {state.phase === "error" ? null : formatMessage(labels.suggestion, { tool: suggestion.name })}{" "}
                  <a
                    href={suggestion.href}
                    onClick={() => rememberPendingUrl(pendingUrl)}
                    className="link font-medium text-ink"
                  >
                    {formatMessage(labels.goTo, { tool: suggestion.name })}
                  </a>
                </p>
              ) : null}
            </div>
          </form>
        )}
      </div>

      {storyButton && !hasResult ? (
        <StoryButtonPanel
          labels={storyButton.labels}
          tool={storyButton.tool}
          paths={storyButton.paths}
          storyUrl={pendingStory ?? undefined}
          headingRef={stepsRef}
        />
      ) : null}

      {state.phase === "single" || state.phase === "picker" ? (
        <div
          data-state="result"
          className={`hero-art ground-bg relative min-h-[220px] scroll-mt-[calc(var(--nav)+16px)] overflow-clip rounded-[2rem] lg:col-span-6 lg:col-start-7 ${storyButton ? "lg:self-start" : ""}`}
        >
          <div className="grid gap-5 p-5 sm:p-8">
            <div className="flex items-center justify-between gap-3">
              <h2 ref={resultRef} tabIndex={-1} className="text-base font-medium text-ink outline-none sm:text-lg">
                {labels.readyTitle}
              </h2>
              <button
                type="button"
                onClick={startOver}
                className="btn btn-glass inline-flex h-11 shrink-0 items-center whitespace-nowrap rounded-full px-4 text-sm font-medium"
              >
                {labels.startOver}
              </button>
            </div>
            <div className="raised rounded-3xl p-4 sm:p-5">
              {state.phase === "single" ? (
                // keyed by the file: a refreshed tunnel starts a fresh preview
                <SingleResult
                  key={state.file.url}
                  file={state.file}
                  audio={state.audio}
                  labels={labels}
                  video={state.file.prepare ? video : undefined}
                  onDownload={onDownload}
                  onPrepare={state.file.prepare ? onDownloadVideo : undefined}
                />
              ) : (
                <PickerResult
                  items={state.items}
                  audio={state.audio}
                  slideshow={state.slideshow}
                  video={video}
                  selected={state.selected}
                  labels={labels}
                  onToggle={(index) => dispatch({ type: "toggle", index })}
                  onSelectAll={() => dispatch({ type: "selectAll" })}
                  onDownload={onDownload}
                  onDownloadSelected={onDownloadSelected}
                  onDownloadVideo={onDownloadVideo}
                />
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
