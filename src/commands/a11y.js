import { runAxe } from "../lib/axe.js";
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
import { failedFinding, notAuditedFinding } from "../lib/findings.js";
import { imagesDiffer } from "../lib/image-diff.js";
import { preflightStyles } from "../lib/preflight.js";
import { A11Y_PROFILES, viewportContextOptions } from "../lib/profiles.js";
import { recordSection } from "../lib/report.js";
import { finding } from "../lib/rules.js";
import { openScreen } from "../lib/screen.js";
import { clippedTextBoxes, inspectFocus, runningMotion, TEXT_SPACING_CSS } from "../probes/a11y-probes.js";
import { measureLayout } from "../probes/layout-probe.js";
import { attachSignals } from "../signals/index.js";
import { scrollThrough } from "./layout.js";

/** 1280 px at 400 % zoom = 320 CSS px (WCAG 1.4.10). */
const REFLOW_VIEWPORT = { width: 320, height: 640 };

/**
 * Accessibility sweep: axe-core (WCAG 2.0–2.2 A/AA, target-size enabled) per
 * route × profile, plus probes for what axe cannot decide: text spacing,
 * reflow, keyboard focus visibility/obscuring/traps, reduced motion and
 * dark-mode contrast.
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
            const findings = await auditRoute({ browser, engine, route, profile, first, devices, config });
            return {
              heading: `${route} @ ${profile.name} (${engine})`,
              route,
              profile: profile.name,
              engine,
              url: joinUrl(config.baseUrl, route),
              findings,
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

async function auditRoute({ browser, engine, route, profile, first, devices, config }) {
  const options = config.a11y;
  const findings = [];
  const url = joinUrl(config.baseUrl, route);
  const context = await createQaContext(await browser.get(), viewportContextOptions(profile, devices), config);
  const page = await context.newPage();
  const signals = await attachSignals(
    page,
    { config, engine, profile: profile.name, firstProfile: first, route, phase: "a11y", baseUrl: config.baseUrl },
    { only: ["console"] },
  );
  try {
    const screen = await openScreen(page, { route, config });
    // A screen that is not the requested one has exactly one finding.
    if (!screen.audited) return [notAuditedFinding(screen)];
    await scrollThrough(page, { maxSteps: config.maxScrollSteps });
    const axeFindings = await runAxe(page, options);
    findings.push(...axeFindings);

    if (options.textSpacing) findings.push(...(await checkTextSpacing(page, config)));
    // Route-level checks run once (on the first profile) to avoid duplicates.
    if (first && options.reflow) findings.push(...(await checkReflow(page)));
    if (options.keyboard && !profile.touch) findings.push(...(await walkKeyboard(page, options.keyboardMaxTabs)));
    findings.push(...(await signals.collect()));
  } catch (error) {
    findings.push(failedFinding(error));
  } finally {
    await context.close().catch(() => {});
  }

  if (first && options.reducedMotion)
    findings.push(...(await checkReducedMotion({ browser, url, profile, devices, config })));
  if (first && options.darkMode)
    findings.push(...(await checkDarkContrast({ browser, url, profile, devices, config })));
  return findings;
}

/** WCAG 1.4.12: clipping or overflow that appears only with increased text spacing. */
async function checkTextSpacing(page, config) {
  const probe = {
    ignoreSelectors: config.ignoreSelectors,
    proseSelectors: config.proseSelectors,
    minTapTarget: config.minTapTarget,
    minInputFontPx: config.minInputFontPx,
  };
  const measure = async () => {
    const layout = await page.evaluate(measureLayout, probe);
    const clipped = await page.evaluate(clippedTextBoxes, { ignoreSelectors: config.ignoreSelectors });
    return [
      ...clipped.map((c) => ({ target: c.target, what: `text is cut ${c.axis}` })),
      ...layout.overflow.map((o) => ({ target: o.target, what: "overflows the viewport" })),
    ];
  };
  const before = await measure();
  const style = await page.addStyleTag({ content: TEXT_SPACING_CSS });
  await page.waitForTimeout(300);
  const after = await measure();
  await style.evaluate((node) => node.remove());

  const known = new Set(before.map((item) => item.target));
  return after
    .filter((item) => !known.has(item.target))
    .slice(0, 6)
    .map((item) =>
      finding("a11y/text-spacing", `with WCAG text spacing, ${item.what}: ${item.target}`, { target: item.target }),
    );
}

/** WCAG 1.4.10: no horizontal scrolling at 320 CSS px. */
async function checkReflow(page) {
  const original = page.viewportSize();
  await page.setViewportSize(REFLOW_VIEWPORT);
  await page.waitForTimeout(400);
  const { horizontal, width } = await page.evaluate(() => ({
    horizontal: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    width: document.documentElement.scrollWidth,
  }));
  await page.setViewportSize(original);
  await page.waitForTimeout(200);
  return horizontal
    ? [
        finding("a11y/reflow", `at 320 CSS px (400% zoom) the page is ${width}px wide and scrolls horizontally`, {
          target: "viewport",
        }),
      ]
    : [];
}

