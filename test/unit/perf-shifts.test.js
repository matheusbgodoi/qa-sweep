import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  describeSource,
  movedControlFindings,
  sessionWindows,
  shiftsAfter,
  windowSources,
  worstWindow,
} from "../../src/perf/shifts.js";
import { perfFindings } from "../../src/perf/summary.js";
import { layoutShiftFindings } from "../../src/signals/layout-shift.js";

const rect = (y, x = 0) => ({ x, y, width: 300, height: 40 });
const source = (selector, fromY, toY, control = null) => ({ selector, from: rect(fromY), to: rect(toY), control });
const shift = (time, value, sources = []) => ({ time, value, sources });

describe("perf: CLS session windows (G98)", () => {
  it("starts a new window after a 1 s gap or a 5 s span, and keeps the worst", () => {
    const shifts = [shift(100, 0.05), shift(600, 0.05), shift(2000, 0.2), shift(2500, 0.01)];
    assert.deepEqual(
      sessionWindows(shifts).map((w) => [w.start, Number(w.value.toFixed(2))]),
      [
        [100, 0.1],
        [2000, 0.21],
      ],
    );
    assert.equal(worstWindow(shifts).start, 2000);
    assert.equal(worstWindow([]), null);
    const long = [0, 900, 1800, 2700, 3600, 4500, 5400].map((t) => shift(t, 0.01));
    assert.equal(sessionWindows(long).length, 2);
  });

  it("describes a source by selector path and move, never by text", () => {
    assert.equal(
      describeSource(source("main > section:nth-of-type(2)", 100, 220)),
      "main > section:nth-of-type(2) moved 120px down",
    );
    assert.equal(describeSource(source("aside", 300, 260)), "aside moved 40px up");
    assert.equal(
      describeSource({ selector: "div.card", from: rect(0), to: rect(0, 30), control: null }),
      "div.card moved 30px right",
    );
  });

  it("puts the worst window's largest move in the perf/cls message", () => {
    const clsWindow = worstWindow([
      shift(2100, 0.12, [source("main > p", 300, 310)]),
      shift(2300, 0.06, [source("main > section:nth-of-type(2) > div.card", 100, 220)]),
    ]);
    const [f] = perfFindings(
      {
        lcpMs: 1000,
        fcpMs: 500,
        cls: 0.18,
        tbtMs: 0,
        transferKb: 10,
        clsWindow,
        images: { oversized: [], withoutDimensions: [] },
      },
      { lcpMs: 2500, cls: 0.1, tbtMs: 200, fcpMs: 1800, pageWeightKb: null },
    );
    assert.equal(
      f.message,
      "CLS 0.180 > budget 0.1 — worst window at 2.1s: main > section:nth-of-type(2) > div.card moved 120px down",
    );
    assert.equal(windowSources(clsWindow).length, 2);
  });
});

