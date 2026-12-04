import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { walkKeyFor } from "../../src/probes/keyboard-walk.js";

describe("keyboard walk key (D1, D37)", () => {
  it("presses Alt+Tab in WebKit, where Tab skips links and buttons", () => {
    assert.equal(walkKeyFor("webkit"), "Alt+Tab");
  });

  it("presses Tab in Chromium", () => {
    assert.equal(walkKeyFor("chromium"), "Tab");
  });
});
