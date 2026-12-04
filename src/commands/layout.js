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
import { notExpandedFindings } from "../lib/findings/layout.js";
import { failureMessage, layoutFindings, notAuditedFinding } from "../lib/findings.js";
import { preflightStyles } from "../lib/preflight.js";
import { resolveProfiles } from "../lib/profiles.js";
import { recordSection } from "../lib/report.js";
import { openScreen } from "../lib/screen.js";
import { screenshotExtension, screenshotOptions } from "../lib/screenshots.js";
import { widthRangeFindings, widthSweepProfiles } from "../lib/width-sweep.js";
import { expandCollapsibles } from "../probes/expand.js";
import { measureFixedLayers } from "../probes/fixed-layers.js";
import { measureHitTest } from "../probes/hit-test.js";
import { installLayoutHelpers, RUNNING_TEXT_RATIO } from "../probes/layout-helpers.js";
import { CONTROL_SELECTOR, measureLayout, scrollToAndSettle } from "../probes/layout-probe.js";
import { applyTextVariant } from "../probes/pseudo-locale.js";
import { LABEL_MAX, measureTextLines, VALUE_PATTERN } from "../probes/text-lines.js";
import { attachSignals } from "../signals/index.js";

/** After a scroll, the page must be still this long (no animation, transition or scroll movement). */
const SETTLE = { quietMs: 150, capMs: 1500 };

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
      const rows = [];
      try {
        await preflightStyles(run, engine, browser, config);
        const onProgress = progressLogger(log, `layout · ${engine}`, jobs.length);
        const results = await mapPool(
          jobs,
          config.workers,
          (job) => sweepOne({ browser, engine, config, ...job, screenshots: config.screenshots }),
          { onProgress },
        );
        rows.push(...results.flatMap((result, i) => profileRows(result, jobs[i].profile, config)));
        if (config.layout.widthSweep) rows.push(...(await widthSweepRows({ browser, engine, config, devices, log })));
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

/** The profile's row, plus its `[expanded]` row when `layout.expand` opened (or failed to open) anything. */
function profileRows(result, profile, config) {
  const base = {
    route: result.route,
    profile: profile.name,
    engine: result.engine,
    url: joinUrl(config.baseUrl, result.route),
  };
  const where = `@ ${profile.name} (${profile.width}px, ${result.engine})`;
  const rows = [
    {
      heading: `${result.route} ${where}`,
      ...base,
      ...(config.pseudoLocale ? { variant: config.pseudoLocale } : {}),
      findings: rowFindings(result, config),
      screenshots: result.screenshots,
      ...(result.blockedOrigins.length ? { blockedOrigins: result.blockedOrigins } : {}),
      raw: result,
    },
  ];
  if (result.expanded)
    rows.push({
      heading: `${result.route} [expanded] ${where}`,
      ...base,
      variant: config.pseudoLocale ? `${config.pseudoLocale}-expanded` : "expanded",
      findings: [
        ...notExpandedFindings(result.expanded),
        ...layoutFindings(
          { ...result, measurements: result.expanded.measurements, failure: result.expanded.failure },
          { fixedLayerMaxRatio: config.layout.fixedLayerMaxRatio },
        ),
      ],
      screenshots: [],
      raw: result.expanded,
    });
  return rows;
}

/** A screen that is not the requested one has exactly one finding: run/not-audited. */
function rowFindings(result, config) {
  if (result.screen && !result.screen.audited) return [notAuditedFinding(result.screen)];
  return [...layoutFindings(result, { fixedLayerMaxRatio: config.layout.fixedLayerMaxRatio }), ...result.signals];
}

/** One `[width sweep]` row per route: findings folded into the width ranges where they appear. */
async function widthSweepRows({ browser, engine, config, devices, log }) {
  const sweep = config.layout.widthSweep;
  const profiles = widthSweepProfiles(engine, devices, sweep);
  log(`→ layout · ${engine} · width sweep ${sweep.from}–${sweep.to}px step ${sweep.step} (${profiles.length} widths)`);
  const jobs = config.routes.flatMap((route) => profiles.map((profile) => ({ route, profile, firstProfile: false })));
  const onProgress = progressLogger(log, `layout · ${engine} · widths`, jobs.length);
  const results = await mapPool(
    jobs,
    config.workers,
    (job) => sweepOne({ browser, engine, config, ...job, screenshots: false, expand: false }),
    { onProgress },
  );
  return config.routes.map((route) => {
    const entries = results
      .map((result, i) => ({ width: jobs[i].profile.width, result }))
      .filter(({ result }) => result.route === route)
      .map(({ width, result }) => ({ width, findings: rowFindings(result, config) }));
    return {
      heading: `${route} [width sweep] @ ${sweep.from}–${sweep.to}px step ${sweep.step} (${engine})`,
      route,
      variant: "width-sweep",
      profile: `widths ${sweep.from}-${sweep.to}:${sweep.step}`,
      engine,
      url: joinUrl(config.baseUrl, route),
      findings: widthRangeFindings(entries),
      screenshots: [],
    };
  });
}

async function sweepOne({ browser, engine, route, profile, firstProfile, config, screenshots, expand = true }) {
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
    measurements: null,
    expanded: null,
    screenshots: [],
    signals: [],
    blockedOrigins: [],
    failure: null,
  };
  try {
    result.screen = await openScreen(page, { route, config });
    if (!result.screen.audited) return result;
    if (config.pseudoLocale) await applyTextVariant(page, config.pseudoLocale);

    const shotDir = join(config.outDir, "screenshots", routeSlug(route));
    if (screenshots) mkdirSync(shotDir, { recursive: true });
    const prefix = `${engine}-${profile.name.replace(/\s+/g, "-")}${config.pseudoLocale ? `-${config.pseudoLocale}` : ""}`;
    result.screenshots = await scrollThrough(page, {
      maxSteps: config.maxScrollSteps,
      screenshots: screenshots ? config.screenshotsPerRoute : 0,
      pathFor: (step) => join(shotDir, `${prefix}-${String(step).padStart(2, "0")}${screenshotExtension(config)}`),
      shotOptions: screenshotOptions(config),
      // Lazy sections mount while scrolling; rewrite their text too.
      afterStep: config.pseudoLocale ? () => applyTextVariant(page, config.pseudoLocale) : undefined,
    });
    result.measurements = await measureStops(page, config);
    result.signals = await signals.collect();
    if (expand && config.layout.expand) result.expanded = await measureExpanded(page, config);
  } catch (error) {
    result.failure = failureMessage(error);
  } finally {
    result.blockedOrigins = [...(context.__qaSweepBlocked ?? [])];
    await context.close().catch(() => {});
  }
  return result;
}

