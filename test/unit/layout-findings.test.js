import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  detachedBarFindings,
  fixedLayerFindings,
  layoutFindings,
  notExpandedFindings,
} from "../../src/lib/findings/layout.js";
import { RULES } from "../../src/lib/rules.js";
import { sweepWidths, widthRangeFindings, widthSweepProfiles } from "../../src/lib/width-sweep.js";
import { VALUE_PATTERN } from "../../src/probes/text-lines.js";

const stop = (fraction, overrides = {}) => ({
  stop: fraction,
  vw: 375,
  vh: 667,
  horizontalScroll: false,
  ...overrides,
});
const result = (measurements, overrides = {}) => ({
  route: "/",
  touch: true,
  measurements,
  failure: null,
  ...overrides,
});
const pick = (findings) => findings.map(({ rule, message, target }) => ({ rule, message, target }));

describe("layoutFindings: scroll stops", () => {
  it("tags findings found below the top with their stop and keeps the first stop of a repeated finding", () => {
    const findings = layoutFindings(
      result([
        stop(0, { overflow: [{ target: "div.a", excess: 10 }] }),
        stop(0.5, {
          overflow: [
            { target: "div.a", excess: 12 },
            { target: "div.b", excess: 5 },
          ],
        }),
        stop(1, { coveredByBar: [{ target: "button.last", overlap: 20 }], bottomBar: "nav.tabbar" }),
      ]),
    );
    assert.deepEqual(pick(findings), [
      { rule: "layout/overflow", message: "overflows the viewport: div.a +10px", target: "div.a" },
      { rule: "layout/overflow", message: "overflows the viewport: div.b +5px @ 50%", target: "div.b" },
      {
        rule: "layout/covered-by-fixed-bar",
        message: "still covered by nav.tabbar at the end of scroll: button.last (+20px) @ 100%",
        target: "button.last",
      },
    ]);
  });

  it("drops the hit-test finding for a control the bottom-bar rule already reports", () => {
    const findings = layoutFindings(
      result([
        stop(1, {
          coveredByBar: [{ target: "button.last", overlap: 20 }],
          obscured: [
            { target: "button.last", by: "nav.tabbar", points: 5 },
            { target: "button.save", by: "button.fab", points: 1 },
          ],
        }),
      ]),
    );
    assert.deepEqual(
      findings.map((f) => `${f.rule} ${f.target}`),
      ["layout/covered-by-fixed-bar button.last", "layout/obscured-control button.save"],
    );
  });

  it("notes how many a capped list left out on its last finding, without a placeholder finding", () => {
    const smallTargets = Array.from({ length: 13 }, (_, i) => ({ target: `a.link-${i}`, w: 16, h: 16 }));
    const findings = layoutFindings(result([stop(0, { smallTargets })]));
    assert.equal(findings.length, 10, "only real targets: totals, fingerprints and target groups never see a 'more'");
    assert.ok(findings.every((f) => f.target !== "more"));
    assert.deepEqual(pick(findings.slice(-1)), [
      {
        rule: "layout/tap-target",
        message: "tap target too small: a.link-9 16x16 (+3 more of this rule on this screen, not listed)",
        target: "a.link-9",
      },
    ]);
  });

  it("splits WCAG 2.5.8 failures (warning) from the advisory size (info), on touch profiles only", () => {
    const m = stop(0, {
      smallTargets: [{ target: "a.nav", w: 36, h: 16 }],
      advisoryTargets: [{ target: "a.footer", w: 140, h: 40 }],
      overlapping: [{ target: "a.terms", other: "a.privacy" }],
    });
    assert.deepEqual(
      layoutFindings(result([m])).map((f) => `${f.rule}:${f.severity}`),
      ["layout/tap-target:warning", "layout/tap-target-advisory:info", "layout/overlapping-targets:warning"],
    );
    assert.deepEqual(layoutFindings(result([m], { touch: false })), []);
  });
});

describe("layoutFindings: document width", () => {
  const wide = { horizontalScroll: true, documentWidth: 1500, vw: 1366 };

  it("reports content cut off (not sideways scroll) on a desktop whose viewport clips overflow-x", () => {
    const findings = layoutFindings(
      result([stop(0, { ...wide, viewportClipsX: true, overflow: [{ target: "div.wide", excess: 134 }] })], {
        touch: false,
      }),
    );
    assert.deepEqual(
      findings.map((f) => f.rule),
      ["layout/content-cut-off", "layout/overflow"],
    );
    assert.match(findings[0].message, /cut off by overflow-x hidden/);
  });

  it("reports nothing on a clipped desktop viewport when nothing visible is cut", () => {
    assert.deepEqual(layoutFindings(result([stop(0, { ...wide, viewportClipsX: true })], { touch: false })), []);
  });

  it("keeps horizontal scroll on touch profiles (the visual viewport pans) and when the viewport does not clip", () => {
    const touch = layoutFindings(result([stop(0, { ...wide, viewportClipsX: true })]));
    assert.deepEqual(
      touch.map((f) => f.rule),
      ["layout/horizontal-scroll"],
    );
    const desktop = layoutFindings(result([stop(0, { ...wide, viewportClipsX: false })], { touch: false }));
    assert.deepEqual(
      desktop.map((f) => f.rule),
      ["layout/horizontal-scroll"],
    );
  });
});

