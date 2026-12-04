import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { contrastRatio, indicatorContrast, relativeLuminance } from "../../src/lib/contrast.js";

const BLACK = [0, 0, 0];
const WHITE = [255, 255, 255];
const near = (actual, expected, digits = 2) =>
  assert.equal(actual.toFixed(digits), expected.toFixed(digits), `${actual} ≉ ${expected}`);

const rgba = (...colours) => Uint8Array.from(colours.flatMap((c) => [...c, 255]));

describe("WCAG contrast", () => {
  it("computes relative luminance at the ends and for mid grey", () => {
    assert.equal(relativeLuminance(BLACK), 0);
    near(relativeLuminance(WHITE), 1, 6);
    near(relativeLuminance([119, 119, 119]), 0.184, 3);
  });

  it("matches known WCAG pairs", () => {
    near(contrastRatio(BLACK, WHITE), 21);
    near(contrastRatio([119, 119, 119], WHITE), 4.48); // #777 on white just fails AA
    near(contrastRatio([0x76, 0x76, 0x76], WHITE), 4.54); // #767676 is the classic AA pass
    near(contrastRatio([0x1a, 0x5f, 0xb4], WHITE), 6.29);
    assert.equal(contrastRatio(WHITE, BLACK), contrastRatio(BLACK, WHITE), "order-independent");
    assert.equal(contrastRatio([10, 20, 30], [10, 20, 30]), 1);
  });
});

describe("focus indicator contrast", () => {
  it("is null when focus changed no pixel", () => {
    const same = rgba(WHITE, WHITE);
    assert.deepEqual(indicatorContrast(same, same), { changedPixels: 0, ratio: null });
  });

  it("ignores anti-aliasing noise below the channel threshold", () => {
    assert.equal(indicatorContrast(rgba(WHITE), rgba([240, 240, 240])).changedPixels, 0);
  });

  it("takes the strongest changed pixel: a dark outline on white passes", () => {
    const before = rgba(WHITE, WHITE, WHITE);
    const after = rgba(WHITE, [200, 200, 200], [0x1a, 0x5f, 0xb4]);
    const { changedPixels, ratio } = indicatorContrast(before, after);
    assert.equal(changedPixels, 2);
    near(ratio, 6.29);
  });

  it("reports a faint indicator below 3:1", () => {
    const { ratio } = indicatorContrast(rgba(WHITE, WHITE), rgba([200, 200, 200], [210, 210, 210]));
    assert.ok(ratio < 3, `ratio ${ratio}`);
  });
});
