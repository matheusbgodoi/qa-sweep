import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { runAxe } from "../lib/axe.js";
import {
  assertServerReachable,
  createQaContext,
  createResilientBrowser,
  joinUrl,
  loadPlaywright,
  mapPool,
  progressLogger,
} from "../lib/browser.js";
import { runCheck } from "../lib/command.js";
import { ConfigError } from "../lib/config.js";
import { failureMessage, layerNoun, notAuditedFinding, stateFindings } from "../lib/findings.js";
import { applyNetworkMocks, loadNetworkMocks } from "../lib/network-mocks.js";
import { preflightStyles } from "../lib/preflight.js";
import { STATE_PROFILES, viewportContextOptions, withOrientation } from "../lib/profiles.js";
import { recordSection } from "../lib/report.js";
import { finding } from "../lib/rules.js";
import { openScreen } from "../lib/screen.js";
import { screenshotExtension, screenshotOptions } from "../lib/screenshots.js";
import { locate, runSteps } from "../lib/state-steps.js";
import { installInteractionObserver } from "../probes/interaction-latency.js";
import { walkKeyFor } from "../probes/keyboard-walk.js";
import { measureActionReach, measureLayer } from "../probes/layer-probe.js";
import { findOpenedLayer, installLayerHelpers, isLayerOpen, pageSignature } from "../probes/layer-snapshot.js";
import { installLayoutHelpers, RUNNING_TEXT_RATIO } from "../probes/layout-helpers.js";
import { installVisualViewportControl, VISIBLE_FRACTION } from "../probes/visual-viewport.js";
import { attachSignals } from "../signals/index.js";

/** Fraction of the viewport left by an Android-style keyboard (`keyboard: layout-viewport`, the 1.0 emulation). */
const LAYOUT_KEYBOARD_FRACTION = 0.45;
const LAYER_ATTRIBUTE = "data-qa-sweep-layer";
const KEYBOARD_SETTLE_MS = 400;
const ESCAPE_SETTLE_MS = 400;
/** Tab presses with a full-screen layer open: enough to leave a short menu that does not keep focus. */
const FOCUS_ESCAPE_TABS = 5;
const TAB_SETTLE_MS = 60;

/**
 * Audits states that only exist after an interaction: modals, sheets,
 * accordions, confirm dialogs, and data states produced by network mocks
 * (error, empty, many, worst-case, slow). Measures the LAYER the steps opened,
 * not the page, and runs axe-core inside it.
 *
 * @param {Record<string, any>} config
 * @param {{ only?: string[], log?: (line: string) => void, run?: import("../lib/report.js").Run }} [io]
 * @throws {ConfigError} when `only` or a scenario's `only` names nothing that exists
 */
