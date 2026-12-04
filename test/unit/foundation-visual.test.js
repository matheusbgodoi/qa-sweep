import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { resolveBaseline } from "../../src/commands/visual.js";
import { routeSlug } from "../../src/lib/urls.js";

const SUFFIX = "-chromium-laptop-linux.png";

describe("resolveBaseline (legacy 1.0 names)", () => {
  it("prefers the current name when it exists", () => {
    const dir = mkdtempSync(join(tmpdir(), "qa-sweep-visual-"));
    writeFileSync(join(dir, `${routeSlug("/a/b")}${SUFFIX}`), "");
    writeFileSync(join(dir, `a_b${SUFFIX}`), "");
    assert.equal(resolveBaseline(dir, "/a/b", ["/a/b"], SUFFIX), join(dir, `${routeSlug("/a/b")}${SUFFIX}`));
  });

  it("falls back to the legacy name with a hint to rename it", () => {
    const dir = mkdtempSync(join(tmpdir(), "qa-sweep-visual-"));
    writeFileSync(join(dir, `a_b${SUFFIX}`), "");
    const lines = [];
    assert.equal(
      resolveBaseline(dir, "/a/b", ["/a/b"], SUFFIX, (l) => lines.push(l)),
      join(dir, `a_b${SUFFIX}`),
    );
    assert.match(lines[0], /using legacy baseline name a_b-chromium-laptop-linux\.png; run with --update/);
  });

  it("never lets two routes of one run read the same legacy file", () => {
    const dir = mkdtempSync(join(tmpdir(), "qa-sweep-visual-"));
    writeFileSync(join(dir, `a${SUFFIX}`), "");
    const routes = ["/a?x=1", "/a?x=2"];
    for (const route of routes)
      assert.equal(resolveBaseline(dir, route, routes, SUFFIX), join(dir, `${routeSlug(route)}${SUFFIX}`), route);
  });
});
