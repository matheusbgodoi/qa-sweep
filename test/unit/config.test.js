import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { ConfigError, DEFAULT_CONFIG, describeStepProblem, loadConfig, mergeConfig } from "../../src/lib/config.js";

describe("mergeConfig", () => {
  it("returns the defaults for an empty object", () => {
    assert.deepEqual(mergeConfig({}), structuredClone(DEFAULT_CONFIG));
  });

  it("merges nested profile overrides without dropping the other keys", () => {
    const config = mergeConfig({ profiles: { webkit: ["iPhone 15"] } });
    assert.deepEqual(config.profiles, { chromium: null, webkit: ["iPhone 15"], states: null });
  });

  it("rejects unknown keys so typos fail loudly", () => {
    assert.throws(() => mergeConfig({ rotues: ["/"] }), /Unknown config key\(s\): rotues/);
  });

  it("accepts a $schema key", () => {
    assert.doesNotThrow(() => mergeConfig({ $schema: "./schema.json" }));
  });

  it("reports every problem at once", () => {
    const error = captureError(() =>
      mergeConfig({ baseUrl: "localhost:3000", routes: ["home"], engines: ["firefox"], minTapTarget: 0 }),
    );
    assert.ok(error instanceof ConfigError);
    for (const fragment of ["baseUrl", '"routes"', '"engines"', '"minTapTarget"'])
      assert.match(error.message, new RegExp(fragment));
  });

  it("rejects duplicated state names and malformed steps", () => {
    const error = captureError(() =>
      mergeConfig({
        states: [
          { name: "menu", route: "/", steps: [{ click: { css: "#m" } }] },
          { name: "menu", route: "/", steps: [{ click: {}, press: "Escape" }] },
        ],
      }),
    );
    assert.match(error.message, /"menu" is duplicated/);
    assert.match(error.message, /steps\[0\] must have exactly one of/);
  });

  it("validates redirect rules", () => {
    assert.throws(() => mergeConfig({ redirects: [{ path: "/a", status: 999 }] }), /HTTP status code/);
  });
});

describe("describeStepProblem", () => {
  it("accepts every supported step shape", () => {
    for (const step of [
      { click: { css: "#a" } },
      { click: { text: "Open" } },
      { click: { role: "button", name: "Menu" } },
      { fill: { css: "input" }, value: "hello" },
      { press: "Escape" },
      { wait: 200 },
    ])
      assert.equal(describeStepProblem(step), null, JSON.stringify(step));
  });

  it("requires a value for fill", () => {
    assert.match(describeStepProblem({ fill: { css: "input" } }), /string value/);
  });
});

describe("loadConfig", () => {
  it("falls back to defaults when no file exists", () => {
    const { config, source } = loadConfig({ cwd: mkdtempSync(join(tmpdir(), "qa-sweep-")) });
    assert.equal(source, null);
    assert.equal(config.baseUrl, DEFAULT_CONFIG.baseUrl);
  });

  it("fails when an explicit path is missing", () => {
    assert.throws(() => loadConfig({ cwd: tmpdir(), path: "nope.json" }), /not found/);
  });

  it("explains invalid JSON", () => {
    const dir = mkdtempSync(join(tmpdir(), "qa-sweep-"));
    writeFileSync(join(dir, "qa-sweep.config.json"), "{ nope");
    assert.throws(() => loadConfig({ cwd: dir }), /not valid JSON/);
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
