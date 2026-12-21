/** Maps yt-dlp's error output to the Cobalt-style codes the web understands. */
export function errorCodeFor(stderr: string): string {
  // Facebook stories (/stories/… or /share/… redirecting to /stories/…) require a signed-in session.
  if (/\[facebook\]\s+story requires login/i.test(stderr)) return "error.api.content.story.login_required";
  // "No suitable extractor": the link is not a post our extractors take (a profile, a live…)
  if (/unsupported url|no suitable extractor/i.test(stderr)) return "error.api.link.unsupported";
  // An HTTP 5xx is the network failing, not a post that is gone.
  if (/HTTP Error 5\d\d/i.test(stderr)) return "error.api.fetch.fail";
  // Facebook returns its React "content unavailable" page without video JSON for deleted/private links.
  if (/\[facebook(?::[^\]]*)?\][^\n]*Cannot parse data/i.test(stderr)) return "error.api.fetch.empty";
  // Instagram photo-only /p/ posts have no video stream (the web falls back to Cobalt for them).
  if (/\[instagram(?::[^\]]*)?\][^\n]*No video formats found/i.test(stderr)) return "error.api.fetch.empty";
  // …and posts shown only to signed-in viewers (age-restricted ones too). yt-dlp words
  // TikTok's status 10204 as an IP block, yet TikTok gives it for a post that does not exist
  // (checked 2026-11-22) and for a story past its 24 hours (2026-11-24), and words a private
  // post as a missing permission.
  if (
    /\bprivate\b|video (?:is )?unavailable|not available|removed|status code 10204|blocked from accessing this post|permission to view this post|log in for access|requiring login|registered users|must log in|login required/i.test(
      stderr,
    )
  ) {
    return "error.api.content.video.unavailable";
  }
  return "error.api.fetch.fail";
}

/**
 * A network turning a request away for a moment: a 403 or 429 after several
 * requests in a row, a 5xx, or a waiting page yt-dlp could not get past. The
 * same request usually works seconds later. Never our own time limit.
 */
export function isTransient(stderr: string): boolean {
  if (/yt-dlp timed out/i.test(stderr)) return false;
  return /HTTP Error (?:403|429|5\d\d)|Unable to solve JS challenge|Unable to extract universal data|Unexpected response from webpage request/i.test(
    stderr,
  );
}

/**
 * A failure's class for the logs: "timeout", or the error code with yt-dlp's
 * HTTP status when it gives one. Built from a fixed vocabulary, so the link,
 * the video id and file URLs in yt-dlp's output never reach the logs.
 */
export function failureClass(stderr: string): string {
  if (/yt-dlp timed out/i.test(stderr)) return "timeout";
  // A relay or DASH mux says why in its own words ("relay: HTTP 403", "mux: ffmpeg failed"), never with a URL.
  const relay = /^(?:relay|mux): [a-z0-9 ]{1,40}$/i.exec(stderr.trim());
  if (relay) return relay[0];
  const status = /HTTP Error (\d{3})/i.exec(stderr)?.[1];
  const code = errorCodeFor(stderr);
  return status ? `${code} (HTTP ${status})` : code;
}
