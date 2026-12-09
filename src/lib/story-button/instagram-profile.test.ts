import { describe, expect, test } from "bun:test";
import { INSTAGRAM_PROFILE_CORE } from "./instagram-profile";
import { HAND_OVER_PREFIX, readHandOver } from "./story-button";

const BACK = "https://mostsaver.example/es/instagram/descargar-foto-de-perfil";
const CDN = "https://scontent.cdninstagram.com";
const SIGNED_IN = "csrftoken=csrf-token; ds_user_id=123456; ig_nrcb=1";
const OWNER = "528817151";
const QUERY = "PolarisProfilePageContentQuery";
const PROVIDED = "__relay_internal__pv__PolarisShortDramaEnabledrelayprovider";
const HD = `${CDN}/v/t51.2885-19/29090066_159271188110124_1152068159029641216_n.jpg?_nc_cat=1&efg=eyJ2ZW5jb2RlX3RhZyI6InByb2ZpbGVfcGljLnd3dy4xMDgwLkMzIn0%3D&oh=00_sig&oe=6B169FA9`;
const SMALL = `${CDN}/v/t51.2885-19/29090066_159271188110124_1152068159029641216_n.jpg?stp=dst-jpg_s150x150_tt6&_nc_cat=1&oh=00_sig&oe=6B169FA9`;

type Answer = { status?: number; body?: string; redirectedTo?: string; throws?: boolean };
type Page = {
  hostname?: string;
  pathname: string;
  cookie?: string;
  /** The profile's own page, whose HTML carries the account's id. */
  profilePage?: Answer;
  /** What GraphQL answers, sent as JSON; `graphqlAnswer` for a raw answer. */
  graphql?: unknown;
  graphqlAnswer?: Answer;
  /** Which of the page's own modules exist. */
  modules?: { parameters?: boolean; dtsg?: boolean };
};
type Sent = { url: string; init?: RequestInit };
type Core = (
  location: { hostname: string; pathname: string; assign: (url: string) => void },
  fetch: (url: string, init?: RequestInit) => Promise<unknown>,
  document: { cookie: string },
  back: string,
  require: (name: string) => unknown,
) => Promise<void>;

// The button runs from source text, as a bookmark does.
const core = new Function(`return (${INSTAGRAM_PROFILE_CORE});`)() as Core;

function answer(a: Answer) {
  if (a.throws) throw new TypeError("Failed to fetch");
  if (a.redirectedTo) {
    return { ok: true, status: 200, redirected: true, url: a.redirectedTo, text: async () => "<html>Log in</html>" };
  }
  return new Response(a.body ?? "", { status: a.status ?? 200 });
}

/** The part of a profile page that names its account, as Instagram served it on 2026-12-02. */
function profilePageHtml(id = OWNER) {
  return `<html><title>NASA (&#064;nasa) • Instagram photos and videos</title><script>{"page_logging":{"name":"profilePage","params":{"page_id":"profilePage_${id}","profile_id":"${id}"}}}</script></html>`;
}

/** A page that names no account: Instagram's answer for a username that does not exist. */
const NO_PROFILE = "<html><title>Instagram</title><script>{\"page_logging\":{\"name\":\"httpErrorPage\"}}</script></html>";

/** Meta's module loader on instagram.com: the query's parameters and the page's tokens. */
function pageModules({ parameters = true, dtsg = true }: Page["modules"] = {}) {
  return (name: string) => {
    if (name === `${QUERY}$Parameters` && parameters) {
      return {
        kind: "PreloadableConcreteRequest",
        params: {
          id: "doc-from-page",
          name: QUERY,
          operationKind: "query",
          providedVariables: { [PROVIDED]: { get: () => true }, __relay_internal__pv__Other: { get: () => false } },
        },
      };
    }
    if (name === "DTSGInitialData" && dtsg) return { token: "dtsg-token" };
    if (name === "LSD") return { token: "lsd-token" };
    throw new Error(`Requiring unknown module "${name}"`);
  };
}

