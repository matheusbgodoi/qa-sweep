/**
 * Opens what a closed screen hides — FAQ answers, accordions and (opt-in)
 * menus and popovers — so the layout sweep can measure the other half of the
 * screen. In-flow disclosures (`details > summary`) first, then
 * `[aria-expanded="false"]` controls; one at a time, through element handles
 * marked BEFORE clicking (locators re-resolve by index while the DOM changes),
 * light DOM only (a dev overlay in a shadow root can close the page), with one
 * Escape when a control refuses. Never clicks a link that navigates or a
 * button that would submit a form: the sweep must stay non-destructive.
 */

export const IN_FLOW_SELECTOR = "details:not([open]) > summary";
export const OVERLAY_SELECTOR = '[aria-expanded="false"]';
const MARK = "data-qa-sweep-expand";
const CLICK_TIMEOUT_MS = 2000;
const AFTER_CLICK_MS = 150;

/**
 * Runs INSIDE the page: marks every not-yet-tried, visible, safe candidate with `batch`.
 *
 * @param {{ selector: string, batch: number, mark: string }} options
 * @returns {number} how many were marked
 */
export function markCollapsibles({ selector, batch, mark }) {
  const dom = window.__qaSweepDom;
  if (!dom) throw new Error("qa-sweep in-page helpers missing");
  const navigates = (el) => {
    if (el.tagName !== "A" || !el.hasAttribute("href")) return false;
    const href = el.getAttribute("href").trim();
    return href !== "" && !href.startsWith("#") && !href.toLowerCase().startsWith("javascript:");
  };
  const submits = (el) =>
    (el.tagName === "BUTTON" && el.form && (el.getAttribute("type") || "submit").toLowerCase() === "submit") ||
    (el.tagName === "INPUT" && ["submit", "image"].includes((el.getAttribute("type") || "").toLowerCase()));
  let marked = 0;
  for (const el of document.querySelectorAll(selector)) {
    if (el.hasAttribute(mark) || !dom.inLightDom(el)) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0 || dom.isInvisible(el) || dom.isInertOrHidden(el)) continue;
    if (el.matches(":disabled") || navigates(el) || submits(el)) continue;
    el.setAttribute(mark, String(batch));
    marked++;
  }
  return marked;
}

/** Runs INSIDE the page: did the disclosure open? */
export function isExpanded(el) {
  if (el.tagName === "SUMMARY") return Boolean(el.parentElement?.open);
  return el.getAttribute("aria-expanded") === "true";
}

/**
 * @param {import("playwright").Page} page
 * @param {{ inFlow?: boolean, overlays?: boolean, max?: number }} options
 * @returns {Promise<{ opened: string[], refused: string[], navigatedBy: string | null }>}
 */
export async function expandCollapsibles(page, { inFlow = true, overlays = false, max = 20 } = {}) {
  const outcome = { opened: [], refused: [], navigatedBy: null };
  const startUrl = page.url();
  const selectors = [inFlow && IN_FLOW_SELECTOR, overlays && OVERLAY_SELECTOR].filter(Boolean);
  let batch = 0;
  let attempts = 0;
  for (const selector of selectors) {
    // Each opened parent can reveal nested disclosures: mark again until nothing new.
    for (;;) {
      batch++;
      const marked = await page.evaluate(markCollapsibles, { selector, batch, mark: MARK });
      if (marked === 0) break;
      for (const handle of await page.$$(`[${MARK}="${batch}"]`)) {
        if (attempts++ >= max) return outcome;
        const label = await handle.evaluate((el) => window.__qaSweepDom.label(el));
        const opened = await openOne(page, handle);
        if (page.url() !== startUrl) {
          outcome.navigatedBy = label;
          return outcome;
        }
        (opened ? outcome.opened : outcome.refused).push(label);
      }
    }
  }
  return outcome;
}

async function openOne(page, handle) {
  try {
    await handle.click({ timeout: CLICK_TIMEOUT_MS });
    await page.waitForTimeout(AFTER_CLICK_MS);
    if (await handle.evaluate(isExpanded)) return true;
  } catch {
    // covered, detached or not clickable: recover below
  }
  await page.keyboard.press("Escape").catch(() => {});
  return false;
}
