import { NETWORKS, liveTools } from "@/lib/tools/registry";
import type { Locale } from "@/lib/tools/types";

/** Names of the networks that have at least one live tool, in display order. */
export function liveNetworkNames(): string[] {
  return NETWORKS.filter((n) => liveTools(n.id).length > 0).map((n) => n.name);
}

/**
 * Fills `{networks}` ("Instagram, Facebook y X") and `{networksOr}`
 * ("Instagram, Facebook o X") with the live networks, so general copy never
 * names a network whose tools are hidden.
 */
export function withNetworks(text: string, locale: Locale, names: string[] = liveNetworkNames()): string {
  if (!text.includes("{networks")) return text;
  const and = new Intl.ListFormat(locale, { type: "conjunction" }).format(names);
  const or = new Intl.ListFormat(locale, { type: "disjunction" }).format(names);
  return text.replaceAll("{networksOr}", or).replaceAll("{networks}", and);
}
