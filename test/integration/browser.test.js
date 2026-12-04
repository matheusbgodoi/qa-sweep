/**
 * Real-browser tests against local fixture pages with known defects.
 * Requires: npx playwright install chromium webkit
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { runContentDiff } from "../../src/commands/content-diff.js";
import { runLayout } from "../../src/commands/layout.js";
import { runRedirects } from "../../src/commands/redirects.js";
import { runStates } from "../../src/commands/states.js";
import { createQaContext, createResilientBrowser } from "../../src/lib/browser.js";
import { mergeConfig } from "../../src/lib/config.js";
import { startFixtureServer } from "../fixtures/server.js";

const PHONE = { name: "iphone-se", width: 375, height: 667, dpr: 2, touch: true };
const LAPTOP = { name: "laptop", width: 1366, height: 768, dpr: 1, touch: false };
const silent = () => {};

let server;
before(async () => {
  server = await startFixtureServer();
});
after(() => server.close());

const configFor = (overrides) => {
  const config = mergeConfig({
    baseUrl: server.baseUrl,
    outDir: mkdtempSync(join(tmpdir(), "qa-sweep-it-")),
    screenshots: false,
    networkIdleTimeoutMs: 500,
    settleMs: 100,
    profiles: { chromium: [PHONE, LAPTOP], states: [PHONE] },
    checks: ["layout", "states"],
    ...overrides,
  });
  return config;
};
const readJson = (config, name) => JSON.parse(readFileSync(join(config.outDir, `${name}.json`), "utf8"));
const text = (row) => row.findings.map((f) => `${f.rule}: ${f.message}`).join("\n");

describe("resilient browser (D28)", () => {
  it("concurrent callers share one relaunch, and close() closes every browser launched", async () => {
    const resilient = await createResilientBrowser("chromium");
    const first = await resilient.get();
    await first.close();
    const [a, b] = await Promise.all([resilient.get(), resilient.get()]);
    assert.equal(a, b, "one relaunch for both callers");
    assert.notEqual(a, first);
    assert.equal(a.isConnected(), true);
    await resilient.close();
    assert.equal(a.isConnected(), false);
  });
});

describe("layout", () => {
  it("passes a clean page on phone and laptop", async () => {
    const config = configFor({ routes: ["/clean"] });
    assert.equal(await runLayout(config, { log: silent }), 0);
  });

  it("finds every planted defect on the broken page", async () => {
    const config = configFor({ routes: ["/broken"] });
    assert.equal(await runLayout(config, { log: silent }), 1);
    const [phone] = readJson(config, "layout-chromium");
    const found = text(phone);
    assert.match(found, /layout\/horizontal-scroll: horizontal scroll/);
    assert.match(found, /layout\/overflow: overflows the viewport: div\.wide-banner/);
    // 74x20 with no other target within 12 px of its centre: it passes WCAG 2.5.8 through the spacing
    // exception, so it is below the advisory size (info), not a 2.5.8 warning. Crowded small targets
    // stay warnings (test/integration/layout.test.js, nav-li-links).
    assert.match(found, /layout\/tap-target-advisory: below the advisory tap size: button\.tiny/);
    assert.match(found, /layout\/ios-input-zoom: iOS zooms on focus .* input\.small-input 12px/);
    assert.match(found, /layout\/clipped-text: text clipped without ellipsis: div\.clip/);
  });

  it("flags a control a fixed tab bar still covers at the end of scroll", async () => {
    const config = configFor({ routes: ["/covered"] });
    assert.equal(await runLayout(config, { log: silent }), 1);
    const [phone] = readJson(config, "layout-chromium");
    assert.match(text(phone), /layout\/covered-by-fixed-bar: still covered by nav\.tabbar .*button\.last/);
  });

  it("reports redirects and console 404s as findings", async () => {
    const config = configFor({ routes: ["/old"], profiles: { chromium: [LAPTOP] } });
    assert.equal(await runLayout(config, { log: silent }), 1);
    assert.match(text(readJson(config, "layout-chromium")[0]), /redirected to \/clean/);
  });

  it("runs on WebKit with real device descriptors", async () => {
    const config = configFor({
      routes: ["/clean"],
      engines: ["webkit"],
      profiles: { webkit: ["iPhone 15", "Not A Device"] },
    });
    const lines = [];
    assert.equal(await runLayout(config, { log: (l) => lines.push(l) }), 0);
    assert.match(lines.join("\n"), /unknown Playwright device\(s\) skipped: Not A Device/);
  });
});

describe("upgrade-insecure-requests on localhost", () => {
  it("keeps WebKit styles loading when the CSP would upgrade them to HTTPS", async () => {
    const colorWith = async (strip) => {
      const browser = await createResilientBrowser("webkit");
      try {
        const context = await createQaContext(
          await browser.get(),
          {},
          { stripUpgradeInsecureRequests: strip, localStorage: {} },
        );
        const page = await context.newPage();
        await page.goto(`${server.baseUrl}/csp`, { waitUntil: "load" });
        return await page.evaluate(() => getComputedStyle(document.getElementById("title")).color);
      } finally {
        await browser.close();
      }
    };
    assert.equal(await colorWith(true), "rgb(255, 0, 0)");
    assert.notEqual(
      await colorWith(false),
      "rgb(255, 0, 0)",
      "without stripping, WebKit upgrades the stylesheet and loses it",
    );
  });
});

describe("states", () => {
  it("flags a tall dialog that does not scroll and ignores Escape", async () => {
    const config = configFor({
      states: [{ name: "settings", route: "/dialog", steps: [{ click: { text: "Open settings" } }] }],
    });
    assert.equal(await runStates(config, { log: silent }), 1);
    const found = text(readJson(config, "states-chromium")[0]);
    assert.match(found, /does NOT scroll/);
    assert.match(found, /unreachable control in the dialog: button\.confirm/);
    assert.match(found, /Escape does not close/);
  });

  it("passes a native <dialog> that scrolls and closes on Escape", async () => {
    const config = configFor({
      states: [{ name: "terms", route: "/good-dialog", steps: [{ click: { role: "button", name: "Open terms" } }] }],
    });
    assert.equal(await runStates(config, { log: silent }), 0);
  });

  it("never reports a state whose trigger is missing as clean", async () => {
    const config = configFor({
      states: [{ name: "ghost", route: "/clean", steps: [{ click: { text: "No such button" } }] }],
    });
    assert.equal(await runStates(config, { log: silent }), 1);
    assert.match(text(readJson(config, "states-chromium")[0]), /NOT audited/);
  });
});

describe("redirects", () => {
  it("checks status and Location without following", async () => {
    const config = configFor({
      redirects: [
        { path: "/old", status: 308, location: "/clean" },
        { path: "/missing", status: 404 },
      ],
    });
    assert.equal(await runRedirects(config, { log: silent }), 0);
    const failing = configFor({ redirects: [{ path: "/old", status: 301 }] });
    assert.equal(await runRedirects(failing, { log: silent }), 1);
  });
});

describe("content-diff", () => {
  it("reports identical content for the same server and differences across pages", async () => {
    const same = configFor({ routes: ["/clean"] });
    assert.equal(
      await runContentDiff(same, { baselineUrl: server.baseUrl, candidateUrl: server.baseUrl, log: silent }),
      0,
    );

    const different = configFor({ routes: ["/clean"] });
    different.contentDiff.routes = ["/clean"];
    // Same route, but the candidate base points at a path prefix that serves 404 text.
    assert.equal(
      await runContentDiff(different, {
        baselineUrl: server.baseUrl,
        candidateUrl: `${server.baseUrl}/missing`,
        log: silent,
      }),
      1,
    );
  });
});
