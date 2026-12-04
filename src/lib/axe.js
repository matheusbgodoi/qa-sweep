import { createRequire } from "node:module";
import { finding } from "./rules.js";

const require = createRequire(import.meta.url);

/** axe impact → qa-sweep severity. */
const SEVERITY_BY_IMPACT = { critical: "error", serious: "error", moderate: "warning", minor: "info" };

/** Longest wait for finite CSS/Web animations (fades, slide-ins) to end before axe runs. */
const SETTLE_CAP_MS = 2000;

/** A colour-contrast node must still fail this long after the first pass (fades in progress do not count). */
const CONTRAST_RECHECK_MS = 600;

const COLOR_CONTRAST = "color-contrast";

/**
 * Runs axe-core on the page's current state (open dialogs and menus first).
 *
 * Before axe: finite animations are given up to 2 s to finish. Colour-contrast
 * failures are re-checked once 600 ms later and only nodes that fail both
 * times are reported (text mid-fade is not a defect).
 *
 * @param {import("playwright").Page} page
 * @param {{ tags: string[], disableRules: string[], exclude: string[], reportIncomplete: boolean }} options
 * @param {{ include?: string, label?: string }} [scope]
 * @returns {Promise<import("./rules.js").Finding[]>}
 */
export async function runAxe(page, options, { include, label = "" } = {}) {
  await settleAnimations(page);
  const results = await analyze(page, options, include, axeRunOptions(options));
  const violations = await confirmContrast(page, options, include, results.violations);
  const prefix = label ? `${label}: ` : "";
  const findings = violations.map((violation) => axeFinding(violation, prefix));
  const errored = results.incomplete.filter((result) => result.error);
  const undecided = results.incomplete.filter((result) => !result.error);
  if (errored.length) findings.push(axeErrorsFinding(errored, prefix));
  if (options.reportIncomplete && undecided.length)
    findings.push(
      finding(
        "a11y/axe-incomplete",
        `${prefix}needs manual review: ${undecided.map((r) => `${r.id} (${r.nodes.length})`).join(", ")}`,
      ),
    );
  return findings;
}

/**
 * axe catches a rule that throws and files it under `incomplete` with an
 * `error`: those rules were NOT checked, which must not read as a pass.
 *
 * @param {any[]} errored incomplete results carrying `error`
 * @param {string} [prefix]
 */
export function axeErrorsFinding(errored, prefix = "") {
  const ids = errored.map((result) => result.id);
  const shown = ids.slice(0, 8).join(", ") + (ids.length > 8 ? ` (+${ids.length - 8} more)` : "");
  return finding(
    "a11y/axe-failed",
    `${prefix}${ids.length} axe rule(s) could not run and were not checked: ${shown} — ${errorMessage(errored[0])}`,
    { target: "axe" },
  );
}

function errorMessage(result) {
  return String(result.error?.message ?? result.error)
    .split("\n")[0]
    .slice(0, 160);
}

/**
 * The single axe `options` object. It must be built in one piece:
 * `AxeBuilder#options` REPLACES what `withTags`/`disableRules` set, so the
 * three are never chained.
 *
 * `target-size` (WCAG 2.2 SC 2.5.8, tag wcag22aa) ships disabled in axe-core,
 * so it is enabled explicitly whenever wcag22aa is requested and not disabled.
 *
 * @param {{ tags: string[], disableRules: string[] }} options
 * @returns {{ runOnly: { type: "tag", values: string[] }, rules: Record<string, { enabled: boolean }> }}
 */
export function axeRunOptions({ tags, disableRules }) {
  const rules = {};
  if (tags.includes("wcag22aa") && !disableRules.includes("target-size")) rules["target-size"] = { enabled: true };
  for (const rule of disableRules) rules[rule] = { enabled: false };
  return { runOnly: { type: "tag", values: [...tags] }, rules };
}

/**
 * Applies scope and run options to an AxeBuilder.
 *
 * @param {any} builder an `@axe-core/playwright` AxeBuilder
 * @param {{ exclude: string[] }} options
 * @param {string | undefined} include
 * @param {Record<string, unknown>} runOptions
 */
export function configureAxe(builder, { exclude }, include, runOptions) {
  if (include) builder.include(include);
  for (const selector of exclude) builder.exclude(selector);
  return builder.options(runOptions);
}

/**
 * Colour-contrast nodes that fail twice, 600 ms apart, as axe target strings.
 * Empty when `color-contrast` is disabled in the config.
 *
 * @param {import("playwright").Page} page
 * @param {{ disableRules: string[], exclude: string[] }} options
 * @returns {Promise<string[]>}
 */
