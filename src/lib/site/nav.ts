import type { Dictionary } from "@/lib/i18n/types";
import {
  NETWORKS,
  liveTools,
  networkHasHub,
  networkPath,
  toolPath,
} from "@/lib/tools/registry";
import type { Locale, NetworkId } from "@/lib/tools/types";

export interface NavNetwork {
  id: NetworkId;
  name: string;
  /** The hub when the network has one, otherwise its only live tool. */
  href: string;
  tools: { id: string; name: string; href: string }[];
}

/** Every network with at least one live tool, in display order. */
export function navNetworks(locale: Locale, dict: Dictionary): NavNetwork[] {
  return NETWORKS.flatMap((network) => {
    const tools = liveTools(network.id);
    if (tools.length === 0) return [];
    return [
      {
        id: network.id,
        name: network.name,
        href: networkHasHub(network.id)
          ? networkPath(locale, network.id)
          : toolPath(locale, tools[0]),
        tools: tools.map((tool) => ({
          id: tool.id,
          name: dict.tools[tool.id].navName,
          href: toolPath(locale, tool),
        })),
      },
    ];
  });
}
