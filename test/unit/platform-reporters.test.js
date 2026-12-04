/**
 * Reporters and accepted risks: waivers and expiring rule overrides (G76,
 * G117), --only-new in every reporter (D59), SARIF fields (D58), annotation
 * budget and safe links (D69).
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { mergeConfig } from "../../src/lib/config.js";
import { renderHtmlReport } from "../../src/lib/html-report.js";
import { createRun, finalizeRun, fingerprint, recordSection, renderJunit } from "../../src/lib/report.js";
import { applyRuleOverrides, finding, overrideFor } from "../../src/lib/rules.js";
import { renderSarif } from "../../src/lib/sarif.js";
import { readPackageVersion } from "../../src/lib/version.js";
import { isExpired, ruleMatches, todayIso, waiveFindings } from "../../src/lib/waivers.js";

const silent = () => {};
const tmp = () => mkdtempSync(join(tmpdir(), "qa-sweep-reporters-"));
const BASE = "https://app.example.com";
const configIn = (extra = {}) => ({ ...mergeConfig({ baseUrl: BASE, reporters: [], ...extra }), outDir: tmp() });
const row = (findings, extra = {}) => ({
  heading: "/ @ phone (chromium)",
  route: "/",
  profile: "phone",
  engine: "chromium",
  url: `${BASE}/`,
  findings,
  ...extra,
});
const TODAY = "2026-12-04";

/** A run with one section, recorded on TODAY. */
function runWith(config, rows, { command = "layout" } = {}) {
  const run = createRun(config);
  run.today = TODAY;
  recordSection(run, { command, name: command, title: command, rows }, silent);
  return run;
}

