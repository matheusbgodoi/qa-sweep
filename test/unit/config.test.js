import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { ConfigError, DEFAULT_CONFIG, interpolateEnv, loadConfig, mergeConfig } from "../../src/lib/config.js";

describe("mergeConfig", () => {
  it("returns the defaults for an empty object", () => {
    assert.deepEqual(mergeConfig({}), structuredClone(DEFAULT_CONFIG));
  });

  it("fills nested defaults without dropping user values", () => {
    const config = mergeConfig({ perf: { budgets: { lcpMs: 3000 } }, profiles: { webkit: ["iPhone 15"] } });
    assert.equal(config.perf.budgets.lcpMs, 3000);
    assert.equal(config.perf.budgets.cls, 0.1, "sibling budget keeps its default");
    assert.equal(config.perf.runs, 3);
    assert.deepEqual(config.profiles.webkit, ["iPhone 15"]);
  });

  it("defaults to every check except visual, failing on warnings", () => {
    assert.ok(!DEFAULT_CONFIG.checks.includes("visual"));
    assert.ok(DEFAULT_CONFIG.checks.includes("a11y"));
    assert.equal(DEFAULT_CONFIG.failOn, "warning");
  });

  it("rejects unknown keys so typos fail loudly", () => {
    assert.throws(() => mergeConfig({ rotues: ["/"] }), /unknown key "rotues"/);
  });

  it("accepts a $schema key", () => {
    assert.doesNotThrow(() => mergeConfig({ $schema: "./node_modules/qa-sweep/schema/qa-sweep.schema.json" }));
  });

  it("reports every problem at once, with the path to each", () => {
    const error = captureError(() =>
      mergeConfig({ baseUrl: "localhost:3000", routes: ["home"], engines: ["firefox"], minTapTarget: 0 }),
    );
    assert.ok(error instanceof ConfigError);
    for (const fragment of ["baseUrl", "routes.0", "engines.0", "minTapTarget"])
      assert.match(error.message, new RegExp(fragment));
  });

  it("explains a malformed step in one line instead of every oneOf branch", () => {
    const error = captureError(() =>
      mergeConfig({ states: [{ name: "m", route: "/", steps: [{ fill: { css: "i" } }] }] }),
    );
    assert.match(error.message, /states\.0\.steps\.0: a step needs exactly one of/);
    assert.equal(error.message.split("\n").length, 2);
  });

  it("accepts every supported step shape", () => {
    const steps = [
      { click: { css: "#a" } },
      { click: { text: "Open" } },
      { click: { role: "button", name: "Menu" } },
      { fill: { css: "input" }, value: "hello" },
      { press: "Escape" },
      { wait: 200 },
      { goto: "/settings" },
    ];
    assert.doesNotThrow(() => mergeConfig({ states: [{ name: "all", route: "/", steps }] }));
  });

  it("rejects duplicated state names", () => {
    const state = { name: "menu", route: "/", steps: [{ click: { css: "#m" } }] };
    assert.throws(() => mergeConfig({ states: [state, state] }), /"menu" is duplicated/);
  });

  it("validates redirect status codes", () => {
    assert.throws(() => mergeConfig({ redirects: [{ path: "/a", status: 999 }] }), /redirects\.0\.status/);
  });

  it("validates enums for failOn, reporters, orientation and pseudoLocale", () => {
    for (const bad of [{ failOn: "fatal" }, { reporters: ["pdf"] }, { orientation: "upside" }, { pseudoLocale: "xx" }])
      assert.throws(() => mergeConfig(bad), ConfigError, JSON.stringify(bad));
  });
});

describe("interpolateEnv", () => {
  it("replaces ${NAME} and ${NAME:-fallback} in nested strings", () => {
    const env = { TOKEN: "abc" };
    assert.deepEqual(interpolateEnv({ a: "Bearer ${TOKEN}", b: ["${MISSING:-x}"], c: 3 }, env), {
      a: "Bearer abc",
      b: ["x"],
      c: 3,
    });
  });

  it("fails on a missing variable without a fallback", () => {
    assert.throws(() => interpolateEnv({ a: "${NOPE}" }, {}), /NOPE/);
  });

  it("lets mergeConfig read secrets from the environment", () => {
    const config = mergeConfig(
      { auth: { headers: { Authorization: "Bearer ${QA_TOKEN}" } } },
      { env: { QA_TOKEN: "t" } },
    );
    assert.equal(config.auth.headers.Authorization, "Bearer t");
  });
});

describe("loadConfig", () => {
  it("falls back to defaults when no file exists", async () => {
    const { config, source } = await loadConfig({ cwd: mkdtempSync(join(tmpdir(), "qa-sweep-")) });
    assert.equal(source, null);
    assert.equal(config.baseUrl, DEFAULT_CONFIG.baseUrl);
  });

  it("fails when an explicit path is missing", async () => {
    await assert.rejects(loadConfig({ cwd: tmpdir(), path: "nope.json" }), /not found/);
  });

  it("explains invalid JSON", async () => {
    const dir = mkdtempSync(join(tmpdir(), "qa-sweep-"));
    writeFileSync(join(dir, "qa-sweep.config.json"), "{ nope");
    await assert.rejects(loadConfig({ cwd: dir }), /not valid JSON/);
  });

  it("loads an ES module config", async () => {
    const dir = mkdtempSync(join(tmpdir(), "qa-sweep-"));
    writeFileSync(join(dir, "qa-sweep.config.mjs"), 'export default { routes: ["/", "/about"] };\n');
    const { config, source } = await loadConfig({ cwd: dir });
    assert.match(source, /qa-sweep\.config\.mjs$/);
    assert.deepEqual(config.routes, ["/", "/about"]);
  });

  it("explains an ES module config that does not load (a config problem, exit 2, not a qa-sweep bug)", async () => {
    const broken = mkdtempSync(join(tmpdir(), "qa-sweep-"));
    writeFileSync(join(broken, "qa-sweep.config.mjs"), 'export default { baseUrl: "http://x" \n');
    await assert.rejects(
      loadConfig({ cwd: broken }),
      (error) =>
        error instanceof ConfigError &&
        /qa-sweep\.config\.mjs could not be loaded: .*SyntaxError|Unexpected/.test(error.message),
    );
    const missing = mkdtempSync(join(tmpdir(), "qa-sweep-"));
    writeFileSync(join(missing, "qa-sweep.config.mjs"), 'import "./nope.js";\nexport default {};\n');
    await assert.rejects(
      loadConfig({ cwd: missing }),
      (error) => error instanceof ConfigError && /nope\.js/.test(error.message),
    );
  });

  it("says how to fix a config that imports qa-sweep where it is not installed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "qa-sweep-"));
    writeFileSync(
      join(dir, "qa-sweep.config.mjs"),
      'import { defineConfig } from "qa-sweep";\nexport default defineConfig({});\n',
    );
    await assert.rejects(
      loadConfig({ cwd: dir }),
      (error) => error instanceof ConfigError && /devDependency/.test(error.message),
    );
  });
});

function captureError(fn) {
  try {
    fn();
  } catch (error) {
    return error;
  }
  assert.fail("expected an error");
}
