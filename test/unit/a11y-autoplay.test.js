import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { autoplayFindings } from "../../src/commands/a11y.js";

const video = (overrides = {}) => ({
  label: "video#hero",
  paused: false,
  currentTime: 0,
  duration: 30,
  loop: false,
  ...overrides,
});
const sample = (videos = [], carousels = []) => ({ videos, carousels });

describe("autoplay findings (G110)", () => {
  it("reports a video that keeps playing and lasts more than 5 s", () => {
    const [f] = autoplayFindings([sample([video()]), sample([video({ currentTime: 1 })])]);
    assert.equal(f.rule, "a11y/autoplay-media");
    assert.equal(f.target, "video#hero");
    assert.match(f.message, /plays on its own and lasts 30s/);
  });

  it("reports a short looping video", () => {
    const short = { duration: 3, loop: true };
    const [f] = autoplayFindings([sample([video(short)]), sample([video({ ...short, currentTime: 1 })])]);
    assert.match(f.message, /and loops/);
  });

  it("ignores paused, stalled and short one-shot videos", () => {
    const cases = [
      [video(), video({ paused: true, currentTime: 1 })],
      [video(), video({ currentTime: 0.1 })],
      [video({ duration: 4 }), video({ duration: 4, currentTime: 1 })],
    ];
    for (const [first, second] of cases) assert.deepEqual(autoplayFindings([sample([first]), sample([second])]), []);
  });

  it("reports a carousel that moved at least twice without input", () => {
    const at = (signature) => sample([], [{ label: "section.carousel", signature }]);
    const [f] = autoplayFindings([at("a"), at("a"), at("b"), at("b"), at("c")]);
    assert.equal(f.rule, "a11y/auto-advancing");
    assert.match(f.message, /moved 2 times in 4s/);
  });

  it("ignores a carousel that moved once (an intro animation) or not at all", () => {
    const at = (signature) => sample([], [{ label: "section.carousel", signature }]);
    assert.deepEqual(autoplayFindings([at("a"), at("b"), at("b"), at("b")]), []);
    assert.deepEqual(autoplayFindings([at("a"), at("a")]), []);
    assert.deepEqual(autoplayFindings([at("a")]), []);
  });
});
