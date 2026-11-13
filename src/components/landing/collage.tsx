import { AudioGlyph, ImageGlyph, PlayGlyph } from "@/components/downloader/glyphs";
import { NetworkIcon } from "@/components/site/network-icon";
import type { Dictionary } from "@/lib/i18n/types";
import { NETWORKS, liveTools } from "@/lib/tools/registry";
import type { NetworkId } from "@/lib/tools/types";

type Types = Dictionary["downloader"]["types"];
type Piece = {
  network: NetworkId;
  file: string;
  type: keyof Types;
  thumbs?: number;
};

/** What each network hands back; a network shows only while it has live tools. */
const POOL: Record<NetworkId, Piece[]> = {
  tiktok: [
    { network: "tiktok", file: "video.mp4", type: "video" },
    { network: "tiktok", file: "audio.mp3", type: "audio" },
    { network: "tiktok", file: "foto-2.jpg", type: "photo", thumbs: 2 },
  ],
  instagram: [
    { network: "instagram", file: "foto-1.jpg", type: "photo", thumbs: 3 },
    { network: "instagram", file: "reel.mp4", type: "video" },
  ],
  facebook: [
    { network: "facebook", file: "video.mp4", type: "video" },
    { network: "facebook", file: "reel.mp4", type: "video" },
  ],
  x: [
    { network: "x", file: "clip.gif", type: "gif" },
    { network: "x", file: "video.mp4", type: "video" },
  ],
};

/** The three places in a set: top left, right, bottom right (the pause disc's corner). */
const PLACES = [
  "left-[5%] top-[6%] w-[54%]",
  "right-[4%] top-[30%] w-[46%]",
  "right-[4%] bottom-[4%] w-[50%]",
];

/** Three sets of three, taking the live networks' pieces in turn. */
function buildSets(): (Piece & { place: string })[][] {
  const live = NETWORKS.filter((n) => liveTools(n.id).length > 0).map((n) => POOL[n.id]);
  const pool: Piece[] = [];
  for (let i = 0; pool.length < 9 && live.some((pieces) => i < pieces.length); i++) {
    for (const pieces of live) if (pieces[i]) pool.push(pieces[i]);
  }
  return [0, 1, 2].map((set) =>
    PLACES.map((place, slot) => ({ ...pool[(set * 3 + slot) % pool.length], place })),
  );
}

const GLYPH = { video: PlayGlyph, gif: PlayGlyph, photo: ImageGlyph, audio: AudioGlyph };

function PieceCard({ piece, types }: { piece: Piece & { place: string }; types: Types }) {
  const Glyph = GLYPH[piece.type];
  return (
    <div className={`absolute ${piece.place} rounded-3xl bg-white p-3 shadow-[0_24px_50px_-26px_rgb(74_58_128/0.4)]`}>
      {piece.thumbs ? (
        <div className="mb-3 grid grid-cols-3 gap-1.5">
          {Array.from({ length: piece.thumbs }, (_, n) => (
            <span
              key={n}
              className="aspect-[3/4] rounded-xl"
              style={{ background: `linear-gradient(${150 + n * 35}deg, var(--glow-a), var(--glow-b))`, opacity: 0.9 - n * 0.15 }}
            />
          ))}
        </div>
      ) : piece.type === "audio" ? null : (
        <div className="mb-3 flex aspect-video items-center justify-center rounded-2xl text-white" style={{ background: "linear-gradient(135deg, var(--glow-a), var(--glow-b))" }}>
          <span className="inline-flex size-10 items-center justify-center rounded-full bg-black/30">
            <Glyph size={18} />
          </span>
        </div>
      )}
      <div className="flex items-center gap-2.5">
        {piece.type === "audio" ? (
          <span className="inline-flex size-10 items-center justify-center rounded-xl bg-surface-container text-[var(--accent-to)]">
            <AudioGlyph size={18} />
          </span>
        ) : null}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium text-ink">{piece.file}</span>
          <span className="block text-[12px] text-muted-ink">{types[piece.type]}</span>
        </span>
        <NetworkIcon network={piece.network} size={18} />
      </div>
    </div>
  );
}

/**
 * The hero's picture: the results people take away, three sets that change
 * every 2.8 s (the kit's motion layer adds the pause button and holds set one
 * on a phone and under reduced motion).
 */
export function Collage({ types }: { types: Types }) {
  return (
    <div className="frame hero-art relative h-full min-h-[300px] overflow-hidden rounded-[2rem]" style={{ background: "var(--ground-bg)" }} data-state="sample">
      <div data-m-loop className="collage absolute inset-0" style={{ ["--m-cycle" as string]: "8.4s", ["--m-still" as string]: "0.2" }} aria-hidden="true">
        {buildSets().map((set, index) => (
          <div key={index} className="collage__set absolute inset-0" style={{ ["--set" as string]: index }}>
            {set.map((piece) => (
              <PieceCard key={`${piece.network}-${piece.file}-${piece.place}`} piece={piece} types={types} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
