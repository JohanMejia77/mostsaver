import { DownloadGlyph, LinkGlyph, CheckGlyph, PlayGlyph, ImageGlyph } from "@/components/downloader/glyphs";
import { NetworkIcon } from "@/components/site/network-icon";
import type { Dictionary } from "@/lib/i18n/types";
import type { NetworkId, ToolKind } from "@/lib/tools/types";

const SAMPLE_LINK: Record<NetworkId, string> = {
  tiktok: "https://www.tiktok.com/@…/video/7…",
  instagram: "https://www.instagram.com/reel/C…",
  facebook: "https://fb.watch/…",
  x: "https://x.com/…/status/1…",
};

/** A drawn window on the lit ground: the picture for one step. */
function Window({ children }: { children: React.ReactNode }) {
  return (
    <figure className="mo-pc__visual mo-pc__visual--lit" aria-hidden="true">
      <div className="w-full max-w-[380px] rounded-3xl bg-white p-5 shadow-[0_24px_60px_-28px_rgb(74_58_128/0.35)]">
        {children}
      </div>
    </figure>
  );
}

function CopyStep({ network, networkName, labels }: { network: NetworkId; networkName: string; labels: Dictionary["toolPage"] }) {
  return (
    <Window>
      <p className="mb-4 flex items-center gap-2 text-sm font-medium text-ink">
        <NetworkIcon network={network} size={18} />
        {networkName} · {labels.share}
      </p>
      <div className="grid grid-cols-4 gap-3">
        <span className="grid justify-items-center gap-2 text-center text-[12px] font-medium text-ink">
          <span className="btn-accent inline-flex size-12 items-center justify-center rounded-full">
            <LinkGlyph size={20} />
          </span>
          {labels.copyLink}
        </span>
        {[0, 1, 2].map((n) => (
          <span key={n} className="grid justify-items-center gap-2">
            <span className="size-12 rounded-full bg-surface-container" />
            <span className="h-2 w-10 rounded-full bg-surface-container" />
          </span>
        ))}
      </div>
    </Window>
  );
}

function PasteStep({ network, labels }: { network: NetworkId; labels: Dictionary["downloader"] }) {
  return (
    <Window>
      <p className="mb-2 text-[13px] font-medium text-ink-soft">{labels.inputLabel}</p>
      <div className="mb-3 flex h-12 items-center rounded-full border border-[var(--line)] px-4 text-sm text-ink">
        <span className="truncate">{SAMPLE_LINK[network]}</span>
      </div>
      <span className="btn-accent inline-flex h-12 w-full items-center justify-center gap-2 rounded-full text-sm font-medium">
        <DownloadGlyph size={16} />
        {labels.submit}
      </span>
    </Window>
  );
}

function SaveStep({ kind, labels }: { kind: ToolKind; labels: Dictionary["downloader"] }) {
  const photo = kind === "photo";
  return (
    <Window>
      <p className="mb-4 flex items-center gap-2 text-sm font-medium text-ink">
        <span className="btn-accent inline-flex size-6 items-center justify-center rounded-full">
          <CheckGlyph size={14} />
        </span>
        {labels.readyTitle}
      </p>
      <div className="flex items-center gap-3">
        <span className="inline-flex size-12 items-center justify-center rounded-2xl bg-surface-container text-[var(--accent-to)]">
          {photo ? <ImageGlyph /> : <PlayGlyph />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-ink">{photo ? "foto-1.jpg" : "video.mp4"}</span>
          <span className="block text-[12px] text-muted-ink">{photo ? labels.types.photo : labels.types.video}</span>
        </span>
        <span className="btn-accent inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium">
          <DownloadGlyph size={14} />
          {labels.download}
        </span>
      </div>
    </Window>
  );
}

/**
 * "How to download": the page's dealt moment, pinned-chapters. Its section
 * stays on screen for one screen of scroll while the three steps open one at a
 * time and the frame at the right changes to each step's picture. Without
 * script, on phones and under reduced motion every step stands with its
 * picture (the kit's moment.css).
 */
export function HowTo({
  network,
  networkName,
  kind,
  steps,
  dict,
}: {
  network: NetworkId;
  networkName: string;
  kind: ToolKind;
  steps: string[];
  dict: Dictionary;
}) {
  const visuals = [
    <CopyStep key="copy" network={network} networkName={networkName} labels={dict.toolPage} />,
    <PasteStep key="paste" network={network} labels={dict.downloader} />,
    <SaveStep key="save" kind={kind} labels={dict.downloader} />,
  ];
  return (
    <section className="section" id="how" style={{ ["--h" as string]: 2 }} data-moment="pinned-chapters" aria-labelledby="how-h">
      <div className="wrap mo-pc__grid">
        <div className="mo-pc__text">
          <h2 id="how-h" className="t-h2">
            {dict.toolPage.howTitle}
          </h2>
          <ol className="mo-pc__steps">
            {steps.map((step, index) => (
              <li key={step} className="mo-pc__step">
                <h3>{dict.toolPage.stepTitles[index]}</h3>
                <p>{step}</p>
                {visuals[index]}
              </li>
            ))}
          </ol>
        </div>
        <div className="mo-pc__visuals frame" />
      </div>
    </section>
  );
}
