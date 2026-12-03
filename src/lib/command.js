import { createRun, finalizeRun } from "./report.js";
import { reachesFailLevel } from "./rules.js";
import { readPackageVersion } from "./version.js";

/**
 * Runs one check either inside a shared run (`qa-sweep all`) or on its own.
 * On its own it finalizes the run (HTML, JUnit, annotations) and returns the
 * run's exit code; inside a shared run it returns the code of its own sections.
 *
 * @param {Record<string, any>} config
 * @param {{ log?: (line: string) => void, run?: import("./report.js").Run }} io
 * @param {(run: import("./report.js").Run, log: (line: string) => void) => Promise<void>} body
 * @returns {Promise<number>}
 */
export async function runCheck(config, { log = console.log, run } = {}, body) {
  const ownRun = !run;
  const activeRun = run ?? createRun(config, readPackageVersion());
  const before = activeRun.sections.length;
  await body(activeRun, log);
  if (ownRun) return finalizeRun(activeRun, { log });
  const added = activeRun.sections.slice(before).flatMap((s) => s.rows.flatMap((r) => r.findings));
  const counted = added.filter((f) => !config.onlyNew || f.isNew !== false);
  return reachesFailLevel(counted, config.failOn) ? 1 : 0;
}
