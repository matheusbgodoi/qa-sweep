import { SetupError } from "./browser.js";
import { createAppFetch } from "./http.js";
import { assertWritableDir } from "./output-paths.js";
import { beginSection, createRun, finalizeRun } from "./report.js";
import { isRunRule, reachesFailLevel } from "./rules.js";
import { joinUrl } from "./urls.js";
import { readPackageVersion } from "./version.js";

/**
 * Runs one check either inside a shared run (`qa-sweep all`) or on its own.
 * On its own it finalizes the run (HTML, JUnit, annotations) and returns the
 * run's exit code; inside a shared run it returns the code of its own sections.
 * `expectRevision` is verified once per run before any check.
 *
 * @param {Record<string, any>} config
 * @param {{ log?: (line: string) => void, run?: import("./report.js").Run, fetchImpl?: typeof fetch }} io
 * @param {(run: import("./report.js").Run, log: (line: string) => void) => Promise<void>} body
 * @returns {Promise<number>}
 */
export async function runCheck(config, { log = console.log, run, fetchImpl } = {}, body) {
  const ownRun = !run;
  if (ownRun) assertWritableDir(config.outDir);
  const activeRun = run ?? createRun(config, readPackageVersion());
  await verifyRevision(activeRun, config, fetchImpl);
  const before = activeRun.sections.length;
  beginSection(activeRun);
  await body(activeRun, log);
  if (ownRun) return finalizeRun(activeRun, { log });
  const added = activeRun.sections.slice(before).flatMap((s) => s.rows.flatMap((r) => r.findings));
  const counted = added.filter((f) => isRunRule(f.rule) || !config.onlyNew || f.isNew !== false);
  return reachesFailLevel(counted, config.failOn) ? 1 : 0;
}

/**
 * Fails the run (SetupError, exit 2) when the server does not report the
 * expected build. Checked once per run.
 *
 * @param {import("./report.js").Run} run
 * @param {Record<string, any>} config
 * @param {typeof fetch} [fetchImpl]
 */
export async function verifyRevision(run, config, fetchImpl = fetch) {
  const expected = config.expectRevision;
  if (!expected) return;
  run.revisionCheck ??= (async () => {
    const url = joinUrl(config.baseUrl, expected.url);
    let actual;
    try {
      const response = await createAppFetch(config, { fetchImpl })(url);
      actual = expected.header
        ? response.headers.get(expected.header)
        : readDotPath(JSON.parse(await response.text()), expected.json);
    } catch (error) {
      throw new SetupError(`Wrong build: could not read the revision at ${url} (${error.message})`);
    }
    if (String(actual ?? "") !== expected.equals)
      throw new SetupError(`Wrong build: expected ${expected.equals}, got ${actual ?? "nothing"} at ${url}`);
  })();
  await run.revisionCheck;
}

const readDotPath = (value, path) => path.split(".").reduce((node, key) => node?.[key], value);