/** GraphQL's answer, shaped as on 2026-12-02: the account (`user`) and the visitor's own (`viewer`). */
function graphql(user: Record<string, unknown> | null = {}) {
  return {
    data: {
      user:
        user === null
          ? null
          : { pk: OWNER, id: OWNER, username: "nasa", is_private: false, profile_pic_url: SMALL, hd_profile_pic_url_info: { url: HD }, has_profile_pic: null, ...user },
      viewer: { user: { id: "123456" } },
    },
    extensions: { is_final: true },
  };
}

/** Runs the button on a fake instagram.com page and reads what it came back with, as the tool page does. */
async function press(page: Page) {
  const requests: Sent[] = [];
  let assigned = "";
  const fetch = async (url: string, init?: RequestInit) => {
    requests.push({ url, init });
    if (url === "/api/graphql") return answer(page.graphqlAnswer ?? { body: JSON.stringify(page.graphql ?? graphql()) });
    if (/^\/[\w.]+\/$/.test(url)) return answer(page.profilePage ?? { body: profilePageHtml() });
    return answer({ status: 404, body: "<html>Page not found</html>" });
  };
  const location = {
    hostname: page.hostname ?? "www.instagram.com",
    pathname: page.pathname,
    assign: (url: string) => {
      assigned = url;
    },
  };
  await core(location, fetch, { cookie: page.cookie ?? SIGNED_IN }, BACK, pageModules(page.modules));
  expect(assigned.startsWith(`${BACK}${HAND_OVER_PREFIX["instagram-profile"]}`)).toBe(true);
  return { handOver: readHandOver("instagram-profile", assigned.slice(BACK.length)), requests };
}

/** The GraphQL request's form fields. */
function sentForm(request: Sent | undefined) {
  return Object.fromEntries(new URLSearchParams(String(request?.init?.body)));
}

