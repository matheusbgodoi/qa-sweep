/**
 * Stopping a run on SIGINT / SIGTERM (Ctrl-C, `timeout`, a CI or agent
 * cancel). Playwright's own signal handlers are off (launch options), so the
 * browsers do not die under a run that keeps going: qa-sweep marks the run
 * interrupted (no browser is relaunched after that), closes every browser it
 * launched and exits 128 + the signal number. No report is written for an
 * interrupted run, and the check in progress records nothing: only the
 * per-check files of checks that finished before the signal remain in outDir.
 */

const SIGNAL_EXIT_CODES = { SIGINT: 130, SIGTERM: 143 };
/** How long closing the browsers may take before the process exits anyway. */
const CLOSE_GRACE_MS = 3000;

/** @type {string | null} */
let interruptedBy = null;
/** @type {Set<() => Promise<void>>} */
const closers = new Set();

/** A browser was wanted after the run was interrupted: the sweep stops here. */
export class InterruptedError extends Error {
  name = "InterruptedError";
}

/** True once SIGINT or SIGTERM arrived. */
export const isInterrupted = () => interruptedBy !== null;

/**
 * Throws InterruptedError once SIGINT or SIGTERM arrived: a check that
 * finished after the signal (its rows full of InterruptedError) records,
 * writes and prints nothing, and no further check starts.
 */
export function throwIfInterrupted() {
  if (interruptedBy) throw new InterruptedError("the run was interrupted");
}

/** 128 + the signal number once SIGINT or SIGTERM arrived (130 / 143), else null. */
export const interruptExitCode = () => (interruptedBy ? SIGNAL_EXIT_CODES[interruptedBy] : null);

/**
 * Registers a close function to run when the run is interrupted.
 *
 * @param {() => Promise<void>} close
 * @returns {() => void} unregisters it
 */
export function onInterrupt(close) {
  closers.add(close);
  return () => closers.delete(close);
}

/**
 * Installs the SIGINT / SIGTERM handlers of the CLI process. A second signal
 * exits at once.
 *
 * @param {{ log?: (line: string) => void, exit?: (code: number) => void }} [io]
 */
export function installInterruptHandlers({ log = console.error, exit = (code) => process.exit(code) } = {}) {
  for (const signal of Object.keys(SIGNAL_EXIT_CODES))
    process.on(signal, () => {
      const code = SIGNAL_EXIT_CODES[signal];
      if (interruptedBy) return exit(code);
      interruptedBy = signal;
      log(`\n✗ Interrupted (${signal}): closing the browsers; no report is written for this run.`);
      const grace = new Promise((done) => setTimeout(done, CLOSE_GRACE_MS).unref());
      const closing = Promise.all([...closers].map((close) => close().catch(() => {})));
      Promise.race([closing, grace]).then(() => exit(code));
    });
}
