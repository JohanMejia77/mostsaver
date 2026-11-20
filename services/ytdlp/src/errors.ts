/** Maps yt-dlp's error output to the Cobalt-style codes the web understands. */
export function errorCodeFor(stderr: string): string {
  // "No suitable extractor": the link is not a post our TikTok extractors take (a profile, a live…)
  if (/unsupported url|no suitable extractor/i.test(stderr)) return "error.api.link.unsupported";
  // An HTTP 5xx is TikTok or the network failing, not a post that is gone.
  if (/HTTP Error 5\d\d/i.test(stderr)) return "error.api.fetch.fail";
  if (/\bprivate\b|video (?:is )?unavailable|not available|removed|status code 10204/i.test(stderr)) {
    return "error.api.content.video.unavailable";
  }
  return "error.api.fetch.fail";
}

/**
 * A failure's class for the logs: "timeout", or the error code with yt-dlp's
 * HTTP status when it gives one. Built from a fixed vocabulary, so the link,
 * the video id and TikTok's file URLs in yt-dlp's output never reach the logs.
 */
export function failureClass(stderr: string): string {
  if (/yt-dlp timed out/i.test(stderr)) return "timeout";
  // A photo or sound relay says why in its own words ("relay: HTTP 403"), never with a URL.
  const relay = /^relay: [a-z0-9 ]{1,40}$/i.exec(stderr.trim());
  if (relay) return relay[0];
  const status = /HTTP Error (\d{3})/i.exec(stderr)?.[1];
  const code = errorCodeFor(stderr);
  return status ? `${code} (HTTP ${status})` : code;
}
