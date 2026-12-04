/** Findings every check shares: console output, the wrong-screen verdict, dev builds. */
import { finding } from "../rules.js";

/**
 * One finding for a page's console errors (the first three in the message).
 *
 * @param {string[]} errors
 * @param {{ thirdParty?: boolean, severity?: "error"|"warning"|"info" }} [options]
 *   thirdParty → `page/third-party-console-error` (errors logged by another origin's scripts)
 * @returns {import("../rules.js").Finding}
 */
export function consoleFinding(errors, { thirdParty = false, severity } = {}) {
  const rule = thirdParty ? "page/third-party-console-error" : "page/console-error";
  return finding(rule, `console: ${errors.slice(0, 3).join(" ‖ ")}`, {
    target: errors[0]?.slice(0, 80),
    ...(severity ? { severity } : {}),
  });
}

/**
 * The first `cap` findings of one rule; the last one kept says how many were
 * left out. Never a placeholder finding: it would count in the totals, share
 * one fingerprint across runs and show up as a target named "more".
 *
 * @param {import("../rules.js").Finding[]} findings all of one rule
 * @param {number} cap
 * @returns {import("../rules.js").Finding[]}
 */
export function capFindings(findings, cap) {
  if (findings.length <= cap) return findings;
  const kept = findings.slice(0, cap);
  const last = kept[cap - 1];
  const note = `(+${findings.length - cap} more of this rule on this screen, not listed)`;
  return [...kept.slice(0, -1), { ...last, message: `${last.message} ${note}` }];
}

/**
 * The single finding of a row whose screen was not the one requested.
 *
 * @param {{ reason: string | null, detail: string }} verdict a ScreenVerdict from src/lib/screen.js
 * @returns {import("../rules.js").Finding}
 */
export function notAuditedFinding(verdict) {
  return finding("run/not-audited", `NOT audited: ${verdict.detail}`, { target: verdict.reason ?? "unknown" });
}

/**
 * The section-level row emitted once when any page of a section came from a development build.
 *
 * @param {string} evidence what gave it away (e.g. "/@vite/client")
 */
export function devBuildRow(evidence) {
  return {
    heading: "site: build",
    route: "/",
    findings: [
      finding("run/dev-build", `development build detected (${evidence}); numbers do not represent production`, {
        target: "dev-build",
      }),
    ],
  };
}

/**
 * The `run/failed` finding for an error thrown while measuring one row. A
 * SetupError (missing browser, wrong build, unstyled app…) is re-thrown: it is
 * the run's problem (exit 2), not one row's.
 *
 * @param {unknown} error
 * @returns {import("../rules.js").Finding}
 */
export function failedFinding(error) {
  if (error?.name === "SetupError") throw error;
  return finding("run/failed", failureMessage(error));
}

/**
 * First line of an error, at most 200 characters; re-throws a SetupError.
 *
 * @param {unknown} error
 */
export function failureMessage(error) {
  if (error?.name === "SetupError") throw error;
  return String(error).split("\n")[0].slice(0, 200);
}
