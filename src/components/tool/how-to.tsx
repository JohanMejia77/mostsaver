import { BookmarkGlyph, DownloadGlyph, LinkGlyph, CheckGlyph, PlayGlyph, ImageGlyph } from "@/components/downloader/glyphs";
import { NetworkIcon } from "@/components/site/network-icon";
import type { Dictionary } from "@/lib/i18n/types";
import { buttonLabels } from "@/lib/story-button/labels";
import { BUTTON_TOOL_NETWORK, type ButtonTool } from "@/lib/story-button/story-button";
import type { NetworkId, ToolKind } from "@/lib/tools/types";

const SAMPLE_LINK: Record<NetworkId, string> = {
  tiktok: "https://www.tiktok.com/@…/video/7…",
  instagram: "https://www.instagram.com/reel/C…",
  facebook: "https://fb.watch/…",
  x: "https://x.com/…/status/1…",
};

/** A drawn window on the lit ground: the picture for one step. */
function Window({ children, padding = "p-5" }: { children: React.ReactNode; padding?: string }) {
  return (
    <figure className="mo-pc__visual mo-pc__visual--lit" aria-hidden="true">
      <div className={`w-full max-w-[380px] rounded-3xl bg-white shadow-[0_24px_60px_-28px_rgb(74_58_128/0.35)] ${padding}`}>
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

/**
 * A drawn bookmarks bar holding the MostSaver button, ringed when it is being
 * pressed. The button never shrinks: on a narrow bar the label goes (and a
 * long one is cut with an ellipsis before that), and the other bookmarks only
 * take the room that is left.
 */
function BookmarksBar({ labels, pressed = false }: { labels: Dictionary["storyButton"]; pressed?: boolean }) {
  return (
    <div className="@container flex items-center gap-2 rounded-2xl bg-surface-container px-3 py-2">
      <span className="min-w-0 truncate text-[12px] font-medium text-ink-soft @max-[12rem]:hidden">{labels.bookmarks}</span>
      <span
        className={`btn-accent inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium ${pressed ? "ring-4 ring-[color-mix(in_oklab,var(--accent-to)_30%,transparent)]" : ""}`}
      >
        <BookmarkGlyph size={14} />
        MostSaver
      </span>
      <span className="flex min-w-0 flex-1 gap-2 overflow-hidden">
        <span className="h-2 w-10 shrink-0 rounded-full bg-white" />
        <span className="h-2 w-8 shrink-0 rounded-full bg-white" />
      </span>
    </div>
  );
}

function SaveButtonStep({ labels }: { labels: Dictionary["storyButton"] }) {
  return (
    <Window>
      <BookmarksBar labels={labels} />
      <div className="mt-5 grid gap-2.5">
        <span className="h-2.5 w-3/4 rounded-full bg-surface-container" />
        <span className="h-2.5 w-1/2 rounded-full bg-surface-container" />
        <span className="h-2.5 w-2/3 rounded-full bg-surface-container" />
      </div>
    </Window>
  );
}

const ACCENT_GRADIENT = "linear-gradient(160deg, var(--accent-from), var(--accent-via, var(--accent-from)), var(--accent-to))";

/**
 * The page the button is pressed on, on its network: the address bar, the
 * bookmarks bar with the button pressed, and below them the story (only its
 * top shows, cut by the window's lower edge, so the drawing is about as tall
 * as the other steps' and fits the 4:3 frame) or the profile's header with its
 * picture.
 */
function PressButtonStep({ tool, labels }: { tool: ButtonTool; labels: Dictionary["storyButton"] }) {
  const network = BUTTON_TOOL_NETWORK[tool];
  if (tool === "instagram-profile") {
    return (
      <Window>
        <div className="mb-3 flex h-9 items-center gap-2 rounded-full border border-[var(--line)] px-3 text-[12px] text-ink-soft">
          <NetworkIcon network={network} size={14} />
          <span className="truncate">{network}.com/…/</span>
        </div>
        <BookmarksBar labels={labels} pressed />
        <div className="mt-4 flex items-center gap-4">
          <span className="size-16 shrink-0 rounded-full p-[3px]" style={{ background: ACCENT_GRADIENT }}>
            <span className="block size-full rounded-full border-2 border-white bg-surface-container" />
          </span>
          <span className="grid flex-1 gap-2">
            <span className="h-2.5 w-1/2 rounded-full bg-surface-container" />
            <span className="h-2 w-3/4 rounded-full bg-surface-container" />
          </span>
        </div>
      </Window>
    );
  }
  return (
    <Window padding="px-5 pt-5">
      <div className="mb-3 flex h-9 items-center gap-2 rounded-full border border-[var(--line)] px-3 text-[12px] text-ink-soft">
        <NetworkIcon network={network} size={14} />
        <span className="truncate">{network}.com/stories/…</span>
      </div>
      <BookmarksBar labels={labels} pressed />
      <div className="mx-auto mt-4 h-16 w-24 overflow-hidden rounded-t-md">
        <div className="flex aspect-[9/16] gap-1 p-2" style={{ background: ACCENT_GRADIENT }}>
          <span className="h-0.5 flex-1 rounded-full bg-white" />
          <span className="h-0.5 flex-1 rounded-full bg-white/60" />
          <span className="h-0.5 flex-1 rounded-full bg-white/60" />
        </div>
      </div>
    </Window>
  );
}

function SaveStep({ kind, labels }: { kind: ToolKind; labels: Dictionary["downloader"] }) {
  const photo = kind === "photo" || kind === "profile";
  return (
    <Window>
      <p className="mb-4 flex items-center gap-2 text-sm font-medium text-ink">
        <span className="btn-accent inline-flex size-6 items-center justify-center rounded-full">
          <CheckGlyph size={14} />
        </span>
        {labels.readyTitle}
      </p>
      {/* the file and its button share a row while the name fits; on a narrow window the button
          drops to a line of its own instead of covering the name */}
      <div className="flex flex-wrap items-center gap-3">
        <span className="inline-flex size-12 shrink-0 items-center justify-center rounded-2xl bg-surface-container text-[var(--accent-to)]">
          {photo ? <ImageGlyph /> : <PlayGlyph />}
        </span>
        <span className="min-w-min flex-1">
          <span className="block whitespace-nowrap text-sm font-medium text-ink">{photo ? "foto-1.jpg" : "video.mp4"}</span>
          <span className="block text-[12px] text-muted-ink">{photo ? labels.types.photo : labels.types.video}</span>
        </span>
        <span className="btn-accent ms-auto inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium">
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
 * picture (the kit's moment.css). A tool read by the MostSaver button
 * (`button`) draws its own first two steps: saving the button and pressing it
 * on the story or the profile, on its network's site.
 */
export function HowTo({
  network,
  networkName,
  kind,
  steps,
  dict,
  button,
}: {
  network: NetworkId;
  networkName: string;
  kind: ToolKind;
  steps: string[];
  dict: Dictionary;
  button?: { tool: ButtonTool; labels: Dictionary["storyButton"] };
}) {
  const visuals = button
    ? [
        <SaveButtonStep key="button" labels={button.labels} />,
        <PressButtonStep key="press" tool={button.tool} labels={button.labels} />,
        <SaveStep key="save" kind={kind} labels={dict.downloader} />,
      ]
    : [
        <CopyStep key="copy" network={network} networkName={networkName} labels={dict.toolPage} />,
        <PasteStep key="paste" network={network} labels={dict.downloader} />,
        <SaveStep key="save" kind={kind} labels={dict.downloader} />,
      ];
  const titles = button ? buttonLabels(button.labels, button.tool).stepTitles : dict.toolPage.stepTitles;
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
                <h3>{titles[index]}</h3>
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
