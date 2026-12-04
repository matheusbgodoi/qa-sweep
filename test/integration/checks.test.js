/**
 * Real-browser tests for a11y, perf, seo, security, links, visual, the
 * pseudo-locale, the HTML report and `qa-sweep all`.
 * Requires: npx playwright install chromium
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { runAll } from "../../src/cli.js";
import { runA11y } from "../../src/commands/a11y.js";
import { runLayout } from "../../src/commands/layout.js";
import { runDiscover, runLinks } from "../../src/commands/links.js";
import { runPerf } from "../../src/commands/perf.js";
import { runSecurity } from "../../src/commands/security.js";
import { runSeo } from "../../src/commands/seo.js";
import { runStates } from "../../src/commands/states.js";
import { runVisual } from "../../src/commands/visual.js";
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

const tmp = () => mkdtempSync(join(tmpdir(), "qa-sweep-it-"));
const configFor = (overrides) =>
  mergeConfig({
    baseUrl: server.baseUrl,
    outDir: tmp(),
    screenshots: false,
    networkIdleTimeoutMs: 500,
    settleMs: 100,
    engines: ["chromium"],
    profiles: { chromium: [PHONE, LAPTOP], states: [PHONE], a11y: [LAPTOP, PHONE], perf: [LAPTOP], visual: [LAPTOP] },
    ...overrides,
  });
const readJson = (config, name) => JSON.parse(readFileSync(join(config.outDir, `${name}.json`), "utf8"));
const rulesOf = (rows) => new Set(rows.flatMap((row) => row.findings.map((f) => f.rule)));

describe("a11y", () => {
  it("finds axe violations and every custom probe on the defective page", async () => {
    const config = configFor({ routes: ["/a11y-bad"], a11y: { darkMode: false } });
    assert.equal(await runA11y(config, { log: silent }), 1);
    const found = rulesOf(readJson(config, "a11y-chromium"));
    for (const rule of [
      "a11y/axe/image-alt",
      "a11y/axe/color-contrast",
      "a11y/axe/html-has-lang",
      "a11y/reflow",
      "a11y/text-spacing",
      "a11y/focus-not-visible",
      "a11y/reduced-motion",
    ])
      assert.ok(found.has(rule), `expected ${rule}, got ${[...found].join(", ")}`);
  });

  it("passes an accessible page, dark mode included", async () => {
    const config = configFor({ routes: ["/a11y-good"] });
    assert.equal(await runA11y(config, { log: silent }), 0, JSON.stringify(readJson(config, "a11y-chromium")));
  });

  it("runs axe inside an opened dialog during the states sweep", async () => {
    const config = configFor({
      checks: ["states", "a11y"],
      states: [{ name: "settings", route: "/dialog", steps: [{ click: { text: "Open settings" } }] }],
    });
    await runStates(config, { log: silent });
    const [row] = readJson(config, "states-chromium");
    assert.ok(row.findings.some((f) => f.rule.startsWith("a11y/axe/") && f.message.startsWith("in the dialog")));
  });

  it("names a full-screen layer without dialog semantics an overlay in its axe findings (D70)", async () => {
    const config = configFor({
      checks: ["states", "a11y"],
      states: [{ name: "menu", route: "/states/overlay-axe", steps: [{ click: { text: "Menu" } }] }],
    });
    await runStates(config, { log: silent });
    const [row] = readJson(config, "states-chromium");
    assert.ok(
      row.findings.some((f) => f.rule === "states/overlay-without-dialog-role"),
      JSON.stringify(row.findings),
    );
    const axe = row.findings.filter((f) => f.rule.startsWith("a11y/axe/"));
    assert.ok(axe.length > 0, "the unnamed image link inside the overlay is an axe finding");
    for (const f of axe) assert.match(f.message, /^in the overlay: /);
    assert.ok(!row.findings.some((f) => /\bthe dialog\b/.test(f.message)), JSON.stringify(row.findings));
  });
});

describe("perf", () => {
  it("measures vitals within budget for a light page", async () => {
    const config = configFor({ routes: ["/clean"], perf: { runs: 1 } });
    const lines = [];
    assert.equal(await runPerf(config, { log: (l) => lines.push(l) }), 0);
    assert.match(lines.join("\n"), /LCP \d+ms · CLS 0\.000 · TBT \d+ms · FCP \d+ms/);
  });

  it("flags oversized images, missing dimensions and page weight", async () => {
    const config = configFor({ routes: ["/heavy"], perf: { runs: 1, budgets: { pageWeightKb: 1 } } });
    assert.equal(await runPerf(config, { log: silent }), 1);
    const found = rulesOf(readJson(config, "perf"));
    for (const rule of ["perf/oversized-image", "perf/image-without-dimensions", "perf/page-weight"])
      assert.ok(found.has(rule), `expected ${rule}, got ${[...found].join(", ")}`);
  });
});

describe("seo", () => {
  it("passes a complete head and reports a bare one", async () => {
    const config = configFor({ routes: ["/seo", "/clean"] });
    await runSeo(config, { log: silent });
    const [seo, clean, site] = readJson(config, "seo");
    assert.deepEqual(seo.findings, []);
    const missing = new Set(clean.findings.map((f) => f.rule));
    for (const rule of ["seo/meta-description", "seo/canonical", "seo/open-graph"]) assert.ok(missing.has(rule), rule);
    assert.deepEqual(site.findings, [], "robots.txt and sitemap.xml are served");
  });
});

describe("security", () => {
  it("passes hardened headers and reports their absence", async () => {
    // 127.0.0.1 is a local host: header findings count only with expectHeadersLocally (D12).
    const config = configFor({ routes: ["/secure", "/clean"], security: { expectHeadersLocally: true } });
    assert.equal(await runSecurity(config, { log: silent }), 1);
    const [secure, clean] = readJson(config, "security");
    assert.deepEqual(secure.findings, []);
    assert.ok(clean.findings.some((f) => f.rule === "security/csp"));
  });
});

describe("links and discover", () => {
  it("reports broken links and failed subresources, ignoring mailto and fragments", async () => {
    const config = configFor({ routes: ["/links"], links: { sitemap: false, maxPages: 3 } });
    assert.equal(await runLinks(config, { log: silent }), 1);
    const rows = readJson(config, "links");
    const links = rows.find((row) => row.route === "/links");
    const messages = links.findings.map((f) => `${f.rule} ${f.message}`).join("\n");
    assert.match(messages, /links\/broken .*\/gone → 404/);
    assert.match(messages, /links\/failed-request image .*\/missing\.png → 404/);
    assert.doesNotMatch(messages, /mailto/);
    assert.ok(
      rows.some((row) => row.route === "/clean"),
      "follows same-origin links",
    );
  });

  it("discovers routes from the sitemap and the crawl", async () => {
    const lines = [];
    const config = configFor({ routes: ["/"], links: { maxPages: 10 } });
    assert.equal(await runDiscover(config, { log: (l) => lines.push(l) }), 0);
    const routes = JSON.parse(lines.find((l) => l.startsWith("[")));
    for (const route of ["/", "/seo", "/a11y-good", "/clean"]) assert.ok(routes.includes(route), route);
  });
});

describe("visual", () => {
  it("creates baselines, matches them, and catches a regression with a diff image", async () => {
    const baselineDir = tmp();
    const first = configFor({ routes: ["/seo"], visual: { baselineDir } });
    assert.equal(await runVisual(first, { log: silent }), 0, "new baselines are info, not a failure");
    assert.equal(readJson(first, "visual-chromium")[0].findings[0].rule, "visual/new-baseline");

    const same = configFor({ routes: ["/seo"], visual: { baselineDir } });
    assert.equal(await runVisual(same, { log: silent }), 0);

    // Same route, different rendering: /red/<route> serves <route>?variant=red.
    const changed = configFor({ baseUrl: `${server.baseUrl}/red`, routes: ["/seo"], visual: { baselineDir } });
    assert.equal(await runVisual(changed, { log: silent }), 1);
    const [row] = readJson(changed, "visual-chromium");
    assert.equal(row.findings[0].rule, "visual/diff");
    assert.ok(row.screenshots.some((p) => p.endsWith("-diff.png") && existsSync(p)));
  });

  it("gives routes that differ only by query their own baselines (D27)", async () => {
    const baselineDir = tmp();
    const config = configFor({ routes: ["/seo", "/seo?variant=red"], visual: { baselineDir } });
    assert.equal(await runVisual(config, { log: silent }), 0);
    const rows = readJson(config, "visual-chromium");
    assert.deepEqual(
      rows.map((row) => row.findings.map((f) => f.rule)),
      [["visual/new-baseline"], ["visual/new-baseline"]],
      "the second route must not be compared with the first route's baseline",
    );
  });
});

describe("pseudo-locale", () => {
  it("exposes a label that only fits in English", async () => {
    const plain = configFor({ routes: ["/i18n"], profiles: { chromium: [LAPTOP] } });
    assert.equal(await runLayout(plain, { log: silent }), 0);
    const pseudo = configFor({ routes: ["/i18n"], profiles: { chromium: [LAPTOP] }, pseudoLocale: "accented" });
    assert.equal(await runLayout(pseudo, { log: silent }), 1);
    assert.ok(rulesOf(readJson(pseudo, "layout-chromium-accented")).has("layout/clipped-text"));
  });
});

describe("qa-sweep all", () => {
  it("runs the configured checks into one HTML report", async () => {
    const config = configFor({
      routes: ["/seo"],
      checks: ["seo", "security", "layout"],
      reporters: ["html", "junit"],
      security: { expectHeadersLocally: true },
    });
    const code = await runAll(config, { log: silent });
    assert.equal(code, 1, "the fixture server sends no security headers");
    const results = JSON.parse(readFileSync(join(config.outDir, "results.json"), "utf8"));
    assert.deepEqual(
      results.sections.map((s) => s.command),
      ["seo", "security", "layout"],
    );
    const html = readFileSync(join(config.outDir, "index.html"), "utf8");
    assert.match(html, /<option>security<\/option>/);
    assert.ok(existsSync(join(config.outDir, "junit.xml")));
  });
});
