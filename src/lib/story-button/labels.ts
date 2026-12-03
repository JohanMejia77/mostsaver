import type { Dictionary } from "@/lib/i18n/types";
import type { ButtonTool } from "./story-button";

/** Where each tool's own texts for the button live in the dictionary. */
const LABELS_KEY = {
  "instagram-story": "instagram",
  "instagram-profile": "instagramProfile",
  "facebook-story": "facebook",
} as const satisfies Record<ButtonTool, keyof Dictionary["storyButton"]>;

/** A tool's own texts for the button: why sign in, its steps and their titles, its link and its errors. */
export function buttonLabels(labels: Dictionary["storyButton"], tool: ButtonTool) {
  return labels[LABELS_KEY[tool]];
}
