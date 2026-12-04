/**
 * Waivers: accepted findings with a reason and an optional expiry, scoped to a
 * rule (prefix wildcard allowed) and optionally a route, state, profile,
 * engine and target. A waived finding stays in every report (greyed, with its
 * reason) but no longer fails the run, annotates a PR or fails a JUnit case.
 * After `until` it counts again and the run reports `run/waiver-expired`.
 * `run/*` findings are never waived: a screen that was not audited always counts.
 */
import { finding, isRunRule } from "./rules.js";

/**
 * @typedef {{ rule: string, route?: string, state?: string, profile?: string, engine?: string, target?: string,
 *   reason: string, until?: string }} Waiver
 * @typedef {{ reason: string, until?: string }} WaivedMark
 */

/** Today's date as YYYY-MM-DD (UTC), the format of `until`. */
export function todayIso(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

/** `until` is inclusive: a waiver until 2027-01-31 still holds on that day. */
export function isExpired(until, today) {
  return Boolean(until) && until < today;
}

/** `a11y/*` matches every rule under `a11y/`; anything else matches exactly. */
export function ruleMatches(pattern, rule) {
  return pattern.endsWith("/*") ? rule.startsWith(pattern.slice(0, -1)) : pattern === rule;
}

/**
 * Marks the row's findings matched by an active waiver with `waived`, and
 * counts each waiver's matches in `usage` (index → count) so unused waivers
 * can be reported as stale.
 *
 * @param {{ route?: string, state?: string, profile?: string, engine?: string }} row
 * @param {Array<import("./rules.js").Finding & { waived?: WaivedMark }>} findings
 * @param {Waiver[]} waivers
 * @param {{ today: string, normalize: (target: string | undefined) => string, usage?: Map<number, number> }} context
 */
export function waiveFindings(row, findings, waivers, { today, normalize, usage }) {
  if (!waivers?.length) return findings;
  return findings.map((f) => {
    if (isRunRule(f.rule)) return f;
    const index = waivers.findIndex(
      (waiver) => !isExpired(waiver.until, today) && waiverMatches(waiver, row, f, normalize),
    );
    if (index === -1) return f;
    usage?.set(index, (usage.get(index) ?? 0) + 1);
    const { reason, until } = waivers[index];
    return { ...f, waived: { reason, ...(until ? { until } : {}) } };
  });
}

function waiverMatches(waiver, row, f, normalize) {
  if (!ruleMatches(waiver.rule, f.rule)) return false;
  for (const key of ["route", "state", "profile", "engine"])
    if (waiver[key] !== undefined && waiver[key] !== row[key]) return false;
  return waiver.target === undefined || normalize(waiver.target) === normalize(f.target);
}

/**
 * Every accepted risk in the config: waivers and `rules` entries written as
 * `{ severity, reason, until }`, each with whether it has expired.
 *
 * @param {Record<string, any>} config
 * @param {string} today
 * @returns {Array<{ kind: "waiver"|"rule", rule: string, scope: string, reason: string, until?: string, expired: boolean, index?: number }>}
 */
export function acceptedRisks(config, today) {
  const waivers = (config.waivers ?? []).map((waiver, index) => ({
    kind: /** @type {const} */ ("waiver"),
    rule: waiver.rule,
    scope: scopeOf(waiver),
    reason: waiver.reason,
    ...(waiver.until ? { until: waiver.until } : {}),
    expired: isExpired(waiver.until, today),
    index,
  }));
  const rules = Object.entries(config.rules ?? {})
    .filter(([, value]) => typeof value === "object" && value !== null)
    .map(([rule, value]) => ({
      kind: /** @type {const} */ ("rule"),
      rule,
      scope: `severity ${value.severity}`,
      reason: value.reason,
      ...(value.until ? { until: value.until } : {}),
      expired: isExpired(value.until, today),
    }));
  return [...waivers, ...rules];
}

const scopeOf = (waiver) =>
  ["route", "state", "profile", "engine", "target"]
    .filter((key) => waiver[key] !== undefined)
    .map((key) => `${key} ${waiver[key]}`)
    .join(", ") || "everywhere";

/**
 * The run-level row listing each expired waiver or rule override as one
 * `run/waiver-expired` finding, or null when nothing expired.
 *
 * @param {Record<string, any>} config
 * @param {string} today
 */
export function expiredWaiversRow(config, today) {
  const expired = acceptedRisks(config, today).filter((risk) => risk.expired);
  if (!expired.length) return null;
  return {
    heading: "config: waivers",
    route: "/",
    findings: expired.map((risk) =>
      finding(
        "run/waiver-expired",
        `${risk.kind === "rule" ? `rules["${risk.rule}"]` : `waiver for ${risk.rule} (${risk.scope})`} expired on ${risk.until}; it counts again. Reason given: ${risk.reason}`,
        { target: `${risk.kind}:${risk.rule}:${risk.scope}` },
      ),
    ),
  };
}