/**
 * Measures at every `layout.scrollStops` stop (fractions of the scrollable
 * height) plus the end of the page, which the covered-by-bar and hit-test
 * rules need. Stops that land on the same scroll position are measured once.
 *
 * @returns {Promise<Array<{ stop: number } & Record<string, any>>>}
 */
export async function measureStops(page, config) {
  const options = probeOptions(config);
  await installHelpers(page);
  const maxScroll = await page.evaluate(() => Math.max(0, document.documentElement.scrollHeight - window.innerHeight));
  const stops = [...new Set([...config.layout.scrollStops, 1])].sort((a, b) => a - b);
  const measured = new Set();
  const measurements = [];
  for (const stop of stops) {
    const position = Math.round(stop * maxScroll);
    if (measured.has(position)) continue;
    measured.add(position);
    await page.evaluate(scrollToAndSettle, { fraction: stop, ...SETTLE });
    measurements.push({ stop, ...(await measureHere(page, options)) });
  }
  await page.evaluate(scrollToAndSettle, { fraction: 0, ...SETTLE });
  return measurements;
}

/** The layout probe alone, where the page is now (a11y re-measures overflow with WCAG text spacing). */
export async function measureLayoutHere(page, config) {
  await installHelpers(page);
  return page.evaluate(measureLayout, probeOptions(config));
}

function installHelpers(page) {
  return page.evaluate(installLayoutHelpers, { runningTextRatio: RUNNING_TEXT_RATIO });
}

async function measureHere(page, options) {
  const layout = await withoutScrollLinkedClips(page, await page.evaluate(measureLayout, options));
  const hits = await page.evaluate(measureHitTest, options);
  const text = await page.evaluate(measureTextLines, options);
  const layers = await page.evaluate(measureFixedLayers, options);
  return { ...layout, ...hits, ...text, layers };
}

