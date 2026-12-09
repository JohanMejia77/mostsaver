import { watchErrors } from "@/lib/monitoring/client";
import { trackFirstPage, trackNavigation } from "@/lib/stats/client";

// Errors the page does not handle go to the site's own server
// (src/lib/monitoring/client.ts), which decides what reaches Sentry.
watchErrors();

// The usage statistics (src/lib/stats/client.ts): this page once it has
// loaded, then every page the visitor moves to inside the site.
trackFirstPage();

export function onRouterTransitionStart(url: string) {
  trackNavigation(url);
}
