import { serverReporter } from "@/lib/monitoring/server";
import { siteUrl } from "@/lib/seo/site";
import { type StatsSender, createSender } from "./umami";

const WEBSITE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let sender: StatsSender | null | undefined;
let warned = false;

/** Umami missed a hit: logged once, and sent to the error reports (which keep it to one every 10 minutes). */
function reportFailure(reason: string): void {
  if (!warned) {
    warned = true;
    console.error(`stats: Umami did not take a hit (${reason}); later failures are not logged`);
  }
  void serverReporter()?.captureMessage(`stats: Umami did not take a hit (${reason})`, {
    level: "warning",
    fingerprint: ["stats", reason],
    tags: { service: "umami", reason },
  });
}

/**
 * The sender to Umami, or null without UMAMI_URL and UMAMI_WEBSITE_ID
 * (development, tests, a server without statistics): then nothing is counted
 * anywhere. Read at run time.
 */
export function statsSender(): StatsSender | null {
  if (sender !== undefined) return sender;
  const base = process.env.UMAMI_URL?.trim();
  const website = process.env.UMAMI_WEBSITE_ID?.trim();
  if (!base || !website) return (sender = null);
  let endpoint: string | undefined;
  try {
    endpoint = new URL("/api/send", base).href;
  } catch {
    endpoint = undefined;
  }
  if (!endpoint || !WEBSITE_ID.test(website)) {
    console.error("stats: UMAMI_URL must be a URL and UMAMI_WEBSITE_ID a website id; usage is not counted");
    return (sender = null);
  }
  sender = createSender({
    endpoint,
    site: { website, hostname: new URL(siteUrl()).hostname },
    onFailure: reportFailure,
  });
  return sender;
}
