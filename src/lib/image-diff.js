import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";

/**
 * Compares two PNG buffers.
 *
 * @param {Buffer} a
 * @param {Buffer} b
 * @param {{ threshold?: number }} [options] pixelmatch colour threshold (0–1)
 * @returns {{ sameSize: boolean, diffPixels: number, ratio: number, width: number, height: number, diffPng: Buffer | null,
 *   subPixelShift?: boolean }} subPixelShift: the differing pixels are edges of content moved by about 1 px
 */
export function compareImages(a, b, { threshold = 0.1 } = {}) {
  const left = PNG.sync.read(a);
  const right = PNG.sync.read(b);
  if (left.width !== right.width || left.height !== right.height)
    return {
      sameSize: false,
      diffPixels: Number.NaN,
      ratio: 1,
      width: right.width,
      height: right.height,
      diffPng: null,
    };
  const diff = new PNG({ width: left.width, height: left.height });
  const diffPixels = pixelmatch(left.data, right.data, diff.data, left.width, left.height, { threshold });
  return {
    sameSize: true,
    diffPixels,
    subPixelShift: diffPixels > 0 && explainedByOnePixelShift(left, right, diff),
    ratio: diffPixels / (left.width * left.height),
    width: left.width,
    height: left.height,
    diffPng: PNG.sync.write(diff),
  };
}

/** True when any pixel differs (anti-aliasing ignored). */
export function imagesDiffer(a, b) {
  const result = compareImages(a, b, { threshold: 0.05 });
  return !result.sameSize || result.diffPixels > 0;
}

/** Share of differing pixels a 1 px move must explain to call the diff a sub-pixel shift. */
const SHIFT_EXPLAINED_RATIO = 0.95;
/** Largest channel difference that still counts as the same colour. */
const SAME_COLOUR = 24;

/**
 * True when (almost) every pixel pixelmatch marked red is the colour of a
 * baseline pixel one step away: edges of content that moved by about 1 px (a
 * scroll-linked position, sub-pixel rasterisation), not changed content.
 */
function explainedByOnePixelShift(baseline, actual, diff) {
  const { width, height } = baseline;
  const at = (x, y) => (y * width + x) * 4;
  const sameColour = (a, i, b, j) =>
    Math.abs(a[i] - b[j]) <= SAME_COLOUR &&
    Math.abs(a[i + 1] - b[j + 1]) <= SAME_COLOUR &&
    Math.abs(a[i + 2] - b[j + 2]) <= SAME_COLOUR;
  let marked = 0;
  let explained = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const d = at(x, y);
      // pixelmatch paints differing pixels red (255, 0, 0); anti-aliasing is yellow and already ignored.
      if (!(diff.data[d] === 255 && diff.data[d + 1] === 0 && diff.data[d + 2] === 0)) continue;
      marked++;
      let found = false;
      for (let dy = -1; dy <= 1 && !found; dy++)
        for (let dx = -1; dx <= 1 && !found; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if ((dx || dy) && nx >= 0 && ny >= 0 && nx < width && ny < height)
            found = sameColour(actual.data, d, baseline.data, at(nx, ny));
        }
      if (found) explained++;
    }
  return marked > 0 && explained / marked >= SHIFT_EXPLAINED_RATIO;
}
