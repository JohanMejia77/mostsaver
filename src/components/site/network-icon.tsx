import type { NetworkId } from "@/lib/tools/types";

/** Real marks from public/assets/icons (fetched by the design kit's icons.mjs, CC0). */
const ICONS: Record<NetworkId, { src: string; width: number; height: number }> = {
  tiktok: { src: "/assets/icons/tiktok-icon.svg", width: 35, height: 40 },
  instagram: { src: "/assets/icons/instagram-icon.svg", width: 40, height: 40 },
  facebook: { src: "/assets/icons/facebook.svg", width: 40, height: 40 },
  x: { src: "/assets/icons/x.svg", width: 40, height: 40 },
};

export function NetworkIcon({
  network,
  size = 24,
  className,
}: {
  network: NetworkId;
  size?: number;
  className?: string;
}) {
  const icon = ICONS[network];
  const scale = size / Math.max(icon.width, icon.height);
  return (
    // eslint-disable-next-line @next/next/no-img-element -- tiny local SVGs, no optimisation needed
    <img
      src={icon.src}
      alt=""
      width={Math.round(icon.width * scale)}
      height={Math.round(icon.height * scale)}
      className={className}
      decoding="async"
    />
  );
}
