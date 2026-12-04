import {
  assertServerReachable,
  createQaContext,
  createResilientBrowser,
  gotoAndSettle,
  joinUrl,
} from "../lib/browser.js";
import { runCheck } from "../lib/command.js";
import { diffTextFragments } from "../lib/findings.js";
import { recordSection } from "../lib/report.js";
import { finding } from "../lib/rules.js";

const MAX_LISTED = 25;

/**
 * Objective proof that a redesign did not change content: renders each route
 * on two servers and compares the VISIBLE text. Classes, attributes and
 * structure are ignored — only what a person reads.
 *
 * @param {Record<string, any>} config
 * @param {{ baselineUrl: string, candidateUrl: string, log?: (line: string) => void, run?: import("../lib/report.js").Run }} options
 */
export function runContentDiff(config, { baselineUrl, candidateUrl, ...io }) {
  return runCheck(config, io, async (run, log) => {
    const routes = config.contentDiff.routes ?? config.routes;
    const viewport = { width: config.contentDiff.width, height: config.contentDiff.height };
    log(`→ content-diff · ${routes.length} route(s) · ${baselineUrl} vs ${candidateUrl}`);
    await assertServerReachable(baselineUrl);
    await assertServerReachable(candidateUrl);

    const browser = await createResilientBrowser("chromium");
    const rows = [];
    try {
      for (const route of routes) {
        const baseline = await readVisibleText(browser, joinUrl(baselineUrl, route), viewport, config);
        const candidate = await readVisibleText(browser, joinUrl(candidateUrl, route), viewport, config);
        rows.push({
          heading: route,
          route,
          url: joinUrl(candidateUrl, route),
          findings: describeDiff(baseline, candidate),
        });
      }
    } finally {
      await browser.close();
    }
    recordSection(run, { command: "content-diff", name: "content-diff", title: "Visible content diff", rows }, log);
  });
}

function describeDiff(baseline, candidate) {
  if (baseline.failure || candidate.failure)
    return [finding("run/failed", `${baseline.failure ?? ""} ${candidate.failure ?? ""}`.trim())];
  const { removed, added } = diffTextFragments(baseline.fragments, candidate.fragments);
  const list = (rule, sign, items) => [
    ...items.slice(0, MAX_LISTED).map((t) => finding(rule, `${sign} ${t.slice(0, 140)}`, { target: t.slice(0, 80) })),
    ...(items.length > MAX_LISTED
      ? [finding(rule, `… and ${items.length - MAX_LISTED} more`, { target: "more" })]
      : []),
  ];
  return [...list("content/removed", "REMOVED −", removed), ...list("content/added", "ADDED +", added)];
}

async function readVisibleText(browser, url, viewport, config) {
  const context = await createQaContext(await browser.get(), { viewport }, config);
  const page = await context.newPage();
  try {
    await gotoAndSettle(page, url, config);
    // Scrolling mounts what only appears on scroll (reveals, lazy sections).
    await page.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += 500) {
        window.scrollTo(0, y);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    });
    await page.waitForTimeout(500);
    return { fragments: await page.evaluate(extractVisibleText), failure: null };
  } catch (error) {
    return { fragments: [], failure: String(error).split("\n")[0].slice(0, 160) };
  } finally {
    await context.close().catch(() => {});
  }
}

/** Runs inside the page. Screen-reader-only text counts: it is content. */
function extractVisibleText() {
  const skip = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG"]);
  const parts = [];
  const walk = (node) => {
    if (node.nodeType === 3) {
      const text = node.textContent.replace(/\s+/g, " ").trim();
      if (text) parts.push(text);
      return;
    }
    if (node.nodeType !== 1 || skip.has(node.tagName)) return;
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") return;
    for (const child of node.childNodes) walk(child);
  };
  walk(document.body);
  return parts;
}