describe("waiver matching", () => {
  const normalize = (target) => String(target ?? "").replace(/\d+/g, "#");
  const f = finding("layout/tap-target", "16×16 px", { target: "footer a.link" });

  it("matches rule (exact or prefix/*), route, state, profile, engine and the normalised target", () => {
    const base = { reason: "shared footer, redesign planned" };
    const hit = (waiver, rowExtra = {}) =>
      Boolean(waiveFindings(row([f], rowExtra), [f], [{ ...base, ...waiver }], { today: TODAY, normalize })[0].waived);
    assert.equal(hit({ rule: "layout/tap-target" }), true);
    assert.equal(hit({ rule: "layout/*" }), true);
    assert.equal(hit({ rule: "layout/overflow" }), false);
    assert.equal(hit({ rule: "layout/*", route: "/" }), true);
    assert.equal(hit({ rule: "layout/*", route: "/about" }), false);
    assert.equal(hit({ rule: "layout/*", state: "menu" }), false);
    assert.equal(hit({ rule: "layout/*", state: "menu" }, { state: "menu" }), true);
    assert.equal(hit({ rule: "layout/*", profile: "laptop" }), false);
    assert.equal(hit({ rule: "layout/*", engine: "webkit" }), false);
    assert.equal(hit({ rule: "layout/*", target: "footer a.link" }), true);
    assert.equal(hit({ rule: "layout/*", target: "header a" }), false);
    assert.equal(hit({ rule: "layout/*", until: "2026-12-04" }), true, "until is inclusive");
    assert.equal(hit({ rule: "layout/*", until: "2026-12-03" }), false, "expired");
  });

  it("never waives run/* findings", () => {
    const notAudited = finding("run/not-audited", "NOT audited: redirected to /login", { target: "redirect" });
    for (const rule of ["run/not-audited", "run/*"]) {
      const [result] = waiveFindings(row([notAudited]), [notAudited], [{ rule, reason: "nope" }], {
        today: TODAY,
        normalize,
      });
      assert.equal(result.waived, undefined, rule);
    }
  });

  it("knows dates and wildcards", () => {
    assert.equal(isExpired(undefined, TODAY), false);
    assert.equal(isExpired("2026-12-03", TODAY), true);
    assert.equal(ruleMatches("a11y/*", "a11y/axe/region"), true);
    assert.equal(ruleMatches("a11y/axe/*", "a11y/focus-visible"), false);
    assert.match(todayIso(), /^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("rule overrides with an expiry (G76)", () => {
  const h1 = finding("seo/h1", "0 h1");

  it("applies the object severity until `until`, then the default again", () => {
    const overrides = { "seo/h1": { severity: "off", reason: "marketing pages only", until: "2026-12-31" } };
    assert.deepEqual(applyRuleOverrides([h1], overrides, { today: TODAY }), []);
    assert.deepEqual(applyRuleOverrides([h1], overrides, { today: "2027-01-01" }), [h1]);
    assert.equal(overrideFor("seo/h1", overrides, "2027-01-01"), undefined);
  });

  it("falls back to a less specific active key when the specific one expired", () => {
    const overrides = { "seo/h1": { severity: "off", reason: "temporary", until: "2026-01-01" }, "seo/*": "info" };
    assert.equal(applyRuleOverrides([h1], overrides, { today: TODAY })[0].severity, "info");
  });

  it("an expired override or waiver adds one run/waiver-expired notice and fails a warning run", () => {
    const config = configIn({
      rules: { "seo/h1": { severity: "off", reason: "marketing pages only", until: "2026-12-01" } },
      waivers: [
        { rule: "layout/tap-target", reason: "footer redesign", until: "2026-11-30" },
        { rule: "layout/overflow", reason: "still valid", until: "2027-06-30" },
      ],
    });
    const run = runWith(config, [row([])]);
    assert.equal(finalizeRun(run, { log: silent, env: {} }), 1);
    const notices = run.sections.flatMap((s) => s.rows.flatMap((r) => r.findings));
    assert.deepEqual(
      notices.map((n) => n.rule),
      ["run/waiver-expired", "run/waiver-expired"],
    );
    assert.match(notices[0].message, /layout\/tap-target.*expired on 2026-11-30.*footer redesign/);
    assert.match(notices[1].message, /rules\["seo\/h1"\] expired on 2026-12-01/);
  });

  it("run/waiver-expired itself can be neither waived nor lowered", () => {
    const config = configIn({
      rules: { "run/waiver-expired": "off" },
      waivers: [
        { rule: "seo/h1", reason: "expired", until: "2020-01-01" },
        { rule: "run/*", reason: "try to hide it" },
      ],
    });
    const run = runWith(config, [row([])]);
    assert.equal(finalizeRun(run, { log: silent, env: {} }), 1);
  });
});

describe("waived findings in reports (G117)", () => {
  const tap = finding("layout/tap-target", "16×16 px", { target: "footer a.link" });
  const overflow = finding("layout/overflow", "card overflows", { target: "div.card" });
  const waivers = [{ rule: "layout/tap-target", reason: "shared footer <redesign> planned", until: "2027-01-31" }];

  it("do not fail the run, are counted in totals.waived, and are greyed with their reason in HTML", () => {
    const config = configIn({ waivers, reporters: ["html", "junit", "sarif"] });
    const run = runWith(config, [row([tap])]);
    assert.equal(finalizeRun(run, { log: silent, env: {} }), 0);
    const results = JSON.parse(readFileSync(join(config.outDir, "results.json"), "utf8"));
    assert.equal(results.totals.waived, 1);
    assert.equal(results.totals.warning, 0);
    assert.equal(results.totals.failingRows, 0);
    assert.deepEqual(results.sections[0].rows[0].findings[0].waived, {
      reason: "shared footer <redesign> planned",
      until: "2027-01-31",
    });
    const html = readFileSync(join(config.outDir, "index.html"), "utf8");
    assert.match(html, /class="waived"/);
    assert.match(html, /shared footer &lt;redesign&gt; planned/);
    assert.match(html, /Accepted risks/);
    assert.doesNotMatch(readFileSync(join(config.outDir, "junit.xml"), "utf8"), /<failure/);
  });

  it("SARIF keeps them with an external suppression and its justification", () => {
    const run = runWith(configIn({ waivers }), [row([tap, overflow])]);
    const results = renderSarif(run).runs[0].results;
    assert.deepEqual(results.find((r) => r.ruleId === "layout/tap-target").suppressions, [
      { kind: "external", justification: "shared footer <redesign> planned" },
    ]);
    assert.equal(results.find((r) => r.ruleId === "layout/overflow").suppressions, undefined);
  });

  it("annotations skip them", () => {
    const config = { ...configIn({ waivers }), reporters: ["github"] };
    const run = runWith(config, [row([tap, overflow])]);
    const lines = [];
    finalizeRun(run, { log: (line) => lines.push(line), env: { GITHUB_ACTIONS: "true" } });
    const annotations = lines.filter((line) => line.startsWith("::"));
    assert.equal(annotations.length, 1);
    assert.match(annotations[0], /layout\/overflow/);
  });
});

describe("--only-new in every reporter (D59)", () => {
  const old = finding("layout/overflow", "old overflow", { target: "div.old" });
  const fresh = finding("layout/overflow", "new overflow", { target: "div.new" });

  function onlyNewRun(findings) {
    const dir = tmp();
    const baseline = join(dir, "baseline.json");
    writeFileSync(baseline, JSON.stringify({ baseUrl: BASE, sections: [{ command: "layout", rows: [row([old])] }] }));
    return runWith(configIn({ baseline, onlyNew: true }), [row(findings)]);
  }

  it("old findings only: zero JUnit failures, zero annotations, no SARIF results, exit 0", () => {
    const run = onlyNewRun([old]);
    const junit = renderJunit(run);
    assert.doesNotMatch(junit, /<failure/);
    assert.match(junit, /<system-out>[^<]*old overflow \[baseline\]/);
    assert.deepEqual(renderSarif(run).runs[0].results, []);
    const lines = [];
    run.config.reporters = ["github"];
    assert.equal(finalizeRun(run, { log: (line) => lines.push(line), env: { GITHUB_ACTIONS: "true" } }), 0);
    assert.equal(lines.filter((line) => line.startsWith("::")).length, 0);
  });

  it("a new finding is the only failure and the only SARIF result", () => {
    const run = onlyNewRun([old, fresh]);
    assert.equal((renderJunit(run).match(/<failure/g) ?? []).length, 1);
    assert.match(renderJunit(run), /<failure[^>]*>[^<]*new overflow/);
    assert.deepEqual(
      renderSarif(run).runs[0].results.map((r) => r.message.text),
      ["/ @ phone (chromium): new overflow"],
    );
  });

  it("run/* findings are always reported, even when they were in the baseline", () => {
    const notAudited = finding("run/not-audited", "NOT audited: answered 500", { target: "status" });
    const dir = tmp();
    const baseline = join(dir, "baseline.json");
    writeFileSync(baseline, JSON.stringify({ sections: [{ command: "layout", rows: [row([notAudited])] }] }));
    const run = runWith(configIn({ baseline, onlyNew: true }), [row([notAudited])]);
    assert.match(renderJunit(run), /<failure/);
    assert.equal(renderSarif(run).runs[0].results.length, 1);
  });
});

describe("SARIF 2.1.0 fields GitHub code scanning requires (D58)", () => {
  const run = runWith(configIn(), [
    row([finding("layout/overflow", "x", { target: "div" })]),
    row(
      [
        finding(
          "a11y/axe/region",
          "Page content should be contained by landmarks — main | https://dequeuniversity.com/rules/axe/4.10/region?application=axeAPI",
          { severity: "warning", target: "main" },
        ),
      ],
      {
        heading: "/a b",
        route: "/a b\n::error::x",
      },
    ),
  ]);
  const sarif = renderSarif(run);
  const [sarifRun] = sarif.runs;

  it("has version, $schema, tool.driver name/rules, and SITE base for relative URIs", () => {
    assert.equal(sarif.version, "2.1.0");
    assert.match(sarif.$schema, /sarif/);
    assert.equal(sarifRun.tool.driver.name, "qa-sweep");
    assert.equal(sarifRun.originalUriBaseIds.SITE.uri, `${BASE}/`);
    assert.match(sarifRun.automationDetails.id, /^qa-sweep\//);
  });

  it("gives every result a ruleId, level, message, region and an encoded relative URI", () => {
    for (const result of sarifRun.results) {
      assert.ok(result.ruleId);
      assert.ok(["error", "warning", "note"].includes(result.level));
      assert.ok(result.message.text);
      const { artifactLocation, region } = result.locations[0].physicalLocation;
      assert.equal(artifactLocation.uriBaseId, "SITE");
      assert.deepEqual(region, { startLine: 1, startColumn: 1 });
      assert.doesNotThrow(() => new URL(artifactLocation.uri, `${BASE}/`));
      assert.doesNotMatch(artifactLocation.uri, /[\s\n]/);
      assert.match(artifactLocation.uri, /^\.\//, "no scheme-like first segment");
    }
    assert.equal(sarifRun.results[0].locations[0].physicalLocation.artifactLocation.uri, "./");
    assert.equal(sarifRun.results[1].locations[0].physicalLocation.artifactLocation.uri, "./a%20b%0A::error::x");
  });

  it("uses the stable fingerprint", () => {
    const [first] = sarifRun.results;
    assert.equal(
      first.partialFingerprints["qaSweep/v1"],
      fingerprint("layout", run.sections[0].rows[0], run.sections[0].rows[0].findings[0], BASE),
    );
  });

  it("gives every rule shortDescription, fullDescription and help text; axe rules link their docs", () => {
    for (const rule of sarifRun.tool.driver.rules) {
      assert.ok(rule.shortDescription.text, rule.id);
      assert.ok(rule.fullDescription.text, rule.id);
      assert.ok(rule.help.text, rule.id);
      assert.match(rule.helpUri, /^https:\/\//, rule.id);
    }
    const axe = sarifRun.tool.driver.rules.find((r) => r.id === "a11y/axe/region");
    assert.equal(axe.helpUri, "https://dequeuniversity.com/rules/axe/4.10/region?application=axeAPI");
    assert.match(axe.help.text, /landmarks/);
  });
});

describe("annotation budget (D69)", () => {
  it("shows up to 10 per level so warnings are never crowded out, plus one summary notice", () => {
    const findings = [
      ...Array.from({ length: 25 }, (_, i) => finding("layout/overflow", `e${i}`, { target: `e${i}` })),
      ...Array.from({ length: 5 }, (_, i) => finding("layout/tap-target", `w${i}`, { target: `w${i}` })),
    ];
    const config = { ...configIn(), reporters: ["github"] };
    const run = runWith(config, [row(findings)]);
    const lines = [];
    finalizeRun(run, { log: (line) => lines.push(line), env: { GITHUB_ACTIONS: "true" } });
    const count = (level) => lines.filter((line) => line.startsWith(`::${level} `)).length;
    assert.equal(count("error"), 10);
    assert.equal(count("warning"), 5);
    assert.equal(count("notice"), 1);
    assert.ok(lines.some((line) => line.startsWith("::notice ") && line.includes("15 more finding(s) in the report")));
  });
});

describe("HTML safety and defaults (D69)", () => {
  it("renders row links only for http(s) URLs", () => {
    const run = runWith(configIn(), [
      row([finding("layout/overflow", "x")], { url: "javascript:alert(1)", heading: "evil" }),
      row([finding("layout/overflow", "x")], { url: `${BASE}/ok`, heading: "good", route: "/ok" }),
    ]);
    const html = renderHtmlReport(run, { relativize: (p) => p });
    assert.doesNotMatch(html, /href="javascript:/);
    assert.match(html, /href="https:\/\/app\.example\.com\/ok"/);
  });

  it("createRun reports qa-sweep's own version by default", () => {
    assert.equal(createRun(configIn()).version, readPackageVersion());
  });

  it("a run whose findings are all below failOn is not shown as needing attention", () => {
    const run = runWith(configIn({ failOn: "error" }), [row([finding("seo/h1", "0 h1")])]);
    const html = renderHtmlReport(run, { relativize: (p) => p });
    assert.match(html, /class="verdict-passed"/);
    assert.doesNotMatch(html, /checks need attention/);
  });
});

describe("HTML by rule (G129, D76)", () => {
  const footer = (i) => finding("layout/tap-target", `a «Instagram» ${30 + i}×40 px`, { target: "footer a.link" });
  const rows = Array.from({ length: 12 }, (_, i) =>
    row([footer(i)], { heading: `/p${i} @ phone (chromium)`, route: `/p${String.fromCharCode(97 + i)}` }),
  );

  it("groups one shared target across screens under its rule, collapsed, next to the section view", () => {
    const run = runWith(configIn(), rows);
    const html = renderHtmlReport(run, { relativize: (p) => p });
    assert.match(html, /<div data-view="section">/);
    assert.match(html, /<div data-view="rule" class="hidden">/);
    assert.equal((html.match(/<details class="rule"/g) ?? []).length, 1);
    assert.match(html, /layout\/tap-target<\/code> · 12 finding\(s\) on 1 target\(s\)/);
    assert.match(html, /<details class="target"><summary>footer a\.link — 12 screens<\/summary>/);
    assert.doesNotMatch(html, /<details class="rule"[^>]* open/, "collapsed by default");
  });

  it("shows each section's duration", () => {
    const run = runWith(configIn(), rows);
    run.sections[0].durationMs = 416_000;
    assert.match(renderHtmlReport(run, { relativize: (p) => p }), /class="duration"> · 416 s</);
  });

  it("lists a waiver that matched nothing as stale", () => {
    const config = configIn({ waivers: [{ rule: "seo/h1", reason: "landing pages use a logo heading" }] });
    const html = renderHtmlReport(runWith(config, rows), { relativize: (p) => p });
    assert.match(html, /landing pages use a logo heading/);
    assert.match(html, /matched nothing \(stale\?\)/);
  });
});
