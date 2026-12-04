import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { stateFindings } from "../../src/lib/findings.js";

const layer = {
  isDialog: true,
  target: "div.sheet",
  pageHorizontalScroll: false,
  overflowsX: false,
  tallerThanViewport: false,
  scrollsItself: true,
  offscreen: [],
  smallTargets: [],
  advisoryTargets: [],
  box: { h: 400 },
  vh: 667,
};
const base = { touch: true, triggered: true, measurement: layer, escapeCloses: true, failure: null };
const rules = (result) => stateFindings({ ...base, ...result }).map((f) => f.rule);
const only = (result, rule) => stateFindings({ ...base, ...result }).find((f) => f.rule === rule);

describe("stateFindings: layer geometry", () => {
  it("reports a control no scroller can reach even when something else in the dialog scrolls (D39)", () => {
    const measurement = {
      ...layer,
      scrollsItself: true,
      offscreen: [
        { target: "button «Send»", top: 761, reachable: false },
        { target: "a «More»", top: 900, reachable: true },
      ],
    };
    const finding = only({ measurement }, "states/unreachable-control");
    assert.match(finding.message, /button «Send»@761px/);
    assert.doesNotMatch(finding.message, /More/);
    assert.deepEqual(rules({ measurement: { ...layer, offscreen: [{ target: "a", top: 900, reachable: true }] } }), []);
  });

  it("splits tap targets into AA (warning) and advisory (info), touch profiles only (D19)", () => {
    const measurement = {
      ...layer,
      smallTargets: [{ target: "button.dot", w: 18, h: 18 }],
      advisoryTargets: [{ target: "button.mid", w: 64, h: 32 }],
    };
    assert.equal(only({ measurement }, "states/tap-target").severity, "warning");
    assert.equal(only({ measurement }, "states/tap-target-advisory").severity, "info");
    assert.deepEqual(rules({ measurement, touch: false }), []);
  });

  it("names a newly opened overlay without dialog semantics", () => {
    const finding = only(
      { layerKind: "overlay", measurement: { ...layer, target: "nav.overlay" } },
      "states/overlay-without-dialog-role",
    );
    assert.equal(finding.target, "nav.overlay");
    assert.equal(finding.severity, "warning");
  });

  it("calls an overlay without dialog semantics an overlay in every layer message (D70)", () => {
    const measurement = {
      ...layer,
      overflowsX: true,
      tallerThanViewport: true,
      scrollsItself: false,
      box: { h: 900 },
      offscreen: [{ target: "button «Send»", top: 761, reachable: false }],
    };
    const messages = stateFindings({ ...base, layerKind: "overlay", measurement, escapeCloses: false })
      .filter((f) => f.rule !== "states/overlay-without-dialog-role") // it names the missing role="dialog" on purpose
      .map((f) => f.message);
    assert.ok(
      messages.some((m) => m === "the overlay overflows horizontally"),
      messages.join("\n"),
    );
    assert.ok(
      messages.some((m) => m.startsWith("the overlay is taller than the viewport")),
      messages.join("\n"),
    );
    assert.ok(
      messages.some((m) => m.startsWith("unreachable control in the overlay:")),
      messages.join("\n"),
    );
    assert.ok(!messages.some((m) => /\bdialog\b/.test(m)), messages.join("\n"));
    const dialog = stateFindings({ ...base, layerKind: "dialog", measurement }).map((f) => f.message);
    assert.ok(
      dialog.some((m) => m.startsWith("unreachable control in the dialog:")),
      dialog.join("\n"),
    );
  });

  it("reports a click that changed nothing as not audited", () => {
    const finding = only(
      { nothingChanged: true, measurement: { ...layer, isDialog: false } },
      "states/dialog-not-detected",
    );
    assert.match(finding.message, /NOT audited/);
  });
});

