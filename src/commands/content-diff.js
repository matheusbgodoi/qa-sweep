import {
  assertServerReachable,
  createQaContext,
  createResilientBrowser,
  joinUrl,
  loadPlaywright,
} from "../lib/browser.js";
import { runCheck } from "../lib/command.js";
import { diffTextFragments, failureMessage, notAuditedFinding } from "../lib/findings.js";
import { viewportContextOptions } from "../lib/profiles.js";
import { recordSection } from "../lib/report.js";
import { finding } from "../lib/rules.js";
import { openScreen } from "../lib/screen.js";
import { snapshotVisibleTree, textBlocks } from "../probes/visible-text.js";

const MAX_LISTED = 25;
/** Wall-clock cap on scrolling one page (infinite feeds never reach the end). */
const SCROLL_BUDGET_MS = 15_000;
const SCROLL_PAUSE_MS = 120;
const SETTLE_MS = 500;

/**
 * Objective proof that a redesign did not change content: renders each route
 * on two servers and compares the VISIBLE text, block by block. Classes,
 * attributes, structure and text-node segmentation are ignored — only what a
 * person reads.
 *
 * With `contentDiff.profiles`, every route is compared once per viewport
 * profile (one row each), so copy dropped only from the mobile composition is
 * caught.
 *
 * @param {Record<string, any>} config
 * @param {{ baselineUrl: string, candidateUrl: string, log?: (line: string) => void, run?: import("../lib/report.js").Run }} options
 */
export function runContentDiff(config, { baselineUrl, candidateUrl, ...io }) {
  return runCheck(config, io, async (run, log) => {
    const routes = config.contentDiff.routes ?? config.routes;
    const viewports = diffViewports(config);
    log(
      `→ content-diff · ${routes.length} route(s) × ${viewports.length} viewport(s) · ${baselineUrl} vs ${candidateUrl}`,
    );
    await assertServerReachable(baselineUrl, fetch, config);
    await assertServerReachable(candidateUrl, fetch, config);

    const browser = await createResilientBrowser("chromium", { run });
    const rows = [];
    try {
      for (const route of routes)
        for (const viewport of viewports) {
          const read = (baseUrl) => readVisibleText(browser, { baseUrl, route }, viewport, config);
          const baseline = await read(baselineUrl);
          const candidate = await read(candidateUrl);
          rows.push({
            heading: viewport.name ? `${route} @ ${viewport.name}` : route,
            route,
            ...(viewport.name ? { profile: viewport.name } : {}),
            url: joinUrl(candidateUrl, route),
            findings: describeDiff(baseline, candidate, config),
          });
        }
    } finally {
      await browser.close();
    }
    recordSection(run, { command: "content-diff", name: "content-diff", title: "Visible content diff", rows }, log);
  });
}

/** `contentDiff.profiles` as context options; null → the single unnamed width × height viewport of 1.0. */
function diffViewports(config) {
  const { profiles, width, height } = config.contentDiff;
  if (!profiles) return [{ name: null, contextOptions: { viewport: { width, height } } }];
  const { devices } = loadPlaywright();
  return profiles.map((profile) => ({ name: profile.name, contextOptions: viewportContextOptions(profile, devices) }));
}

function describeDiff(baseline, candidate, config) {
  // Both sides must show the requested screen; otherwise the diff compares a login wall or a 404.
  for (const [side, read] of [
    ["baseline", baseline],
    ["candidate", candidate],
  ])
    if (read.screen && !read.screen.audited)
      return [notAuditedFinding({ ...read.screen, detail: `${side} ${read.screen.detail}` })];
  if (baseline.failure || candidate.failure)
    return [finding("run/failed", `${baseline.failure ?? ""} ${candidate.failure ?? ""}`.trim())];
  const { removed, added } = diffTextFragments(baseline.blocks, candidate.blocks);
  const list = (rule, sign, items) => [
    ...items.slice(0, MAX_LISTED).map((t) => finding(rule, `${sign} ${t.slice(0, 140)}`, { target: t.slice(0, 80) })),
    ...(items.length > MAX_LISTED
      ? [finding(rule, `… and ${items.length - MAX_LISTED} more`, { target: "more" })]
      : []),
  ];
  return [
    ...list("content/removed", "REMOVED −", removed),
    ...list("content/added", "ADDED +", added),
    ...scrollCappedFindings(baseline.scroll, candidate.scroll, config),
  ];
}

