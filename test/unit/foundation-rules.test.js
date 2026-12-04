import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyRuleOverrides,
  DEPRECATED_RULES,
  finding,
  isRunRule,
  RULE_MODULES,
  RULES,
  renderRulesMarkdown,
} from "../../src/lib/rules.js";

describe("finding text", () => {
  it("turns terminal control characters from page text into U+FFFD (no ANSI recolouring or line overwrite)", () => {
    const f = finding("page/console-error", "a\u001b[31mred\u001b[1A\u001b[2K\u0001\u009b b\tc", { target: "t\u0007" });
    // biome-ignore lint/suspicious/noControlCharactersInRegex: asserting the control characters are gone.
    assert.doesNotMatch(f.message + f.target, /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/);
    assert.match(f.message, /^a\uFFFD\[31mred/);
    assert.match(f.message, /b\tc$/, "tab stays");
  });
});

describe("rule modules", () => {
  it("never define one id twice (the spread in RULES would hide it)", () => {
    const seen = new Map();
    for (const [area, rules] of Object.entries(RULE_MODULES))
      for (const id of Object.keys(rules)) {
        assert.ok(!seen.has(id), `${id} is defined in ${seen.get(id)} and ${area}`);
        seen.set(id, area);
      }
    assert.equal(seen.size, Object.keys(RULES).length);
  });

  it("only hold ids with their own prefix and are frozen", () => {
    for (const [area, rules] of Object.entries(RULE_MODULES)) {
      assert.ok(Object.isFrozen(rules), area);
      for (const id of Object.keys(rules)) assert.ok(id.startsWith(`${area}/`), `${id} lives in src/rules/${area}.js`);
    }
    assert.ok(Object.isFrozen(RULES));
  });

  it("registers the foundation's run and page rules", () => {
    assert.equal(RULES["run/not-audited"].severity, "error");
    assert.equal(RULES["run/dev-build"].severity, "warning");
    assert.equal(RULES["run/waiver-expired"].severity, "warning");
    assert.equal(RULES["page/third-party-console-error"].severity, "info");
    assert.equal(RULES["page/failed-request"].severity, "warning");
  });

  it("replaces layout/redirected with run/not-audited", () => {
    assert.equal(RULES["layout/redirected"], undefined);
    assert.equal(DEPRECATED_RULES["layout/redirected"], "run/not-audited");
    assert.ok(RULES[DEPRECATED_RULES["layout/redirected"]]);
    assert.match(renderRulesMarkdown(), /\| `layout\/redirected` \| `run\/not-audited` \|/);
  });

  it("groups docs/rules.md in catalog order, run first", () => {
    const headings = [...renderRulesMarkdown().matchAll(/^## ([a-z0-9/*-]+)$/gm)].map((m) => m[1]);
    assert.deepEqual(headings.slice(0, 3), ["run", "page", "layout"]);
  });
});

describe("run/* invariant in applyRuleOverrides", () => {
  const notAudited = finding("run/not-audited", "NOT audited: redirected to /login", { target: "redirect" });
  const devBuild = finding("run/dev-build", "development build", { target: "dev-build" });

  it("never removes a run/* finding with off, exact or wildcard", () => {
    for (const overrides of [{ "run/not-audited": "off" }, { "run/*": "off" }])
      assert.deepEqual(applyRuleOverrides([notAudited], overrides), [notAudited], JSON.stringify(overrides));
  });

  it("never downgrades a run/* finding, but may raise it", () => {
    assert.equal(applyRuleOverrides([notAudited], { "run/not-audited": "info" })[0].severity, "error");
    assert.equal(applyRuleOverrides([devBuild], { "run/dev-build": "error" })[0].severity, "error");
  });

  it("accepts object overrides { severity, reason }", () => {
    const [f] = applyRuleOverrides([finding("seo/h1", "x", { target: "h1" })], {
      "seo/h1": { severity: "warning", reason: "we care" },
    });
    assert.equal(f.severity, "warning");
    assert.deepEqual(applyRuleOverrides([finding("seo/h1", "x")], { "seo/*": { severity: "off", reason: "n/a" } }), []);
  });

  it("knows which ids are run rules", () => {
    assert.equal(isRunRule("run/failed"), true);
    assert.equal(isRunRule("runner/x"), false);
  });
});
