import { serverReporter } from "@/lib/monitoring/server";
import { siteUrl } from "@/lib/seo/site";
import { createLazyCountryLookup } from "./country";
import { type StatsSender, createSender } from "./umami";

const WEBSITE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let sender: StatsSender | null | undefined;
let warned = false;
let warnedGeo = false;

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

/** The local GeoLite2-Country database could not open: logged and reported once; events continue without country. */
function reportGeoFailure(): void {
  if (!warnedGeo) {
    warnedGeo = true;
    console.error("stats: could not open GeoLite2-Country database; tool events will omit country");
  }
  void serverReporter()?.captureMessage("stats: GeoLite2-Country database could not open", {
    level: "warning",
    fingerprint: ["stats", "geo_db"],
    tags: { service: "umami", reason: "geo_db" },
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
    lookupCountry: createLazyCountryLookup({ onFailure: reportGeoFailure }),
    onFailure: reportFailure,
  });
  return sender;
}
