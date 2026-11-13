import { NextResponse, type NextRequest } from "next/server";
import { isLocale } from "@/lib/i18n/config";
import { pickLocale } from "@/lib/i18n/pick-locale";
import { isKnownPath, redirectFor } from "@/lib/tools/routes";

/** Matches no route, so Next.js serves global-not-found.tsx with a real 404. */
const NOT_FOUND_PATH = "/_/_/_/_/_";

/**
 * Sends every path without a language prefix to the same path under the
 * visitor's language (`/` → `/es` or `/en`), and every unknown path to the
 * 404 page before anything renders (a streamed page could only answer 200).
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const segments = pathname.split("/").filter(Boolean);

  if (isLocale(segments[0])) {
    const target = redirectFor(segments);
    if (target) return NextResponse.redirect(new URL(target, request.url));
    if (isKnownPath(segments)) return NextResponse.next();
    return NextResponse.rewrite(new URL(NOT_FOUND_PATH, request.url));
  }

  const locale = pickLocale(request.headers.get("accept-language"));
  const url = request.nextUrl.clone();
  url.pathname = `/${locale}${pathname === "/" ? "" : pathname}`;

  const response = NextResponse.redirect(url);
  response.headers.set("Vary", "Accept-Language");
  return response;
}

export const config = {
  // Skip the API, Next internals, the 404 target, metadata files and
  // anything with an extension.
  matcher: ["/((?!api/|_next/|_/|sitemap\\.xml|robots\\.txt|llms\\.txt|.*\\..*).*)"],
};
