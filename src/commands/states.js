import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  assertServerReachable,
  collectPageErrors,
  createQaContext,
  createResilientBrowser,
  gotoAndSettle,
  joinUrl,
  loadPlaywright,
} from "../lib/browser.js";
import { stateFindings } from "../lib/findings.js";
import { STATE_PROFILES, viewportContextOptions } from "../lib/profiles.js";
import { writeReport } from "../lib/report.js";
import { measureLayer } from "../probes/layer-probe.js";

/** Fraction of the viewport left when an on-screen keyboard is open. */
const KEYBOARD_VISIBLE_FRACTION = 0.45;

/**
 * Audits states that only exist after an interaction: modals, sheets,
 * accordions, confirm dialogs. Measures the DIALOG, not the page.
 *
 * @param {ReturnType<typeof import("../lib/config.js").mergeConfig>} config
 * @param {{ only?: string[], log?: (line: string) => void }} [options]
 */
export async function runStates(config, { only = [], log = console.log } = {}) {
  const scenarios = config.states.filter((s) => only.length === 0 || only.includes(s.name));
  if (scenarios.length === 0) {
    log('No states to audit. Add entries to "states" in qa-sweep.config.json (see `qa-sweep init`).');
    return 0;
  }
  await assertServerReachable(config.baseUrl);
  const { devices } = loadPlaywright();
  const profiles = config.profiles.states ?? STATE_PROFILES;
  let failing = 0;

  for (const engine of config.engines) {
    log(`→ states · ${engine} · ${scenarios.length} scenario(s)`);
    const browser = await createResilientBrowser(engine);
    const rows = [];
    try {
      for (const scenario of scenarios) {
        for (const profile of profiles) {
          if (scenario.only && !scenario.only.includes(profile.name)) continue;
          const result = await auditOne({ browser, engine, scenario, profile, devices, config });
          rows.push({
            heading: `${scenario.name} (${scenario.route}) @ ${profile.name}, ${engine}`,
            findings: stateFindings(result),
            raw: result,
          });
        }
      }
    } finally {
      await browser.close();
    }
    failing += writeReport({
      outDir: config.outDir,
      name: `states-${engine}`,
      title: `Interaction states (${engine})`,
      rows,
      log,
    }).failing;
  }
  return failing === 0 ? 0 : 1;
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
    errors,
    failure: null,
  };
  const probeOptions = { ignoreSelectors: config.ignoreSelectors, minTapTarget: config.minTapTarget };
  try {
    await gotoAndSettle(page, joinUrl(config.baseUrl, scenario.route), config);
    result.triggered = await runSteps(page, scenario.steps ?? []);
    result.measurement = await page.evaluate(measureLayer, probeOptions);

    if (result.measurement?.isDialog) {
      // iOS does not shrink the CSS viewport for the keyboard, it shrinks the
      // VISUAL viewport. Shrinking the height is the honest approximation: does
      // the primary action still fit when ~45% of the screen is left?
      await page.setViewportSize({
        width: profile.width,
        height: Math.round(profile.height * KEYBOARD_VISIBLE_FRACTION),
      });
      await page.waitForTimeout(400);
      result.withKeyboard = await page.evaluate(measureLayer, probeOptions);
      await page.setViewportSize({ width: profile.width, height: profile.height });
      await page.waitForTimeout(300);
    }

    const shotDir = join(config.outDir, "states", scenario.name);
    mkdirSync(shotDir, { recursive: true });
    await page.screenshot({ path: join(shotDir, `${engine}-${profile.name}.png`) });

    if (result.measurement?.isDialog && scenario.escapeCloses !== false) {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(400);
      result.escapeCloses = await page.evaluate(
        () => !document.querySelector('[role="dialog"], [role="alertdialog"], dialog[open]'),
      );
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
 */
export async function runSteps(page, steps) {
  for (const step of steps) {
    if ("wait" in step) {
      await page.waitForTimeout(step.wait);
      continue;
    }
    if ("press" in step) {
      await page.keyboard.press(step.press);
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
function locate(page, target) {
  if (target.css) return page.locator(target.css).first();
  if (target.role)
    return page.getByRole(/** @type {any} */ (target.role), target.name ? { name: target.name } : {}).first();
  return page.getByText(target.text ?? "", { exact: false }).first();
}
