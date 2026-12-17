"use client";

import { type MouseEvent, useEffect, useId, useRef, useState } from "react";
import type { PrepareFailure } from "@/lib/downloader/prepare";
import { type VideoThumbnail, loadThumbnail } from "@/lib/downloader/thumbnail";
import type { MediaFile, PickerItem } from "@/lib/engines/types";
import { formatMessage } from "@/lib/i18n/format";
import type { Dictionary } from "@/lib/i18n/types";
import { AudioGlyph, CheckGlyph, DownloadGlyph, ImageGlyph, PlayGlyph } from "./glyphs";

type Labels = Dictionary["downloader"];
export type DownloadClick = (event: MouseEvent<HTMLAnchorElement>, target: DownloadTarget) => void;
export type DownloadTarget = { kind: "single" } | { kind: "item"; index: number } | { kind: "audio" };

/**
 * Where the video of a photo post stands: made on the server when asked for,
 * then downloaded. `progress` runs from 0 to 1; a failure keeps where it stopped.
 */
export type VideoState =
  | { phase: "idle" }
  | { phase: "preparing"; progress: number }
  | { phase: "started" }
  | { phase: "failed"; reason: PrepareFailure; progress: number };

const FILE_GLYPH = { video: PlayGlyph, gif: PlayGlyph, photo: ImageGlyph, audio: AudioGlyph };

/**
 * Until a file says its shape, its frame takes the likeliest one: a vertical
 * video, at the frame's full height. Most results are one, so their picture
 * arrives without moving anything below it; any other shape morphs into place.
 */
const GUESSED_RATIO = 9 / 16;

/**
 * One file: its picture and the download button. A video shows the picture
 * its source gives (`thumb`, an Instagram or Facebook story's) or else its
 * first frame, drawn from the start of the file (see loadThumbnail); a photo
 * shows straight from its link. The picture's frame takes the file's own shape
 * (`.picture` in globals.css). Without a picture the frame folds away, and the
 * file is still shown by name and type.
 */
