/**
 * Every rule must have a test that can make it fire (L6): each id in RULES
 * appears, literally or regex-escaped ("links\/broken"), in some other file
 * under test/.
 *
 * KNOWN_UNTESTED lists the ids that had no such test when this file was
 * written. The list may only SHRINK: a new rule ships with a test that fires
 * it, and adding a test for a listed id means deleting it here (the second
 * assertion fails otherwise).
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { RULES } from "../../src/lib/rules.js";

const KNOWN_UNTESTED = Object.freeze([
  "layout/clipped-by-parent",
  "layout/covered-by-fixed-bar",
  "states/page-horizontal-scroll",
  "states/tap-target",
  "states/keyboard-hides-action",
  "content/removed",
  "content/added",
  "a11y/focus-obscured",
  "a11y/keyboard-trap",
  "a11y/axe-failed",
  "a11y/axe-incomplete",
  "perf/fcp",
  "links/mixed-content",
  "seo/sitemap",
  "security/cookie-flags",
  "security/source-map",
  "visual/size-changed",
]);

const TEST_DIR = fileURLToPath(new URL("..", import.meta.url));
const SELF = fileURLToPath(import.meta.url);

function testSources(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return testSources(path);
    return path === SELF ? [] : [{ path, text: readFileSync(path, "utf8") }];
  });
}

const sources = testSources(TEST_DIR);
const mentions = (id) => sources.some(({ text }) => text.includes(id) || text.includes(id.replaceAll("/", "\\/")));

describe("rule coverage", () => {
  it("has a test mentioning every rule id (except the shrinking allowlist)", () => {
    const missing = Object.keys(RULES).filter((id) => !mentions(id) && !KNOWN_UNTESTED.includes(id));
    assert.deepEqual(missing, [], `add a test that fires: ${missing.join(", ")}`);
  });

  it("keeps the allowlist honest: every listed id exists and still has no test", () => {
    for (const id of KNOWN_UNTESTED) {
      assert.ok(RULES[id], `${id} is not a rule any more: remove it from KNOWN_UNTESTED`);
      const where = sources.filter(({ text }) => text.includes(id)).map(({ path }) => relative(TEST_DIR, path));
      assert.ok(!mentions(id), `${id} now has a test (${where.join(", ")}): remove it from KNOWN_UNTESTED`);
    }
  });
});