describe("the profile reader", () => {
  test("reads the account's id from its page, asks Instagram's own profile query and brings the picture at full size", async () => {
    const { handOver, requests } = await press({ pathname: "/nasa/" });
    expect(handOver).toEqual({ status: "profile", owner: "nasa", picture: HD });
    expect(requests.map((r) => r.url)).toEqual(["/nasa/", "/api/graphql"]);
    expect(requests[0].init).toMatchObject({ credentials: "include", headers: { Accept: "text/html" } });
    const [, graphqlRequest] = requests;
    expect(graphqlRequest.init).toMatchObject({
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-FB-Friendly-Name": QUERY,
        "X-FB-LSD": "lsd-token",
        "X-CSRFToken": "csrf-token",
        "X-IG-App-ID": "936619743392459",
      },
    });
    const form = sentForm(graphqlRequest);
    expect(form).toMatchObject({
      fb_dtsg: "dtsg-token",
      lsd: "lsd-token",
      doc_id: "doc-from-page",
      fb_api_req_friendly_name: QUERY,
      fb_api_caller_class: "RelayModern",
    });
    expect(JSON.parse(form.variables)).toEqual({ enable_integrity_filters: true, id: OWNER, [PROVIDED]: true, __relay_internal__pv__Other: false });
  });

  test("on one of the profile's tabs, and whatever the address's case, brings the account's own username", async () => {
    const tab = await press({ pathname: "/nasa/tagged/" });
    expect(tab.handOver).toEqual({ status: "profile", owner: "nasa", picture: HD });
    expect(tab.requests[0].url).toBe("/nasa/");
    const upper = await press({ pathname: "/NASA" });
    expect(upper.handOver).toEqual({ status: "profile", owner: "nasa", picture: HD });
    expect(upper.requests[0].url).toBe("/NASA/");
  });

  test("a private account's picture comes too: profile pictures are public", async () => {
    const { handOver } = await press({ pathname: "/nasa/", graphql: graphql({ is_private: true }) });
    expect(handOver).toEqual({ status: "profile", owner: "nasa", picture: HD });
  });

  test("without the full-size picture, the one the page shows", async () => {
    const { handOver } = await press({ pathname: "/nasa/", graphql: graphql({ hd_profile_pic_url_info: null }) });
    expect(handOver).toEqual({ status: "profile", owner: "nasa", picture: SMALL });
  });

  test("works without the query's module, with the id and variables of 2026-12-02", async () => {
    const { handOver, requests } = await press({ pathname: "/nasa/", modules: { parameters: false } });
    expect(handOver).toEqual({ status: "profile", owner: "nasa", picture: HD });
    const form = sentForm(requests[1]);
    expect(form.doc_id).toBe("29609640381972919");
    expect(form.fb_api_req_friendly_name).toBe(QUERY);
    const variables = JSON.parse(form.variables);
    expect(variables).toMatchObject({ enable_integrity_filters: true, id: OWNER, [PROVIDED]: true });
    expect(Object.keys(variables)).toHaveLength(10);
  });

  test("anywhere but a profile at instagram.com, asks to open one, without a request", async () => {
    for (const page of [
      { pathname: "/" },
      { pathname: "/explore/" },
      { pathname: "/p/Cabc/" },
      { pathname: "/nasa/p/Cabc/" },
      { pathname: "/stories/nasa/" },
      { pathname: "/direct/inbox/" },
      { hostname: "www.facebook.com", pathname: "/nasa/" },
      { hostname: "instagram.com.evil.example", pathname: "/nasa/" },
    ]) {
      const { handOver, requests } = await press(page);
      expect(handOver, JSON.stringify(page)).toEqual({ status: "error", error: "not_profile" });
      expect(requests, JSON.stringify(page)).toHaveLength(0);
    }
  });

  test("signed out: without Instagram's session cookie, or sent to the login page", async () => {
    const noCookie = await press({ pathname: "/nasa/", cookie: "csrftoken=x; ig_nrcb=1" });
    expect(noCookie.handOver).toEqual({ status: "error", error: "signed_out" });
    expect(noCookie.requests).toHaveLength(0);
    const login = await press({
      pathname: "/nasa/",
      profilePage: { redirectedTo: "https://www.instagram.com/accounts/login/?next=%2Fnasa%2F" },
    });
    expect(login.handOver).toEqual({ status: "error", error: "signed_out" });
  });

  test("an account that does not exist, or hides from the visitor, is gone", async () => {
    for (const profilePage of [{ status: 404, body: "<html>Page not found</html>" }, { body: NO_PROFILE }]) {
      const { handOver, requests } = await press({ pathname: "/zz_no_such_account/", profilePage });
      expect(handOver).toEqual({ status: "error", error: "gone" });
      expect(requests).toHaveLength(1);
    }
    const nobody = await press({ pathname: "/nasa/", graphql: graphql(null) });
    expect(nobody.handOver).toEqual({ status: "error", error: "gone" });
  });

  test("Instagram's for (;;); guard in front of the JSON is skipped", async () => {
    const { handOver } = await press({ pathname: "/nasa/", graphqlAnswer: { body: `for (;;);${JSON.stringify(graphql())}` } });
    expect(handOver).toEqual({ status: "profile", owner: "nasa", picture: HD });
  });

  test("anything unexpected fails without a picture", async () => {
    const pages: Page[] = [
      { pathname: "/nasa/", modules: { dtsg: false } },
      { pathname: "/nasa/", graphqlAnswer: { status: 500, body: JSON.stringify(graphql()) } },
      { pathname: "/nasa/", graphqlAnswer: { body: "<html>Something went wrong</html>" } },
      { pathname: "/nasa/", graphql: { errors: [{ message: "A server error field_exception occured." }] } },
      { pathname: "/nasa/", graphql: graphql({ pk: "1", id: "1" }) },
      { pathname: "/nasa/", graphql: graphql({ hd_profile_pic_url_info: null, profile_pic_url: null }) },
      { pathname: "/nasa/", graphqlAnswer: { throws: true } },
      { pathname: "/nasa/", profilePage: { throws: true } },
    ];
    for (const page of pages) {
      const { handOver } = await press(page);
      expect(handOver, JSON.stringify(page)).toEqual({ status: "error", error: "failed" });
    }
  });

  test("a link off Meta's file servers is refused by the page", async () => {
    const { handOver } = await press({ pathname: "/nasa/", graphql: graphql({ hd_profile_pic_url_info: { url: "https://evil.example/a.jpg" } }) });
    expect(handOver).toEqual({ status: "error", error: "failed", invalid: true });
  });
});
