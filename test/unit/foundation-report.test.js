import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { CLI_SCOPE, ConfigError, mergeConfig } from "../../src/lib/config.js";
import {
  beginSection,
  configHash,
  countFindings,
  coverageOf,
  createRun,
  finalizeRun,
  fingerprint,
  loadBaseline,
  normalizeTarget,
  provenanceOf,
  recordSection,
  rowKey,
  rowStatus,
} from "../../src/lib/report.js";
import { finding } from "../../src/lib/rules.js";

const silent = () => {};
const tmp = () => mkdtempSync(join(tmpdir(), "qa-sweep-foundation-"));
const configIn = (dir, extra = {}) => ({ ...mergeConfig({ reporters: [], ...extra }), outDir: dir });
const row = (findings, extra = {}) => ({
  heading: "/ @ phone",
  route: "/",
  profile: "phone",
  engine: "chromium",
  findings,
  ...extra,
});
const BASE = "https://preview.example.com";

describe("fingerprint", () => {
  it("is invariant to numbers in the message", () => {
    const a = fingerprint("perf", row([]), finding("perf/lcp", "LCP 3.12s > budget 2.50s", { target: "lcp" }));
    const b = fingerprint("perf", row([]), finding("perf/lcp", "LCP 3.18s > budget 2.50s", { target: "lcp" }));
    assert.equal(a, b);
    const c = fingerprint("layout", row([]), finding("layout/horizontal-scroll", "527 px", { target: "document" }));
    const d = fingerprint("layout", row([]), finding("layout/horizontal-scroll", "528 px", { target: "document" }));
    assert.equal(c, d);
  });

  it("never uses the message, even without a target", () => {
    const a = fingerprint("seo", row([]), finding("seo/h1", "0 <h1> element(s)"));
    const b = fingerprint("seo", row([]), finding("seo/h1", "2 <h1> element(s)"));
    assert.equal(a, b);
  });

  it("is invariant to digit changes inside «…» targets", () => {
    const a = fingerprint("layout", row([]), finding("layout/overflow", "x", { target: "div.card «Total 12 items»" }));
    const b = fingerprint("layout", row([]), finding("layout/overflow", "x", { target: "div.card «Total 13 items»" }));
    assert.equal(a, b);
  });

  it("is distinct across two states, variants and profiles on the same route", () => {
    const f = finding("states/overflow-x", "x", { target: "dialog" });
    const prints = new Set([
      fingerprint("states", row([], { state: "menu" }), f),
      fingerprint("states", row([], { state: "cart" }), f),
      fingerprint("states", row([], { state: "menu", variant: "accented" }), f),
      fingerprint("states", row([], { state: "menu", profile: "laptop" }), f),
    ]);
    assert.equal(prints.size, 4);
  });

  it("compares same-origin URL targets as routes, across preview hosts", () => {
    assert.equal(normalizeTarget("https://preview.example.com/gone?id=7", BASE), "/gone?id=#");
    assert.equal(normalizeTarget("https://cdn.other.com/a.js", BASE), "https://cdn.other.com/a.js");
    assert.equal(normalizeTarget(undefined, BASE), "");
    const a = fingerprint("links", row([]), finding("links/broken", "x", { target: `${BASE}/gone` }), BASE);
    const b = fingerprint(
      "links",
      row([]),
      finding("links/broken", "y", { target: "https://pr-2.example.org/gone" }),
      "https://pr-2.example.org",
    );
    assert.equal(a, b);
  });

  it("rowKey is the screen identity without rule or target", () => {
    assert.equal(rowKey("states", row([], { state: "menu" })), "states|/|menu||phone|chromium");
  });
});

describe("rowStatus", () => {
  it("classifies rows by their run findings", () => {
    assert.equal(rowStatus(row([finding("seo/h1", "x")])), "audited");
    assert.equal(rowStatus(row([finding("run/not-audited", "NOT audited", { target: "redirect" })])), "not-audited");
    assert.equal(rowStatus(row([finding("states/not-triggered", "x")])), "not-audited");
    assert.equal(rowStatus(row([finding("run/failed", "x")])), "failed");
  });
});

