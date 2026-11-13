export type Locale = "es" | "en";

export type NetworkId = "tiktok" | "facebook" | "instagram" | "x";

export type ToolKind = "video" | "photo" | "story";

export type ToolId =
  | "tiktok-video"
  | "tiktok-photo"
  | "tiktok-story"
  | "facebook-video"
  | "facebook-story"
  | "instagram-photo"
  | "instagram-reel"
  | "instagram-story"
  | "x-video";

export type EngineId = "cobalt" | "stories" | "ytdlp";

export type ToolStatus = "live" | "hidden";

export interface NetworkTheme {
  /** First stop of the accent gradient. */
  from: string;
  /** Optional middle stop of the accent gradient. */
  via?: string;
  /** Last stop of the accent gradient. */
  to: string;
  /** Text color that sits on top of every stop of the gradient. */
  ink: string;
}

export interface Network {
  id: NetworkId;
  name: string;
  /** Exact hostnames accepted for this network. Nothing else matches. */
  hosts: string[];
  theme: NetworkTheme;
}

export interface Tool {
  id: ToolId;
  network: NetworkId;
  kind: ToolKind;
  engine: EngineId;
  status: ToolStatus;
  slug: Record<Locale, string>;
}

export interface LegalPage {
  id: "terms" | "privacy";
  slug: Record<Locale, string>;
}
