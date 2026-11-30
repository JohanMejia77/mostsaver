/**
 * What the MostSaver button does on facebook.com, as source text: an async
 * function of the page's location, fetch and document and of the tool page to
 * come back to, so tests can run it against a fake page. Like the Instagram
 * one (instagram.ts) it stays self-contained, without comments and with a
 * semicolon after every statement, because its lines are joined into one.
 *
 * How Facebook's web app shows a story (checked 2026-11-29 with the owner's
 * session, on public pages' stories: National Geographic, the NBA, CNN):
 *
 * - The story's page, asked for as a document (`Accept: text/html`), carries
 *   its whole bucket (the account's current stories) in the page's JSON:
 *   `unified_stories_with_notes.edges[].node` with each card's audience
 *   (`story_card_info`), its photo (`image.uri`) or its video
 *   (`progressive_urls`, the HD one 720p with sound, and
 *   `preferred_thumbnail`). Without that header the page comes without data.
 * - The address keeps the first card while the viewer moves on to the next
 *   ones, and a shared link (`?view_single=1`) shows one card only. The card
 *   on screen is the one element with `data-id`, its id in base64
 *   (`S:_ISC:<n>`); `facebook.com/<n>` leads to that card's own page, in
 *   whichever account's bucket it is.
 * - The viewer's header shows a story's audience from the bucket's
 *   `audience_mode` (PUBLIC, FRIENDS, FRIENDS_AND_CONNECTIONS or CUSTOM),
 *   unless the card says CLOSE_FRIENDS or SUBSCRIBERS in
 *   `story_audience_mode`, or carries its own privacy row. Only PUBLIC with
 *   neither comes back: MostSaver keeps to public content even when the
 *   visitor can see more.
 * - On a phone, facebook.com serves another client (WebLite, its scripts set
 *   `window.WebLite…`), whose pages carry no story data: the button asks for
 *   the browser's desktop site. Desktop pages name WebBloks modules too, so
 *   only those assignments tell the phone site apart.
 *
 * It only reads: opening the story in the viewer is what counts as a view.
 * It comes back with `#fb=` and its JSON: the bucket's id (`b`) and the
 * stories, with their card ids.
 */
export const FACEBOOK_CORE = String.raw`async (location, fetch, document, back) => {
  const send = (data) => {
    data.v = 1;
    location.assign(back + "#fb=" + encodeURIComponent(JSON.stringify(data)));
  };
  const number = (id) => {
    try {
      const card = /^S:_ISC:(\d{1,25})$/.exec(atob(String(id)));
      return card ? card[1] : null;
    } catch (error) {
      return null;
    }
  };
  const onScreen = () => {
    let best = null;
    Array.from(document.querySelectorAll("[data-id]")).forEach((element) => {
      const id = element.getAttribute("data-id");
      const box = element.getBoundingClientRect();
      const area = box.width * box.height;
      if (number(id) && area > 0 && (!best || area > best.area)) best = { id: id, area: area };
    });
    return best ? best.id : null;
  };
  const facebook = /(?:^|\.)facebook\.com$/.test(location.hostname);
  const path = /^\/stories\/(\d{1,25})(?:\/([^/]{1,200}))?\/?$/.exec(location.pathname);
  let inPath = null;
  try {
    inPath = path && path[2] ? decodeURIComponent(path[2]) : null;
  } catch (error) {
    inPath = null;
  }
  const card = facebook ? onScreen() || (number(inPath) ? inPath : null) : null;
  const bucketId = facebook && path && !path[2] ? path[1] : null;
  if (!card && !bucketId) {
    send({ e: "not_story" });
    return;
  }
  const buckets = [];
  const collect = (value, depth) => {
    if (!value || typeof value !== "object" || depth > 40) return;
    if (Array.isArray(value)) {
      value.forEach((item) => collect(item, depth + 1));
      return;
    }
    const list = value.unified_stories_with_notes;
    if (list && Array.isArray(list.edges) && typeof value.audience_mode === "string") buckets.push(value);
    Object.keys(value).forEach((key) => collect(value[key], depth + 1));
  };
  const nodes = (bucket) => bucket.unified_stories_with_notes.edges.map((edge) => edge && edge.node).filter((node) => node && node.id);
  const isPublic = (bucket, node) => {
    const info = node.story_card_info || {};
    const mode = info.story_audience_mode;
    const own = info.bucket && info.bucket.audience_mode;
    return bucket.audience_mode === "PUBLIC" && (!own || own === "PUBLIC") && (mode === undefined || mode === null || mode === "DEFAULT") && info.has_explicit_privacy_row !== true;
  };
  const mediaOf = (node) => (node.attachments || []).map((one) => one && one.media).find((media) => media && (media.__typename === "Video" || media.__typename === "Photo"));
  const fileOf = (node) => {
    const media = mediaOf(node);
    if (!media) return null;
    if (media.__typename === "Photo") return media.image && media.image.uri ? { t: "photo", u: media.image.uri, id: node.id } : null;
    const delivery = media.videoDeliveryResponseFragment && media.videoDeliveryResponseFragment.videoDeliveryResponseResult;
    const files = ((delivery && delivery.progressive_urls) || []).filter((one) => one && one.progressive_url);
    const quality = (name) => files.find((one) => one.metadata && one.metadata.quality === name);
    const best = quality("HD") || quality("SD") || files[0];
    const legacy = media.videoDeliveryLegacyFields || {};
    const url = best ? best.progressive_url : legacy.browser_native_hd_url || legacy.browser_native_sd_url || media.playable_url_quality_hd || media.playable_url;
    const picture = (media.preferred_thumbnail && media.preferred_thumbnail.image && media.preferred_thumbnail.image.uri) || (media.previewImage && media.previewImage.uri);
    return url ? { t: "video", u: url, p: picture || undefined, id: node.id } : null;
  };
  try {
    const page = await fetch(card ? "/" + number(card) : "/stories/" + bucketId + "/", { credentials: "include", headers: { Accept: "text/html" } });
    if (/^https?:\/\/[^/]+\/(?:login|checkpoint)(?:[/.?]|$)/.test(page.url || "")) throw "signed_out";
    const html = await page.text();
    for (const match of html.matchAll(/<script type="application\/json"[^>]*>([\s\S]*?)<\/script>/g)) {
      if (match[1].indexOf("unified_stories_with_notes") < 0) continue;
      try {
        collect(JSON.parse(match[1]), 0);
      } catch (error) {
        continue;
      }
    }
    if (!buckets.length && /window\.WebLite\w*\s*=/.test(html)) throw "desktop_site";
    const bucket = buckets.find((one) => (card ? nodes(one).some((node) => number(node.id) === number(card)) : String(one.id) === bucketId));
    if (!bucket) throw "gone";
    const chosen = nodes(bucket).filter((node) => !card || number(node.id) === number(card));
    const open = chosen.filter((node) => isPublic(bucket, node));
    if (!open.length) throw "private";
    const stories = open.map(fileOf).filter(Boolean).slice(0, 20);
    if (!stories.length) throw open.some(mediaOf) ? "failed" : "no_media";
    send({ b: String(bucket.id), i: stories });
  } catch (error) {
    send({ e: typeof error === "string" ? error : "failed" });
  }
}`;
