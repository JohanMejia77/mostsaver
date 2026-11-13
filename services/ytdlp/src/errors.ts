/** Maps yt-dlp's error output to the Cobalt-style codes the web understands. */
export function errorCodeFor(stderr: string): string {
  if (/unsupported url/i.test(stderr)) return "error.api.link.unsupported";
  if (/private|unavailable|not available|removed|status code 10204/i.test(stderr)) {
    return "error.api.content.video.unavailable";
  }
  return "error.api.fetch.fail";
}
