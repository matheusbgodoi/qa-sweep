import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { mergeConfig } from "../../src/lib/config.js";
import { createRun, finalizeRun, fingerprint, recordSection, renderJunit, renderSarif } from "../../src/lib/report.js";
import { applyRuleOverrides, finding, RULES, reachesFailLevel, renderRulesMarkdown } from "../../src/lib/rules.js";

const silent = () => {};
const configIn = (dir, extra = {}) => ({
  ...mergeConfig({ reporters: ["html", "junit", "sarif"], ...extra }),
  outDir: dir,
});
const tmp = () => mkdtempSync(join(tmpdir(), "qa-sweep-report-"));

const rowWith = (findings, extra = {}) => ({
  heading: "/ @ iphone-se (375px, chromium)",
  route: "/",
  profile: "iphone-se",
  engine: "chromium",
  url: "http://127.0.0.1:3000/",
  findings,
  ...extra,
});

describe("rule catalog", () => {
  it("gives every rule a severity and a help line", () => {
    for (const [id, rule] of Object.entries(RULES)) {
      assert.match(id, /^[a-z0-9-]+\/[a-z0-9-]+$/, id);
      assert.ok(["error", "warning", "info"].includes(rule.severity), id);
      assert.ok(rule.help.length > 10, id);
    }
  });

  it("refuses to build a finding for an unknown rule without a severity", () => {
    assert.throws(() => finding("made/up", "x"), /Unknown rule/);
    assert.equal(finding("a11y/axe/region", "x", { severity: "warning" }).severity, "warning");
  });

  it("keeps docs/rules.md in sync with the catalog (run: npm run docs)", () => {
    const committed = readFileSync(new URL("../../docs/rules.md", import.meta.url), "utf8");
    assert.equal(committed, renderRulesMarkdown());
  });
});

describe("applyRuleOverrides", () => {
  const findings = [
    finding("layout/clipped-text", "a"),
    finding("seo/open-graph", "b"),
    finding("a11y/axe/region", "c", { severity: "warning" }),
  ];

  it("changes severities, removes 'off' rules and supports prefix/*", () => {
    const result = applyRuleOverrides(findings, { "layout/clipped-text": "info", "seo/*": "off", "a11y/*": "error" });
    assert.deepEqual(
      result.map((f) => [f.rule, f.severity]),
      [
        ["layout/clipped-text", "info"],
        ["a11y/axe/region", "error"],
      ],
    );
  });

  it("prefers the most specific key", () => {
    const [axe] = applyRuleOverrides([findings[2]], { "a11y/*": "error", "a11y/axe/*": "info" });
    assert.equal(axe.severity, "info");
  });
});

describe("reachesFailLevel", () => {
  const warning = [finding("layout/tap-target", "x")];
  it("compares severities against failOn", () => {
    assert.equal(reachesFailLevel(warning, "warning"), true);
    assert.equal(reachesFailLevel(warning, "error"), false);
    assert.equal(reachesFailLevel(warning, "info"), true);
    assert.equal(reachesFailLevel(warning, "never"), false);
  });
});

