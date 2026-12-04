import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  assertServerReachable,
  createQaContext,
  createResilientBrowser,
  joinUrl,
  loadPlaywright,
  mapPool,
  progressLogger,
  routeSlug,
} from "../lib/browser.js";
import { runCheck } from "../lib/command.js";
import { failureMessage, layoutFindings, notAuditedFinding } from "../lib/findings.js";
import { preflightStyles } from "../lib/preflight.js";
import { resolveProfiles } from "../lib/profiles.js";
import { recordSection } from "../lib/report.js";
import { openScreen } from "../lib/screen.js";
import { measureLayout } from "../probes/layout-probe.js";
import { applyPseudoLocale } from "../probes/pseudo-locale.js";
import { attachSignals } from "../signals/index.js";

/**
 * Route × device-profile sweep for every configured engine.
 *
 * @param {Record<string, any>} config
 * @param {{ log?: (line: string) => void, run?: import("../lib/report.js").Run }} [io]
 * @returns {Promise<number>} exit code
 */
export function runLayout(config, io = {}) {
  return runCheck(config, io, async (run, log) => {
    await assertServerReachable(config.baseUrl, fetch, config);
    const { devices } = loadPlaywright();
    for (const engine of config.engines) {
      const { profiles, missing } = resolveProfiles(engine, devices, {
        chromium: config.profiles.chromium ?? undefined,
        webkit: config.profiles.webkit ?? undefined,
        orientation: config.orientation,
        profileSet: config.profileSet,
      });
      if (missing.length) log(`! ${engine}: unknown Playwright device(s) skipped: ${missing.join(", ")}`);
      const pseudo = config.pseudoLocale ? ` · pseudo-locale ${config.pseudoLocale}` : "";
      log(`→ layout · ${engine} · ${config.routes.length} route(s) × ${profiles.length} profile(s)${pseudo}`);

      const jobs = config.routes.flatMap((route) =>
        profiles.map((profile, index) => ({ route, profile, firstProfile: index === 0 })),
      );
      const browser = await createResilientBrowser(engine, { run, classicScrollbars: config.classicScrollbars });
      let rows;
      try {
        await preflightStyles(run, engine, browser, config);
        const onProgress = progressLogger(log, `layout · ${engine}`, jobs.length);
        rows = await mapPool(
          jobs,
          config.workers,
          async ({ route, profile, firstProfile }) => {
            const result = await sweepOne({ browser, engine, route, profile, firstProfile, config });
            return {
              heading: `${route} @ ${profile.name} (${profile.width}px, ${engine})`,
              route,
              ...(config.pseudoLocale ? { variant: config.pseudoLocale } : {}),
              profile: profile.name,
              engine,
              url: joinUrl(config.baseUrl, route),
              findings: rowFindings(result),
              screenshots: result.screenshots,
              ...(result.blockedOrigins.length ? { blockedOrigins: result.blockedOrigins } : {}),
              raw: result,
            };
          },
          { onProgress },
        );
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

/** A screen that is not the requested one has exactly one finding: run/not-audited. */
function rowFindings(result) {
  if (result.screen && !result.screen.audited) return [notAuditedFinding(result.screen)];
  return [...layoutFindings(result), ...result.signals];
}

async function sweepOne({ browser, engine, route, profile, firstProfile, config }) {
  const context = await createQaContext(await browser.get(), profile.contextOptions, config);
  const page = await context.newPage();
  const signals = await attachSignals(page, {
    config,
    engine,
    profile: profile.name,
    firstProfile,
    route,
    phase: "layout",
    baseUrl: config.baseUrl,
  });
  const result = {
    route,
    engine,
    profile: profile.name,
    width: profile.width,
    touch: profile.touch,
    screen: null,
    measurement: null,
    screenshots: [],
    signals: [],
    blockedOrigins: [],
    failure: null,
  };
  const probeOptions = {
    ignoreSelectors: config.ignoreSelectors,
    proseSelectors: config.proseSelectors,
    minTapTarget: config.minTapTarget,
    minInputFontPx: config.minInputFontPx,
  };
  try {
    result.screen = await openScreen(page, { route, config });
    if (!result.screen.audited) return result;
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
    result.signals = await signals.collect();
  } catch (error) {
    result.failure = failureMessage(error);
  } finally {
    result.blockedOrigins = [...(context.__qaSweepBlocked ?? [])];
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