export async function colorContrastTargets(page, options) {
  if (options.disableRules.includes(COLOR_CONTRAST)) return [];
  await settleAnimations(page);
  const first = await analyze(page, options, undefined, contrastOnly());
  const errored = first.incomplete.find((result) => result.error);
  if (errored) throw new Error(`axe color-contrast could not run: ${errorMessage(errored)}`);
  const [violation] = await confirmContrast(page, options, undefined, first.violations);
  return violation ? violation.nodes.map(nodeTarget) : [];
}

/**
 * Dark-mode-only contrast failures, per node: dark nodes absent from the light
 * run become ONE finding. A node failing in both themes is the light finding's job.
 *
 * @param {string[]} lightTargets
 * @param {string[]} darkTargets
 * @returns {import("./rules.js").Finding[]}
 */
export function darkOnlyContrast(lightTargets, darkTargets) {
  const light = new Set(lightTargets);
  const darkOnly = darkTargets.filter((target) => !light.has(target));
  if (!darkOnly.length) return [];
  const more = darkOnly.length > 5 ? ` (+${darkOnly.length - 5} more)` : "";
  return [
    finding(
      "a11y/axe/color-contrast",
      `dark mode: color-contrast — ${darkOnly.slice(0, 5).join(" | ")}${more} (prefers-color-scheme: dark only)`,
      { severity: "error", target: "dark:color-contrast" },
    ),
  ];
}

/**
 * Keeps only the colour-contrast nodes that the recheck also reports; drops
 * the violation when none is left. Other violations pass through. Pure.
 *
 * @param {any[]} violations first pass
 * @param {string[]} stillFailing targets the recheck reported
 * @returns {any[]}
 */
export function keepConfirmedContrast(violations, stillFailing) {
  const confirmed = new Set(stillFailing);
  return violations.flatMap((violation) => {
    if (violation.id !== COLOR_CONTRAST) return [violation];
    const nodes = violation.nodes.filter((node) => confirmed.has(nodeTarget(node)));
    return nodes.length ? [{ ...violation, nodes }] : [];
  });
}

/** @param {any} violation @param {string} prefix */
export function axeFinding(violation, prefix = "") {
  const targets = violation.nodes.slice(0, 3).map(nodeTarget);
  const more = violation.nodes.length > 3 ? ` (+${violation.nodes.length - 3} more)` : "";
  const summary = checkSummary(violation.nodes[0]);
  return finding(
    `a11y/axe/${violation.id}`,
    `${prefix}${violation.help} — ${targets.join(" | ")}${more}${summary ? ` — ${summary}` : ""} [${violation.impact ?? "n/a"}] ${violation.helpUrl}`,
    { severity: SEVERITY_BY_IMPACT[violation.impact] ?? "warning", target: targets[0] },
  );
}

/** axe's own explanation for a node (for colour contrast: the ratio and both colours). */
function checkSummary(node) {
  const check = node?.any?.[0] ?? node?.all?.[0] ?? node?.none?.[0];
  return check?.message ? String(check.message).replace(/\s+/g, " ").trim() : "";
}

function nodeTarget(node) {
  return node.target.join(" ");
}

function contrastOnly() {
  return { runOnly: { type: "rule", values: [COLOR_CONTRAST] } };
}

async function analyze(page, options, include, runOptions) {
  const { AxeBuilder } = require("@axe-core/playwright");
  return configureAxe(new AxeBuilder({ page }), options, include, runOptions).analyze();
}

async function confirmContrast(page, options, include, violations) {
  if (!violations.some((violation) => violation.id === COLOR_CONTRAST)) return violations;
  await page.waitForTimeout(CONTRAST_RECHECK_MS);
  const recheck = await analyze(page, options, include, contrastOnly());
  const stillFailing = recheck.violations.flatMap((violation) => violation.nodes.map(nodeTarget));
  return keepConfirmedContrast(violations, stillFailing);
}

/** Waits (capped) until no finite animation is running; infinite ones never settle and are ignored. */
async function settleAnimations(page) {
  await page
    .evaluate(async (capMs) => {
      if (typeof document.getAnimations !== "function") return;
      const busy = () =>
        document
          .getAnimations()
          .some(
            (animation) =>
              animation.playState === "running" &&
              animation.effect?.getComputedTiming?.().iterations !== Number.POSITIVE_INFINITY,
          );
      const deadline = performance.now() + capMs;
      while (busy() && performance.now() < deadline) await new Promise((done) => setTimeout(done, 100));
    }, SETTLE_CAP_MS)
    // Waiting is best effort: a page that breaks getAnimations still gets audited (axe reports its own failure).
    .catch(() => {});
}
