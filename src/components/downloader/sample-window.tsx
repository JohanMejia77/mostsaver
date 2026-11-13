import { formatMessage } from "@/lib/i18n/format";
import type { Dictionary } from "@/lib/i18n/types";
import type { ToolKind } from "@/lib/tools/types";
import { AudioGlyph, CheckGlyph, DownloadGlyph, PlayGlyph } from "./glyphs";

type Labels = Dictionary["downloader"];

/**
 * What a finished download looks like, drawn with the same parts as the live
 * result: the hero's picture at rest. It is a picture, not a control, so it is
 * hidden from assistive technology and holds no links or buttons.
 */
export function SampleWindow({
  kind,
  withAudio,
  labels,
}: {
  kind: ToolKind;
  withAudio: boolean;
  labels: Labels;
}) {
  return (
    <div aria-hidden="true" className="relative h-full">
      <div className="absolute left-6 top-6 right-[-28px] bottom-[-40px] rounded-3xl bg-white p-5 shadow-[0_24px_60px_-28px_rgb(74_58_128/0.35)] sm:left-10 sm:top-10 lg:left-16 lg:top-16">
        {kind === "photo" ? (
          <div className="grid gap-4">
            <div className="grid grid-cols-3 gap-2">
              {[0, 1, 2].map((n) => (
                <div
                  key={n}
                  className="relative aspect-[3/4] overflow-hidden rounded-2xl"
                  style={{
                    background: `linear-gradient(${140 + n * 40}deg, var(--glow-a), var(--glow-b))`,
                    opacity: 0.85 - n * 0.12,
                  }}
                >
                  <span className="absolute left-2 top-2 inline-flex size-6 items-center justify-center rounded-full bg-white text-[var(--accent-to)]">
                    <CheckGlyph size={14} />
                  </span>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <span className="btn-accent inline-flex h-10 items-center gap-2 rounded-full px-4 text-sm font-medium">
                <DownloadGlyph size={16} />
                {formatMessage(labels.downloadSelected, { count: 3 })}
              </span>
              {withAudio ? (
                <span className="inline-flex h-10 items-center gap-2 rounded-full border border-[var(--line)] px-4 text-sm font-medium text-ink">
                  <AudioGlyph size={16} />
                  {labels.audio}
                </span>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="grid gap-4">
            <div
              className="flex aspect-video items-center justify-center rounded-2xl text-white"
              style={{ background: "linear-gradient(135deg, var(--glow-a), var(--glow-b))" }}
            >
              <span className="inline-flex size-12 items-center justify-center rounded-full bg-black/35 backdrop-blur-sm">
                <PlayGlyph />
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-ink">video.mp4</p>
                <p className="text-[13px] text-muted-ink">{labels.types.video} · MP4</p>
              </div>
              <span className="btn-accent inline-flex h-10 items-center gap-2 rounded-full px-4 text-sm font-medium">
                <DownloadGlyph size={16} />
                {labels.download}
              </span>
            </div>
          </div>
        )}
      </div>
      <div className="absolute bottom-8 left-0 hidden w-[300px] items-center gap-3 rounded-2xl bg-white p-4 shadow-[0_18px_40px_-24px_rgb(74_58_128/0.45)] lg:flex">
        <span className="btn-accent inline-flex size-9 shrink-0 items-center justify-center rounded-full">
          <CheckGlyph size={18} />
        </span>
        <p className="text-sm font-medium text-ink">{labels.readyTitle}</p>
      </div>
    </div>
  );
}
