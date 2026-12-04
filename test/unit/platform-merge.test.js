/** Merging sliced runs (G12). */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { main } from "../../src/cli.js";
import { mergeSections } from "../../src/commands/merge.js";
import { CLI_SCOPE, mergeConfig } from "../../src/lib/config.js";
import { createRun, finalizeRun, recordSection } from "../../src/lib/report.js";
import { finding } from "../../src/lib/rules.js";

const BASE = "https://app.example.com";
const ROUTES = ["/", "/a", "/b", "/c"];
const silent = () => {};
const capture = () => {
  const lines = [];
  return { lines, log: (line) => lines.push(line), text: () => lines.join("\n") };
};
const row = (route, findings = [], extra = {}) => ({
  heading: `${route} @ phone`,
  route,
  profile: "phone",
  engine: "chromium",
  findings,
  ...extra,
});

/** Writes one sliced run (routes given) the way `qa-sweep layout --routes … --out dir` would. */
function slice(rows, routes, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), "qa-sweep-slice-"));
  const config = { ...mergeConfig({ baseUrl: BASE, routes, reporters: ["html"], ...extra }), outDir: dir };
  config[CLI_SCOPE] = { routesFromCli: true, configuredRoutes: ROUTES, checksFromCli: false, warnings: [] };
  const run = createRun(config);
  recordSection(run, { command: "layout", name: "layout-chromium", title: "Layout (chromium)", rows }, silent);
  finalizeRun(run, { log: silent, env: {} });
  return dir;
}

describe("mergeSections", () => {
  it("merges sections by name and keeps the later row for the same screen", () => {
    const early = {
      sections: [{ command: "layout", name: "l", title: "L", rows: [row("/", [finding("layout/overflow", "old")])] }],
    };
    const late = { sections: [{ command: "layout", name: "l", title: "L", rows: [row("/"), row("/a")] }] };
    const [section] = mergeSections([early, late]);
    assert.equal(section.rows.length, 2);
    assert.deepEqual(section.rows[0].findings, [], "later input wins");
  });
});

describe("qa-sweep merge", () => {
  it("combines two slices into one complete report with recomputed totals and coverage", async () => {
    const one = slice([row("/"), row("/a", [finding("layout/overflow", "card", { target: "div.card" })])], ["/", "/a"]);
    const two = slice([row("/b"), row("/c", [finding("layout/tap-target", "16 px", { target: "a.x" })])], ["/b", "/c"]);
    const partial = JSON.parse(readFileSync(join(one, "results.json"), "utf8"));
    assert.equal(partial.coverage.partial, true, "each slice is partial on its own");

    const out = join(mkdtempSync(join(tmpdir(), "qa-sweep-merged-")), "all");
    const output = capture();
    assert.equal(await main(["merge", one, two, "--out", out], { ...output, env: {} }), 1, output.text());
    const merged = JSON.parse(readFileSync(join(out, "results.json"), "utf8"));
    assert.equal(merged.totals.rows, 4);
    assert.equal(merged.totals.error, 1);
    assert.equal(merged.totals.warning, 1);
    assert.equal(merged.coverage.routesRun, 4);
    assert.equal(merged.coverage.routesConfigured, 4);
    assert.equal(merged.coverage.partial, false);
    assert.deepEqual(merged.provenance.mergedFrom, [one, two]);
    for (const file of ["index.html", "layout-chromium.md", "layout-chromium.json"])
      assert.ok(existsSync(join(out, file)), file);
  });

  it("stays partial while the union of slices misses configured routes", async () => {
    const one = slice([row("/")], ["/"]);
    const out = join(mkdtempSync(join(tmpdir(), "qa-sweep-merged-")), "all");
    assert.equal(await main(["merge", one, "--out", out], { ...capture(), env: {} }), 0);
    const merged = JSON.parse(readFileSync(join(out, "results.json"), "utf8"));
    assert.equal(merged.coverage.partial, true);
    assert.match(merged.coverage.reasons.join(), /routes: 1 of 4/);
  });

  it("keeps one run per role apart when each has a label, and warns when an unlabelled screen is replaced", async () => {
    const admin = slice([row("/a", [finding("layout/overflow", "admin card", { target: "div.admin" })])], ["/a"], {
      label: "admin",
    });
    const customer = slice([row("/a")], ["/a"], { label: "customer" });
    const out = join(mkdtempSync(join(tmpdir(), "qa-sweep-merged-")), "roles");
    const output = capture();
    await main(["merge", admin, customer, "--out", out], { ...output, env: {} });
    const merged = JSON.parse(readFileSync(join(out, "results.json"), "utf8"));
    const rows = merged.sections[0].rows;
    assert.deepEqual(rows.map((r) => r.label).sort(), ["admin", "customer"], "both roles kept");
    assert.ok(rows.find((r) => r.label === "admin").heading.startsWith("[admin] "));
    assert.equal(merged.totals.error, 1, "the admin finding survives the merge");
    assert.doesNotMatch(output.text(), /appear in more than one input/);

    const unlabelled = capture();
    const again = join(mkdtempSync(join(tmpdir(), "qa-sweep-merged-")), "same");
    await main(["merge", slice([row("/a")], ["/a"]), slice([row("/a")], ["/a"]), "--out", again], {
      ...unlabelled,
      env: {},
    });
    assert.match(unlabelled.text(), /1 screen\(s\) appear in more than one input.*--label/);
  });

  it("is a usage error (exit 2) without --out, with --out on an input, or on a folder without results.json", async () => {
    const one = slice([row("/")], ["/"]);
    const empty = mkdtempSync(join(tmpdir(), "qa-sweep-empty-"));
    const bad = mkdtempSync(join(tmpdir(), "qa-sweep-bad-"));
    writeFileSync(join(bad, "results.json"), "{ nope");
    for (const args of [
      [one],
      [one, "--out", one],
      [empty, "--out", join(empty, "x")],
      [bad, "--out", join(bad, "x")],
      ["--out", "x"],
    ]) {
      const output = capture();
      assert.equal(await main(["merge", ...args], { ...output, env: {} }), 2, `${args.join(" ")}: ${output.text()}`);
      assert.doesNotMatch(output.text(), /\n\s+at /);
    }
  });

  it("is a setup error (exit 2), not a qa-sweep bug, when --out cannot be written", async () => {
    const one = slice([row("/")], ["/"]);
    const file = join(mkdtempSync(join(tmpdir(), "qa-sweep-file-")), "a-file");
    writeFileSync(file, "");
    const output = capture();
    assert.equal(await main(["merge", one, "--out", join(file, "merged")], { ...output, env: {} }), 2);
    assert.match(output.text(), /Cannot write the report to .*a-file\/merged.*Choose another --out/);
    assert.doesNotMatch(output.text(), /qa-sweep bug/);
  });
});
