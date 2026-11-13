"use client";

import type { MouseEvent } from "react";
import type { MediaFile, PickerItem } from "@/lib/engines/types";
import { formatMessage } from "@/lib/i18n/format";
import type { Dictionary } from "@/lib/i18n/types";
import { AudioGlyph, CheckGlyph, DownloadGlyph, ImageGlyph, PlayGlyph } from "./glyphs";

type Labels = Dictionary["downloader"];
export type DownloadClick = (event: MouseEvent<HTMLAnchorElement>, target: DownloadTarget) => void;
export type DownloadTarget = { kind: "single" } | { kind: "item"; index: number } | { kind: "audio" };

const FILE_GLYPH = { video: PlayGlyph, gif: PlayGlyph, photo: ImageGlyph, audio: AudioGlyph };

export function SingleResult({
  file,
  labels,
  onDownload,
}: {
  file: MediaFile;
  labels: Labels;
  onDownload: DownloadClick;
}) {
  const Glyph = FILE_GLYPH[file.type];
  return (
    <div className="flex flex-wrap items-center gap-4">
      <span className="inline-flex size-14 shrink-0 items-center justify-center rounded-2xl bg-surface-container text-[var(--accent-to)]">
        <Glyph size={24} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-medium text-ink">{file.filename}</p>
        <p className="text-[13px] text-muted-ink">{labels.types[file.type]}</p>
      </div>
      <a
        href={file.url}
        download={file.filename}
        rel="noopener"
        onClick={(event) => onDownload(event, { kind: "single" })}
        className="btn btn-accent inline-flex h-12 w-full items-center justify-center gap-2 rounded-full px-6 text-[15px] font-medium sm:w-auto"
      >
        <DownloadGlyph />
        {labels.download}
      </a>
    </div>
  );
}

export function PickerResult({
  items,
  audio,
  selected,
  labels,
  onToggle,
  onSelectAll,
  onDownload,
  onDownloadSelected,
}: {
  items: PickerItem[];
  audio?: MediaFile;
  selected: number[];
  labels: Labels;
  onToggle: (index: number) => void;
  onSelectAll: () => void;
  onDownload: DownloadClick;
  onDownloadSelected: () => void;
}) {
  const allSelected = selected.length === items.length;
  return (
    <div className="grid gap-5">
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {items.map((item, index) => {
          const name = formatMessage(labels.item, { n: index + 1 });
          const preview = item.thumb ?? (item.type === "photo" ? item.url : undefined);
          const isSelected = selected.includes(index);
          return (
            <li key={item.url} className="grid gap-2">
              <label className="relative block aspect-[3/4] cursor-pointer overflow-hidden rounded-2xl bg-surface-container">
                {preview ? (
                  // eslint-disable-next-line @next/next/no-img-element -- remote tunnel URLs, unknown sizes
                  <img src={preview} alt={name} loading="lazy" decoding="async" className="size-full object-cover" />
                ) : (
                  <span className="flex size-full items-center justify-center text-[var(--accent-to)]">
                    <PlayGlyph size={28} />
                    <span className="sr-only">{name}</span>
                  </span>
                )}
                <span className="absolute left-0 top-0 flex size-11 items-center justify-center">
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() => onToggle(index)}
                    className="peer sr-only"
                    aria-label={name}
                  />
                  <span className="inline-flex size-6 items-center justify-center rounded-full border border-white/90 bg-black/25 text-white peer-checked:border-transparent peer-checked:bg-white peer-checked:text-[var(--accent-to)] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--accent-to)]">
                    {isSelected ? <CheckGlyph size={14} /> : null}
                  </span>
                </span>
                {item.type !== "photo" ? (
                  <span className="absolute bottom-2 right-2 rounded-full bg-black/55 px-2 py-0.5 text-[12px] font-medium text-white">
                    {labels.types[item.type]}
                  </span>
                ) : null}
              </label>
              <a
                href={item.url}
                rel="noopener"
                onClick={(event) => onDownload(event, { kind: "item", index })}
                className="btn btn-glass inline-flex h-11 items-center justify-center gap-2 rounded-full border-[var(--line)] text-sm font-medium"
              >
                <DownloadGlyph size={16} />
                {labels.download}
                <span className="sr-only">{name}</span>
              </a>
            </li>
          );
        })}
      </ul>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onDownloadSelected}
          aria-disabled={selected.length === 0}
          className="btn btn-accent inline-flex h-12 grow items-center justify-center gap-2 rounded-full px-6 text-[15px] font-medium aria-disabled:opacity-60 sm:grow-0"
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
        {audio ? (
          <a
            href={audio.url}
            download={audio.filename}
            rel="noopener"
            onClick={(event) => onDownload(event, { kind: "audio" })}
            className="btn btn-glass inline-flex h-12 items-center justify-center gap-2 rounded-full px-5 text-[15px] font-medium"
          >
            <AudioGlyph size={18} />
            {labels.audio}
          </a>
        ) : null}
      </div>
      {items.length > 1 ? <p className="text-[13px] text-muted-ink">{labels.multiHint}</p> : null}
    </div>
  );
}
