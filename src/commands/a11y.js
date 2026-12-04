import { colorContrastTargets, darkOnlyContrast, runAxe } from "../lib/axe.js";
import {
  assertServerReachable,
  createQaContext,
  createResilientBrowser,
  gotoAndSettle,
  joinUrl,
  loadPlaywright,
  mapPool,
  progressLogger,
} from "../lib/browser.js";
import { runCheck } from "../lib/command.js";
import { failedFinding, failureMessage, notAuditedFinding } from "../lib/findings.js";
import { preflightStyles } from "../lib/preflight.js";
import { A11Y_PROFILES, viewportContextOptions } from "../lib/profiles.js";
import { recordSection } from "../lib/report.js";
import { finding } from "../lib/rules.js";
import { openScreen } from "../lib/screen.js";
import { clippedTextBoxes, reflowOverflow, runningMotion, TEXT_SPACING_CSS } from "../probes/a11y-probes.js";
import {
  labelsAndIds,
  nonSemanticCandidates,
  sampleAutoplay,
  startAutoplaySampling,
} from "../probes/a11y-structure.js";
import { walkKeyboard } from "../probes/keyboard-walk.js";
import { attachSignals } from "../signals/index.js";
import { measureLayoutHere, scrollThrough } from "./layout.js";

/** 1280×1024 at 400 % zoom = 320×256 CSS px (WCAG 1.4.10). */
const REFLOW_VIEWPORT = { width: 320, height: 256 };

/** Chromium's default font sizes, and the 200 % setting used for WCAG 1.4.4. */
const DEFAULT_FONT_SIZES = { standard: 16, fixed: 13 };
const LARGE_FONT_SIZES = { standard: 32, fixed: 26 };

const NON_SEMANTIC = { minSize: 24, max: 20, report: 5 };
const CLICK_EVENTS = new Set(["click", "mousedown", "pointerdown"]);

/** Autoplay sampling: one sample per second, six seconds when a carousel is watched. */
const AUTOPLAY_SAMPLE_MS = 1000;
const CAROUSEL_SAMPLES = 6;

/**
 * Accessibility sweep: axe-core (WCAG 2.0–2.2 A/AA, target-size enabled) per
 * route × profile, plus probes for what axe cannot decide: text spacing and
 * text resize, reflow, label targets and duplicate ids, clickable elements the
 * keyboard cannot reach, a keyboard walk (focus visible, obscured, trapped,
 * change on focus, also at narrow keyboard viewports), reduced motion,
 * autoplaying media and dark-mode contrast.
 *
 * Every probe runs on its own: one that cannot run is reported as
 * `a11y/probe-failed` (axe: `a11y/axe-failed`) and the others still run.
 * The page's CSP stays in force, so the audited page is the one users get and
 * a script the policy forbids is never fetched. axe and the probes run through
 * the automation channel, which CSP does not govern; text spacing adds a
 * constructed stylesheet, which style-src does not govern either.
 *
 * Automated checks find a fraction of real barriers (~30–57 % depending on the
 * study). A clean run is not a WCAG conformance claim.
 *
 * @param {Record<string, any>} config
 * @param {{ log?: (line: string) => void, run?: import("../lib/report.js").Run }} [io]
 */
export function runA11y(config, io = {}) {
  return runCheck(config, io, async (run, log) => {
    await assertServerReachable(config.baseUrl, fetch, config);
    const { devices } = loadPlaywright();
    const routes = config.a11y.routes ?? config.routes;
    const profiles = config.profiles.a11y ?? A11Y_PROFILES;
    for (const engine of config.engines) {
      log(`→ a11y · ${engine} · ${routes.length} route(s) × ${profiles.length} profile(s)`);
      const jobs = routes.flatMap((route) =>
        profiles.map((profile, index) => ({ route, profile, first: index === 0 })),
      );
      const browser = await createResilientBrowser(engine, { run, classicScrollbars: config.classicScrollbars });
      let rows;
      try {
        await preflightStyles(run, engine, browser, config);
        const onProgress = progressLogger(log, `a11y · ${engine}`, jobs.length);
        rows = await mapPool(
          jobs,
          config.workers,
          async ({ route, profile, first }) => {
            const { findings, raw } = await auditRoute({ browser, engine, route, profile, first, devices, config });
            return {
              heading: `${route} @ ${profile.name} (${engine})`,
              route,
              profile: profile.name,
              engine,
              url: joinUrl(config.baseUrl, route),
              findings,
              raw,
            };
          },
          { onProgress },
        );
      } finally {
        await browser.close();
      }
      recordSection(run, { command: "a11y", name: `a11y-${engine}`, title: `Accessibility (${engine})`, rows }, log);
    }
  });
}