export function SingleResult({
  file,
  audio,
  labels,
  video,
  onDownload,
  onPrepare,
}: {
  file: MediaFile;
  audio?: MediaFile;
  labels: Labels;
  video?: VideoState;
  onDownload: DownloadClick;
  onPrepare?: () => void;
}) {
  const errorId = useId();
  const Glyph = FILE_GLYPH[file.type];
  const isVideo = file.type === "video";
  const isImage = file.type === "photo" || file.type === "gif";
  // A video's own picture, shown like a photo: its first frame is not drawn.
  const poster = isVideo ? file.thumb : undefined;
  // Prepared files (on-demand transcodes) never fetch the video URL just to draw a frame.
  const skipFramePreview = Boolean(poster) || Boolean(file.prepare);
  // `undefined` while the thumbnail loads, `null` when there is none to show.
  const [thumbnail, setThumbnail] = useState<VideoThumbnail | null | undefined>(
    isVideo && !skipFramePreview ? undefined : null,
  );
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null);
  const [imageFailed, setImageFailed] = useState(false);
  // The picture has loaded and fades in over its placeholder.
  const [pictureLoaded, setPictureLoaded] = useState(false);
  const loading = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!isVideo || skipFramePreview) return;
    const controller = new AbortController();
    loading.current = controller;
    let shown: string | undefined;
    loadThumbnail(file.url, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) {
          if (result) URL.revokeObjectURL(result.url);
          return;
        }
        shown = result?.url;
        setThumbnail(result);
      })
      .catch(() => {});
    return () => {
      controller.abort();
      if (shown) URL.revokeObjectURL(shown);
    };
  }, [file.url, isVideo, skipFramePreview]);

  /** A download started while the thumbnail still loads gets the whole connection. */
  function stopLoadingThumbnail() {
    if (thumbnail !== undefined) return;
    loading.current?.abort();
    setThumbnail(null);
  }

  const showVideo = isVideo && (poster ? !imageFailed : thumbnail !== null);
  const showImage = isImage && !imageFailed;
  const showPicture = showVideo || showImage;
  // Pictures shown from a link (a photo, a video's poster) say their size once loaded.
  const fromLink = showImage || Boolean(poster);
  const pictureUrl = showImage ? file.url : (poster ?? thumbnail?.url);
  const size = poster ? imageSize : (thumbnail ?? imageSize);
  const ratio = size && size.width > 0 && size.height > 0 ? size.width / size.height : GUESSED_RATIO;
  const pictureAlt = `${labels.thumbnail}: ${file.filename}`;

  return (
    <div className="grid">
      {isVideo || isImage ? (
        <div className="picture-slot" data-gone={showPicture ? undefined : ""}>
          <div className="picture" style={{ ["--ratio" as string]: ratio }}>
            {showPicture && !pictureLoaded ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-sm text-white/80 motion-safe:animate-pulse">
                <ImageGlyph size={18} />
                {labels.thumbnailLoading}
              </div>
            ) : null}
            {showPicture && pictureUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- a remote tunnel URL or a frame drawn in the browser
              <img
                src={pictureUrl}
                alt={pictureAlt}
                decoding="async"
                referrerPolicy="no-referrer"
                data-loaded={pictureLoaded || undefined}
                onLoad={(event) => {
                  const image = event.currentTarget;
                  if (fromLink) setImageSize({ width: image.naturalWidth, height: image.naturalHeight });
                  setPictureLoaded(true);
                }}
                onError={() => (fromLink ? setImageFailed(true) : setThumbnail(null))}
              />
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-4">
        {showPicture ? null : (
          <span className="fade-in inline-flex size-14 shrink-0 items-center justify-center rounded-2xl bg-surface-container text-accent-fg">
            <Glyph size={24} />
          </span>
        )}
        {/* Its width never comes from the name: a long one (an Instagram CDN
            file's) is cut short instead of widening the card past the screen. */}
        <div className="min-w-0 flex-1 [contain:inline-size]">
          <p className="truncate text-[15px] font-medium text-ink">{file.filename}</p>
          <p className="text-[13px] text-muted-ink">{labels.types[file.type]}</p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          {file.prepare && onPrepare && video ? (
            <PreparedSingleDownload
              video={video}
              labels={labels}
              errorId={errorId}
              onPrepare={() => {
                stopLoadingThumbnail();
                onPrepare();
              }}
            />
          ) : (
            <a
              href={file.url}
              download={file.filename}
              rel="noopener noreferrer"
              referrerPolicy="no-referrer"
              onClick={(event) => {
                stopLoadingThumbnail();
                onDownload(event, { kind: "single" });
              }}
              className="btn btn-accent inline-flex h-12 w-full items-center justify-center gap-2 rounded-full px-6 text-[15px] font-medium sm:w-auto"
            >
              <DownloadGlyph />
              {labels.download}
            </a>
          )}
          {audio ? (
            <AudioDownload
              audio={audio}
              labels={labels}
              className="w-full sm:w-auto"
              onDownload={(event, target) => {
                stopLoadingThumbnail();
                onDownload(event, target);
              }}
            />
          ) : null}
        </div>
      </div>
      {file.prepare && video?.phase === "failed" ? (
        <p id={errorId} className="mt-2 text-[13px] font-medium text-ink">
          {video.reason === "busy" ? labels.videoBusy : labels.videoFailed}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Download button for a single video that the media service transcodes on
 * demand (for example a 1080p AV1 Facebook reel converted to H.264 + AAC):
 * shows live progress while preparing and starts the download automatically.
 */
function PreparedSingleDownload({
  video,
  labels,
  errorId,
  onPrepare,
}: {
  video: VideoState;
  labels: Labels;
  errorId: string;
  onPrepare: () => void;
}) {
  const preparing = video.phase === "preparing";
  const progress =
    video.phase === "preparing" || video.phase === "failed" ? video.progress : video.phase === "started" ? 1 : 0;
  const percent = Math.round(progress * 100);
  return (
    <button
      type="button"
      onClick={onPrepare}
      aria-disabled={preparing}
      aria-describedby={video.phase === "failed" ? errorId : undefined}
      className="btn btn-accent relative inline-flex h-12 w-full items-center justify-center overflow-hidden rounded-full px-6 text-[15px] font-medium tabular-nums aria-disabled:cursor-progress sm:w-auto"
    >
      {video.phase === "idle" ? null : (
        <span
          key={preparing ? "run" : "end"}
          aria-hidden="true"
          className="progress-fill"
          data-ended={preparing ? undefined : ""}
          style={{ ["--progress" as string]: progress }}
        />
      )}
      <span className="label-stack">
        <span aria-hidden="true" className="invisible">
          {formatMessage(labels.videoPreparing, { percent: 100 })}
        </span>
        <span aria-hidden={preparing}>
          <DownloadGlyph />
          {labels.download}
        </span>
        <span aria-hidden={!preparing}>{formatMessage(labels.videoPreparing, { percent })}</span>
      </span>
    </button>
  );
}

/**
 * The main way to keep a photo post: every photo in one MP4 over the full
 * sound. The server makes it when the button is pressed; the button shows how
 * far it has got, and the download starts by itself once it is ready.
 */
function VideoDownload({
  video,
  silent,
  single,
  labels,
  onDownloadVideo,
}: {
  video: VideoState;
  /** The post has no sound: the video is the photos alone. */
  silent: boolean;
  /** The post has one photo: the video is that photo over the sound. */
  single: boolean;
  labels: Labels;
  onDownloadVideo: () => void;
}) {
  const hintId = useId();
  const preparing = video.phase === "preparing";
  // A finished video counts as whole and a failed one keeps where it stopped,
  // so the fill and the label fade out from there.
  const progress =
    video.phase === "preparing" || video.phase === "failed" ? video.progress : video.phase === "started" ? 1 : 0;
  const percent = Math.round(progress * 100);
  const note =
    video.phase === "failed"
      ? video.reason === "busy"
        ? labels.videoBusy
        : labels.videoFailed
      : silent
        ? labels.videoHintSilent
        : single
          ? labels.videoHintSingle
          : labels.videoHint;
  return (
    <div className="grid gap-2">
      <button
        type="button"
        onClick={onDownloadVideo}
        aria-disabled={preparing}
        aria-describedby={hintId}
        className="btn btn-accent relative inline-flex h-12 w-full items-center justify-center overflow-hidden rounded-full px-6 text-[15px] font-medium tabular-nums aria-disabled:cursor-progress sm:w-auto sm:justify-self-start"
      >
        {video.phase === "idle" ? null : (
          // how far the video has got, as a fill behind the label that glides
          // between steps: each run starts a fresh one, which fades once it ends
          <span
            key={preparing ? "run" : "end"}
            aria-hidden="true"
            className="progress-fill"
            data-ended={preparing ? undefined : ""}
            style={{ ["--progress" as string]: progress }}
          />
        )}
        {/* Its labels share one place and the button keeps the width of the
            longest, the label at 100 %, so it never changes size while the
            video is made; on a narrow phone the words wrap. */}
        <span className="label-stack">
          <span aria-hidden="true" className="invisible">
            {formatMessage(labels.videoPreparing, { percent: 100 })}
          </span>
          <span aria-hidden={preparing}>
            <PlayGlyph size={18} />
            {labels.video}
          </span>
          <span aria-hidden={!preparing}>{formatMessage(labels.videoPreparing, { percent })}</span>
        </span>
      </button>
      <p id={hintId} className={`text-[13px] ${video.phase === "failed" ? "font-medium text-ink" : "text-muted-ink"}`}>
        {note}
      </p>
    </div>
  );
}

export function PickerResult({
  items,
  audio,
  slideshow,
  video,
  selected,
  labels,
  onToggle,
  onSelectAll,
  onDownload,
  onDownloadSelected,
  onDownloadVideo,
}: {
  items: PickerItem[];
  audio?: MediaFile;
  slideshow?: MediaFile;
  video: VideoState;
  selected: number[];
  labels: Labels;
  onToggle: (index: number) => void;
  onSelectAll: () => void;
  onDownload: DownloadClick;
  onDownloadSelected: () => void;
  onDownloadVideo: () => void;
}) {
  // A lone item leaves nothing to choose: no checkbox and no selection buttons.
  if (items.length === 1) {
    return (
      <LoneItemResult
        item={items[0]}
        audio={audio}
        slideshow={slideshow}
        video={video}
        labels={labels}
        onDownload={onDownload}
        onDownloadVideo={onDownloadVideo}
      />
    );
  }
  const allSelected = selected.length === items.length;
  // With a video on offer, it is the main button and picking photos comes second.
  const selectedStyle = slideshow ? "btn-glass" : "btn-accent";
  return (
    <div className="grid gap-5">
      {slideshow ? (
        <VideoDownload video={video} silent={!audio} single={false} labels={labels} onDownloadVideo={onDownloadVideo} />
      ) : null}
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {items.map((item, index) => {
          const name = formatMessage(labels.item, { n: index + 1 });
          const isSelected = selected.includes(index);
          return (
            <li key={item.url} className="grid gap-2">
              <label className={`${TILE} cursor-pointer`}>
                <ItemPicture item={item} name={name} labels={labels} />
                <span className="absolute start-0 top-0 flex size-11 items-center justify-center">
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() => onToggle(index)}
                    className="peer sr-only"
                    aria-label={name}
                  />
                  <span className="inline-flex size-6 items-center justify-center rounded-full border border-white/90 bg-black/25 text-white transition-colors duration-150 peer-checked:border-transparent peer-checked:bg-white peer-checked:text-[var(--accent-to)] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent-fg">
                    {isSelected ? <CheckGlyph size={14} className="tick" /> : null}
                  </span>
                </span>
              </label>
              <ItemDownload item={item} index={index} name={name} primary={false} labels={labels} onDownload={onDownload} />
            </li>
          );
        })}
      </ul>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onDownloadSelected}
          aria-disabled={selected.length === 0}
          className={`btn ${selectedStyle} inline-flex h-12 grow items-center justify-center gap-2 rounded-full px-6 text-[15px] font-medium aria-disabled:opacity-60 sm:grow-0`}
        >
          <DownloadGlyph />
          {formatMessage(labels.downloadSelected, { count: selected.length })}
        </button>
        <button
          type="button"
          onClick={onSelectAll}
          className="btn btn-glass inline-flex h-12 items-center justify-center rounded-full px-5 text-[15px] font-medium"
        >
          {allSelected ? labels.selectNone : labels.selectAll}
        </button>
        {audio ? <AudioDownload audio={audio} labels={labels} onDownload={onDownload} /> : null}
      </div>
      <p className="text-[13px] text-muted-ink">{labels.multiHint}</p>
    </div>
  );
}

const TILE = "relative block aspect-[3/4] overflow-hidden rounded-2xl bg-surface-container";

/** An item's picture (its thumbnail, the photo itself, or a play glyph), saying when it is a video or a GIF. */
function ItemPicture({ item, name, labels }: { item: PickerItem; name: string; labels: Labels }) {
  const preview = item.thumb ?? (item.type === "photo" ? item.url : undefined);
  return (
    <>
      {preview ? (
        // eslint-disable-next-line @next/next/no-img-element -- remote tunnel URLs, unknown sizes
        <img src={preview} alt={name} loading="lazy" decoding="async" referrerPolicy="no-referrer" className="size-full object-cover" />
      ) : (
        <span className="flex size-full items-center justify-center text-accent-fg">
          <PlayGlyph size={28} />
          <span className="sr-only">{name}</span>
        </span>
      )}
      {item.type !== "photo" ? (
        <span className="absolute bottom-2 end-2 rounded-full bg-black/55 px-2 py-0.5 text-[12px] font-medium text-white">
          {labels.types[item.type]}
        </span>
      ) : null}
    </>
  );
}

/** An item's own download button: the main one (`primary`) when there is no video to lead. */
function ItemDownload({
  item,
  index,
  name,
  primary,
  labels,
  onDownload,
}: {
  item: PickerItem;
  index: number;
  name: string;
  primary: boolean;
  labels: Labels;
  onDownload: DownloadClick;
}) {
  return (
    <a
      href={item.url}
      rel="noopener noreferrer"
      referrerPolicy="no-referrer"
      onClick={(event) => onDownload(event, { kind: "item", index })}
      className={`btn ${primary ? "btn-accent" : "btn-glass border-[var(--line)]"} inline-flex h-11 items-center justify-center gap-2 rounded-full text-sm font-medium`}
    >
      <DownloadGlyph size={16} />
      {labels.download}
      <span className="sr-only">{name}</span>
    </a>
  );
}

function AudioDownload({
  audio,
  labels,
  className,
  onDownload,
}: {
  audio: MediaFile;
  labels: Labels;
  className?: string;
  onDownload: DownloadClick;
}) {
  return (
    <a
      href={audio.url}
      download={audio.filename}
      rel="noopener noreferrer"
      referrerPolicy="no-referrer"
      onClick={(event) => onDownload(event, { kind: "audio" })}
      className={`btn btn-glass inline-flex h-12 items-center justify-center gap-2 rounded-full px-5 text-[15px] font-medium${className ? ` ${className}` : ""}`}
    >
      <AudioGlyph size={18} />
      {labels.audio}
    </a>
  );
}

/**
 * A picker with one item, such as a photo post of one photo and its sound:
 * nothing to select. In a narrow card the video comes first, then the picture
 * with its button, then the sound. Once the card is 24rem wide, the picture
 * stands on the left with the video and the sound beside it, so the card
 * keeps no empty columns. The card's own width decides, not the screen's: on
 * a laptop the card shares the screen with the form and is narrower than on a
 * tablet. Its actions column fits its widest button (235 px in both languages).
 */
function LoneItemResult({
  item,
  audio,
  slideshow,
  video,
  labels,
  onDownload,
  onDownloadVideo,
}: {
  item: PickerItem;
  audio?: MediaFile;
  slideshow?: MediaFile;
  video: VideoState;
  labels: Labels;
  onDownload: DownloadClick;
  onDownloadVideo: () => void;
}) {
  const name = formatMessage(labels.item, { n: 1 });
  return (
    <div className="@container">
      <div className="grid gap-5 @sm:grid-cols-[minmax(7.5rem,14rem)_minmax(15rem,1fr)] @sm:grid-rows-[auto_1fr] @sm:gap-x-6">
        {slideshow ? (
          <div className="@sm:col-start-2 @sm:row-start-1">
            <VideoDownload video={video} silent={!audio} single labels={labels} onDownloadVideo={onDownloadVideo} />
          </div>
        ) : null}
        <div className="grid w-1/2 gap-2 @sm:col-start-1 @sm:row-span-2 @sm:row-start-1 @sm:w-auto">
          <div className={TILE}>
            <ItemPicture item={item} name={name} labels={labels} />
          </div>
          <ItemDownload item={item} index={0} name={name} primary={!slideshow} labels={labels} onDownload={onDownload} />
        </div>
        {audio ? (
          <div className={`flex flex-wrap gap-2 @sm:col-start-2 @sm:self-start ${slideshow ? "@sm:row-start-2" : "@sm:row-start-1"}`}>
            <AudioDownload audio={audio} labels={labels} onDownload={onDownload} />
          </div>
        ) : null}
      </div>
    </div>
  );
}
