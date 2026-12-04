/**
 * Device profiles.
 *
 * Chromium profiles are declared viewports: they stand in for Android, macOS
 * and Windows, which WebKit does not need to represent. WebKit profiles are
 * Playwright's real device descriptors — the same engine as Safari on iOS,
 * which is the only honest way to test "Safari on iPhone" without a simulator
 * (the iOS simulator forces HTTPS on localhost and never loads the page).
 */

/** @typedef {{ name: string, width: number, height: number, dpr: number, touch: boolean }} ViewportProfile */

/** @type {ViewportProfile[]} */
export const CHROMIUM_PROFILES = [
  { name: "phone-320", width: 320, height: 568, dpr: 2, touch: true },
  { name: "android-360", width: 360, height: 800, dpr: 3, touch: true },
  { name: "iphone-se", width: 375, height: 667, dpr: 2, touch: true },
  { name: "iphone-pro", width: 393, height: 852, dpr: 3, touch: true },
  { name: "iphone-pro-max", width: 440, height: 956, dpr: 3, touch: true },
  { name: "ipad-portrait", width: 834, height: 1194, dpr: 2, touch: true },
  { name: "windows-1366", width: 1366, height: 768, dpr: 1, touch: false },
  { name: "macbook-air-13", width: 1440, height: 900, dpr: 2, touch: false },
  { name: "macbook-pro-14", width: 1512, height: 982, dpr: 2, touch: false },
  { name: "desktop-1080p", width: 1920, height: 1080, dpr: 1, touch: false },
];

/**
 * Viewports real users have that the default list misses: Windows display
 * scaling (125 %, 150 %), short laptops, a 1024 tablet, iPad Pro landscape,
 * ultrawide and a phone in landscape. Added by `profileSet: "extended"`.
 *
 * @type {ViewportProfile[]}
 */
export const EXTENDED_CHROMIUM_PROFILES = [
  { name: "windows-125", width: 1536, height: 730, dpr: 1.25, touch: false },
  { name: "windows-150", width: 1280, height: 580, dpr: 1.5, touch: false },
  { name: "laptop-short", width: 1093, height: 520, dpr: 1.25, touch: false },
  { name: "tablet-1024", width: 1024, height: 768, dpr: 2, touch: true },
  { name: "ipad-pro-12.9-landscape", width: 1366, height: 1024, dpr: 2, touch: true },
  { name: "ultrawide", width: 3440, height: 1300, dpr: 1, touch: false },
  { name: "phone-landscape-844", width: 844, height: 390, dpr: 3, touch: true },
];

/**
 * A WebKit profile: a Playwright device descriptor name, or a viewport whose
 * `device` descriptor (when given) provides the user agent, isMobile and hasTouch.
 *
 * @typedef {string | (ViewportProfile & { device?: string })} WebkitProfile
 */

/**
 * Playwright device descriptor names (missing names are skipped with a
 * warning) plus a desktop Safari viewport.
 *
 * @type {WebkitProfile[]}
 */
export const WEBKIT_DEVICES = [
  "iPhone SE",
  "iPhone 15",
  "iPhone 15 Pro Max",
  "iPad Mini",
  "iPad Pro 11",
  { name: "desktop-safari-1440", width: 1440, height: 900, dpr: 2, touch: false, device: "Desktop Safari" },
];

/**
 * Interaction-state profiles: the narrowest phone a product usually promises,
 * a current phone, a tablet in portrait (where app shells change shape) and a
 * common laptop.
 */
/** @type {ViewportProfile[]} */
export const STATE_PROFILES = [
  { name: "iphone-se", width: 375, height: 667, dpr: 2, touch: true },
  { name: "iphone-pro", width: 393, height: 852, dpr: 3, touch: true },
  { name: "ipad-portrait", width: 834, height: 1194, dpr: 2, touch: true },
  { name: "laptop-1366", width: 1366, height: 768, dpr: 1, touch: false },
];

/** Accessibility: the narrowest common phone and a common laptop. */
/** @type {ViewportProfile[]} */
export const A11Y_PROFILES = [
  { name: "iphone-se", width: 375, height: 667, dpr: 2, touch: true },
  { name: "laptop-1366", width: 1366, height: 768, dpr: 1, touch: false },
];

/** Performance: a mid-range phone (throttled) and a desktop (unthrottled). */
/** @type {ViewportProfile[]} */
export const PERF_PROFILES = [
  { name: "mobile", width: 412, height: 823, dpr: 1.75, touch: true },
  { name: "desktop", width: 1350, height: 940, dpr: 1, touch: false },
];