/**
 * Runs one probe; an error becomes a finding naming the probe instead of
 * hiding the others or passing silently. A SetupError still aborts the run.
 *
 * @param {string} name
 * @param {() => Promise<import("../lib/rules.js").Finding[]>} body
 * @param {string} [rule]
 */
async function probe(name, body, rule = "a11y/probe-failed") {
  try {
    return await body();
  } catch (error) {
    return [finding(rule, `${name} could not run: ${failureMessage(error)}`, { target: name })];
  }
}

async function auditRoute({ browser, engine, route, profile, first, devices, config }) {
  const options = config.a11y;
  const findings = [];
  const raw = {};
  const context = await createQaContext(await browser.get(), { ...viewportContextOptions(profile, devices) }, config);
  const page = await context.newPage();
  const signals = await attachSignals(
    page,
    { config, engine, profile: profile.name, firstProfile: first, route, phase: "a11y", baseUrl: config.baseUrl },
    { only: ["console"] },
  );
  try {
    const screen = await openScreen(page, { route, config });
    // A screen that is not the requested one has exactly one finding.
    if (!screen.audited) return { findings: [notAuditedFinding(screen)], raw };
    await scrollThrough(page, { maxSteps: config.maxScrollSteps });
    findings.push(...(await probe("axe", () => runAxe(page, options), "a11y/axe-failed")));
    if (options.textSpacing) findings.push(...(await probe("textSpacing", () => checkTextSpacing(page, config))));
    if (first && options.textResize) {
      if (engine === "chromium") findings.push(...(await probe("textResize", () => checkTextResize(page, config))));
      else raw.textResize = "not supported in WebKit";
    }
    if (options.labels) findings.push(...(await probe("labels", () => checkLabels(page))));
    if (options.nonSemanticControls)
      findings.push(...(await probe("nonSemanticControls", () => checkNonSemanticControls(page, engine))));
    if (options.keyboard && !profile.touch)
      findings.push(
        ...(await probe("keyboard", async () => {
          const walk = await walkKeyboard(page, walkOptions(engine, options));
          raw.keyboard = walk.raw;
          return walk.findings;
        })),
      );
    findings.push(...(await signals.collect()));
  } catch (error) {
    findings.push(failedFinding(error));
  } finally {
    await context.close().catch(() => {});
  }

  // Route-level checks run once (on the first profile) to avoid duplicates.
  if (first) findings.push(...(await routeLevelChecks({ browser, engine, route, profile, devices, config, raw })));
  return { findings, raw };
}

async function routeLevelChecks({ browser, engine, route, profile, devices, config, raw }) {
  const options = config.a11y;
  const url = joinUrl(config.baseUrl, route);
  const findings = [];
  if (options.reflow) findings.push(...(await probe("reflow", () => checkReflow({ browser, url, config }))));
  if (options.keyboard)
    findings.push(...(await walkKeyboardViewports({ browser, engine, route, profile, config, raw })));
  if (options.reducedMotion || options.autoplay)
    findings.push(...(await checkMotion({ browser, url, profile, devices, config })));
  if (options.darkMode)
    findings.push(...(await probe("darkMode", () => checkDarkContrast({ browser, url, profile, devices, config }))));
  return findings;
}

function walkOptions(engine, options) {
  return {
    engine,
    maxTabs: options.keyboardMaxTabs,
    changeOnFocus: options.changeOnFocus,
    focusIndicatorContrast: options.focusIndicatorContrast,
  };
}

/** A keyboard user's desktop browser at a given window size (zoomed or narrow): no touch, desktop UA. */
function keyboardContextOptions(size) {
  return { viewport: size, deviceScaleFactor: 1, isMobile: false, hasTouch: false };
}

async function withPage(browser, contextOptions, config, body) {
  const context = await createQaContext(await browser.get(), contextOptions, config);
  try {
    return await body(await context.newPage());
  } finally {
    await context.close().catch(() => {});
  }
}