describe("layoutFindings: text, images and values", () => {
  it("maps every text/image measurement to its rule with a stable target", () => {
    const findings = layoutFindings(
      result([
        stop(0, {
          truncatedValues: [{ target: "td.total", text: "R$ 1.234,56" }],
          splitNumbers: [{ target: "div.price", text: "R$ 0,00" }],
          squeezed: [{ target: "div.body", reason: "10 characters on 10 lines" }],
          labelWraps: [{ target: "button «Save draft»", text: "Save draft", lines: 2 }],
          distortedImages: [{ target: "img.avatar", natural: "400x400", rendered: "200x50" }],
          brokenImages: [{ target: "avatar.png", element: "img.photo" }],
        }),
      ]),
    );
    assert.deepEqual(pick(findings), [
      { rule: "layout/truncated-value", message: "value truncated: td.total (full: R$ 1.234,56)", target: "td.total" },
      { rule: "layout/split-number", message: "«R$ 0,00» split across lines: div.price", target: "div.price" },
      { rule: "layout/squeezed", message: "squeezed: div.body — 10 characters on 10 lines", target: "div.body" },
      {
        rule: "layout/label-wraps",
        message: "label wraps onto 2 lines: button «Save draft»",
        target: "button «Save draft»",
      },
      {
        rule: "layout/distorted-image",
        message: "stretched image: img.avatar 400x400 shown at 200x50",
        target: "img.avatar",
      },
      { rule: "layout/broken-image", message: "broken image: avatar.png (img.photo)", target: "avatar.png" },
    ]);
  });

  it("recognises values (amounts, dates, percentages, separated numbers) and not plain words or counts", () => {
    const whole = new RegExp(`^(?:${VALUE_PATTERN})$`, "u");
    for (const value of ["R$ 1.234,56", "$1,284.90", "€ 12", "12/03/2026", "2026-12-03", "-12%", "1.284", "3,5"])
      assert.ok(whole.test(value), value);
    for (const text of ["Total", "2026", "12 items", "Item 3"]) assert.ok(!whole.test(text), text);
  });
});

describe("fixed layers", () => {
  const viewport = { vw: 375, vh: 667 };

  it("reports one layer covering more than 25% of the viewport, with the pre-dismiss hint", () => {
    const findings = fixedLayerFindings({
      ...viewport,
      layers: [{ target: "div.consent", top: 427, bottom: 657, width: 359 }],
    });
    assert.equal(findings.length, 1);
    assert.equal(findings[0].rule, "layout/fixed-layers-too-tall");
    assert.match(findings[0].message, /covers 33% of the viewport: div\.consent .*pre-dismiss it/);
  });

  it("reports stacked wide bars above the ratio, counting overlap once", () => {
    const layers = [
      { target: "header.top", top: 0, bottom: 110, width: 375 },
      { target: "nav.bottom", top: 527, bottom: 667, width: 375 },
      { target: "div.inside-bottom", top: 600, bottom: 667, width: 375 },
    ];
    const [found] = fixedLayerFindings({ ...viewport, layers });
    assert.equal(found.target, "fixed-layers");
    assert.match(found.message, /cover 37% of the viewport height/);
    assert.deepEqual(fixedLayerFindings({ ...viewport, layers }, 0.4), [], "the ratio is configurable");
  });

  it("ignores narrow floating buttons in the stacked height", () => {
    const layers = [
      { target: "header.top", top: 0, bottom: 110, width: 375 },
      { target: "button.fab", top: 300, bottom: 667, width: 64 },
    ];
    assert.deepEqual(fixedLayerFindings({ ...viewport, layers }), []);
  });

  it("reports a bottom sticky bar that stuck at one stop and sits above its edge at another", () => {
    const bar = { id: 1, target: "div.save-bar", position: "sticky", edge: "bottom", offset: 0, inside: true };
    const stops = [
      { stop: 0, layers: { bars: [{ ...bar, gap: 0 }] } },
      { stop: 0.5, layers: { bars: [{ ...bar, gap: 0 }] } },
      { stop: 1, layers: { bars: [{ ...bar, gap: 436 }] } },
    ];
    assert.deepEqual(pick(detachedBarFindings(stops)), [
      {
        rule: "layout/fixed-bar-detached",
        message: "sticky bar comes loose: div.save-bar sits 0px from the bottom at 0% and 436px at 100%",
        target: "div.save-bar",
      },
    ]);
  });

  it("ignores top sticky headers, bars off screen and sub-pixel jitter; reports a fixed bar that moves", () => {
    const header = { id: 1, target: "header", position: "sticky", edge: "top", offset: 0, inside: true };
    const hidden = { id: 2, target: "nav.hides", position: "fixed", edge: "top", offset: 0 };
    const jitter = { id: 3, target: "nav.tabbar", position: "fixed", edge: "bottom", offset: 0, inside: true };
    const moves = { id: 4, target: "div.toast", position: "fixed", edge: "bottom", offset: 16, inside: true };
    const stops = [
      {
        stop: 0,
        layers: {
          bars: [
            { ...header, gap: 300 },
            { ...hidden, gap: 0, inside: true },
            { ...jitter, gap: 0 },
            { ...moves, gap: 16 },
          ],
        },
      },
      {
        stop: 1,
        layers: {
          bars: [
            { ...header, gap: 0 },
            { ...hidden, gap: -64, inside: false },
            { ...jitter, gap: 2 },
            { ...moves, gap: 80 },
          ],
        },
      },
    ];
    assert.deepEqual(
      detachedBarFindings(stops).map((f) => f.message),
      ["fixed bar moves: div.toast sits 16–80px from the bottom across scroll stops"],
    );
  });
});

