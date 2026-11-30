/**
 * What the MostSaver button does on instagram.com, as source text: an async
 * function of the page's location, fetch, document and module loader
 * (`require`, Meta's) and of the tool page to come back to, so tests can run it
 * against a fake page. It stays self-contained (no imports, nothing from other
 * modules, no comments, a semicolon after every statement) because it runs
 * inside instagram.com, whose CSP blocks scripts from anywhere else, and its
 * lines are joined into one (see story-button.ts).
 *
 * It asks for the stories the way Instagram's own web app does (checked
 * 2026-11-24, when the REST routes yt-dlp and Cobalt use, web_profile_info and
 * feed/reels_media, answered 404 and 500 to a signed-in browser): the
 * account's id from its stories page (`"page_id":"StoriesPage_<id>"`), then
 * the GraphQL query `PolarisStoriesV3ReelPageStandaloneQuery`, whose document
 * id and provided variables it reads from the page's own modules, so a new
 * version of the query keeps working; the id of that day is the fallback.
 * Private accounts, authors the visitor cannot see and Close Friends stories
 * ("besties") come back as `private`: MostSaver keeps to public content even
 * when the visitor can see more. It only reads: nothing is marked as seen.
 * It comes back with `#ig=` and its JSON: the username (`u`) and the stories.
 */
export const INSTAGRAM_CORE = String.raw`async (location, fetch, document, back, require) => {
  const send = (data) => {
    data.v = 1;
    location.assign(back + "#ig=" + encodeURIComponent(JSON.stringify(data)));
  };
  const signedIn = /(?:^|;\s*)ds_user_id=\d/.test(document.cookie);
  const path = /^\/stories\/([\w.]{1,30})(?:\/(\d{1,25}))?\/?$/.exec(location.pathname);
  if (!/(?:^|\.)instagram\.com$/.test(location.hostname) || !path || path[1] === "highlights") {
    send({ e: "not_story" });
    return;
  }
  const module = (name) => {
    try {
      return require(name) || null;
    } catch (error) {
      return null;
    }
  };
  const largest = (list) => (list || []).reduce((best, next) => (next && next.url && (!best || next.width * next.height > best.width * best.height) ? next : best), null);
  const idOf = (item) => String(item.id || item.pk || "").split("_")[0];
  try {
    if (!signedIn) throw "signed_out";
    const page = await fetch("/stories/" + path[1] + "/", { credentials: "include" });
    if (page.redirected && /\/accounts\/login/.test(page.url)) throw "signed_out";
    if (page.status === 404) throw "gone";
    const owner = /"page_id":"StoriesPage_(\d+)"/.exec(await page.text());
    if (!owner) throw "gone";
    const query = module("PolarisStoriesV3ReelPageStandaloneQuery$Parameters");
    const params = (query && query.params) || { id: "39989351314045574", name: "PolarisStoriesV3ReelPageStandaloneQuery", providedVariables: { __relay_internal__pv__PolarisCommunityNoteStoriesLabelEnabledrelayprovider: { get: () => true } } };
    const variables = { media_id: null, reel_ids_arr: [owner[1]] };
    Object.keys(params.providedVariables || {}).forEach((key) => {
      variables[key] = params.providedVariables[key].get();
    });
    const dtsg = module("DTSGInitialData");
    const lsd = module("LSD");
    if (!dtsg || !dtsg.token) throw "failed";
    const csrf = /(?:^|;\s*)csrftoken=([^;]+)/.exec(document.cookie);
    const response = await fetch("/api/graphql", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "X-FB-Friendly-Name": params.name, "X-FB-LSD": lsd ? lsd.token : "", "X-CSRFToken": csrf ? csrf[1] : "", "X-IG-App-ID": "936619743392459" },
      body: new URLSearchParams({ fb_dtsg: dtsg.token, lsd: lsd ? lsd.token : "", doc_id: params.id, fb_api_req_friendly_name: params.name, fb_api_caller_class: "RelayModern", server_timestamps: "true", variables: JSON.stringify(variables) }).toString(),
    });
    let json = null;
    try {
      json = JSON.parse((await response.text()).replace(/^for \(;;\);/, ""));
    } catch (error) {
      json = null;
    }
    const media = json && json.data && json.data.xdt_api__v1__feed__reels_media;
    if (!response.ok || !media) throw "failed";
    const reel = (media.reels_media || []).find((one) => String(one.id) === owner[1]);
    if (!reel) throw (media.unviewable_authors_infos || []).length ? "private" : "gone";
    if (reel.user && reel.user.is_private) throw "private";
    const found = (reel.items || []).filter((item) => !path[2] || idOf(item) === path[2]);
    if (!found.length) throw "gone";
    const open = found.filter((item) => item.audience !== "besties");
    if (!open.length) throw "private";
    const stories = [];
    for (const item of open.slice(0, 20)) {
      const picture = largest(item.image_versions2 && item.image_versions2.candidates);
      const video = largest(item.video_versions);
      if (video) stories.push({ t: "video", u: video.url, p: picture ? picture.url : undefined, id: idOf(item) });
      else if (picture) stories.push({ t: "photo", u: picture.url, id: idOf(item) });
    }
    if (!stories.length) throw "failed";
    send({ u: path[1], i: stories });
  } catch (error) {
    send({ e: typeof error === "string" ? error : "failed" });
  }
}`;
