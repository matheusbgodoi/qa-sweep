import { createRequire } from "node:module";
import { finding } from "./rules.js";

const require = createRequire(import.meta.url);

/** axe impact → qa-sweep severity. */
const SEVERITY_BY_IMPACT = { critical: "error", serious: "error", moderate: "warning", minor: "info" };

/**
 * Runs axe-core on the page's current state (open dialogs and menus first).
 *
 * `target-size` (WCAG 2.2 SC 2.5.8, tag wcag22aa) ships disabled by default in
 * axe-core, so it is enabled explicitly whenever the wcag22aa tag is requested.
 *
 * @param {import("playwright").Page} page
 * @param {{ tags: string[], disableRules: string[], exclude: string[], reportIncomplete: boolean }} options
 * @param {{ include?: string, label?: string }} [scope]
 * @returns {Promise<import("./rules.js").Finding[]>}
 */
export async function runAxe(page, options, { include, label = "" } = {}) {
  const { AxeBuilder } = require("@axe-core/playwright");
  let builder = new AxeBuilder({ page }).withTags(options.tags);
  if (include) builder = builder.include(include);
  for (const selector of options.exclude) builder = builder.exclude(selector);
  if (options.disableRules.length) builder = builder.disableRules(options.disableRules);
  if (options.tags.includes("wcag22aa") && !options.disableRules.includes("target-size"))
    builder = builder.options({ rules: { "target-size": { enabled: true } } });

  const results = await builder.analyze();
  const prefix = label ? `${label}: ` : "";
  const findings = results.violations.map((violation) => axeFinding(violation, prefix));
  if (options.reportIncomplete && results.incomplete.length)
    findings.push(
      finding(
        "a11y/axe-incomplete",
        `${prefix}needs manual review: ${results.incomplete.map((r) => `${r.id} (${r.nodes.length})`).join(", ")}`,
      ),
    );
  return findings;
}

/** @param {any} violation @param {string} prefix */
export function axeFinding(violation, prefix = "") {
  const targets = violation.nodes.slice(0, 3).map((node) => node.target.join(" "));
  const more = violation.nodes.length > 3 ? ` (+${violation.nodes.length - 3} more)` : "";
  return finding(
    `a11y/axe/${violation.id}`,
    `${prefix}${violation.help} — ${targets.join(" | ")}${more} [${violation.impact ?? "n/a"}] ${violation.helpUrl}`,
    { severity: SEVERITY_BY_IMPACT[violation.impact] ?? "warning", target: targets[0] },
  );
}