/** WCAG 1.4.12: clipping or overflow that appears only with increased text spacing. */
async function checkTextSpacing(page, config) {
  return compareTextLayout(page, config, {
    apply: () => page.evaluate(adoptStyleSheet, TEXT_SPACING_CSS),
    revert: () => page.evaluate(dropAdoptedStyleSheet),
    finding: (item) =>
      finding("a11y/text-spacing", `with WCAG text spacing, ${item.what}: ${item.target}`, { target: item.target }),
  });
}

/**
 * Adds `css` as a constructed stylesheet. Runs in the page. The page's CSP
 * stays in force (a <style> tag would need 'unsafe-inline'); constructed
 * sheets are not subject to style-src.
 */
function adoptStyleSheet(css) {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  window.__qaSweepAdoptedSheet = sheet;
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
}

/** Removes the sheet adoptStyleSheet added. Runs in the page. */
function dropAdoptedStyleSheet() {
  const sheet = window.__qaSweepAdoptedSheet;
  document.adoptedStyleSheets = document.adoptedStyleSheets.filter((adopted) => adopted !== sheet);
  delete window.__qaSweepAdoptedSheet;
}

/**
 * WCAG 1.4.4: the browser's default font size at 32 px (200 %), set the way a
 * user sets it (CDP Page.setFontSizes) — rem/em text grows, px text does not.
 * Chromium only.
 */
async function checkTextResize(page, config) {
  const cdp = await page.context().newCDPSession(page);
  try {
    return await compareTextLayout(page, config, {
      apply: () => cdp.send("Page.setFontSizes", { fontSizes: LARGE_FONT_SIZES }),
      revert: () => cdp.send("Page.setFontSizes", { fontSizes: DEFAULT_FONT_SIZES }),
      finding: (item) =>
        finding("a11y/text-resize", `with the default font size at 200 %, ${item.what}: ${item.target}`, {
          target: item.target,
        }),
    });
  } finally {
    await cdp.detach().catch(() => {});
  }
}

/** Clipped or overflowing text that exists only after `apply` (compared with before). */
async function compareTextLayout(page, config, { apply, revert, finding: toFinding }) {
  const measure = async () => {
    const layout = await measureLayoutHere(page, config);
    const clipped = await page.evaluate(clippedTextBoxes, { ignoreSelectors: config.ignoreSelectors });
    return [
      ...clipped.map((c) => ({ target: c.target, what: `text is cut ${c.axis}` })),
      ...layout.overflow.map((o) => ({ target: o.target, what: "overflows the viewport" })),
    ];
  };
  const before = await measure();
  await apply();
  let after;
  try {
    await page.waitForTimeout(300);
    after = await measure();
  } finally {
    await revert();
  }
  const known = new Set(before.map((item) => item.target));
  return after
    .filter((item) => !known.has(item.target))
    .slice(0, 6)
    .map(toFinding);
}

/** Labels that focus a hidden twin, and interactive elements sharing an id. */
async function checkLabels(page) {
  const { hiddenTwins, duplicates } = await page.evaluate(labelsAndIds);
  return [
    ...hiddenTwins.map((twin) =>
      finding(
        "a11y/label-hidden-twin",
        `${twin.label} points to #${twin.id}, whose first element is not rendered while a rendered twin shares the id: the label focuses the hidden one`,
        { target: `#${twin.id}` },
      ),
    ),
    ...duplicates.map((dup) =>
      finding(
        "a11y/duplicate-id",
        `id "${dup.id}" is shared by ${dup.count} interactive elements (${dup.tags.join(", ")})`,
        { target: `#${dup.id}` },
      ),
    ),
  ];
}

/**
 * Pointer-cursor elements the keyboard cannot reach that provably handle
 * clicks: inline onclick, React onClick or a widget role in any engine; in
 * Chromium also a click/mousedown/pointerdown listener found through CDP.
 */
async function checkNonSemanticControls(page, engine) {
  const candidates = await page.evaluate(nonSemanticCandidates, NON_SEMANTIC);
  if (engine === "chromium") await addListenerProof(page, candidates);
  return candidates
    .filter((candidate) => candidate.proof)
    .slice(0, NON_SEMANTIC.report)
    .map((candidate) =>
      finding(
        "a11y/non-semantic-control",
        `${candidate.label} looks clickable (pointer cursor, ${candidate.proof}) but is not focusable and has no role a keyboard or screen reader can use`,
        { target: candidate.label },
      ),
    );
}