describe("perf: controls moved without input (G98)", () => {
  it("flags the control that moved the most, ignoring small moves and non-controls", () => {
    const shifts = [
      shift(1500, 0.1, [
        source("main > div.banner", 0, 80),
        source("main > form > button", 300, 304, "main > form > button"),
      ]),
      shift(1600, 0.1, [source("main > form", 200, 260, "main > form > button.buy")]),
    ];
    const findings = movedControlFindings(shifts, "during load");
    assert.deepEqual(
      findings.map((f) => [f.rule, f.target]),
      [["perf/shift-moved-control", "main > form > button.buy"]],
    );
    assert.match(findings[0].message, /moved 60px at 1\.6s during load, without user input \(moved with main > form\)/);
    assert.deepEqual(movedControlFindings([shift(1, 0.1, [source("a", 0, 4, "a")])], "during load"), []);
  });

  it("ignores moves in a session window worth almost nothing (an animated header, a font reflow)", () => {
    const animated = Array.from({ length: 13 }, (_, i) =>
      shift(2100 + i * 16, 0, [source("header", 0, 9, "select.lang")]),
    );
    assert.deepEqual(movedControlFindings(animated, "after the steps"), []);
    assert.deepEqual(movedControlFindings([shift(113, 0.0003, [source("a.cta", 0, 17, "a.cta")])], "during load"), []);
  });

  it("reports one full-width control pushed far down on a desktop viewport (a small score there)", () => {
    // 1366×768: a 76 px move of a full-width button and a paragraph scores 0.009, below the 0.01 CLS noise floor.
    const desktop = [shift(1200, 0.009, [source("main > button.pay", 300, 376, "main > button.pay")])];
    assert.deepEqual(
      movedControlFindings(desktop, "during load", { notBefore: 400 }).map((f) => f.target),
      ["main > button.pay"],
    );
    assert.deepEqual(
      movedControlFindings(desktop, "after the steps").map((f) => f.target),
      ["main > button.pay"],
    );
  });

  it("reports an ordinary-size control pushed past its own height on a desktop viewport (score 0.0005)", () => {
    // 1366×768: a 120×40 button pushed 76 px down by a slot growing above it scores 0.00051.
    const button = {
      selector: "main > button.b",
      from: { x: 8, y: 60, width: 120, height: 40 },
      control: "main > button.b",
    };
    const pushed = [shift(1200, 0.00051, [{ ...button, to: { ...button.from, y: 136 } }])];
    assert.deepEqual(
      movedControlFindings(pushed, "during load", { notBefore: 400 }).map((f) => f.target),
      ["main > button.b"],
    );
    assert.match(movedControlFindings(pushed, "during load")[0].message, /moved 76px at 1\.2s/);
    const nudged = [shift(1200, 0.0003, [{ ...button, to: { ...button.from, y: 77 } }])];
    assert.deepEqual(
      movedControlFindings(nudged, "during load"),
      [],
      "a 17 px reflow stays inside the button: no mis-tap",
    );
    const unscored = [shift(1200, 0, [{ ...button, to: { ...button.from, y: 136 } }])];
    assert.deepEqual(movedControlFindings(unscored, "during load"), [], "a value-0 entry moved nothing a user sees");
  });

  it("ignores moves before first contentful paint: nothing could be tapped yet", () => {
    const early = [shift(80, 0.2, [source("a.cta", 0, 30, "a.cta")])];
    assert.deepEqual(movedControlFindings(early, "during load", { notBefore: 400 }), []);
    assert.equal(movedControlFindings(early, "during load").length, 1);
  });
});

describe("layout-shift signal (G99)", () => {
  const recorded = (over) => ({ shifts: [], firstScrollAt: null, firstInputAt: null, ...over });

  it("reports shifts while layout scrolls, not the ones of the initial load", () => {
    const shifts = [shift(300, 0.2, [source("main", 0, 50)]), shift(5000, 0.15, [source("main > section", 400, 600)])];
    assert.deepEqual(layoutShiftFindings("layout", recorded({ shifts })), [], "no scroll yet: nothing");
    const findings = layoutShiftFindings("layout", recorded({ shifts, firstScrollAt: 4000 }));
    assert.deepEqual(
      findings.map((f) => [f.rule, f.target]),
      [["perf/scroll-shift", "main > section"]],
    );
    assert.match(
      findings[0].message,
      /^content shifted while scrolling .*score 0\.150.*main > section moved 200px down/,
    );
  });

  it("reports shifts after the states steps, and a control they moved", () => {
    const shifts = [
      shift(200, 0.3, [source("main", 0, 90)]),
      shift(3000, 0.08, [source("main > form", 200, 248, "main > form > button")]),
    ];
    const findings = layoutShiftFindings("states", recorded({ shifts, firstInputAt: 2000 }));
    assert.deepEqual(rules(findings), ["perf/late-shift", "perf/shift-moved-control"]);
    assert.deepEqual(layoutShiftFindings("states", recorded({ shifts })), [], "no steps ran: nothing");
  });

  it("ignores shifts that add up to visual noise, and the a11y phase", () => {
    const tiny = [shift(3000, 0.004, [source("main", 0, 3)])];
    assert.deepEqual(shiftsAfter("perf/late-shift", tiny, 0, "x").findings, []);
    assert.deepEqual(layoutShiftFindings("a11y", recorded({ shifts: tiny, firstInputAt: 0 })), []);
  });
});

function rules(findings) {
  return findings.map((f) => f.rule);
}
