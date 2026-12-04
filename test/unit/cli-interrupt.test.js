/**
 * SIGINT / SIGTERM: the run stops quietly with 128 + the signal number. Its
 * own file: the handlers mark this whole process as interrupted.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { handleCliError } from "../../src/cli.js";
import { InterruptedError, installInterruptHandlers } from "../../src/lib/interrupt.js";

describe("an interrupted run", () => {
  it("is not reported as a qa-sweep bug: no message beyond the interrupt line, exit 143 after SIGTERM", async () => {
    const lines = [];
    const exits = [];
    installInterruptHandlers({ log: (line) => lines.push(line), exit: (code) => exits.push(code) });
    process.emit("SIGTERM", "SIGTERM");
    assert.match(lines.join("\n"), /Interrupted \(SIGTERM\)/);

    const logged = [];
    const log = (line) => logged.push(line);
    assert.equal(handleCliError(new InterruptedError("the run was interrupted"), { log, env: {} }), 143);
    // A Playwright call cut short by the closing browsers fails with its own error: just as expected.
    assert.equal(handleCliError(new Error("Target page, context or browser has been closed"), { log, env: {} }), 143);
    assert.deepEqual(logged, []);
  });
});
