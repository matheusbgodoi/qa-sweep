/**
 * Runs a states scenario's steps and reports exactly how far it got: whether
 * the trigger was found (and why not), the first failing `expect`, the trigger
 * element and whether it held focus when activated, and the lab latency of
 * every click/fill/press.
 */

import { pageNow, readInteractionEntries, worstInteraction } from "../probes/interaction-latency.js";
import { pageSignature, snapshotLayers } from "../probes/layer-snapshot.js";
import { gotoAndSettle } from "./browser.js";
import { joinUrl, routeFromUrl } from "./urls.js";
import { resolveWorstToken } from "./worst-case-data.js";

const STEP_SETTLE_MS = 600;
const ACTION_TIMEOUT_MS = 6000;
const EXPECT_TIMEOUT_MS = 4000;

/**
 * The first VISIBLE element matching a step target. Responsive pages often
 * render a hidden desktop (or mobile) copy of a control before the visible one.
 *
 * @param {import("playwright").Page} page
 * @param {{ css?: string, text?: string, role?: string, name?: string }} target
 */
export function locate(page, target) {
  return allMatches(page, target).filter({ visible: true }).first();
}

function allMatches(page, target) {
  if (target.css) return page.locator(target.css);
  if (target.role) return page.getByRole(/** @type {any} */ (target.role), target.name ? { name: target.name } : {});
  return page.getByText(target.text ?? "", { exact: false });
}

/** css "x" / role button "Save" / text "Open" — for messages. */
export function describeTarget(target) {
  if (target.css) return `css "${target.css}"`;
  if (target.role) return `role ${target.role}${target.name ? ` "${target.name}"` : ""}`;
  return `text "${target.text ?? ""}"`;
}

/** Why a target cannot be acted on: "no element matched …" or "… matched N element(s), none visible". */
async function missingTargetReason(page, target) {
  const count = await allMatches(page, target)
    .count()
    .catch(() => 0);
  if (count === 0) return `no element matched ${describeTarget(target)}`;
  return `${describeTarget(target)} matched ${count} element(s), none visible`;
}

/**
 * Glob on a route: `*` matches within one path segment, `**` across segments;
 * everything else is literal.
 *
 * @param {string} glob
 */