export async function runStates(config, { only = [], ...io } = {}) {
  const scenarios = selectScenarios(config.states, only);
  const profiles = withOrientation(config.profiles.states ?? STATE_PROFILES, config.orientation);
  assertScenarioProfiles(scenarios, profiles);
  const mocksByScenario = new Map(scenarios.map((s) => [s.name, loadNetworkMocks(s.network)]));

  return runCheck(config, io, async (run, log) => {
    if (scenarios.length === 0) {
      log('→ states · skipped: no "states" in the config (see `qa-sweep init`).');
      return;
    }
    await assertServerReachable(config.baseUrl, fetch, config);
    const { devices } = loadPlaywright();

    for (const engine of config.engines) {
      log(`→ states · ${engine} · ${scenarios.length} scenario(s)`);
      const jobs = scenarios.flatMap((scenario) =>
        profiles
          .filter((p) => runsOn(scenario, p))
          .map((profile, index) => ({ scenario, profile, firstProfile: index === 0 })),
      );
      const browser = await createResilientBrowser(engine, { run, classicScrollbars: config.classicScrollbars });
      let rows;
      try {
        await preflightStyles(run, engine, browser, config);
        const onProgress = progressLogger(log, `states · ${engine}`, jobs.length);
        rows = await mapPool(
          jobs,
          config.workers,
          async ({ scenario, profile, firstProfile }) => {
            const mocks = mocksByScenario.get(scenario.name);
            const result = await auditOne({ browser, engine, scenario, mocks, profile, firstProfile, devices, config });
            const variant = mocks.length ? `mocked: ${mocks.length} route(s)` : undefined;
            return {
              heading: `${scenario.name} (${scenario.route})${variant ? ` [${variant}]` : ""} @ ${profile.name}, ${engine}`,
              route: scenario.route,
              state: scenario.name,
              ...(variant ? { variant } : {}),
              profile: profile.name,
              engine,
              url: joinUrl(config.baseUrl, scenario.route),
              findings: rowFindings(result),
              screenshots: result.screenshot ? [result.screenshot] : [],
              ...(result.blockedOrigins.length ? { blockedOrigins: result.blockedOrigins } : {}),
              metrics: { interactions: result.interactions },
              raw: result,
            };
          },
          { onProgress },
        );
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

/** The scenarios named in `only` (all when empty); an unknown name is a config error, not a silent pass. */
function selectScenarios(states, only) {
  if (only.length === 0) return states;
  const names = new Set(states.map((s) => s.name));
  const unknown = only.filter((name) => !names.has(name));
  if (unknown.length)
    throw new ConfigError(
      `--only: no state named ${unknown.map((n) => `"${n}"`).join(", ")}. States in the config: ${
        states.map((s) => s.name).join(", ") || "(none)"
      }`,
    );
  return states.filter((s) => only.includes(s.name));
}

const runsOn = (scenario, profile) =>
  !scenario.only || scenario.only.some((name) => profile.name === name || profile.name === `${name}-landscape`);

/** A scenario's `only` that names no profile would never run: a config error. */
function assertScenarioProfiles(scenarios, profiles) {
  for (const scenario of scenarios) {
    const unknown = (scenario.only ?? []).filter((name) => !profiles.some((p) => runsOn({ only: [name] }, p)));
    if (unknown.length)
      throw new ConfigError(
        `states "${scenario.name}": only names no profile: ${unknown.join(", ")}. Profiles: ${profiles.map((p) => p.name).join(", ")}`,
      );
  }
}

/** A screen that is not the requested one has exactly one finding: run/not-audited. */
function rowFindings(result) {
  if (result.screen && !result.screen.audited) return [notAuditedFinding(result.screen)];
  return [...stateFindings(result), ...result.axe, ...result.signals];
}

/** "visual-viewport" (iOS), "layout-viewport" (Android resizes-content) or null. Only touch profiles have a keyboard. */
function keyboardModeFor(setting = "auto", profile) {
  if (setting === "off" || !profile.touch) return null;
  return setting === "layout-viewport" ? "layout-viewport" : "visual-viewport";
}

function emptyResult(scenario, engine, profile) {
  return {
    scenario: scenario.name,
    route: scenario.route,
    engine,
    profile: profile.name,
    touch: profile.touch,
    triggered: true,
    notTriggered: null,
    expectation: null,
    measurement: null,
    layerKind: null,
    nothingChanged: false,
    withKeyboard: null,
    keyboardReach: null,
    escapeCloses: null,
    escapeClosedCount: 0,
    focus: null,
    focusEscape: null,
    skeleton: null,
    scrollLockShift: null,
    interactions: [],
    reportLatency: false,
    axe: [],
    screenshot: null,
    screen: null,
    signals: [],
    blockedOrigins: [],
    failure: null,
  };
}

async function auditOne({ browser, engine, scenario, mocks, profile, firstProfile, devices, config }) {
  const context = await createQaContext(await browser.get(), viewportContextOptions(profile, devices), config);
  const keyboardMode = keyboardModeFor(scenario.keyboard, profile);
  await context.addInitScript(installLayerHelpers);
  await context.addInitScript(installLayoutHelpers, { runningTextRatio: RUNNING_TEXT_RATIO });
  await context.addInitScript(installInteractionObserver);
  if (keyboardMode === "visual-viewport") await context.addInitScript(installVisualViewportControl);
  const page = await context.newPage();
  const network = await applyNetworkMocks(page, mocks, config);
  // A copy whose console.ignore gains the induced failures just before collect() reads it.
  const signalConfig = { ...config, console: { ...config.console, ignore: [...(config.console?.ignore ?? [])] } };
  const signals = await attachSignals(page, {
    config: signalConfig,
    engine,
    profile: profile.name,
    firstProfile,
    route: scenario.route,
    phase: "states",
    baseUrl: config.baseUrl,
  });
  const result = emptyResult(scenario, engine, profile);
  result.reportLatency = config.workers === 1 && engine === "chromium";
  const probeOptions = {
    ignoreSelectors: config.ignoreSelectors,
    minTapTarget: config.minTapTarget,
    minTapTargetAA: config.minTapTargetAA,
  };
  try {
    result.screen = await openScreen(page, { route: scenario.route, config });
    if (!result.screen.audited) return result;
    result.skeleton = await measureSkeleton(page, network, null, config);
    const scrollLock = trackScrollLock(config, engine, profile) ? await leftEdge(page) : null;

    const steps = await runSteps(page, scenario.steps ?? [], config, { activateByKeyboard: !profile.touch });
    result.triggered = steps.triggered;
    result.notTriggered = steps.notTriggered;
    result.expectation = steps.expectation;
    result.interactions = steps.interactions;

    const opened =
      steps.triggered && !steps.expectation
        ? await auditOpenedState(
            page,
            { scenario, steps, network, scrollLock, keyboardMode, probeOptions, config },
            result,
          )
        : null;
    await takeScreenshot(page, config, scenario, engine, profile, result);
    await endShiftRecording(page);
    const stillOpen = opened?.layer ? await checkFocusEscape(page, opened, engine, scenario, result) : false;
    if (stillOpen && scenario.escapeCloses !== false) await checkEscape(page, opened, steps.trigger, scenario, result);
    const wentOffline = (scenario.steps ?? []).some((step) => step.offline === true);
    signalConfig.console.ignore.push(...inducedConsolePatterns(network.failedUrls, wentOffline));
    result.signals = withoutInducedFailures(await signals.collect(), network.mockedFailures, wentOffline);
  } catch (error) {
    result.failure = failureMessage(error);
  } finally {
    result.blockedOrigins = [...(context.__qaSweepBlocked ?? [])];
    await context.close().catch(() => {});
  }
  return result;
}

/** Measures the state the steps opened: layer, focus, scroll lock, skeleton, axe and keyboard. */
async function auditOpenedState(
  page,
  { scenario, steps, network, scrollLock, keyboardMode, probeOptions, config },
  result,
) {
  const opened = await findOpenedLayer(page);
  const { layer } = opened;
  result.layerKind = opened.kind;
  result.nothingChanged =
    steps.lastActionWasClick && !layer && (await pageSignature(page)) === steps.signatureBeforeLastClick;
  result.focus = await focusAfterOpen(page, opened, steps.trigger, scenario);
  if (layer && scrollLock) {
    const after = await leftEdge(page);
    if (after && Math.abs(after.left - scrollLock.left) >= 1)
      result.scrollLockShift = { target: scrollLock.target, before: scrollLock.left, after: after.left };
  }
  result.skeleton ??= await measureSkeleton(page, network, layer, config);
  result.measurement = await page.evaluate(measureLayer, { layer, ...probeOptions });
  if (scenario.a11y !== false && config.checks.includes("a11y")) result.axe = await axeInLayer(page, opened, config);
  if (layer && keyboardMode && result.measurement.hasTextField) {
    await endShiftRecording(page);
    Object.assign(result, await keyboardPass(page, layer, scenario, keyboardMode, probeOptions));
  }
  return opened;
}

/**
 * The layout-shift signal judges what the page does after the steps; the
 * emulated keyboard and the Escape press that follow are qa-sweep's own
 * actions (a real keyboard opens after a tap), so shifts stop counting here.
 */
function endShiftRecording(page) {
  return page.evaluate(() => window.__qaSweepVitals?.endShifts()).catch(() => {});
}

/**
 * Focus right after the steps: inside the modal dialog that opened? Fallen to
 * <body> although the trigger held focus? A trigger from a document the steps
 * navigated away from is not judged.
 */
async function focusAfterOpen(page, opened, trigger, scenario) {
  if (scenario.expectFocus === false) return null;
  const state = await page
    .evaluate(
      ({ layer, triggerElement }) => {
        const active = window.__qaSweepDom.deepActiveElement();
        return {
          sameDocument: !triggerElement || triggerElement.ownerDocument === document,
          onBody: !active || active === document.body || active === document.documentElement,
          inLayer: layer ? window.__qaSweepLayers.containsComposed(layer, active) : null,
        };
      },
      { layer: opened.layer, triggerElement: trigger?.handle ?? null },
    )
    .catch(() => null);
  if (!state) return null;
  if (opened.layer && opened.modal) return { inLayer: state.inLayer, trigger: trigger?.label };
  return { lost: Boolean(trigger?.heldFocus && state.sameDocument && state.onBody), trigger: trigger?.label };
}

async function axeInLayer(page, { layer, kind }, config) {
  if (layer) await layer.evaluate((el, name) => el.setAttribute(name, ""), LAYER_ATTRIBUTE);
  const include = layer ? `[${LAYER_ATTRIBUTE}]` : undefined;
  try {
    return await runAxe(page, config.a11y, { include, label: include ? `in the ${layerNoun(kind)}` : "" });
  } catch (error) {
    return [finding("a11y/axe-failed", String(error).split("\n")[0].slice(0, 200))];
  } finally {
    if (layer) await layer.evaluate((el, name) => el.removeAttribute(name), LAYER_ATTRIBUTE).catch(() => {});
  }
}

/**
 * Focuses the layer's first text field and opens the keyboard.
 * visual-viewport (iOS): the CSS viewport keeps its size, only visualViewport
 * shrinks — is the primary action still above the keyboard (or scrollable
 * into view)? layout-viewport (Android resizes-content): the viewport shrinks
 * and the layer is measured again.
 */
async function keyboardPass(page, layer, scenario, mode, probeOptions) {
  const focused = await layer.evaluate((el) => {
    const field = window.__qaSweepLayers.firstTextField(el);
    field?.focus();
    return Boolean(field);
  });
  if (!focused) return {};
  if (mode === "layout-viewport") {
    const viewport = page.viewportSize();
    await page.setViewportSize({
      width: viewport.width,
      height: Math.round(viewport.height * LAYOUT_KEYBOARD_FRACTION),
    });
    await page.waitForTimeout(KEYBOARD_SETTLE_MS);
    const withKeyboard = await page.evaluate(measureLayer, { layer, ...probeOptions });
    await page.setViewportSize(viewport);
    await page.waitForTimeout(KEYBOARD_SETTLE_MS);
    return { withKeyboard };
  }
  await page.evaluate((fraction) => window.__qaSweepKeyboard.open(fraction), VISIBLE_FRACTION);
  await page.waitForTimeout(KEYBOARD_SETTLE_MS);
  const visible = await page.evaluate(() => window.__qaSweepKeyboard.pan());
  await page.waitForTimeout(KEYBOARD_SETTLE_MS / 2);
  const action = scenario.primaryAction
    ? await locate(page, scenario.primaryAction)
        .elementHandle({ timeout: 1000 })
        .catch(() => null)
    : null;
  const keyboardReach = await page.evaluate(measureActionReach, {
    layer,
    action,
    visibleTop: visible.offsetTop,
    visibleBottom: visible.offsetTop + visible.height,
  });
  await page.evaluate(() => window.__qaSweepKeyboard.close());
  await page.waitForTimeout(KEYBOARD_SETTLE_MS / 2);
  return { keyboardReach };
}

async function takeScreenshot(page, config, scenario, engine, profile, result) {
  const shotDir = join(config.outDir, "states", scenario.name);
  mkdirSync(shotDir, { recursive: true });
  result.screenshot = join(shotDir, `${engine}-${profile.name}${screenshotExtension(config)}`);
  await page.screenshot({ path: result.screenshot, ...screenshotOptions(config) });
}

/**
 * With a layer covering most of the screen open, presses Tab a few times
 * (Alt+Tab in WebKit): does focus land outside the layer on an element hidden
 * under it (WCAG 2.4.11, 2.4.3)? A layer that already lost focus
 * (states/focus-not-in-dialog) is not judged again. Returns whether the layer
 * is still open: a menu that closes when focus leaves it has nothing left for
 * the Escape check.
 */
async function checkFocusEscape(page, opened, engine, scenario, result) {
  if (scenario.expectFocus === false || result.focus?.inLayer === false) return true;
  if (!(await opened.layer.evaluate(coversMostOfViewport).catch(() => false))) return true;
  for (let press = 0; press < FOCUS_ESCAPE_TABS && !result.focusEscape; press++) {
    await page.keyboard.press(walkKeyFor(engine));
    await page.waitForTimeout(TAB_SETTLE_MS);
    const hidden = await opened.layer.evaluate(focusedElementHiddenUnder).catch(() => null);
    if (hidden) result.focusEscape = { target: hidden };
  }
  return isLayerOpen(opened.layer);
}

/** Runs in the page: the layer covers at least half of the viewport. */
function coversMostOfViewport(layer) {
  const rect = layer.getBoundingClientRect();
  const width = Math.min(rect.right, innerWidth) - Math.max(rect.left, 0);
  const height = Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0);
  return width > 0 && height > 0 && width * height >= 0.5 * innerWidth * innerHeight;
}

/**
 * Runs in the page: the label of the focused element when it is outside
 * `layer` and something else is painted over its centre (the layer), else null.
 */
function focusedElementHiddenUnder(layer) {
  const dom = window.__qaSweepDom;
  const active = dom.deepActiveElement();
  if (!active || active === document.body || active === document.documentElement) return null;
  if (window.__qaSweepLayers.containsComposed(layer, active)) return null;
  const rect = active.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return null;
  const x = Math.min(Math.max(rect.left + rect.width / 2, 0), innerWidth - 1);
  const y = Math.min(Math.max(rect.top + rect.height / 2, 0), innerHeight - 1);
  const top = document.elementFromPoint(x, y);
  if (top && (active === top || active.contains(top) || top.contains(active))) return null;
  return dom.label(active);
}

/**
 * Presses Escape once: did the measured layer close (detached or hidden)? How
 * many of the layers the steps opened closed? Did focus return to the trigger
 * (only judged when the trigger held focus when it was activated)?
 */
async function checkEscape(page, opened, trigger, scenario, result) {
  await page.keyboard.press("Escape");
  await page.waitForTimeout(ESCAPE_SETTLE_MS);
  result.escapeCloses = !(await isLayerOpen(opened.layer));
  let closed = 0;
  for (const handle of opened.opened) if (!(await isLayerOpen(handle))) closed++;
  result.escapeClosedCount = closed;
  const judgeRestore =
    result.escapeCloses && opened.modal && scenario.expectFocus !== false && trigger?.heldFocus && result.focus;
  if (!judgeRestore) return;
  const restored = await trigger.handle
    .evaluate((el) => {
      if (!el.isConnected) return null;
      const active = window.__qaSweepDom.deepActiveElement();
      return el === active || el.contains(active);
    })
    .catch(() => null);
  if (restored !== null) result.focus.restored = restored;
}

/** Scroll lock is only visible with classic scrollbars: Chromium, desktop (non-touch) profiles. */
const trackScrollLock = (config, engine, profile) =>
  config.classicScrollbars && engine === "chromium" && !profile.touch;

/** Left edge of the page's <main> (else <header>), or null. */
function leftEdge(page) {
  return page.evaluate(() => {
    const el = document.querySelector("main") ?? document.querySelector("header");
    if (!el) return null;
    return { target: el.tagName.toLowerCase(), left: Math.round(el.getBoundingClientRect().left * 10) / 10 };
  });
}

/**
 * While a `delayMs` mock holds a response, measures the loading layout, waits
 * for the data and measures again (layer, else <main>, else <body>).
 */
async function measureSkeleton(page, network, layer, config) {
  if (network.held() === 0) return null;
  const measure = () =>
    page.evaluate(
      ({ layer: el }) => {
        const region = el ?? document.querySelector("main") ?? document.body;
        const box = window.__qaSweepLayers.unionBox(region);
        return {
          region: window.__qaSweepDom.label(region, { classes: 2, text: 0 }),
          height: box ? Math.round(box.bottom - box.top) : 0,
        };
      },
      { layer },
    );
  const held = await measure();
  await network.settled(config.navigationTimeoutMs);
  if (config.networkIdleTimeoutMs > 0)
    await page.waitForLoadState("networkidle", { timeout: config.networkIdleTimeoutMs }).catch(() => {});
  await page.waitForTimeout(config.settleMs);
  const loaded = await measure();
  return { region: held.region, heldHeight: held.height, loadedHeight: loaded.height };
}

const OFFLINE_ERROR = /INTERNET_DISCONNECTED|offline|network connection was lost/i;
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A request failure the scenario induced (its own mocks, or an `offline`
 * step) is the state under test, not an app bug.
 */
function withoutInducedFailures(findings, mockedFailures, wentOffline) {
  return findings.filter((f) => {
    if (f.rule !== "page/failed-request") return true;
    if (mockedFailures.has(f.target)) return false;
    return !(wentOffline && OFFLINE_ERROR.test(f.message));
  });
}

/** console.ignore patterns for the browser's own "Failed to load resource" lines about induced failures. */
function inducedConsolePatterns(failedUrls, wentOffline) {
  const patterns = [...failedUrls].map((url) => `^Failed to load resource: .*\\(${escapeRegExp(url)}`);
  if (wentOffline) patterns.push("^Failed to load resource: net::ERR_INTERNET_DISCONNECTED");
  return patterns;
}
