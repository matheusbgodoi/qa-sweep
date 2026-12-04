import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mergeConfig } from "../../src/lib/config.js";
import { resolveWorstToken, WORST_CASE, WORST_TOKENS } from "../../src/lib/worst-case-data.js";

describe("worst-case data", () => {
  it("resolves every documented @worst token and leaves other strings alone", () => {
    for (const kind of ["email", "name-long", "name-short", "emoji", "rtl", "long-2000", "number-big", "url-long"]) {
      const value = resolveWorstToken(`@worst:${kind}`);
      assert.equal(typeof value, "string", kind);
      assert.ok(value.length > 0, kind);
    }
    assert.equal(resolveWorstToken("@worst:name-short"), "J");
    assert.equal(resolveWorstToken("@worst:long-2000").length, 2000);
    assert.equal(resolveWorstToken("plain text"), "plain text");
    assert.throws(() => resolveWorstToken("@worst:nope"), /Unknown worst-case token/);
    assert.deepEqual(Object.keys(WORST_TOKENS).length, 8);
  });

  it("uses only synthetic domains", () => {
    const urls = [...WORST_CASE.email, ...WORST_CASE.url].join(" ");
    for (const domain of urls.match(/[a-z0-9.-]+\.(com|org|net)\b/g) ?? [])
      assert.match(domain, /(^|\.)example\.(com|org|net)$/, domain);
  });

  it("is rejected by the config when a fill token is unknown", () => {
    const state = (value) => ({ states: [{ name: "s", route: "/", steps: [{ fill: { css: "input" }, value }] }] });
    assert.doesNotThrow(() => mergeConfig(state("@worst:emoji")));
    assert.throws(() => mergeConfig(state("@worst:longest")), /unknown fill token @worst:longest/);
  });
});
