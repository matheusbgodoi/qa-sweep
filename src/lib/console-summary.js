/**
 * What a section prints on the console. "full" lists every finding of every
 * failing row; "summary" (agents, CI logs) stays bounded: totals per rule with
 * the shared targets grouped across screens, the worst findings, EVERY row
 * that was not audited, and where the full report is.
 */
import { describeTargetGroup, groupByRule } from "./finding-groups.js";
import { sortBySeverity } from "./report.js";
import { severityRank, singleLine } from "./rules.js";

const TOP_RULES = 10;
const WORST_FINDINGS = 10;

const icon = (severity) => ({ error: "✗", warning: "!", info: "·" })[severity] ?? "·";
// Every page-controlled value goes through singleLine: a line of its own could be a GitHub workflow command.
const findingLine = (f) =>
  `${icon(f.severity)} ${singleLine(f.message)}${f.isNew ? "  [new]" : ""}${f.waived ? "  [waived]" : ""}  (${f.rule})`;

/**
 * @param {{ section: import("./report.js").Section, rows: import("./report.js").Row[],
 *   failing: import("./report.js").Row[], resolved?: unknown[], verdict: string, reportPath: string,
 *   config: Record<string, any> }} recorded
 * @param {(line: string) => void} log
 */
export function printSection(recorded, log) {
  if (recorded.config.consoleOutput === "summary") printSummary(recorded, log);
  else printFull(recorded, log);
}

function printFull({ failing, resolved, verdict, reportPath }, log) {
  for (const row of failing) {
    log(`\n✗ ${singleLine(row.heading)}`);
    for (const f of sortBySeverity(row.findings)) log(`   ${findingLine(f)}`);
  }
  if (resolved?.length) log(`\n✓ ${resolved.length} finding(s) resolved since baseline`);
  log(`\n${verdict} Report: ${reportPath}`);
}

function printSummary({ section, rows, resolved, verdict, reportPath, config }, log) {
  log(`\n${verdict} Report: ${reportPath}`);
  const notAudited = rows.filter((row) => row.status !== "audited");
  if (notAudited.length) {
    log("  NOT audited:");
    for (const row of notAudited)
      log(`    ✗ ${singleLine(row.heading)} — ${singleLine(row.findings.find(isRunFinding)?.message ?? row.status)}`);
  }
  const groups = groupByRule({ config, sections: [{ ...section, rows }] }).filter((g) => !g.rule.startsWith("run/"));
  if (groups.length) {
    const width = Math.max(...groups.slice(0, TOP_RULES).map((g) => g.rule.length));
    log(`  By rule${groups.length > TOP_RULES ? ` (top ${TOP_RULES} of ${groups.length})` : ""}:`);
    for (const group of groups.slice(0, TOP_RULES))
      log(
        `    ${icon(group.severity)} ${group.rule.padEnd(width)}  ${group.count} finding(s) on ${group.targets.length} target(s); most seen: ${singleLine(describeTargetGroup(group.targets[0]))}`,
      );
  }
  const worst = worstFindings(rows);
  if (worst.length) {
    log(`  Worst findings (${worst.length} shown, one per rule and target; all of them are in the report):`);
    for (const { row, f } of worst)
      log(`    ${icon(f.severity)} ${singleLine(row.heading)} — ${singleLine(f.message)}  (${f.rule})`);
  }
  if (resolved?.length) log(`  ✓ ${resolved.length} finding(s) resolved since baseline`);
}

const isRunFinding = (f) => f.rule.startsWith("run/");

/** The worst non-run, non-waived findings, at most one per rule+target so one component cannot fill the list. */
function worstFindings(rows) {
  const seen = new Set();
  const all = rows
    .flatMap((row) => row.findings.filter((f) => !f.waived && !isRunFinding(f)).map((f) => ({ row, f })))
    .sort((a, b) => severityRank(b.f.severity) - severityRank(a.f.severity));
  const picked = [];
  for (const item of all) {
    const key = `${item.f.rule}|${item.f.target ?? item.row.heading}`;
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(item);
    if (picked.length === WORST_FINDINGS) break;
  }
  return picked;
}
