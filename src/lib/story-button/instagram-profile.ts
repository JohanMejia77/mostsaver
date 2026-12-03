import { INSTAGRAM_PROFILE_PATH } from "@/lib/url/instagram-profile";
import { STORY_BUTTON_VERSION } from "./version";

/**
 * The provided variables of Instagram's profile query on 2026-12-02, for when
 * the page does not carry the query's parameters module (see below).
 */
const FALLBACK_PROVIDED_VARIABLES = {
  PolarisCannesGuardianExperienceEnabled: true,
  PolarisCASB976ProfileEnabled: false,
  PolarisProfileInformTreatmentBannerEnabled: false,
  PolarisWebSchoolsEnabled: false,
  PolarisProfileRingsGradientEnabled: true,
  PolarisDSA16EntrypointEnabled: false,
  PolarisRepostsConsumptionEnabled: true,
  PolarisShortDramaEnabled: true,
};

/**
 * What the MostSaver button does on a profile at instagram.com, as source
 * text: an async function of the page's location, fetch, document, the tool
 * page to come back to and the page's module loader (`require`, Meta's), so
 * tests can run it against a fake page. Like the story reader (instagram.ts)
 * it stays self-contained (no imports at run time, no comments, a semicolon
 * after every statement): it runs inside instagram.com, whose CSP blocks
 * scripts from anywhere else, and its lines are joined into one.
 *
 * Instagram shows profiles only to signed-in accounts (checked 2026-12-02:
 * instagram.com/<user>/ sends curl and a logged-out browser to the login page,
 * and web_profile_info answers 404), and its page shows the picture at 150 px.
 * The button asks for it the way Instagram's own web app does: the account's
 * id from its profile page (`"page_id":"profilePage_<id>"`), then the GraphQL
 * query `PolarisProfilePageContentQuery`, whose `user.hd_profile_pic_url_info`
 * is the largest copy Instagram keeps, its only one above 150 px (that day
 * 1080 × 1080 for NASA and Instagram's own account, 400 × 400 for National
 * Geographic). Its document id and provided variables come
 * from the page's own module, so a new version of the query keeps working;
 * the id of that day is the fallback. A profile picture is public, also on a
 * private account, so the button takes any profile the visitor can open; one
 * that does not exist, or hides from the visitor, has no id on its page.
 * It only reads, as opening the profile does.
 * It comes back with `#igp=` and its JSON: the username (`u`) and the picture
 * (`p`), a link on Instagram's CDN.
 */
export const INSTAGRAM_PROFILE_CORE = String.raw`async (location, fetch, document, back, require) => {
  const send = (data) => {
    data.v = ${STORY_BUTTON_VERSION};
    location.assign(back + "#igp=" + encodeURIComponent(JSON.stringify(data)));
  };
  const signedIn = /(?:^|;\s*)ds_user_id=\d/.test(document.cookie);
  const path = ${INSTAGRAM_PROFILE_PATH}.exec(location.pathname);
  if (!/(?:^|\.)instagram\.com$/.test(location.hostname) || !path) {
    send({ e: "not_profile" });
    return;
  }
  const module = (name) => {
    try {
      return require(name) || null;
    } catch (error) {
      return null;
    }
  };
  try {
    if (!signedIn) throw "signed_out";
    const page = await fetch("/" + path[1] + "/", { credentials: "include", headers: { Accept: "text/html" } });
    if (page.redirected && /\/accounts\/login/.test(page.url)) throw "signed_out";
    if (page.status === 404) throw "gone";
    const owner = /"page_id":"profilePage_(\d+)"/.exec(await page.text());
    if (!owner) throw "gone";
    const query = module("PolarisProfilePageContentQuery$Parameters");
    const provided = ${JSON.stringify(FALLBACK_PROVIDED_VARIABLES)};
    const params = (query && query.params) || { id: "29609640381972919", name: "PolarisProfilePageContentQuery", providedVariables: Object.fromEntries(Object.keys(provided).map((key) => ["__relay_internal__pv__" + key + "relayprovider", { get: () => provided[key] }])) };
    const variables = { enable_integrity_filters: true, id: owner[1] };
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
    if (!response.ok || !json || !json.data) throw "failed";
    const user = json.data.user;
    if (!user) throw "gone";
    if (String(user.pk || user.id || "") !== owner[1]) throw "failed";
    const picture = (user.hd_profile_pic_url_info && user.hd_profile_pic_url_info.url) || user.profile_pic_url;
    if (!picture) throw "failed";
    send({ u: user.username || path[1], p: picture });
  } catch (error) {
    send({ e: typeof error === "string" ? error : "failed" });
  }
}`;
