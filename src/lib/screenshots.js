/**
 * How layout and states save screenshots: PNG (pixel-exact, the default) or
 * JPEG at quality 80, which is roughly a tenth of the size for long runs.
 * Visual regression keeps PNG regardless: it diffs pixels.
 */
const JPEG_QUALITY = 80;

/**
 * Options for Playwright's `page.screenshot()` / `locator.screenshot()`.
 *
 * @param {{ screenshotFormat?: "png"|"jpeg" }} config
 * @returns {{ type: "png" } | { type: "jpeg", quality: number }}
 */
export function screenshotOptions(config) {
  return config.screenshotFormat === "jpeg" ? { type: "jpeg", quality: JPEG_QUALITY } : { type: "png" };
}

/** File extension matching screenshotOptions(config), with the dot. */
export function screenshotExtension(config) {
  return config.screenshotFormat === "jpeg" ? ".jpg" : ".png";
}
