/**
 * WCAG colour contrast, pure. Used by the focus-indicator check, which
 * compares the pixels a focus indicator changed with what they looked like
 * before focus (https://www.w3.org/TR/WCAG22/#dfn-contrast-ratio).
 */

/** A channel difference at or below this is anti-aliasing noise, not an indicator. */
const CHANGED_CHANNEL_DELTA = 24;

/**
 * WCAG relative luminance of an sRGB colour.
 *
 * @param {[number, number, number]} rgb channels 0–255
 * @returns {number} 0 (black) … 1 (white)
 */
export function relativeLuminance([r, g, b]) {
  const linear = (channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/**
 * WCAG contrast ratio between two sRGB colours, order-independent.
 *
 * @param {[number, number, number]} a
 * @param {[number, number, number]} b
 * @returns {number} 1 … 21
 */
export function contrastRatio(a, b) {
  const [lighter, darker] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Contrast of a focus indicator: for every pixel that focus changed, the
 * ratio between its focused and unfocused colour. The best pixel counts
 * (the solid core of an outline, not its anti-aliased edge).
 *
 * @param {Uint8Array | Buffer} unfocused RGBA pixels of the region before focus
 * @param {Uint8Array | Buffer} focused RGBA pixels of the same region with focus
 * @returns {{ changedPixels: number, ratio: number | null }} ratio is null when nothing changed
 */
export function indicatorContrast(unfocused, focused) {
  let changedPixels = 0;
  let ratio = null;
  for (let i = 0; i + 3 < unfocused.length && i + 3 < focused.length; i += 4) {
    const before = [unfocused[i], unfocused[i + 1], unfocused[i + 2]];
    const after = [focused[i], focused[i + 1], focused[i + 2]];
    if (!colourChanged(before, after)) continue;
    changedPixels++;
    const pixelRatio = contrastRatio(before, after);
    if (ratio === null || pixelRatio > ratio) ratio = pixelRatio;
  }
  return { changedPixels, ratio };
}

function colourChanged(before, after) {
  return before.some((channel, index) => Math.abs(channel - after[index]) > CHANGED_CHANNEL_DELTA);
}
