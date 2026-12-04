/** Screenshot format for layout and states (G129). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mergeConfig } from "../../src/lib/config.js";
import { screenshotExtension, screenshotOptions } from "../../src/lib/screenshots.js";

describe("screenshotOptions", () => {
  it("defaults to PNG", () => {
    const config = mergeConfig({});
    assert.deepEqual(screenshotOptions(config), { type: "png" });
    assert.equal(screenshotExtension(config), ".png");
  });

  it("uses JPEG at quality 80 when screenshotFormat is jpeg", () => {
    const config = mergeConfig({ screenshotFormat: "jpeg" });
    assert.deepEqual(screenshotOptions(config), { type: "jpeg", quality: 80 });
    assert.equal(screenshotExtension(config), ".jpg");
  });
});
