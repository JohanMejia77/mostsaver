/** Maps yt-dlp's error output to the Cobalt-style codes the web understands. */
export function errorCodeFor(stderr: string): string {
  // "No suitable extractor": the link is not a video our TikTok extractors take (a photo post)
  if (/unsupported url|no suitable extractor/i.test(stderr)) return "error.api.link.unsupported";
  // An HTTP 5xx is TikTok or the network failing, not a post that is gone.
  if (/HTTP Error 5\d\d/i.test(stderr)) return "error.api.fetch.fail";
  if (/\bprivate\b|video (?:is )?unavailable|not available|removed|status code 10204/i.test(stderr)) {
    return "error.api.content.video.unavailable";
  }
  return "error.api.fetch.fail";
}
