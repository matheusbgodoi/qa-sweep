import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { measureBlankBands } from "../lib/blank-bands.js";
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

/** Shortest uniform band that counts as blank, in CSS pixels. */
const BLANK_BAND_CSS_PX = 300;

/**
 * Visual regression against committed baselines.
 *
 * Baselines are per engine AND operating system (`…-chromium-darwin.png`):
 * font rendering differs between macOS and Linux, so a baseline from a laptop
 * never matches a CI runner. Generate CI baselines on CI (or in the same
 * Docker image) with `--update`.
 *
 * `visual.stepped` captures one viewport per scroll step instead of one
 * full-page image (`…-01.png`, `…-02.png`): scroll-driven scenes only render
 * while scrolled to. A full-page capture that is mostly blank where the page
 * has content is reported as visual/blank-capture instead of being approved
 * silently.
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
            const stem = `${routeSlug(route)}${suffix.slice(0, -".png".length)}`;
            const name = `${stem}.png`;
            const findings = [];
            const screenshots = [];
            try {
              const { screen, images, offsets, blankRatio, stepsNeeded } = await capture({
                browser,
                route,
                profile,
                devices,
                config,
              });
              // Never compare with, or write, a baseline of a screen that is not the route.
              if (!screen.audited) findings.push(notAuditedFinding(screen));
              else {
                const compared = config.visual.stepped
                  ? compareSteps({ steps: images, offsets, stem, baselineDir, outDir, update, config })
                  : compareWithBaseline({
                      actual: images[0],
                      baselinePath: update
                        ? join(baselineDir, name)
                        : resolveBaseline(baselineDir, route, routes, suffix, log),
                      name,
                      outDir,
                      update,
                      config,
                    });
                findings.push(
                  ...compared.findings,
                  ...blankCaptureFindings(blankRatio, stem, config),
                  ...truncatedStepsFindings(images.length, stepsNeeded, stem, config),
                );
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

/** What the differing pixels look like: edges moved by about 1 px, or changed content. */
const diffHint = (result) =>
  result.subPixelShift
    ? "only edges moved by about 1 px (a scroll-linked position or sub-pixel rendering), no content changed: raise visual.threshold or maxDiffPixelRatio slightly if it repeats"
    : "a looping demo or carousel? hide it with visual.mask";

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
function compareWithBaseline({ actual, baselinePath, name, outDir, update, config, where = "" }) {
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
        `${where}${result.diffPixels} pixels differ (${percent(result.ratio)}% > ${percent(config.visual.maxDiffPixelRatio)}%) — ${diffHint(result)}`,
        { target: name },
      ),
    ],
    screenshots: [actualPath, diffPath],
  };
}

/**
 * Stepped mode: one baseline per scroll step. A different number of steps
 * means the page height changed: one visual/size-changed, no step diffs.
 * `--update` also removes the steps the page no longer has.
 *
 * @returns {{ findings: import("../lib/rules.js").Finding[], screenshots: string[] }}
 */
function compareSteps({ steps, offsets = [], stem, baselineDir, outDir, update, config }) {
  const stepName = (index) => `${stem}-${String(index + 1).padStart(2, "0")}.png`;
  const existing = baselineSteps(baselineDir, stem);
  if (update || !existing.length) {
    for (const [index, image] of steps.entries()) writeFileSync(join(baselineDir, stepName(index)), image);
    for (const file of existing.slice(steps.length)) rmSync(join(baselineDir, file));
    return {
      findings: update
        ? []
        : [
            finding(
              "visual/new-baseline",
              `baseline created: ${steps.length} step(s) ${join(baselineDir, `${stem}-NN.png`)}`,
            ),
          ],
      screenshots: [],
    };
  }
  if (existing.length !== steps.length) {
    const screenshots = steps.map((image, index) => {
      const path = join(outDir, stepName(index).replace(/\.png$/, "-actual.png"));
      writeFileSync(path, image);
      return path;
    });
    return {
      findings: [
        finding(
          "visual/size-changed",
          `the page now takes ${steps.length} scroll step(s) (baseline ${existing.length}): its height changed`,
          { target: `${stem}-NN.png` },
        ),
      ],
      screenshots,
    };
  }
  const compared = steps.map((actual, index) =>
    compareWithBaseline({
      actual,
      baselinePath: join(baselineDir, stepName(index)),
      name: stepName(index),
      outDir,
      update: false,
      config,
      where: `step ${index + 1} of ${steps.length}${offsets[index] === undefined ? "" : ` (scrolled ${offsets[index]}px)`}: `,
    }),
  );
  return {
    findings: compared.flatMap((result) => result.findings),
    screenshots: compared.flatMap((result) => result.screenshots),
  };
}

/** Baseline step files of `stem`, in step order. */
function baselineSteps(baselineDir, stem) {
  return readdirSync(baselineDir)
    .filter((file) => file.startsWith(`${stem}-`) && /^-\d{2,}\.png$/.test(file.slice(stem.length)))
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}

/**
 * Share of a full-page capture that came out blank although the page has
 * content laid out there (D79): interior uniform bands (≥ 300 CSS px) that
 * hold text or media boxes. Bands with nothing in the DOM are real whitespace.
 *
 * @returns {Promise<number>} 0..1
 */