export function routeGlob(glob) {
  const source = glob
    .split("**")
    .map((part) =>
      part
        .split("*")
        .map((literal) => literal.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
        .join("[^/]*"),
    )
    .join(".*");
  return new RegExp(`^${source}$`);
}

/** null when the expectation holds, else what was expected. */
async function unmetExpectation(page, expect, config) {
  const timeout = EXPECT_TIMEOUT_MS;
  if (expect.visible) {
    const ok = await locate(page, expect.visible)
      .waitFor({ state: "visible", timeout })
      .then(() => true)
      .catch(() => false);
    if (!ok) return `expected ${describeTarget(expect.visible)} to be visible`;
  }
  if (expect.hidden) {
    const ok = await locate(page, expect.hidden)
      .waitFor({ state: "hidden", timeout })
      .then(() => true)
      .catch(() => false);
    if (!ok) return `expected ${describeTarget(expect.hidden)} to be hidden`;
  }
  if (expect.text) {
    const ok = await locate(page, { text: expect.text })
      .waitFor({ state: "visible", timeout })
      .then(() => true)
      .catch(() => false);
    if (!ok) return `expected the text "${expect.text}" to be visible`;
  }
  if (expect.url) {
    const pattern = routeGlob(expect.url);
    const deadline = Date.now() + timeout;
    let route = routeFromUrl(page.url(), config.baseUrl);
    while (!pattern.test(route ?? "") && Date.now() < deadline) {
      await page.waitForTimeout(100);
      route = routeFromUrl(page.url(), config.baseUrl);
    }
    if (!pattern.test(route ?? "")) return `expected the route to match ${expect.url}, got ${route ?? page.url()}`;
  }
  return null;
}

/**
 * Activates the trigger and reports whether it held focus at that moment.
 * With `byKeyboard`, a focusable trigger is activated with focus() + Enter
 * (WebKit does not focus a clicked button, so focus restoration could not be
 * judged); when Enter changes nothing (a click-only control), it is clicked.
 */
async function activateTrigger(page, locator, { byKeyboard }) {
  const handle = await locator.elementHandle({ timeout: ACTION_TIMEOUT_MS });
  if (byKeyboard) {
    const focused = await handle.evaluate((el) => {
      el.focus();
      const active = window.__qaSweepDom.deepActiveElement();
      return el === active || el.contains(active);
    });
    if (focused) {
      const before = await pageSignature(page);
      await page.keyboard.press("Enter");
      await page.waitForTimeout(STEP_SETTLE_MS);
      if ((await pageSignature(page)) !== before) return { handle, heldFocus: true, settled: true };
    }
  }
  await handle.evaluate((el) => {
    window.__qaSweepTriggerFocus = false;
    const record = () => {
      const active = window.__qaSweepDom.deepActiveElement();
      window.__qaSweepTriggerFocus = el === active || el.contains(active);
    };
    document.addEventListener("click", record, { capture: true, once: true });
  });
  await locator.click({ timeout: ACTION_TIMEOUT_MS });
  const heldFocus = await page.evaluate(() => window.__qaSweepTriggerFocus === true).catch(() => false);
  return { handle, heldFocus, settled: false };
}

/**
 * @typedef {{ triggered: boolean, notTriggered: { step: number, reason: string } | null,
 *   expectation: { step: number, message: string } | null,
 *   trigger: { handle: import("playwright").ElementHandle, label: string, heldFocus: boolean } | null,
 *   lastActionWasClick: boolean, signatureBeforeLastClick: string | null,
 *   interactions: Array<{ step: number, action: string, durationMs: number, processingMs: number }> }} StepsOutcome
 */

/**
 * Executes the scenario steps (1-based numbering in messages). Stops at the
 * first trigger that is not visible (the state was NOT audited) or the first
 * `expect` that does not hold. Takes the visible-layer snapshot before the
 * steps and again after every `goto`.
 *
 * @param {import("playwright").Page} page
 * @param {Array<Record<string, any>>} steps
 * @param {Record<string, any>} config
 * @param {{ activateByKeyboard?: boolean }} [options]
 * @returns {Promise<StepsOutcome>}
 */
export async function runSteps(page, steps, config, { activateByKeyboard = false } = {}) {
  const outcome = {
    triggered: true,
    notTriggered: null,
    expectation: null,
    trigger: null,
    lastActionWasClick: false,
    signatureBeforeLastClick: null,
    interactions: [],
  };
  const lastClick = steps.findLastIndex((step) => "click" in step);
  await snapshotLayers(page);
  for (const [index, step] of steps.entries()) {
    const number = index + 1;
    if ("wait" in step) {
      await page.waitForTimeout(step.wait);
      continue;
    }
    if (!("expect" in step)) outcome.lastActionWasClick = false;
    if ("offline" in step) {
      await page.context().setOffline(step.offline);
      await page.waitForTimeout(STEP_SETTLE_MS);
      continue;
    }
    if ("goto" in step) {
      await gotoAndSettle(page, joinUrl(config.baseUrl, step.goto), config);
      await snapshotLayers(page);
      continue;
    }
    if ("expect" in step) {
      const message = await unmetExpectation(page, step.expect, config);
      if (!message) continue;
      outcome.expectation = { step: number, message };
      return outcome;
    }
    const started = await pageNow(page);
    const action = await performAction(page, step, number, {
      isTrigger: index === lastClick,
      byKeyboard: activateByKeyboard,
      outcome,
    });
    if (!action) return outcome;
    await recordLatency(page, outcome, { number, label: action, started });
  }
  return outcome;
}

/** click / fill / press. Returns the action label, or null when the target could not be acted on. */
async function performAction(page, step, number, { isTrigger, byKeyboard, outcome }) {
  if ("press" in step) {
    await page.keyboard.press(step.press);
    await page.waitForTimeout(STEP_SETTLE_MS);
    return `press ${step.press}`;
  }
  const kind = "click" in step ? "click" : "fill";
  const target = step[kind];
  const locator = locate(page, target);
  if (!(await locator.isVisible().catch(() => false))) {
    outcome.triggered = false;
    outcome.notTriggered = { step: number, reason: await missingTargetReason(page, target) };
    return null;
  }
  await locator.scrollIntoViewIfNeeded().catch(() => {});
  const label = `${kind} ${describeTarget(target)}`;
  try {
    if (kind === "fill") await locator.fill(resolveWorstToken(step.value), { timeout: ACTION_TIMEOUT_MS });
    else if (isTrigger) {
      outcome.signatureBeforeLastClick = await pageSignature(page);
      const activation = await activateTrigger(page, locator, { byKeyboard });
      outcome.trigger = { handle: activation.handle, label: describeTarget(target), heldFocus: activation.heldFocus };
      outcome.lastActionWasClick = true;
      if (activation.settled) return label;
    } else {
      await locator.click({ timeout: ACTION_TIMEOUT_MS });
      outcome.lastActionWasClick = true;
    }
  } catch (error) {
    outcome.triggered = false;
    outcome.notTriggered = {
      step: number,
      reason: `${label} failed: ${String(error?.message ?? error)
        .split("\n")[0]
        .slice(0, 160)}`,
    };
    return null;
  }
  await page.waitForTimeout(STEP_SETTLE_MS);
  return label;
}

async function recordLatency(page, outcome, { number, label, started }) {
  if (started === null) return;
  const ended = await pageNow(page);
  if (ended === null || ended < started) return; // the step navigated: another document's clock
  const worst = worstInteraction(await readInteractionEntries(page), started, ended);
  if (worst) outcome.interactions.push({ step: number, action: label, ...worst });
}
