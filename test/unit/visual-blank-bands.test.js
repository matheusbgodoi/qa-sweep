import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PNG } from "pngjs";
import { measureBlankBands } from "../../src/lib/blank-bands.js";

/** A width×height PNG whose rows are painted by `rowPainter(y)` → "content" (noisy) or an [r,g,b] solid colour. */
function png(width, height, rowPainter) {
  const image = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    const paint = rowPainter(y);
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const rgb = paint === "content" ? [(x * 37) % 256, (y * 11) % 256, (x * y) % 256] : paint;
      image.data.set([...rgb, 255], i);
    }
  }
  return PNG.sync.write(image);
}

const WHITE = [255, 255, 255];
const BEIGE = [240, 236, 228];

describe("measureBlankBands (D79)", () => {
  it("measures interior uniform bands of at least minBandPx", () => {
    // content 0-99, blank 100-599 (500 px), content 600-699, blank 700-799 (100 px, too short), content 800-899
    const image = png(40, 900, (y) => (y < 100 || (y >= 600 && y < 700) || y >= 800 ? "content" : WHITE));
    const result = measureBlankBands(image, { minBandPx: 300 });
    assert.deepEqual(result.bands, [{ from: 100, to: 600 }]);
    assert.equal(result.blankRows, 500);
    assert.equal(result.height, 900);
    assert.ok(Math.abs(result.ratio - 500 / 900) < 1e-9);
  });

  it("ignores a blank band touching the top or the bottom edge (short page, empty footer area)", () => {
    const image = png(40, 1000, (y) => (y < 350 || y >= 650 ? WHITE : "content"));
    assert.equal(measureBlankBands(image, { minBandPx: 300 }).ratio, 0);
  });

  it("counts any uniform colour, not only white, and tolerates tiny noise", () => {
    const image = png(40, 1200, (y) => {
      if (y < 100 || y >= 1100) return "content";
      return y % 2 ? BEIGE : [241, 236, 229];
    });
    const result = measureBlankBands(image, { minBandPx: 300 });
    assert.equal(result.blankRows, 1000);
  });

  it("a fully content image has no blank band", () => {
    assert.equal(measureBlankBands(png(40, 800, () => "content")).ratio, 0);
  });
});
