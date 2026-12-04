/**
 * Findings grouped by rule, then by normalised target across rows (D76): one
 * shared component (a footer link on every page) appears once, with the
 * screens it was seen on, instead of once per route × profile × engine.
 */
import { normalizeTarget, sortBySeverity } from "./report.js";
import { severityRank } from "./rules.js";

/**
 * @typedef {{ section: string, command: string, row: import("./report.js").Row, finding: import("./report.js").ReportedFinding }} Occurrence
 * @typedef {{ key: string, target: string, severity: string, occurrences: Occurrence[] }} TargetGroup
 * @typedef {{ rule: string, severity: string, count: number, targets: TargetGroup[] }} RuleGroup
 */

/**
 * Every non-waived finding of the run, grouped by rule and normalised target,
 * worst and most frequent first.
 *
 * @param {import("./report.js").Run} run
 * @returns {RuleGroup[]}
 */
export function groupByRule(run) {
  /** @type {Map<string, Map<string, TargetGroup>>} */
  const rules = new Map();
  for (const section of run.sections)
    for (const row of section.rows)
      for (const f of sortBySeverity(row.findings)) {
        if (f.waived) continue;
        const key = normalizeTarget(f.target, run.config.baseUrl);
        if (!rules.has(f.rule)) rules.set(f.rule, new Map());
        const targets = rules.get(f.rule);
        if (!targets.has(key)) targets.set(key, { key, target: f.target ?? "", severity: f.severity, occurrences: [] });
        const group = targets.get(key);
        if (severityRank(f.severity) > severityRank(group.severity)) group.severity = f.severity;
        group.occurrences.push({ section: section.title, command: section.command, row, finding: f });
      }
  return [...rules.entries()]
    .map(([rule, targets]) => {
      const groups = [...targets.values()].sort(byWorstThenCount);
      return {
        rule,
        severity: groups[0].severity,
        count: groups.reduce((n, g) => n + g.occurrences.length, 0),
        targets: groups,
      };
    })
    .sort(
      (a, b) =>
        severityRank(b.severity) - severityRank(a.severity) || b.count - a.count || a.rule.localeCompare(b.rule),
    );
}

const byWorstThenCount = (a, b) =>
  severityRank(b.severity) - severityRank(a.severity) || b.occurrences.length - a.occurrences.length;

/** "footer a.link — 154 screens" */
export function describeTargetGroup(group) {
  const screens = new Set(group.occurrences.map((o) => o.row)).size;
  return `${group.target || "(page)"} — ${screens} screen${screens === 1 ? "" : "s"}`;
}
