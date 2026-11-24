import type { NetworkId } from "@/lib/tools/types";
import { NetworkIcon } from "./network-icon";

/** A linked glass card: the kit's motion layer lifts `.card` 2px on hover. */
export function ToolCard({
  href,
  network,
  networkName,
  title,
  blurb,
}: {
  href: string;
  network: NetworkId;
  networkName: string;
  title: string;
  blurb: string;
}) {
  return (
    <a href={href} className="card glass-1 group grid h-full content-start gap-3 rounded-[2rem] p-6">
      <span className="flex items-center gap-2 text-[13px] font-medium text-muted-ink">
        <NetworkIcon network={network} size={20} />
        {networkName}
      </span>
      <span className="t-h3 flex items-center justify-between gap-3">
        {title}
        <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className="m-arrow shrink-0 rtl:-scale-x-100">
          <path className="m-arrow__stem" d="M5 12h13" />
          <path className="m-arrow__head" d="m13 6 6 6-6 6" />
        </svg>
      </span>
      <span className="text-[15px] leading-6 text-ink-soft">{blurb}</span>
    </a>
  );
}
