/**
 * Output paths are checked before a run starts: a report directory that
 * cannot be written is a setup problem (exit 2) found in a second, not an
 * internal error after the whole sweep.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { SetupError } from "./browser.js";

/**
 * Creates `dir` and writes a probe file in it.
 *
 * @param {string} dir
 * @throws {SetupError}
 */
export function assertWritableDir(dir) {
  const probe = join(dir, `.qa-sweep-write-test-${process.pid}`);
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(probe, "");
    rmSync(probe, { force: true });
  } catch (error) {
    throw new SetupError(`Cannot write the report to ${dir} (${error.code ?? error.message}). Choose another --out.`);
  }
}

/**
 * The folder `file` goes in exists (or can be created) and accepts files.
 *
 * @param {string} file
 * @throws {SetupError}
 */
export function assertWritableFile(file) {
  try {
    assertWritableDir(dirname(file));
  } catch (error) {
    throw new SetupError(`Cannot write ${file}: ${error.message.replace(/^Cannot write the report to /, "")}`);
  }
}