async function addListenerProof(page, candidates) {
  const unproven = candidates.filter((candidate) => !candidate.proof);
  if (!unproven.length) return;
  const cdp = await page.context().newCDPSession(page);
  try {
    for (const candidate of unproven) {
      const { result } = await cdp.send("Runtime.evaluate", {
        expression: `window.__qaSweepNonSemantic[${candidate.index}]`,
      });
      if (!result.objectId) continue;
      const { listeners } = await cdp.send("DOMDebugger.getEventListeners", { objectId: result.objectId });
      const type = listeners.find((listener) => CLICK_EVENTS.has(listener.type))?.type;
      if (type) candidate.proof = `${type} listener`;
      await cdp.send("Runtime.releaseObject", { objectId: result.objectId }).catch(() => {});
    }
  } finally {
    await cdp.detach().catch(() => {});
  }
}

/**
 * "the page is 320px wide in a 305px client area (a classic scrollbar takes
 * 15px) and scrolls horizontally: widest is div.page-wrapper". The scrollbar
 * is named because classicScrollbars emulates a full-width one; at a real
 * 400 % zoom it takes about 4 CSS px.
 */
function reflowScrollMessage({ width, clientWidth, widest }) {
  const scrollbar = REFLOW_VIEWPORT.width - clientWidth;
  const bar = scrollbar > 0 ? ` (a classic scrollbar takes ${scrollbar}px)` : "";
  return `at 320 CSS px (400% zoom) the page is ${width}px wide in a ${clientWidth}px client area${bar} and scrolls horizontally${widest ? `: widest is ${widest}` : ""}`;
}

/**
 * WCAG 1.4.10 in a desktop browser zoomed to 400 % (320×256 CSS px, not an
 * emulated phone): horizontal scrolling, or content cut off by html/body
 * `overflow-x: hidden`.
 */
async function checkReflow({ browser, url, config }) {
  return withPage(browser, keyboardContextOptions(REFLOW_VIEWPORT), config, async (page) => {
    await gotoAndSettle(page, url, config);
    const reflow = await page.evaluate(reflowOverflow);
    if (reflow.horizontal) return [finding("a11y/reflow", reflowScrollMessage(reflow), { target: "viewport" })];
    if (reflow.cut.length)
      return [
        finding(
          "a11y/reflow",
          `at 320 CSS px (400% zoom) content is cut off by overflow-x: hidden on html/body: ${reflow.cut
            .map((cut) => `${cut.target} (ends at ${cut.right}px)`)
            .join(" | ")}`,
          { target: "viewport" },
        ),
      ];
    return [];
  });
}

/**
 * The keyboard walk again at each `a11y.keyboardViewports` size in a desktop
 * (non-touch) context: navigation that collapses into a hamburger at 640 px
 * (1280 px at 200 % zoom) is only reachable there. Findings carry `@ <width>px`;
 * the same rule on the same element is reported once, at the first width.
 */
async function walkKeyboardViewports({ browser, engine, route, profile, config, raw }) {
  const findings = [];
  const reported = new Set();
  const sizes = config.a11y.keyboardViewports.filter((size) => profile.touch || size.width !== profile.width);
  for (const size of sizes) {
    const name = `keyboard @ ${size.width}px`;
    const walked = await probe(name, () =>
      withPage(browser, keyboardContextOptions(size), config, async (page) => {
        const screen = await openScreen(page, { route, config });
        if (!screen.audited) throw new Error(`screen not audited at ${size.width}px: ${screen.detail}`);
        const walk = await walkKeyboard(page, walkOptions(engine, config.a11y));
        raw.keyboardViewports = [...(raw.keyboardViewports ?? []), { ...size, ...walk.raw }];
        return walk.findings;
      }),
    );
    for (const f of walked) {
      if (f.rule === "a11y/probe-failed") {
        findings.push(f);
        continue;
      }
      const key = `${f.rule}|${f.target}`;
      if (reported.has(key)) continue;
      reported.add(key);
      findings.push({ ...f, message: `${f.message} @ ${size.width}px`, target: `${f.target} @ ${size.width}px` });
    }
  }
  return findings;
}

