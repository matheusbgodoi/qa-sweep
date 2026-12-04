/**
 * Real-browser tests for the perf workstream: TBT clipping, image heuristics,
 * CLS attribution, LCP diagnostics, network diagnostics on a local server and
 * the layout-shift signal on layout and states rows.
 * Requires: npx playwright install chromium webkit
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { runLayout } from "../../src/commands/layout.js";
import { runPerf } from "../../src/commands/perf.js";
import { runStates } from "../../src/commands/states.js";
import { mergeConfig } from "../../src/lib/config.js";
import { LOCAL_SUFFIX } from "../../src/perf/network-rules.js";
import { startFixtureServer } from "../fixtures/server.js";

const PHONE = { name: "iphone-se", width: 375, height: 667, dpr: 2, touch: true };
const LAPTOP = { name: "laptop", width: 1366, height: 768, dpr: 1, touch: false };
const silent = () => {};

let server;
before(async () => {
  server = await startFixtureServer();
});
after(() => server.close());

const configFor = (overrides) =>
  mergeConfig({
    baseUrl: server.baseUrl,
    outDir: mkdtempSync(join(tmpdir(), "qa-sweep-perf-")),
    screenshots: false,
    networkIdleTimeoutMs: 500,
    settleMs: 100,
    engines: ["chromium"],
    profiles: { chromium: [LAPTOP], states: [LAPTOP], perf: [LAPTOP] },
    ...overrides,
  });
const readJson = (config, name) => JSON.parse(readFileSync(join(config.outDir, `${name}.json`), "utf8"));
const findingsOf = (rows) => rows.flatMap((row) => row.findings);
const byRule = (rows, rule) => findingsOf(rows).filter((f) => f.rule === rule);
const perfRows = async (overrides) => {
  const config = configFor(overrides);
  await runPerf(config, { log: silent });
  return readJson(config, "perf");
};

describe("perf: metrics", () => {
  it("counts a 400 ms deferred bundle in desktop TBT (clipped at FCP, D24)", async () => {
    const [row] = await perfRows({ routes: ["/perf/tbt-defer"], perf: { runs: 3 } });
    assert.ok(row.metrics.tbtMs > 300, `TBT ${row.metrics.tbtMs} ms`);
    assert.ok(byRule([row], "perf/tbt").length === 1);
  });

  it("no longer reports SVGs, object-fit: cover heroes or CSS-sized avatars (D33, D81)", async () => {
    const rows = await perfRows({ routes: ["/perf/img"], perf: { runs: 1 } });
    const oversized = byRule(rows, "perf/oversized-image").map((f) => f.target);
    assert.deepEqual(oversized, ["big.png"], "only the real raster problem remains");
    assert.deepEqual(byRule(rows, "perf/image-without-dimensions"), []);
  });

  it("names what moved in perf/cls and flags the control it pushed (G98)", async () => {
    const rows = await perfRows({ routes: ["/perf/cls-banner"], perf: { runs: 1 } });
    const [cls] = byRule(rows, "perf/cls");
    assert.match(cls.message, /^CLS 0\.\d{3} > budget 0\.1 — worst window at \d+\.\ds: main moved \d+px down$/);
    assert.ok(!cls.message.includes("Pay now") && !cls.message.includes("Checkout"), "no page text");
    const [moved] = byRule(rows, "perf/shift-moved-control");
    assert.equal(moved.target, "form > button.buy");
    assert.equal(moved.severity, "warning");
    assert.ok(rows[0].raw.clsSources.length >= 1);
  });

  it("flags a 120×40 button pushed 76 px down on a 1366×768 desktop, a tiny score there", async () => {
    const rows = await perfRows({ routes: ["/perf/moved-button"], perf: { runs: 1 } });
    const [moved] = byRule(rows, "perf/shift-moved-control");
    assert.equal(moved?.target, "main > button.buy");
    assert.match(moved.message, /moved 76px at \d+\.\ds during load/);
    assert.deepEqual(byRule(rows, "perf/cls"), [], "far below the CLS budget");
  });

  it("reports a slow server response on an unthrottled profile, as info on a local server (G53)", async () => {
    const rows = await perfRows({ routes: ["/perf/slow-server"], perf: { runs: 1 } });
    const [slow] = byRule(rows, "perf/server-response");
    assert.equal(slow.severity, "info");
    assert.ok(slow.message.endsWith(LOCAL_SUFFIX));
    assert.ok(rows[0].metrics.serverMs >= 700 && rows[0].metrics.ttfbMs >= rows[0].metrics.serverMs);
  });
});

describe("perf: throttling with auth.headers", () => {
  // A response the handler fulfils skips CDP throttling: authenticated runs used to measure at localhost speed.
  for (const auth of [{}, { headers: { "x-bypass": "synthetic" } }]) {
    it(`throttles first-party responses ${auth.headers ? "with" : "without"} auth.headers`, async () => {
      const [row] = await perfRows({
        routes: ["/perf/blocking-css"],
        profiles: { perf: [PHONE] },
        perf: { runs: 1 },
        auth,
      });
      assert.ok(row.metrics.lcpMs > 2500, `LCP ${row.metrics.lcpMs} ms`);
    });
  }
});

describe("perf: auth.headers", () => {
  it("never reach another origin through a same-origin subresource redirect", async () => {
    await fetch(`${server.baseUrl}/foundation/hits?reset`);
    await perfRows({ routes: ["/foundation/avatar"], perf: { runs: 1 }, auth: { headers: { "x-secret": "S" } } });
    const { altSeen } = await (await fetch(`${server.baseUrl}/foundation/hits`)).json();
    assert.ok(altSeen.length > 0, "the avatar reached the other origin");
    assert.deepEqual(
      altSeen.filter((seen) => seen.secret !== null),
      [],
    );
  });

  it("do not delay the document: TTFB with and without them agree", async () => {
    const ttfb = async (auth) => {
      const [row] = await perfRows({ routes: ["/slow?ms=600"], perf: { runs: 1 }, auth });
      return row.metrics.ttfbMs;
    };
    const plain = await ttfb({});
    const authenticated = await ttfb({ headers: { "x-secret": "S" } });
    assert.ok(plain >= 600, `TTFB ${plain} ms`);
    assert.ok(Math.abs(authenticated - plain) < 300, `TTFB ${authenticated} ms with headers vs ${plain} ms without`);
  });
});

describe("perf: LCP diagnostics (G54)", () => {
  it("flags a lazy-loaded LCP image and gives the breakdown", async () => {
    const rows = await perfRows({ routes: ["/perf/lcp-lazy"], perf: { runs: 1, budgets: { lcpMs: 1 } } });
    assert.equal(byRule(rows, "perf/lcp-lazy-loaded")[0].target, "noise.png");
    const [lcp] = byRule(rows, "perf/lcp");
    assert.match(lcp.message, / — img noise\.png: TTFB \d+ms · load delay \d+ms · load \d+ms · render delay \d+ms$/);
    assert.equal(typeof rows[0].metrics.lcpBreakdown.loadDurationMs, "number");
  });

  it("flags a script-inserted LCP image as not discoverable and without priority", async () => {
    const rows = await perfRows({ routes: ["/perf/lcp-js"], perf: { runs: 1, budgets: { lcpMs: 1 } } });
    assert.equal(byRule(rows, "perf/lcp-not-discoverable").length, 1);
    assert.equal(byRule(rows, "perf/lcp-no-priority").length, 1);
  });
});

describe("perf: network diagnostics on a local server (G55, G56, G58, G60, G65, G52, G115)", () => {
  let rows;
  before(async () => {
    rows = await perfRows({
      routes: ["/perf/network"],
      profiles: { perf: [LAPTOP, { ...LAPTOP, name: "laptop-2" }] },
      perf: { runs: 1, budgets: { jsKb: 10, fcpMs: 1 } },
    });
  });

  it("fires every diagnostic on its fixture", () => {
    const expected = {
      "perf/cache-policy": "/perf/assets/app-A1b2C3d4.js",
      "perf/html-long-cache": "/perf/network",
      "perf/uncompressed": "/perf/assets/app-A1b2C3d4.js",
      "perf/js-weight": "js-weight",
      "perf/legacy-image-format": "/perf/noise.png",
      "perf/unused-preconnect": server.altOrigin,
    };
    for (const [rule, target] of Object.entries(expected))
      assert.ok(
        byRule(rows, rule).some((f) => f.target === target),
        `expected ${rule} on ${target}, got ${JSON.stringify(byRule(rows, rule))}`,
      );
  });

  it("attaches render-blocking resources only because perf/fcp fired", () => {
    assert.ok(byRule(rows, "perf/fcp").length >= 1);
    assert.ok(byRule(rows, "perf/render-blocking").some((f) => f.target.endsWith("/perf/assets/big.css")));
  });

  it("reports every perf diagnostic at info with the local suffix", () => {
    const diagnostics = findingsOf(rows).filter((f) =>
      ["perf/cache-policy", "perf/html-long-cache", "perf/uncompressed", "perf/js-weight"].includes(f.rule),
    );
    assert.ok(diagnostics.length >= 4);
    for (const f of diagnostics) {
      assert.equal(f.severity, "info", f.message);
      assert.ok(f.message.endsWith(LOCAL_SUFFIX), f.message);
    }
    assert.ok(
      findingsOf(rows).every((f) => f.severity === "info"),
      JSON.stringify(findingsOf(rows).filter((f) => f.severity !== "info")),
    );
  });

  it("reports a file once per section, not once per profile", () => {
    assert.equal(byRule(rows, "perf/cache-policy").length, 1);
    assert.equal(byRule(rows, "perf/js-weight").length, 2, "script weight is per screen");
  });
});

describe("layout-shift signal (G99)", () => {
  it("flags a block inserted while layout scrolls (Chromium)", async () => {
    const config = configFor({ routes: ["/perf/scroll-shift"] });
    await runLayout(config, { log: silent });
    const [shift] = byRule(readJson(config, "layout-chromium"), "perf/scroll-shift");
    assert.ok(shift, "expected perf/scroll-shift");
    assert.equal(shift.severity, "warning");
  });

  it("reports nothing in WebKit, which has no layout-shift entries", async () => {
    const config = configFor({
      routes: ["/perf/scroll-shift"],
      engines: ["webkit"],
      profiles: { webkit: ["iPhone 15"] },
    });
    await runLayout(config, { log: silent });
    const rows = readJson(config, "layout-webkit");
    assert.ok(rows.length >= 1 && rows.every((row) => row.status !== "not-audited"));
    assert.deepEqual(
      findingsOf(rows).filter((f) => f.rule.startsWith("perf/")),
      [],
    );
  });

  it("does not report the shifts of a clean page or of the initial load", async () => {
    const config = configFor({ routes: ["/clean", "/perf/cls-banner"], profiles: { chromium: [PHONE, LAPTOP] } });
    await runLayout(config, { log: silent });
    assert.deepEqual(byRule(readJson(config, "layout-chromium"), "perf/scroll-shift"), []);
  });

  it("flags a result inserted after the steps and the button it pushed (states)", async () => {
    const config = configFor({
      checks: ["states"],
      states: [{ name: "search", route: "/perf/late-shift", steps: [{ click: { text: "Search" } }, { wait: 1600 }] }],
    });
    await runStates(config, { log: silent });
    const rows = readJson(config, "states-chromium");
    assert.equal(byRule(rows, "perf/late-shift").length, 1, JSON.stringify(findingsOf(rows)));
    assert.equal(byRule(rows, "perf/shift-moved-control")[0]?.target, "main > p:nth-of-type(2) > button.buy");
  });

  // states opens a keyboard only when the layer has a text field, so the sheet fixture with a
  // note field (it follows visualViewport, so it really moves) replaces /dialog. The default is
  // the iOS visual-viewport keyboard (raw.keyboardReach); the Android-style viewport resize
  // (raw.withKeyboard) needs keyboard: "layout-viewport". Both, and Escape, must stay silent.
  for (const [keyboard, ran] of [
    ["layout-viewport", "withKeyboard"],
    ["visual-viewport", "keyboardReach"],
  ])
    it(`does not report the ${keyboard} keyboard and Escape steps of a dialog scenario`, async () => {
      const config = configFor({
        checks: ["states"],
        states: [
          { name: "note", route: "/states/ios-sheet-fixed", keyboard, steps: [{ click: { text: "Add note" } }] },
        ],
        profiles: { states: [PHONE] },
      });
      await runStates(config, { log: silent });
      const rows = readJson(config, "states-chromium");
      assert.ok(rows[0].raw[ran], `the ${keyboard} keyboard pass ran`);
      assert.deepEqual(byRule(rows, "states/not-triggered"), []);
      assert.deepEqual(
        findingsOf(rows).filter((f) => f.rule.startsWith("perf/")),
        [],
      );
    });
});
