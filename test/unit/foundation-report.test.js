import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { ConfigError, mergeConfig } from "../../src/lib/config.js";
import {
  createRun,
  finalizeRun,
  fingerprint,
  loadBaseline,
  normalizeTarget,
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
