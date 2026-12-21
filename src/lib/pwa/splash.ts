export interface SplashDeviceSpec {
  /** Logical CSS viewport width in portrait orientation. */
  width: number;
  /** Logical CSS viewport height in portrait orientation. */
  height: number;
  /** Device pixel ratio (`-webkit-device-pixel-ratio`). */
  scale: 2 | 3;
}

export type SplashOrientation = "portrait" | "landscape";
export type SplashScheme = "light" | "dark";

export interface SplashAsset {
  url: string;
  media: string;
  pixelWidth: number;
  pixelHeight: number;
  scheme: SplashScheme;
  orientation: SplashOrientation;
}

/**
 * Active iPhone and iPad logical viewport sizes covered by iOS/iPadOS Web Clips
 * (`apple-touch-startup-image`). WebKit always matches `device-width` and
 * `device-height` in portrait coordinates while swapping physical pixel
 * dimensions for landscape images.
 */
export const IOS_SPLASH_SPECS: readonly SplashDeviceSpec[] = [
  // iPhones
  { width: 440, height: 956, scale: 3 }, // iPhone 16 Pro Max / 17 Pro Max
  { width: 402, height: 874, scale: 3 }, // iPhone 16 Pro / 17 / 17 Pro
  { width: 430, height: 932, scale: 3 }, // iPhone 14 Pro Max / 15 Plus / 15 Pro Max / 16 Plus
  { width: 393, height: 852, scale: 3 }, // iPhone 14 Pro / 15 / 15 Pro / 16
  { width: 428, height: 926, scale: 3 }, // iPhone 12 Pro Max / 13 Pro Max / 14 Plus
  { width: 390, height: 844, scale: 3 }, // iPhone 12 / 12 Pro / 13 / 13 Pro / 14 / 16e
  { width: 375, height: 812, scale: 3 }, // iPhone X / XS / 11 Pro / 12 mini / 13 mini
  { width: 414, height: 896, scale: 3 }, // iPhone XS Max / 11 Pro Max
  { width: 414, height: 896, scale: 2 }, // iPhone XR / 11
  { width: 414, height: 736, scale: 3 }, // iPhone 6+ / 7+ / 8+
  { width: 375, height: 667, scale: 2 }, // iPhone SE (2nd/3rd gen) / 8 / 7
  // iPads
  { width: 1032, height: 1376, scale: 2 }, // iPad Pro 13" (M4)
  { width: 1024, height: 1366, scale: 2 }, // iPad Pro 12.9" / iPad Air 13"
  { width: 834, height: 1210, scale: 2 }, // iPad Pro 11" (M4)
  { width: 834, height: 1194, scale: 2 }, // iPad Pro 11" (1st–4th gen)
  { width: 820, height: 1180, scale: 2 }, // iPad Air 10.9"/11" / iPad 10th+ gen
  { width: 810, height: 1080, scale: 2 }, // iPad 7th–9th gen
  { width: 744, height: 1133, scale: 2 }, // iPad mini (6th/7th gen)
  { width: 768, height: 1024, scale: 2 }, // iPad mini (5th gen) / 9.7"
];

const ORIENTATIONS: readonly SplashOrientation[] = ["portrait", "landscape"];
const SCHEMES: readonly SplashScheme[] = ["light", "dark"];

/** All iOS/iPadOS launch splash assets (portrait + landscape, light + dark). */
export const IOS_SPLASH_ASSETS: readonly SplashAsset[] = IOS_SPLASH_SPECS.flatMap((spec) =>
  ORIENTATIONS.flatMap((orientation) =>
    SCHEMES.map((scheme) => {
      const portraitWidth = spec.width * spec.scale;
      const portraitHeight = spec.height * spec.scale;
      const pixelWidth = orientation === "portrait" ? portraitWidth : portraitHeight;
      const pixelHeight = orientation === "portrait" ? portraitHeight : portraitWidth;
      return {
        url: `/splash/apple-splash-${pixelWidth}x${pixelHeight}-${scheme}.png`,
        media: `screen and (device-width: ${spec.width}px) and (device-height: ${spec.height}px) and (-webkit-device-pixel-ratio: ${spec.scale}) and (orientation: ${orientation}) and (prefers-color-scheme: ${scheme})`,
        pixelWidth,
        pixelHeight,
        scheme,
        orientation,
      };
    }),
  ),
);

/** Descriptors passed directly to Next.js `metadata.appleWebApp.startupImage`. */
export const APPLE_STARTUP_IMAGES: Array<{ url: string; media: string }> = IOS_SPLASH_ASSETS.map(
  ({ url, media }) => ({ url, media }),
);

/** Session flag so the standalone launch splash runs only on cold PWA launch. */
export const SPLASH_STORAGE_KEY = "mostsaver:splash-shown";

/**
 * Tiny blocking `<head>` script placed right after `THEME_INIT_SCRIPT`.
 * Marks `html[data-pwa-splash="on"]` before first paint ONLY when running inside
 * an installed standalone PWA and once per browser session, keeping regular
 * browser/SEO loads completely untouched (0 ms LCP impact).
 */
export const SPLASH_INIT_SCRIPT =
  'try{var s=matchMedia("(display-mode: standalone)").matches||navigator.standalone===true;if(s&&!sessionStorage.getItem("mostsaver:splash-shown")){sessionStorage.setItem("mostsaver:splash-shown","1");document.documentElement.dataset.pwaSplash="on"}}catch{}';