/** How far the page is scrolled from where it stands to see whether a staged clip moves with the scroll. */
const SCENE_NUDGE_PX = 40;
/** Where in a sticky scene's runway (fractions of the pinned span) a staged clip is looked at again. */
const RUNWAY_SAMPLES = [0.2, 0.4, 0.6, 0.8];

/**
 * Drops clips inside a sticky scroll scene that move sideways while the page
 * scrolls: a panel wiped in, a horizontal gallery driven by the scroll. The
 * scene is pinned only while its runway spans the viewport, so the clip is
 * also looked at inside the runway, wherever the stop left the scene (still
 * below the viewport, or scrolled past). The scroll position is restored.
 */
async function withoutScrollLinkedClips(page, layout) {
  const staged = layout.clippedByParent.filter((c) => c.staged);
  if (staged.length === 0) return layout;
  const lefts = await page.evaluate(sampleStagedLefts, {
    clips: staged.map((c) => c.staged),
    nudge: SCENE_NUDGE_PX,
    samples: RUNWAY_SAMPLES,
  });
  const moved = new Set(staged.filter((c, i) => lefts[i].some((left) => Math.abs(left - c.staged.left) > 2)));
  const clippedByParent = layout.clippedByParent
    .filter((c) => !moved.has(c))
    .map(({ staged: _staged, ...clip }) => clip);
  return { ...layout, clippedByParent };
}

/**
 * Runs in the page: each staged element's left edge after a small nudge and
 * at points inside its scene's pinned runway (unknown elements give []).
 */
async function sampleStagedLefts({ clips, nudge, samples }) {
  const dom = window.__qaSweepDom;
  const settle = async () => {
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    await new Promise((done) => setTimeout(done, 100));
  };
  const byIdentity = new Map([...document.querySelectorAll("body *")].map((el) => [dom.identity(el), el]));
  const start = window.scrollY;
  const positions = new Set([start + nudge]);
  for (const stage of new Set(clips.map((clip) => byIdentity.get(clip.stage)).filter(Boolean))) {
    const runway = stage.parentElement.getBoundingClientRect();
    const pinnedAt = runway.top + window.scrollY - (Number.parseFloat(getComputedStyle(stage).top) || 0);
    const span = Math.max(0, runway.height - stage.getBoundingClientRect().height);
    for (const fraction of samples) positions.add(Math.round(pinnedAt + span * fraction));
  }
  const lefts = clips.map(() => []);
  for (const position of positions) {
    window.scrollTo(0, position);
    await settle();
    clips.forEach((clip, i) => {
      const el = byIdentity.get(clip.id);
      if (el) lefts[i].push(Math.round(el.getBoundingClientRect().left));
    });
  }
  window.scrollTo(0, start);
  await settle();
  return lefts;
}

function probeOptions(config) {
  return {
    ignoreSelectors: config.ignoreSelectors,
    proseSelectors: config.proseSelectors,
    minTapTarget: config.minTapTarget,
    minTapTargetAA: config.minTapTargetAA,
    minInputFontPx: config.minInputFontPx,
    minTextFontPx: config.minTextFontPx,
    controlSelector: CONTROL_SELECTOR,
    valuePattern: VALUE_PATTERN,
    labelMax: LABEL_MAX,
  };
}

/** Opens the screen's disclosures (layout.expand) and measures again; null when there was nothing to open. */
async function measureExpanded(page, config) {
  const outcome = await expandCollapsibles(page, config.layout.expand);
  if (!outcome.opened.length && !outcome.refused.length && !outcome.navigatedBy) return null;
  const expanded = { ...outcome, measurements: [], failure: null };
  if (outcome.navigatedBy) return expanded;
  try {
    expanded.measurements = await measureStops(page, config);
  } catch (error) {
    expanded.failure = failureMessage(error);
  }
  return expanded;
}

/**
 * Scrolls in viewport-sized steps so IntersectionObserver reveals and lazy
 * sections actually mount. Never `fullPage: true` on a cold page: it does not
 * fire the observers and captures a page with a blank middle.
 * `shotOptions` are extra page.screenshot() options (format; see lib/screenshots.js).
 *
 * @returns {Promise<string[]>} screenshot paths
 */
export async function scrollThrough(page, { maxSteps, screenshots = 0, pathFor, shotOptions = {}, afterStep }) {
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
      await page.screenshot({ path, ...shotOptions });
      shots.push(path);
    }
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(200);
  return shots;
}
