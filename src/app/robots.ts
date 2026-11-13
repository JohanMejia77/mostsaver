import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/seo/site";

/** Every crawler, AI search bots included, may read every page; the API is off limits. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: "/api/" }],
    sitemap: `${siteUrl()}/sitemap.xml`,
    host: siteUrl(),
  };
}
