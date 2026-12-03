import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";

/**
 * Compares two PNG buffers.
 *
 * @param {Buffer} a
 * @param {Buffer} b
 * @param {{ threshold?: number }} [options] pixelmatch colour threshold (0–1)
 * @returns {{ sameSize: boolean, diffPixels: number, ratio: number, width: number, height: number, diffPng: Buffer | null }}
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