describe("baseline and resolved findings", () => {
  const writeBaseline = (dir, rows, command = "layout") => {
    const path = join(dir, "baseline.json");
    writeFileSync(path, JSON.stringify({ baseUrl: BASE, sections: [{ command, rows }] }));
    return path;
  };

  it("rejects a missing, invalid or foreign baseline with ConfigError", () => {
    const dir = tmp();
    assert.throws(() => loadBaseline(join(dir, "nope.json")), ConfigError);
    writeFileSync(join(dir, "bad.json"), "{ nope");
    assert.throws(() => loadBaseline(join(dir, "bad.json")), /not valid JSON/);
    writeFileSync(join(dir, "foreign.json"), "{}");
    assert.throws(() => loadBaseline(join(dir, "foreign.json")), /no "sections"/);
  });

  it("lists baseline findings that are gone on screens audited in both runs", () => {
    const dir = tmp();
    const overflow = finding("layout/overflow", "+10px", { target: "div.a" });
    const clipped = finding("layout/clipped-text", "-3px", { target: "p.b" });
    const baseline = writeBaseline(dir, [row([overflow, clipped])]);
    const run = createRun(configIn(dir, { baseline }));
    const lines = [];
    recordSection(run, { command: "layout", name: "l", title: "L", rows: [row([overflow])] }, (l) => lines.push(l));
    assert.deepEqual(run.sections[0].resolved, [
      { rowKey: "layout|/|||phone|chromium", rule: "layout/clipped-text", target: "p.b", message: "-3px" },
    ]);
    assert.ok(lines.some((l) => /✓ 1 finding\(s\) resolved since baseline/.test(l)));
    finalizeRun(run, { log: silent, env: {} });
    const results = JSON.parse(readFileSync(join(dir, "results.json"), "utf8"));
    assert.equal(results.totals.resolved, 1);
    assert.equal(results.sections[0].resolved.length, 1);
  });

  it("never counts a screen that is not audited now (or was not then) as fixed", () => {
    const dir = tmp();
    const overflow = finding("layout/overflow", "+10px", { target: "div.a" });
    const notAudited = finding("run/not-audited", "NOT audited: redirected to /login", { target: "redirect" });
    const baseline = writeBaseline(dir, [row([overflow]), row([notAudited], { route: "/b", heading: "/b" })]);
    const run = createRun(configIn(dir, { baseline }));
    recordSection(
      run,
      {
        command: "layout",
        name: "l",
        title: "L",
        rows: [row([notAudited]), row([], { route: "/b", heading: "/b" })],
      },
      silent,
    );
    assert.deepEqual(run.sections[0].resolved, []);
  });
});

const notAuditedRow = (route) =>
  row([finding("run/not-audited", "NOT audited: redirected to /login", { target: "redirect" })], {
    route,
    heading: route,
  });

describe("run/* invariants and the run-level guard", () => {
  it("counts run/* findings even with onlyNew, and they cannot be turned off", () => {
    const dir = tmp();
    const baseline = join(dir, "baseline.json");
    const notAudited = notAuditedRow("/a");
    writeFileSync(baseline, JSON.stringify({ sections: [{ command: "layout", rows: [notAudited] }] }));
    const run = createRun(
      configIn(dir, {
        baseline,
        onlyNew: true,
        failOn: "error",
        rules: { "run/*": "off" },
        screen: { maxNotAuditedRatio: 1 },
      }),
    );
    recordSection(run, { command: "layout", name: "l", title: "L", rows: [notAudited, row([])] }, silent);
    assert.equal(run.sections[0].rows[0].findings[0].isNew, false, "it was in the baseline");
    assert.equal(finalizeRun(run, { log: silent, env: {} }), 1, "an old not-audited row still fails the run");
  });

  it("exits 2 when most screens were not audited", () => {
    const dir = tmp();
    const run = createRun(configIn(dir, { failOn: "never" }));
    recordSection(
      run,
      { command: "layout", name: "l", title: "L", rows: [notAuditedRow("/a"), notAuditedRow("/b"), row([])] },
      silent,
    );
    const lines = [];
    assert.equal(finalizeRun(run, { log: (l) => lines.push(l), env: {} }), 2);
    assert.ok(lines.some((l) => l === "✗ Most screens were NOT audited (2 of 3) — session missing or expired?"));
  });

  it("does not trip the guard on a single row or at the ratio", () => {
    const one = createRun(configIn(tmp(), { failOn: "never" }));
    recordSection(one, { command: "layout", name: "l", title: "L", rows: [notAuditedRow("/a")] }, silent);
    assert.equal(finalizeRun(one, { log: silent, env: {} }), 0);
    const half = createRun(configIn(tmp(), { failOn: "never" }));
    recordSection(half, { command: "layout", name: "l", title: "L", rows: [notAuditedRow("/a"), row([])] }, silent);
    assert.equal(finalizeRun(half, { log: silent, env: {} }), 0);
  });

  it("never prints a ✓ verdict while screens were not audited", () => {
    const run = createRun(configIn(tmp(), { failOn: "never" }));
    recordSection(
      run,
      { command: "seo", name: "s", title: "S", rows: [notAuditedRow("/a"), row([]), row([])] },
      silent,
    );
    const lines = [];
    assert.equal(finalizeRun(run, { log: (l) => lines.push(l), env: {} }), 0);
    const verdict = lines.find((l) => l.includes("qa-sweep:"));
    assert.match(verdict, /^\n✗ qa-sweep: .* · 1 screen\(s\) NOT audited/);
  });
});

