import { PNG } from "pngjs";

/** Largest per-channel difference still considered "the same colour" (dithering, gradients' noise). */
const CHANNEL_TOLERANCE = 3;

/**
 * Share of a screenshot made of long uniform-colour bands (D79). A full-page
 * capture of scroll-driven scenes (sticky sections, scroll-linked reveals)
 * comes out with blank stretches where the page renders fine while scrolling.
 *
 * Only INTERIOR bands count (content above and below): blank space at the end
 * of a page shorter than the viewport, or above the first content, is layout,
 * not a capture artefact.
 *
 * @param {Buffer} pngBuffer
 * @param {{ minBandPx?: number }} [options]
 * @returns {{ height: number, blankRows: number, ratio: number, bands: Array<{ from: number, to: number }> }}
 *   bands: [from, to) row ranges.
 */
export function measureBlankBands(pngBuffer, { minBandPx = 300 } = {}) {
  const { width, height, data } = PNG.sync.read(pngBuffer);
  const bands = [];
  let start = null;
  for (let y = 0; y <= height; y++) {
    const uniform = y < height && isUniformRow(data, width, y);
    if (uniform && start === null) start = y;
    if (uniform || start === null) continue;
    const touchesEdge = start === 0 || y === height;
    if (!touchesEdge && y - start >= minBandPx) bands.push({ from: start, to: y });
    start = null;
  }
  const blankRows = bands.reduce((sum, band) => sum + band.to - band.from, 0);
  return { height, blankRows, ratio: height ? blankRows / height : 0, bands };
}

function isUniformRow(data, width, y) {
  const row = y * width * 4;
  const [r, g, b] = [data[row], data[row + 1], data[row + 2]];
  for (let x = 1; x < width; x++) {
    const i = row + x * 4;
    if (
      Math.abs(data[i] - r) > CHANNEL_TOLERANCE ||
      Math.abs(data[i + 1] - g) > CHANNEL_TOLERANCE ||
      Math.abs(data[i + 2] - b) > CHANNEL_TOLERANCE
    )
      return false;
  }
  return true;
}
