/**
 * content-visual workstream: block-level content-diff, bounded scrolling,
 * per-profile rows, SVG skipping, the raw-value probe, the worst-case
 * pseudo-locale and blank-capture-proof visual regression.
 * Fixtures: test/fixtures/pages/content-visual/*.
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { runContentDiff } from "../../src/commands/content-diff.js";
import { runLayout } from "../../src/commands/layout.js";
import { runStates } from "../../src/commands/states.js";
import { bandsHoldingContent, runVisual } from "../../src/commands/visual.js";
import { createQaContext, createResilientBrowser } from "../../src/lib/browser.js";
import { mergeConfig } from "../../src/lib/config.js";
import { applyPseudoLocale, applyTextVariant } from "../../src/probes/pseudo-locale.js";
import { snapshotVisibleTree, textBlocks } from "../../src/probes/visible-text.js";
import { startFixtureServer } from "../fixtures/server.js";

const PHONE = { name: "iphone-se", width: 375, height: 667, dpr: 2, touch: true };
const LAPTOP = { name: "laptop", width: 1366, height: 768, dpr: 1, touch: false };
const V1_ROUTES = [
  "/",
  "/clean",
  "/broken",
  "/dialog",
  "/good-dialog",
  "/covered",
  "/csp",
  "/secure",
  "/a11y-bad",
  "/a11y-good",
  "/seo",
  "/links",
  "/heavy",
  "/i18n",
];
const silent = () => {};

let server;
let browser;
before(async () => {
  server = await startFixtureServer();
  browser = await createResilientBrowser("chromium");
});
after(async () => {
  await browser.close();
  await server.close();
});

const tmp = () => mkdtempSync(join(tmpdir(), "qa-sweep-cv-"));
const configFor = (overrides) =>
  mergeConfig({
    baseUrl: server.baseUrl,
    outDir: tmp(),
    screenshots: false,
    networkIdleTimeoutMs: 500,
    settleMs: 100,
    engines: ["chromium"],
    profiles: { chromium: [PHONE, LAPTOP], states: [PHONE], visual: [LAPTOP] },
    checks: ["layout", "states"],
    ...overrides,
  });
const readJson = (config, name) => JSON.parse(readFileSync(join(config.outDir, `${name}.json`), "utf8"));
const rulesOf = (row) => row.findings.map((f) => f.rule);
const findingsOf = (rows, rule) => rows.flatMap((row) => row.findings.filter((f) => f.rule === rule));
const cv = (path = "") => `${server.baseUrl}/content-visual${path}`;

async function withPage(path, body, config = configFor({})) {
  const context = await createQaContext(await browser.get(), { viewport: { width: 1024, height: 768 } }, config);
  try {
    const page = await context.newPage();
    await page.goto(cv(path));
    return await body(page);
  } finally {
    await context.close();
  }
}

describe("content-diff", () => {
  it("is clean when only the text-node segmentation differs (static vs React, D25)", async () => {
    const config = configFor({ routes: ["/segmented"] });
    const code = await runContentDiff(config, { baselineUrl: cv("/static"), candidateUrl: cv("/react"), log: silent });
    const [row] = readJson(config, "content-diff");
    assert.deepEqual(row.findings, []);
    assert.equal(code, 0);
  });

  it("is clean for every v1.0 fixture compared with itself", async () => {
    const config = configFor({ routes: V1_ROUTES });
    const code = await runContentDiff(config, {
      baselineUrl: server.baseUrl,
      candidateUrl: server.baseUrl,
      log: silent,
    });
    const rows = readJson(config, "content-diff");
    assert.deepEqual(
      rows.filter((row) => row.findings.length).map((row) => [row.route, rulesOf(row)]),
      [],
    );
    assert.equal(code, 0);
  });

  it("gives one row per contentDiff profile and catches copy lost only on mobile (G26)", async () => {
    const config = configFor({ routes: ["/segmented"], contentDiff: { profiles: [PHONE, LAPTOP] } });
    assert.equal(
      await runContentDiff(config, { baselineUrl: cv("/static"), candidateUrl: cv("/react"), log: silent }),
      1,
    );
    const [phone, laptop] = readJson(config, "content-diff");
    assert.deepEqual([phone.profile, laptop.profile], ["iphone-se", "laptop"]);
    assert.notEqual(phone.heading, laptop.heading);
    assert.deepEqual(
      phone.findings.map((f) => [f.rule, f.target]),
      [["content/removed", "Tap to call us"]],
    );
    assert.deepEqual(laptop.findings, []);

    const reverse = configFor({ routes: ["/segmented"], contentDiff: { profiles: [PHONE] } });
    await runContentDiff(reverse, { baselineUrl: cv("/react"), candidateUrl: cv("/static"), log: silent });
    assert.deepEqual(
      readJson(reverse, "content-diff")[0].findings.map((f) => [f.rule, f.target]),
      [["content/added", "Tap to call us"]],
    );
  });

  it("terminates on an infinite feed and says it compared only the first viewports (D26)", {
    timeout: 60_000,
  }, async () => {
    const config = configFor({ routes: ["/infinite"] });
    const started = Date.now();
    await runContentDiff(config, { baselineUrl: cv(), candidateUrl: cv(), log: silent });
    assert.ok(Date.now() - started < 30_000, `took ${Date.now() - started} ms`);
    const [capped] = findingsOf(readJson(config, "content-diff"), "content/scroll-capped");
    assert.equal(capped.severity, "info");
    assert.match(capped.message, /first 10 viewports/);
  });

  it("scrolls an inner #root scroller so its lazy content mounts (D26)", async () => {
    const config = configFor({ routes: ["/root-scroller"] });
    const code = await runContentDiff(config, {
      baselineUrl: cv("/static"),
      candidateUrl: cv("/react"),
      log: silent,
    });
    assert.deepEqual(readJson(config, "content-diff")[0].findings, []);
    assert.equal(code, 0);
  });
});

describe("SVG is not text (D45)", () => {
  it("pseudo-locale leaves inline SVG <style> alone, so the icon keeps its colour", async () => {
    const fill = await withPage("/svg-style", async (page) => {
      await page.evaluate(applyPseudoLocale, "accented");
      return page.evaluate(() => ({
        fill: getComputedStyle(document.querySelector("#icon rect")).fill,
        heading: document.querySelector("h1").textContent,
      }));
    });
    assert.equal(fill.fill, "rgb(255, 0, 0)");
    assert.match(fill.heading, /^\[Ĥéļļö ·+\]$/);
  });

  it("content extraction ignores SVG CSS, <title> and <text>", async () => {
    const blocks = await withPage("/svg-style", async (page) => textBlocks(await page.evaluate(snapshotVisibleTree)));
    assert.deepEqual(blocks, ["Hello"]);
  });
});

describe("raw-value probe (G97)", () => {
  it("flags raw values once per route in layout and leaves look-alikes alone", async () => {
    const config = configFor({ routes: ["/content-visual/raw-values"] });
    await runLayout(config, { log: silent });
    const [phone, laptop] = readJson(config, "layout-chromium");
    assert.deepEqual(
      phone.findings.filter((f) => f.rule === "content/raw-value").map((f) => [f.severity, f.target]),
      [
        ["warning", "undefined span.name"],
        ["warning", "NaN span.balance"],
        ["warning", "mojibake p.city"],
        ["warning", "replacement-char p.initial"],
        ["warning", "i18n-key button.cta"],
      ],
    );
    assert.ok(!rulesOf(laptop).includes("content/raw-value"), "the second profile does not repeat the scan");
  });

  it("scans states rows after the steps ran", async () => {
    const config = configFor({
      routes: ["/content-visual/load-details"],
      states: [{ name: "details", route: "/content-visual/load-details", steps: [{ click: { css: "#load" } }] }],
    });
    await runLayout(config, { log: silent });
    assert.deepEqual(findingsOf(readJson(config, "layout-chromium"), "content/raw-value"), []);
    await runStates(config, { log: silent });
    assert.deepEqual(
      findingsOf(readJson(config, "states-chromium"), "content/raw-value").map((f) => f.target),
      ["NaN p.total", "object-object p.owner"],
    );
  });

  it("is silent on every v1.0 fixture", async () => {
    const config = configFor({ routes: V1_ROUTES, profiles: { chromium: [LAPTOP] } });
    await runLayout(config, { log: silent });
    assert.deepEqual(findingsOf(readJson(config, "layout-chromium"), "content/raw-value"), []);
  });
});

describe("worst-case pseudo-locale (G95)", () => {
  it("swaps emails, numbers and names for worst-case values and leaves code alone", async () => {
    const texts = await withPage("/worst-target", async (page) => {
      await applyTextVariant(page, "worst");
      return page.evaluate(() => ({
        emails: [...document.querySelectorAll(".email")].map((e) => e.textContent),
        names: [...document.querySelectorAll(".user-name")].map((e) => e.textContent),
        counts: [...document.querySelectorAll(".count")].map((e) => e.textContent),
        heading: document.querySelector("h1").textContent,
        code: document.querySelector("code").textContent,
      }));
    });
    for (const email of texts.emails)
      assert.match(email, /^[^\s-]+@[\w.]+\.example\.(com|org)$|^[^\s-]+@example\.(com|org)$/);
    assert.ok(
      texts.emails.some((email) => email.length > 40),
      texts.emails.join(", "),
    );
    assert.equal(new Set(texts.names).size, 3, "names rotate across rows");
    assert.ok(
      texts.counts.every((count) => /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(count)),
      texts.counts.join(", "),
    );
    assert.equal(texts.code, "support@example.com");
    assert.equal(texts.heading, "Team", "plain copy that is no data stays");
  });

  it("makes the existing layout rules fire where the plain run is clean", async () => {
    const plain = configFor({ routes: ["/content-visual/worst-target"], profiles: { chromium: [PHONE] } });
    assert.equal(await runLayout(plain, { log: silent }), 0);
    const worst = configFor({
      routes: ["/content-visual/worst-target"],
      profiles: { chromium: [PHONE] },
      pseudoLocale: "worst",
    });
    assert.equal(await runLayout(worst, { log: silent }), 1);
    const [row] = readJson(worst, "layout-chromium-worst");
    assert.equal(row.variant, "worst");
    assert.ok(
      rulesOf(row).some((rule) => rule.startsWith("layout/")),
      rulesOf(row).join(", "),
    );
  });
});

describe("visual", () => {
  const scenes = (version, visual) =>
    configFor({ baseUrl: cv(`/${version}`), routes: ["/scenes"], visual: { maxDiffPixelRatio: 0.001, ...visual } });

  it("warns that a full-page capture of scroll-driven scenes is mostly blank (D79)", async () => {
    const config = scenes("v1", { baselineDir: tmp() });
    await runVisual(config, { log: silent });
    const [blank] = findingsOf(readJson(config, "visual-chromium"), "visual/blank-capture");
    assert.equal(blank.severity, "warning");
    assert.match(blank.message, /\d+% of the page captured blank .*visual\.stepped/);
  });

  it("a blank band that only grazes the edge of a text line is whitespace, not missing content", async () => {
    const context = await createQaContext(
      await browser.get(),
      { viewport: { width: 1024, height: 768 } },
      configFor({}),
    );
    const holds = await (async () => {
      const page = await context.newPage();
      await page.goto(`${server.baseUrl}/covered`);
      const line = await page.evaluate(() => {
        const range = document.createRange();
        range.selectNodeContents(document.querySelector(".spacer").firstChild);
        const rect = range.getClientRects()[0];
        return { top: rect.top + window.scrollY, bottom: rect.bottom + window.scrollY };
      });
      // Glyphs end above the line box: the uniform band starts a few px inside it.
      return page.evaluate(bandsHoldingContent, [
        { from: line.bottom - 5, to: 1100 },
        { from: line.top - 2, to: 1100 },
      ]);
    })().finally(() => context.close());
    assert.deepEqual(holds, [false, true]);
  });

  it("blank-capture is silent on every v1.0 fixture", async () => {
    const config = configFor({ routes: V1_ROUTES, visual: { baselineDir: tmp() } });
    await runVisual(config, { log: silent });
    assert.deepEqual(findingsOf(readJson(config, "visual-chromium"), "visual/blank-capture"), []);
  });

  it("stepped mode captures one baseline per scroll step, matches it, and flags a changed step count", async () => {
    const baselineDir = tmp();
    const first = scenes("v1", { baselineDir, stepped: true });
    assert.equal(await runVisual(first, { log: silent }), 0);
    const [row] = readJson(first, "visual-chromium");
    assert.deepEqual(rulesOf(row), ["visual/new-baseline"]);
    const steps = readdirSync(baselineDir).filter((f) => /^scenes-chromium-laptop-\w+-\d{2}\.png$/.test(f));
    assert.ok(steps.length >= 5, steps.join(", "));

    const again = scenes("v1", { baselineDir, stepped: true });
    assert.equal(await runVisual(again, { log: silent }), 0);
    assert.deepEqual(readJson(again, "visual-chromium")[0].findings, []);

    const longer = scenes("v2", { baselineDir, stepped: true });
    assert.equal(await runVisual(longer, { log: silent }), 1);
    assert.deepEqual(rulesOf(readJson(longer, "visual-chromium")[0]), ["visual/size-changed"]);

    const updated = scenes("v2", { baselineDir, stepped: true });
    assert.equal(await runVisual(updated, { log: silent, update: true }), 0);
    const shorter = scenes("v1", { baselineDir, stepped: true });
    assert.equal(await runVisual(shorter, { log: silent }), 1, "stale steps were removed on --update");
    assert.deepEqual(rulesOf(readJson(shorter, "visual-chromium")[0]), ["visual/size-changed"]);
  });

  it("stepped mode says how many steps it did not compare when the page is longer than visual.maxSteps", async () => {
    const config = scenes("v1", { baselineDir: tmp(), stepped: true, maxSteps: 2 });
    assert.equal(await runVisual(config, { log: silent }), 1);
    const [truncated] = findingsOf(readJson(config, "visual-chromium"), "visual/steps-truncated");
    assert.equal(truncated?.severity, "warning");
    assert.match(truncated.message, /^compared 2 of \d+ scroll steps: the rest of the page was NOT audited/);
  });

  it("stepped mode compares more than maxScrollSteps (10) steps by default", async () => {
    const config = scenes("v1", { baselineDir: tmp(), stepped: true });
    const withFewScrollSteps = { ...config, maxScrollSteps: 2 };
    await runVisual(withFewScrollSteps, { log: silent });
    assert.deepEqual(findingsOf(readJson(config, "visual-chromium"), "visual/steps-truncated"), []);
  });

  it("a scroll-linked heading stays clean across two runs of an unchanged page (full page and stepped)", async () => {
    for (const stepped of [false, true]) {
      const baselineDir = tmp();
      const run = () => configFor({ routes: ["/content-visual/scroll-linked"], visual: { baselineDir, stepped } });
      await runVisual(run(), { log: silent });
      const again = run();
      const code = await runVisual(again, { log: silent });
      assert.deepEqual(readJson(again, "visual-chromium")[0].findings, [], `stepped=${stepped}`);
      assert.equal(code, 0, `stepped=${stepped}`);
    }
  });

  it("stepped mode names the step and its scroll offset in a diff", async () => {
    const baselineDir = tmp();
    const stepped = (baseUrl) =>
      configFor({ baseUrl, routes: ["/clean"], visual: { baselineDir, stepped: true, maxDiffPixelRatio: 0.001 } });
    await runVisual(stepped(server.baseUrl), { log: silent });
    const red = stepped(`${server.baseUrl}/red`);
    assert.equal(await runVisual(red, { log: silent }), 1);
    const [diff] = findingsOf(readJson(red, "visual-chromium"), "visual/diff");
    assert.match(diff.message, /^step 1 of \d+ \(scrolled 0px\): \d+ pixels differ .*visual\.mask/);
  });

  it("full-page mode reports visual/size-changed when the page height changes", async () => {
    const baselineDir = tmp();
    await runVisual(scenes("v1", { baselineDir }), { log: silent });
    const longer = scenes("v2", { baselineDir });
    assert.equal(await runVisual(longer, { log: silent }), 1);
    const [row] = readJson(longer, "visual-chromium");
    assert.ok(rulesOf(row).includes("visual/size-changed"), rulesOf(row).join(", "));
    assert.ok(row.screenshots.some((p) => p.endsWith("-actual.png") && existsSync(p)));
  });

  it("clock and seedRandom make Date and Math.random pages reproducible (G19)", async () => {
    const run = async (baselineDir, extra) => {
      const config = configFor({ baseUrl: cv(), routes: ["/clock-random"], visual: { baselineDir }, ...extra });
      const code = await runVisual(config, { log: silent });
      return { code, rules: rulesOf(readJson(config, "visual-chromium")[0]) };
    };
    const frozen = { clock: "2026-01-15T12:00:00-03:00", seedRandom: 42 };
    const stable = tmp();
    await run(stable, frozen);
    assert.deepEqual(await run(stable, frozen), { code: 0, rules: [] });

    const drifting = tmp();
    await run(drifting, {});
    assert.deepEqual(await run(drifting, {}), { code: 1, rules: ["visual/diff"] }, "control: without them it drifts");
  });
});