describe("row status, totals and timing", () => {
  it("stamps row.status and counts audited, not-audited and failed rows", () => {
    const run = createRun(configIn(tmp()));
    beginSection(run);
    recordSection(
      run,
      {
        command: "layout",
        name: "l",
        title: "L",
        rows: [row([]), notAuditedRow("/x"), row([finding("run/failed", "boom")], { route: "/y" })],
      },
      silent,
    );
    const [section] = run.sections;
    assert.deepEqual(
      section.rows.map((r) => r.status),
      ["audited", "not-audited", "failed"],
    );
    const totals = countFindings(section.rows);
    assert.equal(totals.audited, 1);
    assert.equal(totals.notAudited, 1);
    assert.equal(totals.failed, 1);
    assert.ok(section.durationMs >= 0);
    assert.ok(Date.parse(section.finishedAt) >= Date.parse(section.startedAt));
  });

  it("writes timing, coverage and provenance to results.json", () => {
    const dir = tmp();
    const run = createRun(configIn(dir), "1.1.0-test");
    recordSection(run, { command: "seo", name: "s", title: "S", rows: [row([])] }, silent);
    finalizeRun(run, { log: silent, env: {} });
    const results = JSON.parse(readFileSync(join(dir, "results.json"), "utf8"));
    assert.equal(typeof results.sections[0].durationMs, "number");
    assert.equal(results.coverage.partial, false);
    assert.equal(results.provenance.qaSweep, "1.1.0-test");
    assert.equal(results.provenance.node, process.version);
  });
});

describe("coverage", () => {
  it("is partial when routes were sliced with --routes, or checks with --checks, or screens not audited", () => {
    const config = configIn(tmp(), { routes: ["/a", "/b", "/c"], checks: ["seo", "layout"] });
    config[CLI_SCOPE] = {
      routesFromCli: true,
      configuredRoutes: ["/a", "/b", "/c", "/d"],
      checksFromCli: true,
      warnings: [],
    };
    config.routes = ["/a"];
    const run = createRun(config);
    recordSection(run, { command: "seo", name: "s", title: "S", rows: [notAuditedRow("/a")] }, silent);
    const coverage = coverageOf(run, countFindings(run.sections[0].rows));
    assert.deepEqual(coverage, {
      checksConfigured: ["seo", "layout"],
      checksRun: ["seo"],
      engines: ["chromium"],
      routesConfigured: 4,
      routesRun: 1,
      partial: true,
      reasons: ["routes sliced with --routes: 1 of 4", "checks: seo only", "1 screen(s) not audited"],
    });
  });

  it("is complete for a single-check command over every route", () => {
    const run = createRun(configIn(tmp(), { routes: ["/a"] }));
    recordSection(run, { command: "layout", name: "l", title: "L", rows: [row([])] }, silent);
    assert.equal(coverageOf(run, countFindings(run.sections[0].rows)).partial, false);
  });
});

describe("provenance", () => {
  it("never contains a secret and hashes the config with secrets redacted", () => {
    const secrets = {
      auth: { headers: { Authorization: "Bearer s3cr3t" }, httpCredentials: { username: "qa", password: "pw-s3cr3t" } },
      cookies: [{ name: "session", value: "cookie-s3cr3t" }],
      localStorage: { token: "ls-s3cr3t" },
    };
    const a = configIn(tmp(), secrets);
    const b = configIn(tmp(), {
      ...secrets,
      auth: { headers: { Authorization: "Bearer other" }, httpCredentials: { username: "qa", password: "x" } },
    });
    const run = createRun(a, "1.1.0");
    run.provenance = { browsers: { chromium: "140.0" } };
    const provenance = provenanceOf(run);
    assert.doesNotMatch(JSON.stringify(provenance), /s3cr3t/);
    assert.deepEqual(provenance.authModes, ["httpCredentials", "headers", "cookies"]);
    assert.deepEqual(provenance.browsers, { chromium: "140.0" });
    assert.match(provenance.configHash, /^[0-9a-f]{64}$/);
    a.outDir = b.outDir;
    assert.equal(configHash(a), configHash(b), "secret values do not change the hash");
    assert.notEqual(configHash(a), configHash({ ...b, routes: ["/other"] }), "real config changes do");
  });

  it("records the git revision of the working directory, or null outside git", () => {
    const run = createRun(configIn(tmp()));
    assert.equal(provenanceOf(run, { cwd: tmp() }).git, null);
    const here = provenanceOf(run, { cwd: process.cwd() }).git;
    assert.match(here.sha, /^[0-9a-f]{40}$/);
    assert.equal(typeof here.dirty, "boolean");
  });
});

describe("HTML report", () => {
  it("shows not-audited instead of clean, with coverage and provenance blocks", () => {
    const dir = tmp();
    const run = createRun(configIn(dir, { reporters: ["html"], failOn: "never" }));
    recordSection(
      run,
      { command: "seo", name: "s", title: "S", rows: [notAuditedRow("/a"), row([]), row([])] },
      silent,
    );
    finalizeRun(run, { log: silent, env: {} });
    const html = readFileSync(join(dir, "index.html"), "utf8");
    assert.match(html, /class="verdict-not-audited">· 1 screen\(s\) NOT audited/);
    assert.match(html, /<summary>Coverage · partial<\/summary>/);
    assert.match(html, /<summary>Provenance<\/summary>/);
  });
});