describe("expand", () => {
  it("reports every disclosure that refused, and a click that navigated away, as not audited", () => {
    const findings = notExpandedFindings({ opened: ["summary «A»"], refused: ["summary «Locked»"], navigatedBy: "a" });
    assert.deepEqual(
      findings.map((f) => [f.rule, f.target]),
      [
        ["layout/not-expanded", "summary «Locked»"],
        ["layout/not-expanded", "a"],
      ],
    );
    assert.match(findings[0].message, /NOT audited/);
  });
});

describe("width sweep", () => {
  it("lists every width from..to by step and always ends at `to`", () => {
    assert.deepEqual(sweepWidths({ from: 320, to: 960, step: 160 }), [320, 480, 640, 800, 960]);
    assert.deepEqual(sweepWidths({ from: 320, to: 1000, step: 300 }), [320, 620, 920, 1000]);
  });

  it("builds measure-only profiles: dpr 1, touch below 768 px, iPhone/Desktop Safari descriptors in WebKit", () => {
    const devices = {
      "iPhone 15": { userAgent: "iPhone UA", viewport: { width: 393, height: 659 }, isMobile: true, hasTouch: true },
      "Desktop Safari": {
        userAgent: "Safari UA",
        viewport: { width: 1280, height: 720 },
        isMobile: false,
        hasTouch: false,
      },
    };
    const sweep = { from: 700, to: 800, step: 100 };
    const chromium = widthSweepProfiles("chromium", devices, sweep);
    assert.deepEqual(
      chromium.map((p) => [p.name, p.width, p.touch, p.contextOptions.deviceScaleFactor]),
      [
        ["700px", 700, true, 1],
        ["800px", 800, false, 1],
      ],
    );
    const webkit = widthSweepProfiles("webkit", devices, sweep);
    assert.deepEqual(
      webkit.map((p) => [p.width, p.touch, p.contextOptions.userAgent, p.contextOptions.viewport.width]),
      [
        [700, true, "iPhone UA", 700],
        [800, false, "Safari UA", 800],
      ],
    );
  });

  it("folds findings into the width ranges where they appear", () => {
    const tap = (w) => ({
      rule: "layout/tap-target",
      severity: "warning",
      message: `tap target too small: a ${w}`,
      target: "a",
    });
    const overflow = { rule: "layout/overflow", severity: "error", message: "overflows: div", target: "div" };
    const entries = [
      { width: 320, findings: [tap(1), overflow] },
      { width: 340, findings: [tap(2)] },
      { width: 360, findings: [tap(3)] },
      { width: 380, findings: [] },
      { width: 400, findings: [tap(4), overflow] },
    ];
    assert.deepEqual(widthRangeFindings(entries), [
      { ...tap(1), message: "tap target too small: a 1 @ 320–360px, 400px" },
      { ...overflow, message: "overflows: div @ 320px, 400px" },
    ]);
  });
});

describe("layout rules catalog", () => {
  it("documents every new layout rule with a default severity and help text", () => {
    const expected = {
      "layout/content-cut-off": "warning",
      "layout/tap-target": "warning",
      "layout/tap-target-advisory": "info",
      "layout/obscured-control": "error",
      "layout/overlapping-targets": "warning",
      "layout/fixed-bar-detached": "warning",
      "layout/fixed-layers-too-tall": "warning",
      "layout/split-number": "error",
      "layout/squeezed": "warning",
      "layout/label-wraps": "info",
      "layout/distorted-image": "warning",
      "layout/broken-image": "warning",
      "layout/truncated-value": "warning",
      "layout/not-expanded": "warning",
    };
    for (const [id, severity] of Object.entries(expected)) {
      assert.equal(RULES[id]?.severity, severity, id);
      assert.ok(RULES[id].help.length > 20, id);
    }
  });
});
