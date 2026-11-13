import { serializeJsonLd } from "@/lib/seo/jsonld";

/** Structured data for search engines, rendered as a JSON-LD script. */
export function JsonLd({ data }: { data: Record<string, unknown> | Record<string, unknown>[] }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }} />;
}