function scrollCappedFindings(baseline, candidate, config) {
  const sides = [
    ["baseline", baseline],
    ["candidate", candidate],
  ].filter(([, scroll]) => scroll.capped);
  if (!sides.length) return [];
  const steps = Math.max(...sides.map(([, scroll]) => scroll.steps));
  const why =
    steps >= config.maxScrollSteps ? `maxScrollSteps ${config.maxScrollSteps}` : `${SCROLL_BUDGET_MS / 1000} s budget`;
  return [
    finding(
      "content/scroll-capped",
      `infinite or very long page (${sides.map(([side]) => side).join(" and ")}): compared the first ${steps} viewports (${why}); content that mounts further down was not compared`,
      { target: "scroll" },
    ),
  ];
}

async function readVisibleText(browser, { baseUrl, route }, viewport, config) {
  const context = await createQaContext(await browser.get(), viewport.contextOptions, config);
  const page = await context.newPage();
  try {
    const screen = await openScreen(page, { route, config, baseUrl });
    if (!screen.audited) return { blocks: [], scroll: { capped: false }, failure: null, screen };
    // Scrolling mounts what only appears on scroll (reveals, lazy sections).
    const scroll = await scrollToMountContent(page, { maxSteps: config.maxScrollSteps, budgetMs: SCROLL_BUDGET_MS });
    await page.waitForTimeout(SETTLE_MS);
    return { blocks: textBlocks(await page.evaluate(snapshotVisibleTree)), scroll, failure: null, screen };
  } catch (error) {
    return { blocks: [], scroll: { capped: false }, failure: failureMessage(error), screen: null };
  } finally {
    await context.close().catch(() => {});
  }
}

/**
 * Scrolls viewport by viewport until the end, `maxSteps` viewports or the
 * wall-clock budget, whichever comes first. The budget is measured in Node:
 * a configured `clock` freezes the page's Date.
 *
 * @returns {Promise<{ steps: number, capped: boolean }>}
 */
async function scrollToMountContent(page, { maxSteps, budgetMs }) {
  const started = Date.now();
  for (let steps = 0; ; steps++) {
    const atEnd = await page.evaluate(scrollOneViewport, { dryRun: steps >= maxSteps });
    if (atEnd) return { steps, capped: false };
    if (steps >= maxSteps || Date.now() - started > budgetMs) return { steps, capped: true };
    await page.waitForTimeout(SCROLL_PAUSE_MS);
  }
}

/**
 * Runs INSIDE the page. Scrolls the document by one viewport — or, in app
 * shells where the document does not scroll (`html, body { overflow: hidden }`),
 * the largest scrollable element such as #root. Returns true when already at
 * the end (nothing scrolled).
 */
function scrollOneViewport({ dryRun }) {
  const canScroll = (el) => el.scrollHeight > el.clientHeight + 1;
  const root = document.scrollingElement ?? document.documentElement;
  let scroller = root;
  if (!canScroll(root)) {
    let area = 0;
    for (const el of document.body.querySelectorAll("*")) {
      if (!canScroll(el) || !/auto|scroll|overlay/.test(getComputedStyle(el).overflowY)) continue;
      if (el.clientWidth * el.clientHeight > area) [scroller, area] = [el, el.clientWidth * el.clientHeight];
    }
  }
  if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1) return true;
  if (!dryRun) scroller.scrollTop += scroller === root ? window.innerHeight : scroller.clientHeight;
  return false;
}
