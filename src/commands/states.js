import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { runAxe } from "../lib/axe.js";
import {
  assertServerReachable,
  collectPageErrors,
  createQaContext,
  createResilientBrowser,
  gotoAndSettle,
  joinUrl,
  loadPlaywright,
  mapPool,
} from "../lib/browser.js";
import { runCheck } from "../lib/command.js";
import { stateFindings } from "../lib/findings.js";
import { STATE_PROFILES, viewportContextOptions, withOrientation } from "../lib/profiles.js";
import { recordSection } from "../lib/report.js";
import { finding } from "../lib/rules.js";
import { measureLayer } from "../probes/layer-probe.js";

/** Fraction of the viewport left when an on-screen keyboard is open. */
const KEYBOARD_VISIBLE_FRACTION = 0.45;
const DIALOG_SELECTOR = '[role="dialog"], [role="alertdialog"], dialog[open]';

/**
 * Audits states that only exist after an interaction: modals, sheets,
 * accordions, confirm dialogs. Measures the DIALOG, not the page, and runs
 * axe-core inside it.
 *
 * @param {Record<string, any>} config
 * @param {{ only?: string[], log?: (line: string) => void, run?: import("../lib/report.js").Run }} [io]
 */
export function runStates(config, { only = [], ...io } = {}) {
  return runCheck(config, io, async (run, log) => {
    const scenarios = config.states.filter((s) => only.length === 0 || only.includes(s.name));
    if (scenarios.length === 0) {
      log('→ states · skipped: no "states" in the config (see `qa-sweep init`).');
      return;
    }
    await assertServerReachable(config.baseUrl);
    const { devices } = loadPlaywright();
    const profiles = withOrientation(config.profiles.states ?? STATE_PROFILES, config.orientation);

    for (const engine of config.engines) {
      log(`→ states · ${engine} · ${scenarios.length} scenario(s)`);
      const jobs = scenarios.flatMap((scenario) =>
        profiles
          .filter(
            (p) => !scenario.only || scenario.only.some((name) => p.name === name || p.name === `${name}-landscape`),
          )
          .map((profile) => ({ scenario, profile })),
      );
      const browser = await createResilientBrowser(engine);
      let rows;
      try {
        rows = await mapPool(jobs, config.workers, async ({ scenario, profile }) => {
          const result = await auditOne({ browser, engine, scenario, profile, devices, config });
          return {
            heading: `${scenario.name} (${scenario.route}) @ ${profile.name}, ${engine}`,
            route: scenario.route,
            profile: profile.name,
            engine,
            url: joinUrl(config.baseUrl, scenario.route),
            findings: [...stateFindings(result), ...result.axe],
            screenshots: result.screenshot ? [result.screenshot] : [],
            raw: result,
          };
        });
      } finally {
        await browser.close();
      }
      recordSection(
        run,
        { command: "states", name: `states-${engine}`, title: `Interaction states (${engine})`, rows },
        log,
      );
    }
  });
}

async function auditOne({ browser, engine, scenario, profile, devices, config }) {
  const context = await createQaContext(await browser.get(), viewportContextOptions(profile, devices), config);
  const page = await context.newPage();
  const errors = collectPageErrors(page);
  const result = {
    scenario: scenario.name,
    route: scenario.route,
    engine,
    profile: profile.name,
    touch: profile.touch,
    triggered: true,
    measurement: null,
    withKeyboard: null,
    escapeCloses: null,
    axe: [],
    screenshot: null,
    errors,
    failure: null,
  };
  const probeOptions = { ignoreSelectors: config.ignoreSelectors, minTapTarget: config.minTapTarget };
  try {
    await gotoAndSettle(page, joinUrl(config.baseUrl, scenario.route), config);
    result.triggered = await runSteps(page, scenario.steps ?? [], config);
    result.measurement = await page.evaluate(measureLayer, probeOptions);

    if (result.triggered && scenario.a11y !== false && config.checks.includes("a11y")) {
      const include = result.measurement?.isDialog ? DIALOG_SELECTOR : undefined;
      result.axe = await runAxe(page, config.a11y, { include, label: include ? "in the dialog" : "" }).catch(
        (error) => [finding("a11y/axe-failed", String(error).split("\n")[0].slice(0, 200))],
      );
    }

    if (result.measurement?.isDialog) {
      // iOS does not shrink the CSS viewport for the keyboard, it shrinks the
      // VISUAL viewport. Shrinking the height is the honest approximation: does
      // the primary action still fit when ~45% of the screen is left?
      const viewport = page.viewportSize();
      await page.setViewportSize({
        width: viewport.width,
        height: Math.round(viewport.height * KEYBOARD_VISIBLE_FRACTION),
      });
      await page.waitForTimeout(400);
      result.withKeyboard = await page.evaluate(measureLayer, probeOptions);
      await page.setViewportSize(viewport);
      await page.waitForTimeout(300);
    }

    const shotDir = join(config.outDir, "states", scenario.name);
    mkdirSync(shotDir, { recursive: true });
    result.screenshot = join(shotDir, `${engine}-${profile.name}.png`);
    await page.screenshot({ path: result.screenshot });

    if (result.measurement?.isDialog && scenario.escapeCloses !== false) {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(400);
      result.escapeCloses = await page.evaluate((selector) => !document.querySelector(selector), DIALOG_SELECTOR);
    }
  } catch (error) {
    result.failure = String(error).split("\n")[0].slice(0, 200);
  } finally {
    await context.close().catch(() => {});
  }
  return result;
}

/**
 * Executes the scenario steps. Returns false as soon as a trigger is not
 * visible: a state that never opened must not be reported as clean.
 *
 * @param {import("playwright").Page} page
 * @param {Array<Record<string, any>>} steps
 * @param {Record<string, any>} config
 */
export async function runSteps(page, steps, config) {
  for (const step of steps) {
    if ("wait" in step) {
      await page.waitForTimeout(step.wait);
      continue;
    }
    if ("press" in step) {
      await page.keyboard.press(step.press);
      continue;
    }
    if ("goto" in step) {
      await gotoAndSettle(page, joinUrl(config.baseUrl, step.goto), config);
      continue;
    }
    const action = "click" in step ? "click" : "fill";
    const locator = locate(page, step[action]);
    if (!(await locator.isVisible().catch(() => false))) return false;
    await locator.scrollIntoViewIfNeeded().catch(() => {});
    try {
      if (action === "click") await locator.click({ timeout: 6000 });
      else await locator.fill(step.value, { timeout: 6000 });
    } catch {
      return false;
    }
    await page.waitForTimeout(600);
  }
  return true;
}

/** @param {import("playwright").Page} page @param {{ css?: string, text?: string, role?: string, name?: string }} target */
export function locate(page, target) {
  if (target.css) return page.locator(target.css).first();
  if (target.role)
    return page.getByRole(/** @type {any} */ (target.role), target.name ? { name: target.name } : {}).first();
  return page.getByText(target.text ?? "", { exact: false }).first();
}
