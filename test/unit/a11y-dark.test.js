import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { darkOnlyContrast } from "../../src/lib/axe.js";

describe("dark-mode contrast per node (D34)", () => {
  it("reports dark-only nodes even when a node failing in both themes comes first", () => {
    const [f] = darkOnlyContrast(["#a"], ["#a", "#b"]);
    assert.equal(f.rule, "a11y/axe/color-contrast");
    assert.equal(f.severity, "error");
    assert.equal(f.target, "dark:color-contrast");
    assert.match(f.message, /^dark mode: color-contrast — #b /);
    assert.doesNotMatch(f.message, /#a/);
  });

  it("reports nothing when every dark failure also fails in light, whatever the order", () => {
    assert.deepEqual(darkOnlyContrast(["#b", "#a"], ["#a", "#b"]), []);
    assert.deepEqual(darkOnlyContrast([], []), []);
  });

  it("lists several dark-only nodes in one finding, capped", () => {
    const dark = ["#1", "#2", "#3", "#4", "#5", "#6", "#7"];
    const findings = darkOnlyContrast([], dark);
    assert.equal(findings.length, 1);
    assert.match(findings[0].message, /#1 \| #2 \| #3 \| #4 \| #5 \(\+2 more\)/);
  });
});
