/**
 * The rule catalog. Every finding qa-sweep reports carries one of these ids.
 *
 * - `severity` is the default; `rules` in the config can override it per id
 *   ("error" | "warning" | "info" | "off"), except `run/*` (see applyRuleOverrides).
 * - `help` is the one-line explanation shown in HTML/SARIF/annotations and
 *   documented in docs/rules.md.
 *
 * Each area owns its module in src/rules/. Accessibility findings from axe-core
 * use dynamic ids (`a11y/axe/<rule>`) and take their severity from axe's impact;
 * they are not listed here.
 */
import { A11Y_RULES } from "../rules/a11y.js";
import { CONTENT_RULES } from "../rules/content.js";
import { LAYOUT_RULES } from "../rules/layout.js";
import { LINKS_RULES } from "../rules/links.js";
import { PAGE_RULES } from "../rules/page.js";
import { PERF_RULES } from "../rules/perf.js";
import { REDIRECTS_RULES } from "../rules/redirects.js";
import { RUN_RULES } from "../rules/run.js";
import { SECURITY_RULES } from "../rules/security.js";
import { SEO_RULES } from "../rules/seo.js";
import { STATES_RULES } from "../rules/states.js";
import { VISUAL_RULES } from "../rules/visual.js";

/** Every area module in catalog order (docs/rules.md follows it). */
export const RULE_MODULES = Object.freeze({
  run: RUN_RULES,
  page: PAGE_RULES,
  layout: LAYOUT_RULES,
  states: STATES_RULES,
  redirects: REDIRECTS_RULES,
  content: CONTENT_RULES,
  a11y: A11Y_RULES,
  perf: PERF_RULES,
  links: LINKS_RULES,
  seo: SEO_RULES,
  security: SECURITY_RULES,
  visual: VISUAL_RULES,
});

export const RULES = Object.freeze(Object.assign({}, ...Object.values(RULE_MODULES)));

/** Ids removed in 1.1 → their replacement. Still accepted in `rules`/`waivers` with a warning. */
export const DEPRECATED_RULES = Object.freeze({ "layout/redirected": "run/not-audited" });

export const SEVERITIES = ["error", "warning", "info"];
const RANK = { error: 3, warning: 2, info: 1, off: 0 };

/**
 * @typedef {{ rule: string, severity: "error"|"warning"|"info", message: string, target?: string }} Finding
 */

/**
 * Builds a finding with the catalog's default severity.
 *
 * @param {string} rule
 * @param {string} message
 * @param {{ target?: string, severity?: "error"|"warning"|"info" }} [extra]
 * @returns {Finding}
 */
export function finding(rule, message, extra = {}) {
  const severity = extra.severity ?? RULES[rule]?.severity;
  if (!severity) throw new Error(`Unknown rule without severity: ${rule}`);
  return {
    rule,
    severity,
    message: singleLine(message),
    ...(extra.target ? { target: singleLine(extra.target) } : {}),
  };
}

/** C0 and C1 control characters except tab (line breaks are handled first). */
// biome-ignore lint/suspicious/noControlCharactersInRegex: these are exactly the characters removed.
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;

/**
 * Text on one line: line breaks become " ⏎ ". Messages carry page-controlled
 * text (console messages, titles); on a line of its own, `::error::` or
 * `::stop-commands::` would be run by GitHub Actions, and every report
 * format expects one line per finding. Other control characters become
 * U+FFFD: an ESC sequence from a page could recolour, clear or overwrite
 * earlier terminal and CI log lines (hiding a NOT-audited line).
 *
 * @param {string} text
 */
export function singleLine(text) {
  return String(text)
    .replace(/\r\n|[\r\n\u2028\u2029]/g, " ⏎ ")
    .replace(CONTROL_CHARACTERS, "\uFFFD");
}

