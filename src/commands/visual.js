import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  assertServerReachable,
  createQaContext,
  createResilientBrowser,
  joinUrl,
  loadPlaywright,
  progressLogger,
} from "../lib/browser.js";
import { runCheck } from "../lib/command.js";
import { failedFinding, notAuditedFinding } from "../lib/findings.js";
import { compareImages } from "../lib/image-diff.js";
import { preflightStyles } from "../lib/preflight.js";
import { VISUAL_PROFILES, viewportContextOptions } from "../lib/profiles.js";
import { recordSection } from "../lib/report.js";
import { finding } from "../lib/rules.js";
import { openScreen } from "../lib/screen.js";
import { legacyRouteSlug, routeSlug } from "../lib/urls.js";
import { scrollThrough } from "./layout.js";

/**
 * Visual regression against committed baselines.
 *
 * Baselines are per engine AND operating system (`…-chromium-darwin.png`):
 * font rendering differs between macOS and Linux, so a baseline from a laptop
 * never matches a CI runner. Generate CI baselines on CI (or in the same
 * Docker image) with `--update`.
 *
 * @param {Record<string, any>} config
 * @param {{ log?: (line: string) => void, run?: import("../lib/report.js").Run, update?: boolean }} [io]
 */
export function runVisual(config, { update = false, ...io } = {}) {
  return runCheck(config, io, async (run, log) => {
    await assertServerReachable(config.baseUrl, fetch, config);
    const { devices } = loadPlaywright();
    const routes = config.visual.routes ?? config.routes;
    const profiles = config.profiles.visual ?? VISUAL_PROFILES;
    const baselineDir = resolve(config.visual.baselineDir);
    const outDir = join(config.outDir, "visual");
    mkdirSync(baselineDir, { recursive: true });
    mkdirSync(outDir, { recursive: true });

    for (const engine of config.engines) {
      log(
        `→ visual · ${engine} · ${routes.length} route(s) × ${profiles.length} profile(s)${update ? " · updating baselines" : ""}`,
      );
      const browser = await createResilientBrowser(engine, { run });
      const rows = [];
      try {
        await preflightStyles(run, engine, browser, config);
        const onProgress = progressLogger(log, `visual · ${engine}`, routes.length * profiles.length);
        for (const route of routes) {
          for (const profile of profiles) {
            const suffix = `-${engine}-${profile.name}-${process.platform}.png`;
            const name = `${routeSlug(route)}${suffix}`;
            const findings = [];
            const screenshots = [];
            try {
              const { screen, actual } = await capture({ browser, route, profile, devices, config });
              // Never compare with, or write, a baseline of a screen that is not the route.
              if (!screen.audited) findings.push(notAuditedFinding(screen));
              else {
                const baselinePath = update
                  ? join(baselineDir, name)
                  : resolveBaseline(baselineDir, route, routes, suffix, log);
                const compared = compareWithBaseline({ actual, baselinePath, name, outDir, update, config });
                findings.push(...compared.findings);
                screenshots.push(...compared.screenshots);
              }
            } catch (error) {
              findings.push(failedFinding(error));
            }
            rows.push({
              heading: `${route} @ ${profile.name} (${engine})`,
              route,
              profile: profile.name,
              engine,
              url: joinUrl(config.baseUrl, route),
              findings,
              screenshots,
            });
            onProgress(rows.length);
          }
        }
      } finally {
        await browser.close();
      }
      recordSection(
        run,
        { command: "visual", name: `visual-${engine}`, title: `Visual regression (${engine})`, rows },
        log,
      );
    }
  });
}

/**
 * The baseline file for `route`. Falls back to the 1.0 name (whose slug could
 * collide across routes) only when the new name does not exist yet and no other
 * route of this run maps to the same legacy name.
 */
export function resolveBaseline(baselineDir, route, routes, suffix, log = () => {}) {
  const current = join(baselineDir, `${routeSlug(route)}${suffix}`);
  if (existsSync(current)) return current;
  const legacyName = `${legacyRouteSlug(route)}${suffix}`;
  const legacy = join(baselineDir, legacyName);
  const shared = routes.some((other) => other !== route && legacyRouteSlug(other) === legacyRouteSlug(route));
  if (legacy === current || shared || !existsSync(legacy)) return current;
  log(`! visual: using legacy baseline name ${legacyName}; run with --update to rename it`);
  return legacy;
}

/**
 * Writes the baseline (new or --update) or compares against it, saving the
 * actual and diff images of a regression.
 *
 * @returns {{ findings: import("../lib/rules.js").Finding[], screenshots: string[] }}
 */
function compareWithBaseline({ actual, baselinePath, name, outDir, update, config }) {
  if (update || !existsSync(baselinePath)) {
    writeFileSync(baselinePath, actual);
    return {
      findings: update ? [] : [finding("visual/new-baseline", `baseline created: ${baselinePath}`)],
      screenshots: [],
    };
  }
  const result = compareImages(readFileSync(baselinePath), actual, { threshold: config.visual.threshold });
  if (result.sameSize && result.ratio <= config.visual.maxDiffPixelRatio) return { findings: [], screenshots: [] };
  const actualPath = join(outDir, name.replace(/\.png$/, "-actual.png"));
  writeFileSync(actualPath, actual);
  if (!result.sameSize)
    return {
      findings: [
        finding("visual/size-changed", `size changed to ${result.width}x${result.height} (baseline differs)`, {
          target: name,
        }),
      ],
      screenshots: [actualPath],
    };
  const diffPath = join(outDir, name.replace(/\.png$/, "-diff.png"));
  writeFileSync(diffPath, result.diffPng);
  const percent = (ratio) => (ratio * 100).toFixed(3);
  return {
    findings: [
      finding(
        "visual/diff",
        `${result.diffPixels} pixels differ (${percent(result.ratio)}% > ${percent(config.visual.maxDiffPixelRatio)}%)`,
        { target: name },
      ),
    ],
    screenshots: [actualPath, diffPath],
  };
}

async function capture({ browser, route, profile, devices, config }) {
  const context = await createQaContext(
    await browser.get(),
    { ...viewportContextOptions(profile, devices), reducedMotion: "reduce" },
    config,
  );
  try {
    const page = await context.newPage();
    const screen = await openScreen(page, { route, config });
    if (!screen.audited) return { screen, actual: null };
    // Wake lazy content first; a cold fullPage capture misses IntersectionObserver reveals.
    await scrollThrough(page, { maxSteps: config.maxScrollSteps });
    await page.evaluate(() => document.fonts?.ready);
    const actual = await page.screenshot({
      fullPage: config.visual.fullPage,
      animations: "disabled",
      caret: "hide",
      mask: config.visual.mask.map((selector) => page.locator(selector)),
    });
    return { screen, actual };
  } finally {
    await context.close().catch(() => {});
  }
}
