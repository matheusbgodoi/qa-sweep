import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { describeTarget, routeGlob } from "../../src/lib/state-steps.js";
import { worstInteraction } from "../../src/probes/interaction-latency.js";

describe("routeGlob", () => {
  it("* stays inside a segment, ** crosses segments, the rest is literal", () => {
    assert.ok(routeGlob("/orders/*").test("/orders/42"));
    assert.ok(!routeGlob("/orders/*").test("/orders/42/items"));
    assert.ok(routeGlob("/orders/**").test("/orders/42/items"));
    assert.ok(routeGlob("/search?q=*").test("/search?q=shoes"));
    assert.ok(!routeGlob("/a.b").test("/aXb"));
  });
});

describe("describeTarget", () => {
  it("names css, role and text targets", () => {
    assert.equal(describeTarget({ css: ".x" }), 'css ".x"');
    assert.equal(describeTarget({ role: "button", name: "Save" }), 'role button "Save"');
    assert.equal(describeTarget({ text: "Open" }), 'text "Open"');
  });
});

describe("worstInteraction", () => {
  const entries = [
    { id: 1, start: 100, duration: 40, processing: 10 },
    { id: 1, start: 101, duration: 56, processing: 20 },
    { id: 2, start: 300, duration: 320, processing: 280 },
    { id: 3, start: 900, duration: 800, processing: 700 },
  ];

  it("groups entries by interaction and keeps the worst inside the window", () => {
    assert.deepEqual(worstInteraction(entries, 0, 200), { durationMs: 56, processingMs: 30 });
    assert.deepEqual(worstInteraction(entries, 0, 500), { durationMs: 320, processingMs: 280 });
    assert.equal(worstInteraction(entries, 500, 800), null);
  });
});