describe("stateFindings: steps", () => {
  it("explains why a trigger was not acted on", () => {
    const finding = only(
      {
        triggered: false,
        measurement: null,
        notTriggered: { step: 2, reason: 'css ".menu" matched 2 element(s), none visible' },
      },
      "states/not-triggered",
    );
    assert.match(finding.message, /step 2: css "\.menu" matched 2 element\(s\), none visible/);
    assert.equal(finding.target, "step-2");
  });

  it("reports the first failing expectation", () => {
    const finding = only(
      { measurement: null, expectation: { step: 3, message: 'expected the text "Saved" to be visible' } },
      "states/expectation-failed",
    );
    assert.equal(finding.severity, "error");
    assert.equal(finding.target, "step-3");
    assert.match(finding.message, /^stopped at step 3: expected the text "Saved" to be visible — the remaining steps/);
  });
});

describe("stateFindings: keyboard", () => {
  it("visual viewport: the primary action behind the keyboard is an error", () => {
    const keyboardReach = { action: "button «Save»", bottom: 658, visibleBottom: 608, reachable: false };
    const finding = only({ keyboardReach }, "states/keyboard-covers-action");
    assert.equal(finding.severity, "error");
    assert.match(finding.message, /visual viewport ends at 608px\) button «Save» ends at 658px/);
    assert.deepEqual(rules({ keyboardReach: { ...keyboardReach, reachable: true } }), []);
  });

  it("layout viewport: only unreachable controls count", () => {
    const withKeyboard = {
      ...layer,
      offscreen: [
        { target: "button «Send»", top: 400, reachable: false },
        { target: "a «Help»", top: 500, reachable: true },
      ],
    };
    assert.match(only({ withKeyboard }, "states/keyboard-hides-action").message, /hides: button «Send»$/);
  });
});

describe("stateFindings: Escape and focus", () => {
  it("reports focus outside a modal, not restored, lost, and more than one layer closed", () => {
    assert.equal(only({ focus: { inLayer: false } }, "states/focus-not-in-dialog").severity, "error");
    assert.match(
      only({ focus: { inLayer: true, restored: false, trigger: 'text "Open"' } }, "states/focus-not-restored").message,
      /did not return to text "Open"/,
    );
    assert.equal(
      only({ focus: { lost: true, trigger: 'text "Archive"' } }, "states/focus-lost").target,
      'text "Archive"',
    );
    assert.match(only({ escapeClosedCount: 2 }, "states/escape-closed-too-much").message, /closed 2 layers/);
    assert.deepEqual(rules({ focus: { inLayer: true, restored: true }, escapeClosedCount: 1 }), []);
  });
});

describe("stateFindings: data states, scroll lock, latency", () => {
  it("tolerates a 4px skeleton difference, not 5px", () => {
    assert.deepEqual(rules({ skeleton: { region: "main", heldHeight: 100, loadedHeight: 104 } }), []);
    assert.match(
      only({ skeleton: { region: "main", heldHeight: 100, loadedHeight: 105 } }, "states/skeleton-mismatch").message,
      /main was 100px tall while loading and 105px once the data arrived/,
    );
  });

  it("reports a sideways shift from the scroll lock", () => {
    const finding = only(
      { scrollLockShift: { target: "main", before: 383, after: 390.5 } },
      "states/scroll-lock-shift",
    );
    assert.match(finding.message, /moved main sideways by 7.5px/);
  });

  it("reports latency only when measured serially: warning above 200 ms, error above 500 ms", () => {
    const interactions = [
      { step: 1, action: 'click text "A"', durationMs: 200, processingMs: 150 },
      { step: 2, action: 'click text "B"', durationMs: 340, processingMs: 280 },
      { step: 3, action: "press Enter", durationMs: 620, processingMs: 600 },
    ];
    const findings = stateFindings({ ...base, interactions, reportLatency: true }).filter(
      (f) => f.rule === "states/interaction-latency",
    );
    assert.deepEqual(
      findings.map((f) => [f.target, f.severity]),
      [
        ["step-2", "warning"],
        ["step-3", "error"],
      ],
    );
    assert.match(
      findings[0].message,
      /click text "B" took 340 ms to paint \(processing 280 ms\) — lab measurement, not field INP/,
    );
    assert.deepEqual(rules({ interactions, reportLatency: false }), []);
  });
});
