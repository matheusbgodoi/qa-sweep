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
  mapPool,
  routeSlug,
} from "../lib/browser.js";
import { runCheck } from "../lib/command.js";
import { layoutFindings } from "../lib/findings.js";
import { resolveProfiles } from "../lib/profiles.js";
import { recordSection } from "../lib/report.js";
import { measureLayout } from "../probes/layout-probe.js";
import { applyPseudoLocale } from "../probes/pseudo-locale.js";

/**
 * Route × device-profile sweep for every configured engine.
 *
 * @param {Record<string, any>} config
 * @param {{ log?: (line: string) => void, run?: import("../lib/report.js").Run }} [io]
 * @returns {Promise<number>} exit code
 */
export function runLayout(config, io = {}) {
  return runCheck(config, io, async (run, log) => {
    await assertServerReachable(config.baseUrl);
    const { devices } = loadPlaywright();
    for (const engine of config.engines) {
      const { profiles, missing } = resolveProfiles(engine, devices, {
        chromium: config.profiles.chromium ?? undefined,
        webkit: config.profiles.webkit ?? undefined,
        orientation: config.orientation,
      });
      if (missing.length) log(`! ${engine}: unknown Playwright device(s) skipped: ${missing.join(", ")}`);
      const pseudo = config.pseudoLocale ? ` · pseudo-locale ${config.pseudoLocale}` : "";
      log(`→ layout · ${engine} · ${config.routes.length} route(s) × ${profiles.length} profile(s)${pseudo}`);

      const jobs = config.routes.flatMap((route) => profiles.map((profile) => ({ route, profile })));
      const browser = await createResilientBrowser(engine);
      let rows;
      try {
        rows = await mapPool(jobs, config.workers, async ({ route, profile }) => {
          const result = await sweepOne({ browser, engine, route, profile, config });
          return {
            heading: `${route} @ ${profile.name} (${profile.width}px, ${engine})`,
            route,
            profile: profile.name,
            engine,
            url: joinUrl(config.baseUrl, route),
            findings: layoutFindings(result),
            screenshots: result.screenshots,
            raw: result,
          };
        });
      } finally {
        await browser.close();
      }
      const suffix = config.pseudoLocale ? `-${config.pseudoLocale}` : "";
      recordSection(
        run,
        {
          command: "layout",
          name: `layout-${engine}${suffix}`,
          title: `Layout (${engine}${config.pseudoLocale ? `, pseudo-locale ${config.pseudoLocale}` : ""})`,
          rows,
        },
        log,
      );
    }
  });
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
    screenshots: [],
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
    if (config.pseudoLocale) await page.evaluate(applyPseudoLocale, config.pseudoLocale);

    const shotDir = join(config.outDir, "screenshots", routeSlug(route));
    if (config.screenshots) mkdirSync(shotDir, { recursive: true });
    const prefix = `${engine}-${profile.name.replace(/\s+/g, "-")}${config.pseudoLocale ? `-${config.pseudoLocale}` : ""}`;
    result.screenshots = await scrollThrough(page, {
      maxSteps: config.maxScrollSteps,
      screenshots: config.screenshots ? config.screenshotsPerRoute : 0,
      pathFor: (step) => join(shotDir, `${prefix}-${String(step).padStart(2, "0")}.png`),
      // Lazy sections mount while scrolling; rewrite their text too.
      afterStep: config.pseudoLocale ? () => page.evaluate(applyPseudoLocale, config.pseudoLocale) : undefined,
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
 * sections actually mount. Never `fullPage: true` on a cold page: it does not
 * fire the observers and captures a page with a blank middle.
 *
 * @returns {Promise<string[]>} screenshot paths
 */
export async function scrollThrough(page, { maxSteps, screenshots = 0, pathFor, afterStep }) {
  const viewportHeight = page.viewportSize()?.height ?? 800;
  const total = await page.evaluate(() => document.documentElement.scrollHeight);
  const steps = Math.min(maxSteps, Math.max(1, Math.ceil(total / viewportHeight)));
  const shots = [];
  for (let i = 0; i < steps; i++) {
    await page.evaluate((y) => window.scrollTo(0, y), i * viewportHeight);
    await page.waitForTimeout(260);
    if (afterStep) await afterStep();
    if (i < screenshots) {
      const path = pathFor(i + 1);
      await page.screenshot({ path });
      shots.push(path);
    }
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(200);
  return shots;
}
