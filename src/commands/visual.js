import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  assertServerReachable,
  createQaContext,
  createResilientBrowser,
  gotoAndSettle,
  joinUrl,
  loadPlaywright,
  routeSlug,
} from "../lib/browser.js";
import { runCheck } from "../lib/command.js";
import { compareImages } from "../lib/image-diff.js";
import { VISUAL_PROFILES, viewportContextOptions } from "../lib/profiles.js";
import { recordSection } from "../lib/report.js";
import { finding } from "../lib/rules.js";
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
    await assertServerReachable(config.baseUrl);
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
      const browser = await createResilientBrowser(engine);
      const rows = [];
      try {
        for (const route of routes) {
          for (const profile of profiles) {
            const name = `${routeSlug(route)}-${engine}-${profile.name}-${process.platform}.png`;
            const findings = [];
            const screenshots = [];
            try {
              const actual = await capture({ browser, route, profile, devices, config });
              const baselinePath = join(baselineDir, name);
              if (update || !existsSync(baselinePath)) {
                writeFileSync(baselinePath, actual);
                if (!update) findings.push(finding("visual/new-baseline", `baseline created: ${baselinePath}`));
              } else {
                const result = compareImages(readFileSync(baselinePath), actual, {
                  threshold: config.visual.threshold,
                });
                if (!result.sameSize || result.ratio > config.visual.maxDiffPixelRatio) {
                  const actualPath = join(outDir, name.replace(/\.png$/, "-actual.png"));
                  writeFileSync(actualPath, actual);
                  screenshots.push(actualPath);
                  if (!result.sameSize)
                    findings.push(
                      finding(
                        "visual/size-changed",
                        `size changed to ${result.width}x${result.height} (baseline differs)`,
                      ),
                    );
                  else {
                    const diffPath = join(outDir, name.replace(/\.png$/, "-diff.png"));
                    writeFileSync(diffPath, result.diffPng);
                    screenshots.push(diffPath);
                    findings.push(
                      finding(
                        "visual/diff",
                        `${result.diffPixels} pixels differ (${(result.ratio * 100).toFixed(3)}% > ${(config.visual.maxDiffPixelRatio * 100).toFixed(3)}%)`,
                      ),
                    );
                  }
                }
              }
            } catch (error) {
              findings.push(finding("run/failed", String(error).split("\n")[0].slice(0, 200)));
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

async function capture({ browser, route, profile, devices, config }) {
  const context = await createQaContext(
    await browser.get(),
    { ...viewportContextOptions(profile, devices), reducedMotion: "reduce" },
    config,
  );
  try {
    const page = await context.newPage();
    await gotoAndSettle(page, joinUrl(config.baseUrl, route), config);
    // Wake lazy content first; a cold fullPage capture misses IntersectionObserver reveals.
    await scrollThrough(page, { maxSteps: config.maxScrollSteps });
    await page.evaluate(() => document.fonts?.ready);
    return await page.screenshot({
      fullPage: config.visual.fullPage,
      animations: "disabled",
      caret: "hide",
      mask: config.visual.mask.map((selector) => page.locator(selector)),
    });
  } finally {
    await context.close().catch(() => {});
  }
}