/** Visual regression: one phone, one laptop — baselines multiply quickly. */
/** @type {ViewportProfile[]} */
export const VISUAL_PROFILES = [
  { name: "iphone-pro", width: 393, height: 852, dpr: 3, touch: true },
  { name: "laptop-1366", width: 1366, height: 768, dpr: 1, touch: false },
];

export const MOBILE_USER_AGENT_DEVICE = "iPhone 15";

/**
 * Adds landscape variants (width and height swapped) of touch profiles.
 * Desktop profiles have no orientation and are kept as they are.
 *
 * @param {ViewportProfile[]} profiles
 * @param {"portrait"|"landscape"|"both"} orientation
 * @returns {ViewportProfile[]}
 */
export function withOrientation(profiles, orientation = "portrait") {
  if (orientation === "portrait") return profiles;
  const landscape = (p) => ({ ...p, name: `${p.name}-landscape`, width: p.height, height: p.width });
  return profiles.flatMap((p) => {
    if (!p.touch) return [p];
    return orientation === "both" ? [p, landscape(p)] : [landscape(p)];
  });
}

/**
 * WebKit devices in landscape use Playwright's own "<device> landscape"
 * descriptors; viewport objects swap width and height when touch.
 *
 * @param {WebkitProfile[]} names
 * @param {"portrait"|"landscape"|"both"} orientation
 * @returns {WebkitProfile[]}
 */
export function deviceNamesWithOrientation(names, orientation = "portrait") {
  if (orientation === "portrait") return names;
  const landscape = (entry) =>
    typeof entry === "string" ? `${entry} landscape` : withOrientation([entry], "landscape")[0];
  return names.flatMap((entry) => {
    if (typeof entry !== "string" && !entry.touch) return [entry];
    return orientation === "both" ? [entry, landscape(entry)] : [landscape(entry)];
  });
}

/**
 * Resolves the profile list for one engine.
 *
 * @param {"chromium"|"webkit"} engine
 * @param {Record<string, any>} devices Playwright's `devices` map.
 * @param {{ chromium?: ViewportProfile[], webkit?: WebkitProfile[], orientation?: "portrait"|"landscape"|"both",
 *   profileSet?: "default"|"extended" }} [overrides] extended appends EXTENDED_CHROMIUM_PROFILES (Chromium)
 * @returns {{ profiles: Array<{ name: string, touch: boolean, width: number, contextOptions: Record<string, any> }>, missing: string[] }}
 */
export function resolveProfiles(engine, devices, overrides = {}) {
  const orientation = overrides.orientation ?? "portrait";
  if (engine === "webkit") {
    const entries = deviceNamesWithOrientation(overrides.webkit ?? WEBKIT_DEVICES, orientation);
    const descriptorOf = (entry) => (typeof entry === "string" ? entry : entry.device);
    const missing = entries.map(descriptorOf).filter((name) => name && !devices[name]);
    const profiles = entries
      .filter((entry) => !descriptorOf(entry) || devices[descriptorOf(entry)])
      .map((entry) => webkitProfile(entry, devices));
    return { profiles, missing };
  }
  const base = overrides.chromium ?? CHROMIUM_PROFILES;
  const all = overrides.profileSet === "extended" ? [...base, ...EXTENDED_CHROMIUM_PROFILES] : base;
  const viewports = withOrientation(all, orientation);
  return {
    profiles: viewports.map((p) => ({
      name: p.name,
      touch: p.touch,
      width: p.width,
      contextOptions: viewportContextOptions(p, devices),
    })),
    missing: [],
  };
}

function webkitProfile(entry, devices) {
  if (typeof entry === "string") {
    const descriptor = devices[entry];
    return {
      name: entry,
      touch: Boolean(descriptor.hasTouch),
      width: descriptor.viewport.width,
      contextOptions: { ...descriptor },
    };
  }
  const descriptor = entry.device ? devices[entry.device] : null;
  const contextOptions = descriptor
    ? { ...descriptor, viewport: { width: entry.width, height: entry.height }, deviceScaleFactor: entry.dpr }
    : {
        viewport: { width: entry.width, height: entry.height },
        deviceScaleFactor: entry.dpr,
        isMobile: entry.touch,
        hasTouch: entry.touch,
      };
  if (descriptor?.screen) contextOptions.screen = { width: entry.width, height: entry.height };
  return { name: entry.name, touch: Boolean(contextOptions.hasTouch), width: entry.width, contextOptions };
}

/**
 * @param {ViewportProfile} profile
 * @param {Record<string, any>} devices
 */
export function viewportContextOptions(profile, devices) {
  return {
    viewport: { width: profile.width, height: profile.height },
    deviceScaleFactor: profile.dpr,
    isMobile: profile.touch,
    hasTouch: profile.touch,
    userAgent: profile.touch ? devices[MOBILE_USER_AGENT_DEVICE]?.userAgent : undefined,
  };
}
