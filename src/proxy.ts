import { NextResponse, type NextRequest } from "next/server";
import { isLocale } from "@/lib/i18n/config";
import { pickLocale } from "@/lib/i18n/pick-locale";

/**
 * Sends every path without a language prefix to the same path under the
 * visitor's language (`/` → `/es` or `/en`).
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (isLocale(pathname.split("/")[1])) return NextResponse.next();

  const locale = pickLocale(request.headers.get("accept-language"));
  const url = request.nextUrl.clone();
  url.pathname = `/${locale}${pathname === "/" ? "" : pathname}`;

  const response = NextResponse.redirect(url);
  response.headers.set("Vary", "Accept-Language");
  return response;
}

export const config = {
  // Skip the API, Next internals, metadata files and anything with an extension.
  matcher: ["/((?!api/|_next/|sitemap\\.xml|robots\\.txt|llms\\.txt|.*\\..*).*)"],
};
