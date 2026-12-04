/** Compact console output for agents and CI logs (G119) with cross-row grouping (D76). */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { consoleOutputFor } from "../../src/cli.js";
import { mergeConfig } from "../../src/lib/config.js";
import { createRun, finalizeRun, recordSection } from "../../src/lib/report.js";
import { finding } from "../../src/lib/rules.js";

const BASE = "https://app.example.com";
const configIn = (extra = {}) => ({
  ...mergeConfig({ baseUrl: BASE, reporters: ["html"], ...extra }),
  outDir: mkdtempSync(join(tmpdir(), "qa-sweep-summary-")),
});

/**
 * 150 rows: the same footer link everywhere, 15 distinct overflowing cards (letters, because digits in
 * targets are normalised away), 3 screens not audited.
 */
function bigSection() {
  const rows = [];
  for (let i = 0; i < 150; i++) {
    const route = `/page-${i}`;
    const findings = [finding("layout/tap-target", `a «Instagram» ${30 + (i % 3)}×40 px`, { target: "footer a.link" })];
    if (i % 10 === 0)
      findings.push(
        finding("layout/overflow", `card ${i} overflows by ${i} px`, {
          target: `div.card-${String.fromCharCode(97 + i / 10)}`,
        }),
      );
    if (i % 50 === 7)
      findings.splice(
        0,
        findings.length,
        finding("run/not-audited", "NOT audited: redirected to /login", { target: "redirect" }),
      );
    rows.push({ heading: `${route} @ phone (chromium)`, route, profile: "phone", engine: "chromium", findings });
  }
  return { command: "layout", name: "layout-chromium", title: "Layout (chromium)", rows };
}

describe("consoleOutputFor", () => {
  it("--full beats everything; --summary, QA_SWEEP_SUMMARY=1, the config and a non-TTY stdout ask for summary", () => {
    assert.equal(consoleOutputFor({ full: true, summary: true }, { QA_SWEEP_SUMMARY: "1" }, "summary", false), "full");
    assert.equal(consoleOutputFor({ summary: true }, {}, "full", true), "summary");
    assert.equal(consoleOutputFor({}, { QA_SWEEP_SUMMARY: "1" }, "full", true), "summary");
    assert.equal(consoleOutputFor({}, {}, "summary", true), "summary");
    assert.equal(consoleOutputFor({}, {}, "full", false), "summary", "not a TTY: agent or CI log");
    assert.equal(consoleOutputFor({}, { QA_SWEEP_SUMMARY: "0" }, "full", false), "full");
    assert.equal(consoleOutputFor({}, {}, "full", true), "full");
  });
});

describe("summary output", () => {
  it("keeps a 150-row section under 60 lines with per-rule totals, worst findings, every not-audited row and paths", () => {
    const config = configIn({ consoleOutput: "summary" });
    const run = createRun(config);
    const lines = [];
    const log = (line) => lines.push(...String(line).split("\n"));
    recordSection(run, bigSection(), log);
    finalizeRun(run, { log, env: {} });
    const text = lines.join("\n");
    assert.ok(lines.length <= 60, `${lines.length} lines:\n${text}`);
    assert.match(text, /layout\/tap-target\s+147 finding\(s\) on 1 target\(s\)/);
    assert.match(text, /footer a\.link — 147 screens/, "one shared component appears once (D76)");
    assert.match(text, /layout\/overflow\s+15 finding\(s\) on 15 target\(s\)/);
    for (const route of ["/page-7", "/page-57", "/page-107"]) assert.match(text, new RegExp(`${route} @ phone`));
    assert.equal((text.match(/card \d+ overflows/g) ?? []).length <= 10, true, "at most 10 worst findings");
    assert.match(text, /layout-chromium\.md/);
    assert.match(text, /index\.html/);
    assert.match(text, /results\.json/);
  });

  it("full output still prints every finding", () => {
    const config = configIn({ consoleOutput: "full" });
    const lines = [];
    recordSection(createRun(config), bigSection(), (line) => lines.push(line));
    assert.ok(lines.filter((line) => line.includes("layout/tap-target")).length >= 147);
  });
});

describe("page-controlled text on the console", () => {
  // A page (or a script it loads) can print `::error::` / `::stop-commands::` lines: GitHub runs them.
  const injected = "boom\n::error title=INJECTED::from the page\r\n::stop-commands::tok";
  const section = () => ({
    command: "layout",
    name: "layout-chromium",
    title: "Layout (chromium)",
    rows: [
      {
        heading: "/ @ phone (chromium)",
        route: "/",
        profile: "phone",
        engine: "chromium",
        findings: [
          finding("page/console-error", `console error: ${injected}`, { target: injected }),
          // Built without finding(): the console must still print one line.
          { rule: "page/console-error", severity: "error", message: injected, target: "raw" },
        ],
      },
    ],
  });

  for (const consoleOutput of ["full", "summary"])
    it(`never prints a line that starts a workflow command (${consoleOutput})`, () => {
      const config = configIn({ consoleOutput });
      const run = createRun(config);
      const lines = [];
      const log = (line) => lines.push(...String(line).split(/\r?\n|\r/));
      recordSection(run, section(), log);
      finalizeRun(run, { log, env: { GITHUB_ACTIONS: "true" } });
      const commands = lines.filter((line) => line.trimStart().startsWith("::"));
      assert.deepEqual(commands, []);
      assert.ok(
        lines.some((line) => line.includes("INJECTED")),
        "the text is kept, on one line",
      );
    });

  it("finding() keeps messages and targets on one line", () => {
    const f = finding("page/console-error", "a\nb\r\nc", { target: "x\ny" });
    assert.equal(f.message, "a ⏎ b ⏎ c");
    assert.equal(f.target, "x ⏎ y");
  });
});
