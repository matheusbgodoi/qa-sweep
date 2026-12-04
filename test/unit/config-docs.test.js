import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, it } from "node:test";
import { withConfigDefaults } from "../../src/lib/config-docs.js";

const require = createRequire(import.meta.url);
const SCHEMA = require("../../schema/qa-sweep.schema.json");
const README = readFileSync(new URL("../../README.md", import.meta.url), "utf8");
const configChapter = README.slice(README.indexOf("## Configuration"), README.indexOf("## Device profiles"));

describe("README configuration reference", () => {
  it("is regenerated from DEFAULT_CONFIG (run npm run docs)", () => {
    assert.equal(withConfigDefaults(README), README);
  });

  it("names every top-level schema key in the Configuration tables", () => {
    const missing = Object.keys(SCHEMA.properties)
      .filter((key) => key !== "$schema")
      .filter((key) => !configChapter.includes(`| \`${key}\``));
    assert.deepEqual(missing, []);
  });

  it("names every key of every object section in the Configuration chapter", () => {
    const missing = Object.entries(SCHEMA.properties)
      .filter(([, schema]) => schema.properties)
      .flatMap(([section, schema]) => Object.keys(schema.properties).map((key) => `${section}.${key}`))
      .filter((path) => !new RegExp(`\\b${path.split(".")[1]}\\b`).test(configChapter));
    assert.deepEqual(missing, []);
  });
});