/** prefers-reduced-motion: reduce must stop long/infinite animations; autoplaying media and carousels need a pause. */
async function checkMotion({ browser, url, profile, devices, config }) {
  const options = config.a11y;
  const names = [options.reducedMotion && "reducedMotion", options.autoplay && "autoplay"].filter(Boolean).join("+");
  return probe(names, () =>
    withPage(
      browser,
      { ...viewportContextOptions(profile, devices), reducedMotion: "reduce" },
      config,
      async (page) => {
        await gotoAndSettle(page, url, config);
        await page.waitForTimeout(800);
        const findings = [];
        if (options.reducedMotion) findings.push(...(await probe("reducedMotion", () => checkReducedMotion(page))));
        if (options.autoplay) findings.push(...(await probe("autoplay", () => checkAutoplay(page))));
        return findings;
      },
    ),
  );
}

async function checkReducedMotion(page) {
  const running = await page.evaluate(runningMotion);
  if (!running.length) return [];
  return [
    finding(
      "a11y/reduced-motion",
      `still animating with reduced motion: ${running
        .map((a) => `${a.target} (${a.name}, ${a.infinite ? "infinite" : `${Math.round(a.durationMs)}ms`})`)
        .join(" | ")}`,
      { target: running[0].target },
    ),
  ];
}

/** WCAG 2.2.2: samples watched videos and carousels once a second (six seconds when a carousel is watched). */
async function checkAutoplay(page) {
  const watched = await page.evaluate(startAutoplaySampling);
  if (!watched.videos && !watched.carousels) return [];
  const samples = [await page.evaluate(sampleAutoplay)];
  const rounds = watched.carousels ? CAROUSEL_SAMPLES : 1;
  for (let i = 0; i < rounds; i++) {
    await page.waitForTimeout(AUTOPLAY_SAMPLE_MS);
    samples.push(await page.evaluate(sampleAutoplay));
  }
  return autoplayFindings(samples);
}

/**
 * Decides autoplay findings from successive samples (one per second). Pure.
 *
 * A video counts when it is still playing after one second, its time advanced
 * and it loops or lasts more than 5 s. A carousel counts when its motion
 * signature changed at least twice without input (one change can be an intro).
 *
 * @param {{ videos: { label: string, paused: boolean, currentTime: number, duration: number, loop: boolean }[],
 *   carousels: { label: string, signature: string }[] }[]} samples
 * @returns {import("../lib/rules.js").Finding[]}
 */
export function autoplayFindings(samples) {
  if (samples.length < 2) return [];
  const [first, second] = samples;
  const videos = first.videos.flatMap((video, index) => {
    const later = second.videos[index];
    const playing = later && !later.paused && later.currentTime > video.currentTime + 0.25;
    if (!playing || !(video.loop || video.duration > 5)) return [];
    const length = video.loop ? "loops" : `lasts ${Math.round(video.duration)}s`;
    return [
      finding(
        "a11y/autoplay-media",
        `${video.label} plays on its own and ${length}, with no controls or visible pause button`,
        { target: video.label },
      ),
    ];
  });
  const carousels = first.carousels.flatMap((carousel, index) => {
    let changes = 0;
    for (let i = 1; i < samples.length; i++)
      if (samples[i].carousels[index]?.signature !== samples[i - 1].carousels[index]?.signature) changes++;
    if (changes < 2) return [];
    const seconds = samples.length - 1;
    return [
      finding(
        "a11y/auto-advancing",
        `${carousel.label} moved ${changes} times in ${seconds}s without input and has no pause control`,
        { target: carousel.label },
      ),
    ];
  });
  return [...videos, ...carousels];
}

/**
 * Colour contrast again with prefers-color-scheme: dark, per node: only nodes
 * that fail in dark and not in light. If either pass fails the probe fails —
 * an empty light set would make every dark failure look dark-only.
 */
async function checkDarkContrast({ browser, url, profile, devices, config }) {
  const targetsIn = (colorScheme) =>
    withPage(browser, { ...viewportContextOptions(profile, devices), colorScheme }, config, async (page) => {
      await gotoAndSettle(page, url, config);
      return colorContrastTargets(page, config.a11y);
    });
  const light = await targetsIn("light");
  const dark = await targetsIn("dark");
  return darkOnlyContrast(light, dark);
}
