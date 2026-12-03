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

/** Playwright device descriptor names. Missing names are skipped with a warning. */
export const WEBKIT_DEVICES = ["iPhone SE", "iPhone 15", "iPhone 15 Pro Max", "iPad Mini", "iPad Pro 11"];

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
 * WebKit devices in landscape use Playwright's own "<device> landscape" descriptors.
 *
 * @param {string[]} names
 * @param {"portrait"|"landscape"|"both"} orientation
 */
export function deviceNamesWithOrientation(names, orientation = "portrait") {
  if (orientation === "portrait") return names;
  return names.flatMap((n) => (orientation === "both" ? [n, `${n} landscape`] : [`${n} landscape`]));
}

/**
 * Resolves the profile list for one engine.
 *
 * @param {"chromium"|"webkit"} engine
 * @param {Record<string, any>} devices Playwright's `devices` map.
 * @param {{ chromium?: ViewportProfile[], webkit?: string[], orientation?: "portrait"|"landscape"|"both" }} [overrides]
 * @returns {{ profiles: Array<{ name: string, touch: boolean, width: number, contextOptions: Record<string, any> }>, missing: string[] }}
 */
export function resolveProfiles(engine, devices, overrides = {}) {
  const orientation = overrides.orientation ?? "portrait";
  if (engine === "webkit") {
    const names = deviceNamesWithOrientation(overrides.webkit ?? WEBKIT_DEVICES, orientation);
    const missing = names.filter((name) => !devices[name]);
    const profiles = names
      .filter((name) => devices[name])
      .map((name) => ({
        name,
        touch: Boolean(devices[name].hasTouch),
        width: devices[name].viewport.width,
        contextOptions: { ...devices[name] },
      }));
    return { profiles, missing };
  }
  const viewports = withOrientation(overrides.chromium ?? CHROMIUM_PROFILES, orientation);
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
