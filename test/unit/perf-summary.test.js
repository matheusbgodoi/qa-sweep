import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  lcpBreakdown,
  lcpFindings,
  medianSample,
  perfFindings,
  renderBlockingFindings,
  serverTiming,
  summarize,
  totalBlockingTime,
} from "../../src/perf/summary.js";

const BASE = "https://shop.example.com";
const budgets = { lcpMs: 2500, cls: 0.1, tbtMs: 200, fcpMs: 1800, pageWeightKb: null, serverResponseMs: 600 };
const metrics = (over = {}) => ({
  lcpMs: 1200,
  fcpMs: 800,
  cls: 0.01,
  tbtMs: 50,
  transferKb: 300,
  ttfbMs: null,
  serverMs: null,
  lcp: null,
  clsWindow: null,
  images: { oversized: [], withoutDimensions: [] },
  ...over,
});
const rules = (findings) => findings.map((f) => f.rule);

describe("perf: total blocking time (D24)", () => {
  it("clips a long task that starts just before FCP instead of dropping it (the audit's numbers)", () => {
    assert.equal(totalBlockingTime([{ start: 24, duration: 600 }], 28), 546);
    assert.equal(totalBlockingTime([{ start: 40, duration: 600 }], 44), 546);
  });

  it("counts tasks after FCP in full above 50 ms and ignores tasks that end before FCP", () => {
    const tasks = [
      { start: 10, duration: 80 }, // ends at 90 < fcp 100
      { start: 200, duration: 120 }, // 70
      { start: 400, duration: 40 }, // not long enough to block
    ];
    assert.equal(totalBlockingTime(tasks, 100), 70);
  });

  it("does not count the 50 ms allowance twice when the clipped part is short", () => {
    assert.equal(totalBlockingTime([{ start: 0, duration: 130 }], 100), 0);
    assert.equal(totalBlockingTime([], 100), 0);
  });
});

describe("perf: LCP breakdown and server timing (G53, G54)", () => {
  const navigation = { startTime: 0, requestStart: 20, responseStart: 120 };

  it("splits an image LCP into TTFB, load delay, load duration and render delay", () => {
    const lcp = { kind: "image", timeMs: 1500, resource: { requestStart: 400, responseEnd: 1300 } };
    assert.deepEqual(lcpBreakdown(lcp, navigation), {
      ttfbMs: 120,
      loadDelayMs: 280,
      loadDurationMs: 900,
      renderDelayMs: 200,
    });
  });

  it("gives a text LCP only TTFB and render delay", () => {
    assert.deepEqual(lcpBreakdown({ kind: "text", timeMs: 500, resource: null }, navigation), {
      ttfbMs: 120,
      renderDelayMs: 380,
    });
  });

  it("says unavailable for a cross-origin image without Timing-Allow-Origin", () => {
    const lcp = { kind: "image", timeMs: 900, resource: { requestStart: 0, responseEnd: 800 } };
    assert.equal(lcpBreakdown(lcp, navigation), "unavailable");
  });

  it("measures server time and TTFB only on unthrottled profiles", () => {
    assert.deepEqual(serverTiming(navigation, false), { ttfbMs: 120, serverMs: 100 });
    assert.deepEqual(serverTiming(navigation, true), { ttfbMs: null, serverMs: null });
  });

  it("reports a slow server against budgets.serverResponseMs", () => {
    assert.deepEqual(rules(perfFindings(metrics({ serverMs: 900 }), budgets)), ["perf/server-response"]);
    assert.deepEqual(rules(perfFindings(metrics({ serverMs: 300 }), budgets)), []);
    assert.deepEqual(rules(perfFindings(metrics({ serverMs: null }), budgets)), []);
  });

  it("names the LCP element and the breakdown in perf/lcp", () => {
    const lcp = {
      kind: "image",
      element: "img hero.jpg",
      breakdown: { ttfbMs: 120, loadDelayMs: 280, loadDurationMs: 2400, renderDelayMs: 200 },
    };
    const [f] = perfFindings(metrics({ lcpMs: 3000, lcp }), budgets);
    assert.equal(
      f.message,
      "LCP 3.00s > budget 2.50s — img hero.jpg: TTFB 120ms · load delay 280ms · load 2.40s · render delay 200ms",
    );
  });
});

describe("perf: summarize", () => {
  it("takes LCP details from the median-LCP run and keeps nullable timings null when unmeasured", () => {
    const run = (lcpMs, label) => metrics({ lcpMs, lcp: { label } });
    const m = summarize([run(3000, "slow"), run(1000, "fast"), run(2000, "median")]);
    assert.equal(m.lcpMs, 2000);
    assert.equal(m.lcp.label, "median");
    assert.equal(m.serverMs, null);
    assert.equal(summarize([metrics({ serverMs: 100 }), metrics({ serverMs: 300 })]).serverMs, 200);
    assert.equal(medianSample([{ x: 2 }, { x: 1 }], "x").x, 1);
  });
});

