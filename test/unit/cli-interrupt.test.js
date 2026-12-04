/**
 * SIGINT / SIGTERM: the run stops quietly with 128 + the signal number. Its
 * own file: the handlers mark this whole process as interrupted.
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { handleCliError, runAll } from "../../src/cli.js";
import { mergeConfig } from "../../src/lib/config.js";
import { InterruptedError, installInterruptHandlers } from "../../src/lib/interrupt.js";
import { createRun, recordSection } from "../../src/lib/report.js";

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

  it("records, writes and prints no section once interrupted, and starts no further check", async () => {
    // Runs after the SIGTERM above: this process is interrupted from here on.
    const dir = mkdtempSync(join(tmpdir(), "qa-sweep-interrupt-"));
    const config = { ...mergeConfig({ reporters: [] }), outDir: dir };
    const run = createRun(config);
    const lines = [];
    const failed = {
      route: "/tiny",
      profile: "desktop",
      status: "error",
      findings: [{ rule: "run/failed", severity: "error", message: "InterruptedError: the run was interrupted" }],
    };
    assert.throws(
      () =>
        recordSection(run, { command: "seo", name: "seo", title: "SEO and metadata", rows: [failed] }, (l) =>
          lines.push(l),
        ),
      InterruptedError,
    );
    assert.deepEqual(lines, [], "no partial section summary on the console");
    assert.deepEqual(readdirSync(dir), [], "no seo.md / seo.json");
    assert.deepEqual(run.sections, []);

    const started = [];
    const outDir = join(dir, "all");
    const all = {
      ...mergeConfig({ reporters: [], checks: ["seo", "security"], baseUrl: "http://127.0.0.1:9" }),
      outDir,
    };
    await assert.rejects(runAll(all, { log: (l) => started.push(l) }), InterruptedError);
    assert.ok(!started.some((l) => /→ (seo|security)/.test(l)), started.join("\n"));
    assert.ok(!existsSync(join(outDir, "results.json")));
  });
});
