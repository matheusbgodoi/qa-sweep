import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { diffTextFragments, layoutFindings, redirectFindings, stateFindings } from "../../src/lib/findings.js";

const cleanMeasurement = {
  vw: 375,
  horizontalScroll: false,
  documentWidth: 375,
  overflow: [],
  clippedByParent: [],
  smallTargets: [],
  iosZoomInputs: [],
  coveredByBar: [],
  bottomBar: null,
  clippedText: [],
};

const layoutResult = (overrides) => ({
  route: "/",
  finalPath: "/",
  touch: true,
  measurement: { ...cleanMeasurement },
  errors: [],
  failure: null,
  ...overrides,
});

describe("layoutFindings", () => {
  it("returns nothing for a clean result", () => {
    assert.deepEqual(layoutFindings(layoutResult({})), []);
  });

  it("reports redirects, overflow and console errors", () => {
    const findings = layoutFindings(
      layoutResult({
        finalPath: "/login",
        measurement: {
          ...cleanMeasurement,
          horizontalScroll: true,
          documentWidth: 700,
          overflow: [{ target: "div.banner", excess: 325 }],
        },
        errors: ["boom"],
      }),
    );
    assert.deepEqual(findings, [
      "redirected to /login",
      "horizontal scroll (document 700px > viewport 375px)",
      "overflows the viewport: div.banner +325px",
      "console: boom",
    ]);
  });

  it("applies tap-target and iOS-zoom rules only to touch profiles", () => {
    const measurement = {
      ...cleanMeasurement,
      smallTargets: [{ target: "button", w: 30, h: 20 }],
      iosZoomInputs: [{ target: "input", px: 12 }],
    };
    assert.equal(layoutFindings(layoutResult({ measurement })).length, 2);
    assert.deepEqual(layoutFindings(layoutResult({ measurement, touch: false })), []);
  });
});

describe("stateFindings", () => {
  const layer = {
    isDialog: true,
    pageHorizontalScroll: false,
    overflowsX: false,
    tallerThanViewport: false,
    scrollsItself: true,
    offscreen: [],
    smallTargets: [],
    box: { h: 400 },
    vh: 667,
  };
  const base = {
    touch: true,
    triggered: true,
    measurement: layer,
    withKeyboard: null,
    escapeCloses: true,
    errors: [],
    failure: null,
  };

  it("never treats an untriggered state as clean", () => {
    assert.match(stateFindings({ ...base, triggered: false }).join(), /NOT audited/);
  });

  it("flags a tall dialog that does not scroll and hides its controls", () => {
    const measurement = {
      ...layer,
      tallerThanViewport: true,
      scrollsItself: false,
      box: { h: 1400 },
      offscreen: [{ target: "button «Confirm»", top: 1300 }],
    };
    const findings = stateFindings({ ...base, measurement, escapeCloses: false });
    assert.ok(findings.some((f) => f.includes("does NOT scroll")));
    assert.ok(findings.some((f) => f.includes("unreachable control")));
    assert.ok(findings.includes("Escape does not close the dialog"));
  });

  it("does not flag below-the-fold controls on a regular page", () => {
    const measurement = {
      ...layer,
      isDialog: false,
      tallerThanViewport: true,
      scrollsItself: false,
      offscreen: [{ target: "a", top: 2000 }],
    };
    assert.deepEqual(stateFindings({ ...base, measurement, escapeCloses: null }), []);
  });
});

describe("diffTextFragments", () => {
  it("ignores order but not wording or multiplicity", () => {
    assert.deepEqual(diffTextFragments(["a", "b", "b"], ["b", "a", "b"]), { removed: [], added: [] });
    assert.deepEqual(diffTextFragments(["a", "b", "b", "b"], ["a", "c"]), { removed: ["b  (×3)"], added: ["c"] });
  });
});

describe("redirectFindings", () => {
  const base = "http://127.0.0.1:3000";

  it("accepts relative and absolute same-origin locations", () => {
    assert.deepEqual(
      redirectFindings({ status: 308, location: `${base}/new` }, { path: "/old", status: 308, location: "/new" }, base),
      [],
    );
  });

  it("reports wrong status and location", () => {
    assert.deepEqual(
      redirectFindings({ status: 302, location: "/other" }, { path: "/old", status: 308, location: "/new" }, base),
      ["expected 308, got 302", "expected Location /new, got /other"],
    );
  });
});
