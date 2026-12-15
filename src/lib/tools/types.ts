/** Every site language; the order is the language menu's. */
export const LOCALES = [
  "es", "en", "ja", "vi", "ar", "cs", "de", "fr", "hi", "id",
  "it", "ko", "pl", "pt", "ro", "ru", "th", "tr", "uk", "zh-CN",
  "zh-TW", "ms", "hu", "nl", "el", "he", "fa", "nb", "sv", "fi",
] as const;

export type Locale = (typeof LOCALES)[number];

/**
 * A URL slug per language. English and Spanish have their own; every other
 * language uses the English slug unless it names one.
 */
export type LocalizedSlug = { en: string; es: string } & Partial<Record<Locale, string>>;

export type NetworkId = "tiktok" | "facebook" | "instagram" | "x";

/** `profile`: an account's profile picture (Instagram's, read with the MostSaver button). */
export type ToolKind = "video" | "photo" | "story" | "profile";

export type ToolId =
  | "tiktok-video"
  | "tiktok-photo"
  | "tiktok-story"
  | "facebook-video"
  | "facebook-story"
  | "instagram-photo"
  | "instagram-reel"
  | "instagram-story"
  | "instagram-profile"
  | "x-video";

/**
 * `browser` is no server engine: the visitor's own browser reads the content
 * with the MostSaver button (Instagram and Facebook stories, Instagram profile
 * pictures), so the server only says so.
 */
export type EngineId = "cobalt" | "ytdlp" | "browser";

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
  /**
   * In the dark scheme, the share of white (0 to 1) mixed into each stop when
   * the accent is drawn on the ground (gradient words, icons, focus ring), so
   * it keeps AA there. Defaults to `DARK_ACCENT_LIFT` (0.45).
   */
  lift?: number;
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
  slug: LocalizedSlug;
}

export interface LegalPage {
  id: "terms" | "privacy";
  slug: LocalizedSlug;
}