async function capturedBlankRatio(page, image, dpr) {
  const { bands, height } = measureBlankBands(image, { minBandPx: BLANK_BAND_CSS_PX * dpr });
  if (!bands.length) return 0;
  const holdsContent = await page.evaluate(
    bandsHoldingContent,
    bands.map((band) => ({ from: band.from / dpr, to: band.to / dpr })),
  );
  const blankRows = bands.reduce((sum, band, index) => sum + (holdsContent[index] ? band.to - band.from : 0), 0);
  return blankRows / height;
}

/**
 * Runs INSIDE the page (scrolled to the top, as captured). For each band of
 * document rows, whether a non-empty text node or a media element is laid out
 * in it (its vertical middle inside the band) — hidden by a scroll-driven scene or not.
 *
 * @param {Array<{ from: number, to: number }>} bands CSS px, document coordinates
 * @returns {boolean[]}
 */
export function bandsHoldingContent(bands) {
  const boxes = [];
  const add = (rect) => {
    if (rect.width && rect.height) boxes.push([rect.top + window.scrollY, rect.bottom + window.scrollY]);
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  while (walker.nextNode()) {
    if (!walker.currentNode.data.trim()) continue;
    range.selectNodeContents(walker.currentNode);
    for (const rect of range.getClientRects()) add(rect);
  }
  for (const el of document.body.querySelectorAll("img, svg, canvas, video, iframe")) add(el.getBoundingClientRect());
  // A box counts when its middle lies in the band: glyphs end above their line
  // box, so a real gap after a line starts a few px inside it (D79 on Linux).
  return bands.map(({ from, to }) =>
    boxes.some(([top, bottom]) => (top + bottom) / 2 >= from && (top + bottom) / 2 < to),
  );
}

/** visual/steps-truncated: stepped mode stopped at visual.maxSteps before the end of the page. */
function truncatedStepsFindings(compared, needed, stem, config) {
  if (!config.visual.stepped || !needed || compared >= needed) return [];
  return [
    finding(
      "visual/steps-truncated",
      `compared ${compared} of ${needed} scroll steps: the rest of the page was NOT audited — raise visual.maxSteps`,
      { target: stem },
    ),
  ];
}

/** visual/blank-capture above `visual.blankBandRatio`. */
function blankCaptureFindings(blankRatio, stem, config) {
  if (blankRatio <= config.visual.blankBandRatio) return [];
  return [
    finding(
      "visual/blank-capture",
      `${Math.round(blankRatio * 100)}% of the page captured blank — scroll-driven scenes render blank in a full-page capture; use visual.stepped (and visual.mask for looping demos)`,
      { target: stem },
    ),
  ];
}

const SETTLE_INTERVAL_MS = 150;
const SETTLE_TRIES = 6;

/**
 * Shoots until two consecutive captures are identical (at most SETTLE_TRIES),
 * like Playwright's toHaveScreenshot: a scroll step can catch a reveal or a
 * timer-driven change halfway, and that half-way frame differs on every run.
 *
 * @param {() => Promise<Buffer>} shoot
 * @param {() => Promise<unknown>} wait
 * @returns {Promise<Buffer>} the settled capture, or the last one when the region never settles
 */
export async function captureSettled(shoot, wait) {
  let previous = await shoot();
  for (let i = 1; i < SETTLE_TRIES; i++) {
    await wait();
    const next = await shoot();
    if (next.equals(previous)) return next;
    previous = next;
  }
  return previous;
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
    if (!screen.audited) return { screen, images: [], blankRatio: 0 };
    // Wake lazy content first; a cold fullPage capture misses IntersectionObserver reveals.
    await scrollThrough(page, { maxSteps: config.maxScrollSteps });
    await page.evaluate(() => document.fonts?.ready);
    const shoot = (fullPage) =>
      page.screenshot({
        fullPage,
        animations: "disabled",
        caret: "hide",
        mask: config.visual.mask.map((selector) => page.locator(selector)),
      });
    if (!config.visual.stepped) {
      // Settled like a stepped capture: two consecutive identical shots, so a late repaint is not a diff.
      const image = await captureSettled(
        () => shoot(config.visual.fullPage),
        () => page.waitForTimeout(SETTLE_INTERVAL_MS),
      );
      const blankRatio = config.visual.fullPage ? await capturedBlankRatio(page, image, profile.dpr) : 0;
      return { screen, images: [image], blankRatio };
    }
    const images = [];
    const offsets = [];
    // The same step size as scrollThrough: one viewport height.
    const scrollHeight = await page.evaluate(() => document.documentElement.scrollHeight);
    const stepsNeeded = Math.max(1, Math.ceil(scrollHeight / (page.viewportSize()?.height ?? 800)));
    await scrollThrough(page, {
      maxSteps: config.visual.maxSteps,
      afterStep: async () => {
        offsets.push(Math.round(await page.evaluate(() => window.scrollY)));
        images.push(
          await captureSettled(
            () => shoot(false),
            () => page.waitForTimeout(SETTLE_INTERVAL_MS),
          ),
        );
      },
    });
    // Each step shows what a reader sees at that scroll position: nothing to second-guess.
    return { screen, images, offsets, blankRatio: 0, stepsNeeded };
  } finally {
    await context.close().catch(() => {});
  }
}