/**
 * Tabs through the page: every stop must show a visible change (2.4.7), must
 * not be entirely hidden by author content (2.4.11), and focus must keep
 * moving (2.1.2). Style comparison first; when styles are identical a pixel
 * comparison of the focused vs blurred element confirms.
 */
async function walkKeyboard(page, maxTabs) {
  const findings = [];
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    document.activeElement?.blur?.();
  });
  const seen = new Set();
  let previousKey = null;
  let repeats = 0;
  for (let i = 0; i < maxTabs; i++) {
    await page.keyboard.press("Tab");
    await page.waitForTimeout(60);
    const focus = await page.evaluate(inspectFocus);
    if (focus.kind === "none") {
      if (i > 0) break; // focus left the document: one full cycle done
      continue;
    }
    if (seen.has(focus.key) && focus.key !== previousKey) break; // wrapped around: full cycle
    if (focus.key === previousKey) {
      repeats++;
      if (repeats === 2)
        findings.push(finding("a11y/keyboard-trap", `focus does not move past ${focus.id}`, { target: focus.id }));
      if (repeats >= 2) break;
      continue;
    }
    repeats = 0;
    previousKey = focus.key;
    seen.add(focus.key);

    if (focus.coveredBy)
      findings.push(
        finding("a11y/focus-obscured", `focused ${focus.id} is entirely hidden by ${focus.coveredBy}`, {
          target: focus.id,
        }),
      );
    if (!focus.styleChanged && !(await focusChangesPixels(page, focus.box)))
      findings.push(
        finding("a11y/focus-not-visible", `no visible focus indicator on ${focus.id}`, { target: focus.id }),
      );
  }
  return findings.slice(0, 10);
}

async function focusChangesPixels(page, box) {
  const pad = 6;
  const viewport = page.viewportSize();
  const clip = {
    x: Math.max(0, box.x - pad),
    y: Math.max(0, box.y - pad),
    width: Math.min(viewport.width, box.w + pad * 2),
    height: Math.min(viewport.height, box.h + pad * 2),
  };
  if (clip.width < 1 || clip.height < 1 || clip.y >= viewport.height || clip.x >= viewport.width) return true;
  const focused = await page.screenshot({ clip, animations: "disabled", caret: "hide" });
  const restore = await page.evaluateHandle(() => {
    const el = document.activeElement;
    el?.blur?.();
    return el;
  });
  const blurred = await page.screenshot({ clip, animations: "disabled", caret: "hide" });
  await restore.evaluate((el) => el?.focus?.({ preventScroll: true }));
  return imagesDiffer(focused, blurred);
}

/** prefers-reduced-motion: reduce must stop long/infinite animations. */
async function checkReducedMotion({ browser, url, profile, devices, config }) {
  const context = await createQaContext(
    await browser.get(),
    { ...viewportContextOptions(profile, devices), reducedMotion: "reduce" },
    config,
  );
  try {
    const page = await context.newPage();
    await gotoAndSettle(page, url, config);
    await page.waitForTimeout(800);
    const running = await page.evaluate(runningMotion);
    return running.length
      ? [
          finding(
            "a11y/reduced-motion",
            `still animating with reduced motion: ${running
              .map((a) => `${a.target} (${a.name}, ${a.infinite ? "infinite" : `${Math.round(a.durationMs)}ms`})`)
              .join(" | ")}`,
            { target: running[0].target },
          ),
        ]
      : [];
  } catch {
    return [];
  } finally {
    await context.close().catch(() => {});
  }
}

/** Colour contrast again with prefers-color-scheme: dark — only failures the light theme does not have. */
async function checkDarkContrast({ browser, url, profile, devices, config }) {
  const contrastOnly = { ...config.a11y, tags: ["wcag2aa"], disableRules: [] };
  const contrast = async (colorScheme) => {
    const context = await createQaContext(
      await browser.get(),
      { ...viewportContextOptions(profile, devices), colorScheme },
      config,
    );
    try {
      const page = await context.newPage();
      await gotoAndSettle(page, url, config);
      const results = await runAxe(page, contrastOnly);
      return results.filter((f) => f.rule === "a11y/axe/color-contrast");
    } catch {
      return [];
    } finally {
      await context.close().catch(() => {});
    }
  };
  const light = await contrast("light");
  const dark = await contrast("dark");
  const lightTargets = new Set(light.map((f) => f.target));
  return dark
    .filter((f) => !lightTargets.has(f.target))
    .map((f) => ({ ...f, message: `dark mode: ${f.message}`, target: `dark:${f.target}` }));
}
