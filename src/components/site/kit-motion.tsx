"use client";

import { useEffect } from "react";

function addModule(src: string) {
  if (document.querySelector(`script[src="${src}"]`)) return;
  const script = document.createElement("script");
  script.type = "module";
  script.src = src;
  document.body.append(script);
}

/**
 * Starts the design kit's motion layer and the page's dealt moment once React
 * has hydrated the page: both move DOM nodes, which must not happen before
 * hydration. It renders at the end of the page (PageShell), never in a layout:
 * Next.js hydrates each route segment in a pass of its own, and an effect runs
 * as soon as its own segment is hydrated. From the root layout these files
 * moved the steps' pictures of the how-to section before React had hydrated
 * them, and React threw away the page to rebuild it (error #418).
 * The files are the kit's own, unchanged, in public/assets.
 */
export function KitMotion() {
  useEffect(() => {
    addModule("/assets/motion/motion.js");
    if (document.querySelector("[data-moment]")) addModule("/assets/moments/moments.js");
  }, []);
  return null;
}
