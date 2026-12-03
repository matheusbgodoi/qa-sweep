import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  assertServerReachable,
  collectPageErrors,
  createQaContext,
  createResilientBrowser,
  gotoAndSettle,
  joinUrl,
  loadPlaywright,
  routeSlug,
} from "../lib/browser.js";
import { layoutFindings } from "../lib/findings.js";
import { resolveProfiles } from "../lib/profiles.js";
import { writeReport } from "../lib/report.js";
import { measureLayout } from "../probes/layout-probe.js";

/**
 * Route × device-profile sweep for every configured engine.
 *
 * @param {ReturnType<typeof import("../lib/config.js").mergeConfig>} config
 * @param {{ log?: (line: string) => void }} [io]
 * @returns {Promise<number>} exit code: 0 clean, 1 findings
 */
export async function runLayout(config, { log = console.log } = {}) {
  await assertServerReachable(config.baseUrl);
  const { devices } = loadPlaywright();
  let failing = 0;
  for (const engine of config.engines) {
    const { profiles, missing } = resolveProfiles(engine, devices, {
      chromium: config.profiles.chromium ?? undefined,
      webkit: config.profiles.webkit ?? undefined,
    });
    if (missing.length) log(`! ${engine}: unknown Playwright device(s) skipped: ${missing.join(", ")}`);
    log(`→ layout · ${engine} · ${config.routes.length} route(s) × ${profiles.length} profile(s)`);

    const browser = await createResilientBrowser(engine);
    const rows = [];
    try {
      for (const route of config.routes) {
        for (const profile of profiles) {
          const result = await sweepOne({ browser, engine, route, profile, config });
          rows.push({
            heading: `${route} @ ${profile.name} (${profile.width}px, ${engine})`,
            findings: layoutFindings(result),
            raw: result,
          });
        }
      }
    } finally {
      await browser.close();
    }
    const report = writeReport({
      outDir: config.outDir,
      name: `layout-${engine}`,
      title: `Layout sweep (${engine})`,
      rows,
      log,
    });
    failing += report.failing;
  }
  return failing === 0 ? 0 : 1;
}

async function sweepOne({ browser, engine, route, profile, config }) {
  const context = await createQaContext(await browser.get(), profile.contextOptions, config);
  const page = await context.newPage();
  const errors = collectPageErrors(page);
  const result = {
    route,
    engine,
    profile: profile.name,
    width: profile.width,
    touch: profile.touch,
    finalPath: null,
    measurement: null,
    errors,
    failure: null,
  };
  const probeOptions = {
    ignoreSelectors: config.ignoreSelectors,
    proseSelectors: config.proseSelectors,
    minTapTarget: config.minTapTarget,
    minInputFontPx: config.minInputFontPx,
  };
  try {
    await gotoAndSettle(page, joinUrl(config.baseUrl, route), config);
    const finalUrl = new URL(page.url());
    result.finalPath = finalUrl.pathname + finalUrl.search;

    const shotDir = join(config.outDir, "screenshots", routeSlug(route));
    if (config.screenshots) mkdirSync(shotDir, { recursive: true });
    await scrollThrough(page, {
      maxSteps: config.maxScrollSteps,
      screenshots: config.screenshots ? config.screenshotsPerRoute : 0,
      pathFor: (step) =>
        join(shotDir, `${engine}-${profile.name.replace(/\s+/g, "-")}-${String(step).padStart(2, "0")}.png`),
    });
    result.measurement = await page.evaluate(measureLayout, probeOptions);

    // "Covered by the fixed bar" only means unreachable when the page is
    // already scrolled to the end: every control passes under a tab bar at
    // some point while scrolling, which is how tab bars work.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(350);
    const atEnd = await page.evaluate(measureLayout, probeOptions);
    result.measurement.coveredByBar = atEnd.atBottom ? atEnd.coveredByBar : [];
    result.measurement.bottomBar = atEnd.bottomBar;
  } catch (error) {
    result.failure = String(error).split("\n")[0].slice(0, 200);
  } finally {
    await context.close().catch(() => {});
  }
  return result;
}

/**
 * Scrolls in viewport-sized steps so IntersectionObserver reveals and lazy
 * sections actually mount. Never `fullPage: true`: it does not fire the
 * observers and captures a page with a blank middle.
 */
export async function scrollThrough(page, { maxSteps, screenshots, pathFor }) {
  const viewportHeight = page.viewportSize()?.height ?? 800;
  const total = await page.evaluate(() => document.documentElement.scrollHeight);
  const steps = Math.min(maxSteps, Math.max(1, Math.ceil(total / viewportHeight)));
  for (let i = 0; i < steps; i++) {
    await page.evaluate((y) => window.scrollTo(0, y), i * viewportHeight);
    await page.waitForTimeout(260);
    if (i < screenshots) await page.screenshot({ path: pathFor(i + 1) });
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(200);
}