describe("perf: page weight (G126)", () => {
  it("is an advisory info above 3000 KB on mobile and 5000 KB on desktop without a budget", () => {
    assert.deepEqual(rules(perfFindings(metrics({ transferKb: 3500 }), budgets, { touch: false })), []);
    const [mobile] = perfFindings(metrics({ transferKb: 3500 }), budgets, { touch: true });
    assert.equal(mobile.rule, "perf/page-weight");
    assert.equal(mobile.severity, "info");
    assert.match(mobile.message, /advisory for mobile/);
    assert.equal(rules(perfFindings(metrics({ transferKb: 5200 }), budgets)).length, 1);
  });

  it("keeps the v1.0 behaviour with an explicit budget", () => {
    assert.deepEqual(rules(perfFindings(metrics({ transferKb: 600 }), { ...budgets, pageWeightKb: 500 })), [
      "perf/page-weight",
    ]);
    assert.deepEqual(rules(perfFindings(metrics({ transferKb: 9000 }), { ...budgets, pageWeightKb: 10000 })), []);
  });
});

describe("perf: oversized image message (D81)", () => {
  it("includes the transfer size when known", () => {
    const images = {
      oversized: [{ target: "portrait.jpg", natural: 1440, displayed: 110, dpr: 2, bytes: 1_719_664 }],
      withoutDimensions: [],
    };
    const [f] = perfFindings(metrics({ images }), budgets);
    assert.equal(f.message, "portrait.jpg: 1440px wide, displayed at 110px (×2 DPR), 1.64 MB");
  });
});

describe("perf: LCP element diagnostics (G54)", () => {
  const image = (over = {}) => ({
    kind: "image",
    file: "hero.jpg",
    srcAttribute: "/img/hero.jpg",
    srcsetAttribute: null,
    loading: null,
    fetchPriority: null,
    preloaded: false,
    ...over,
  });
  const html = '<main><img src="/img/hero.jpg" alt=""></main>';

  it("always flags a lazy-loaded LCP image", () => {
    assert.deepEqual(rules(lcpFindings(image({ loading: "lazy" }), { overBudget: false, html })), [
      "perf/lcp-lazy-loaded",
    ]);
  });

  it("reports priority and discoverability only when LCP is over budget", () => {
    assert.deepEqual(lcpFindings(image(), { overBudget: false, html }), []);
    assert.deepEqual(rules(lcpFindings(image(), { overBudget: true, html })), ["perf/lcp-no-priority"]);
    assert.deepEqual(rules(lcpFindings(image({ fetchPriority: "high" }), { overBudget: true, html })), []);
    assert.deepEqual(rules(lcpFindings(image({ preloaded: true }), { overBudget: true, html: "<main></main>" })), []);
  });

  it("flags an image missing from the initial HTML, and a CSS background", () => {
    assert.deepEqual(
      rules(lcpFindings(image({ fetchPriority: "high" }), { overBudget: true, html: "<main></main>" })),
      ["perf/lcp-not-discoverable"],
    );
    assert.deepEqual(rules(lcpFindings({ kind: "background", file: "bg.jpg" }, { overBudget: true, html })), [
      "perf/lcp-not-discoverable",
    ]);
  });

  it("finds srcset candidates and &amp;-escaped URLs in the HTML", () => {
    const srcset = image({ srcAttribute: null, srcsetAttribute: "/i?w=400&q=75 400w, /i?w=800&q=75 800w" });
    const escaped = '<img srcset="/i?w=400&amp;q=75 400w, /i?w=800&amp;q=75 800w">';
    assert.deepEqual(rules(lcpFindings({ ...srcset, fetchPriority: "high" }, { overBudget: true, html: escaped })), []);
  });

  it("says nothing about a text LCP", () => {
    assert.deepEqual(lcpFindings({ kind: "text", element: "main > h1" }, { overBudget: true, html }), []);
  });
});

describe("perf: render-blocking gate (G52)", () => {
  const css = { url: `${BASE}/app.css`, type: "link", bytes: 8_000, endMs: 300 };
  const font = { url: "https://fonts.vendor.io/css?family=X", type: "link", bytes: 0, endMs: 900 };

  it("reports nothing unless perf/fcp or perf/lcp fired", () => {
    assert.deepEqual(renderBlockingFindings([css, font], { fired: false, baseUrl: BASE }), []);
  });

  it("ignores one small first-party stylesheet and lists the rest", () => {
    assert.deepEqual(renderBlockingFindings([css], { fired: true, baseUrl: BASE }), []);
    const findings = renderBlockingFindings([css, font], { fired: true, baseUrl: BASE });
    assert.deepEqual(
      findings.map((f) => [f.rule, f.target]),
      [["perf/render-blocking", "https://fonts.vendor.io/css"]],
    );
    const big = { ...css, bytes: 90_000 };
    assert.equal(renderBlockingFindings([big], { fired: true, baseUrl: BASE }).length, 1);
  });

  it("is gated on a slow first paint: perf/fcp fires over budget", () => {
    const fcp = perfFindings(metrics({ fcpMs: 2400 }), budgets);
    assert.deepEqual(rules(fcp), ["perf/fcp"]);
  });
});