describe("recordSection / finalizeRun", () => {
  it("writes markdown, JSON, results.json, HTML, JUnit and SARIF, and returns the exit code", () => {
    const dir = tmp();
    const run = createRun(configIn(dir), "9.9.9");
    const shot = join(dir, "screenshots", "home", "a.png");
    recordSection(
      run,
      {
        command: "layout",
        name: "layout-chromium",
        title: "Layout (chromium)",
        rows: [
          rowWith([finding("layout/overflow", "overflows <b>", { target: "div.x" })], { screenshots: [shot] }),
          rowWith([], { heading: "/about", route: "/about" }),
        ],
      },
      silent,
    );
    assert.equal(finalizeRun(run, { log: silent, env: {} }), 1);

    const results = JSON.parse(readFileSync(join(dir, "results.json"), "utf8"));
    assert.equal(results.version, "9.9.9");
    assert.deepEqual(results.totals, {
      error: 1,
      warning: 0,
      info: 0,
      rows: 2,
      failingRows: 1,
      audited: 2,
      notAudited: 0,
      failed: 0,
      resolved: 0,
      waived: 0,
    });
    assert.match(readFileSync(join(dir, "layout-chromium.md"), "utf8"), /layout\/overflow/);

    const html = readFileSync(join(dir, "index.html"), "utf8");
    assert.match(html, /overflows &lt;b&gt;/, "finding text is escaped");
    assert.match(html, /src="screenshots\/home\/a\.png"/, "screenshots are linked relative to the report");

    const junit = readFileSync(join(dir, "junit.xml"), "utf8");
    assert.match(junit, /<testsuite name="Layout \(chromium\)" tests="2" failures="1"/);

    const sarif = JSON.parse(readFileSync(join(dir, "qa-sweep.sarif"), "utf8"));
    assert.equal(sarif.version, "2.1.0");
    assert.equal(sarif.runs[0].results[0].ruleId, "layout/overflow");
    assert.equal(sarif.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri, "./");
  });

  it("returns 0 when nothing reaches failOn", () => {
    const dir = tmp();
    const run = createRun(configIn(dir, { failOn: "error" }));
    recordSection(
      run,
      { command: "seo", name: "seo", title: "SEO", rows: [rowWith([finding("seo/h1", "0 h1")])] },
      silent,
    );
    assert.equal(finalizeRun(run, { log: silent, env: {} }), 0);
  });

  it("marks findings missing from the baseline as new, and onlyNew ignores the old ones", () => {
    const dir = tmp();
    const old = finding("layout/overflow", "a", { target: "div.old" });
    const baselinePath = join(dir, "baseline.json");
    writeFileSync(
      baselinePath,
      JSON.stringify({ sections: [{ command: "layout", rows: [rowWith([{ ...old, message: "different px" }])] }] }),
    );

    const onlyOld = createRun(configIn(dir, { baseline: baselinePath, onlyNew: true }));
    recordSection(onlyOld, { command: "layout", name: "l", title: "L", rows: [rowWith([old])] }, silent);
    assert.equal(onlyOld.sections[0].rows[0].findings[0].isNew, false, "same rule + target = same finding");
    assert.equal(finalizeRun(onlyOld, { log: silent, env: {} }), 0);

    const withNew = createRun(configIn(dir, { baseline: baselinePath, onlyNew: true }));
    const fresh = finding("layout/overflow", "b", { target: "div.new" });
    recordSection(withNew, { command: "layout", name: "l", title: "L", rows: [rowWith([old, fresh])] }, silent);
    assert.equal(withNew.sections[0].rows[0].findings[1].isNew, true);
    assert.equal(finalizeRun(withNew, { log: silent, env: {} }), 1);
  });

  it("prints GitHub annotations and appends the job summary on Actions", () => {
    const dir = tmp();
    const summary = join(dir, "summary.md");
    writeFileSync(summary, "");
    const run = createRun({ ...configIn(dir), reporters: ["github"] });
    recordSection(
      run,
      { command: "layout", name: "l", title: "Layout", rows: [rowWith([finding("layout/overflow", "50%, a:b")])] },
      silent,
    );
    const lines = [];
    finalizeRun(run, { log: (l) => lines.push(l), env: { GITHUB_ACTIONS: "true", GITHUB_STEP_SUMMARY: summary } });
    assert.ok(lines.some((l) => l.startsWith("::error title=qa-sweep layout/overflow::") && l.includes("50%25, a:b")));
    assert.match(readFileSync(summary, "utf8"), /\| Layout \| 1 \| 0 \| 1 \| 0 \|/);
  });
});

describe("fingerprint", () => {
  it("ignores the message when a target exists, so changing pixel counts do not create new findings", () => {
    const a = fingerprint("layout", rowWith([]), finding("layout/overflow", "+10px", { target: "div" }));
    const b = fingerprint("layout", rowWith([]), finding("layout/overflow", "+12px", { target: "div" }));
    assert.equal(a, b);
  });
});

describe("renderers", () => {
  it("escape XML control characters in JUnit and keep SARIF rule metadata", () => {
    const run = createRun(configIn(tmp()));
    run.sections.push({
      command: "x",
      name: "x",
      title: "X",
      rows: [rowWith([finding("page/console-error", "bad \u0007 <char>")])],
    });
    // biome-ignore lint/suspicious/noControlCharactersInRegex: asserting the control character was removed.
    assert.doesNotMatch(renderJunit(run), /\u0007/);
    assert.equal(renderSarif(run).runs[0].tool.driver.rules[0].id, "page/console-error");
  });

  it("keep JUnit well-formed when page text has U+FFFE, U+FFFF or a lone surrogate", () => {
    const run = createRun(configIn(tmp()));
    const title = `Title \uFFFE \uFFFF \uD800 x \uDC00 ok 😀`;
    run.sections.push({ command: "x", name: "x", title: "X", rows: [rowWith([finding("page/console-error", title)])] });
    const junit = renderJunit(run);
    assert.doesNotMatch(
      junit,
      /[\uFFFE\uFFFF\uD800-\uDFFF]/u,
      "u-mode: a pair is one code point, so only lone halves match",
    );
    assert.match(junit, /ok 😀/, "a valid surrogate pair (emoji) stays");
  });
});