/**
 * Applies `rules` overrides from the config. "off" removes the finding.
 * The most specific key wins: `a11y/axe/region`, then `a11y/axe/*`, then `a11y/*`.
 * A value may be a severity or `{ severity, reason, until }`; after `until`
 * (inclusive, YYYY-MM-DD) the entry is ignored, so the default comes back and
 * the run reports `run/waiver-expired` (see waivers.js).
 *
 * `run/*` findings are never removed or downgraded: a screen that was not
 * audited must not disappear from a run (raising their severity is allowed).
 *
 * @param {Finding[]} findings
 * @param {Record<string, string | { severity: string, reason?: string, until?: string }>} overrides
 * @param {{ today?: string }} [options] today's date (YYYY-MM-DD); defaults to the current UTC date
 */
export function applyRuleOverrides(findings, overrides = {}, { today = new Date().toISOString().slice(0, 10) } = {}) {
  return findings.flatMap((f) => {
    const override = overrideFor(f.rule, overrides, today);
    if (!override) return [f];
    if (isRunRule(f.rule) && severityRank(override) < severityRank(f.severity)) return [f];
    if (override === "off") return [];
    return [{ ...f, severity: override }];
  });
}

/** `run/*` ids: the run-level invariant rules no override, waiver or `onlyNew` may hide. */
export function isRunRule(rule) {
  return rule.startsWith("run/");
}

/** The severity the most specific active entry sets for `rule`; expired object entries count as absent. */
export function overrideFor(rule, overrides, today) {
  const active = (value) => {
    if (typeof value !== "object" || value === null) return value;
    return value.until && value.until < today ? undefined : value.severity;
  };
  const parts = rule.split("/");
  const keys = [rule];
  for (let length = parts.length - 1; length > 0; length--) keys.push(`${parts.slice(0, length).join("/")}/*`);
  for (const key of keys) {
    const severity = active(overrides[key]);
    if (severity) return severity;
  }
  return undefined;
}

/** Markdown catalog of every rule, written to docs/rules.md by `npm run docs`. */
export function renderRulesMarkdown() {
  const groups = new Map();
  for (const [id, rule] of Object.entries(RULES)) {
    const group = id.split("/")[0];
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push([id, rule]);
  }
  const lines = [
    "# Rule reference",
    "",
    "<!-- Generated from src/rules/*.js by `npm run docs`. Do not edit by hand. -->",
    "",
    "Every finding carries a rule id. Change a rule's severity, or turn it off, with `rules` in the config:",
    "",
    "```json",
    '{ "rules": { "layout/clipped-text": "info", "seo/open-graph": "off", "a11y/axe/*": "error" } }',
    "```",
    "",
    "`prefix/*` matches every rule under that prefix; the most specific key wins. `run/*` rules can be raised but never " +
      "lowered or turned off: a screen that was not audited always counts.",
    "",
  ];
  for (const [group, rules] of groups) {
    lines.push(`## ${group}`, "", "| Rule | Default | What it means |", "|---|---|---|");
    for (const [id, rule] of rules) lines.push(`| \`${id}\` | ${rule.severity} | ${rule.help.replace(/\|/g, "\\|")} |`);
    lines.push("");
  }
  lines.push("## Deprecated ids", "", "Still accepted in `rules` and `waivers` (with a warning).", "");
  lines.push("| Removed | Replaced by |", "|---|---|");
  for (const [id, replacement] of Object.entries(DEPRECATED_RULES)) lines.push(`| \`${id}\` | \`${replacement}\` |`);
  lines.push("");
  lines.push(
    "## a11y/axe/*",
    "",
    "Every [axe-core rule](https://dequeuniversity.com/rules/axe/) that fails is reported as `a11y/axe/<rule-id>` " +
      "(for example `a11y/axe/color-contrast`). Severity follows axe's impact: critical and serious → error, " +
      "moderate → warning, minor → info.",
    "",
  );
  return lines.join("\n");
}

/**
 * Does any finding reach the `failOn` level?
 *
 * @param {Finding[]} findings
 * @param {"error"|"warning"|"info"|"never"} failOn
 */
export function reachesFailLevel(findings, failOn) {
  if (failOn === "never") return false;
  return findings.some((f) => RANK[f.severity] >= RANK[failOn]);
}

/** Numeric rank of a severity ("off" and unknown → 0). */
export function severityRank(severity) {
  return RANK[severity] ?? 0;
}
