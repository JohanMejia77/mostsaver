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
 * has hydrated: both move DOM nodes, which must not happen before hydration.
 * The files are the kit's own, unchanged, in public/assets.
 */
export function KitMotion() {
  useEffect(() => {
    addModule("/assets/motion/motion.js");
    if (document.querySelector("[data-moment]")) addModule("/assets/moments/moments.js");
  }, []);
  return null;
}
