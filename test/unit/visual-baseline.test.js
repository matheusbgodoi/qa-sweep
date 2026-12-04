import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { captureSettled, resolveBaseline } from "../../src/commands/visual.js";
import { legacyRouteSlug, routeSlug } from "../../src/lib/urls.js";

const SUFFIX = "-chromium-laptop-darwin.png";

describe("resolveBaseline (D27 follow-up)", () => {
  it("two query routes never read the same legacy file", () => {
    const dir = mkdtempSync(join(tmpdir(), "qa-sweep-baseline-"));
    const routes = ["/search?q=a", "/search?q=b"];
    assert.equal(legacyRouteSlug(routes[0]), legacyRouteSlug(routes[1]), "precondition: the 1.0 names collide");
    writeFileSync(join(dir, `${legacyRouteSlug(routes[0])}${SUFFIX}`), "legacy");
    const logs = [];
    const resolved = routes.map((route) => resolveBaseline(dir, route, routes, SUFFIX, (line) => logs.push(line)));
    assert.notEqual(resolved[0], resolved[1]);
    assert.deepEqual(
      resolved,
      routes.map((route) => join(dir, `${routeSlug(route)}${SUFFIX}`)),
    );
    assert.deepEqual(logs, []);
  });

  it("a lone route still reads its legacy file, with a rename hint", () => {
    const dir = mkdtempSync(join(tmpdir(), "qa-sweep-baseline-"));
    const legacy = join(dir, `${legacyRouteSlug("/search?q=a")}${SUFFIX}`);
    writeFileSync(legacy, "legacy");
    const logs = [];
    assert.equal(
      resolveBaseline(dir, "/search?q=a", ["/search?q=a"], SUFFIX, (l) => logs.push(l)),
      legacy,
    );
    assert.match(logs[0], /using legacy baseline name .*--update/);
  });

  it("prefers the new name when both exist", () => {
    const dir = mkdtempSync(join(tmpdir(), "qa-sweep-baseline-"));
    const route = "/search?q=a";
    writeFileSync(join(dir, `${legacyRouteSlug(route)}${SUFFIX}`), "legacy");
    writeFileSync(join(dir, `${routeSlug(route)}${SUFFIX}`), "new");
    assert.equal(resolveBaseline(dir, route, [route], SUFFIX), join(dir, `${routeSlug(route)}${SUFFIX}`));
  });
});

describe("captureSettled", () => {
  const sequence = (...frames) => {
    let index = 0;
    const shots = [];
    return {
      shoot: async () => {
        const frame = Buffer.from(frames[Math.min(index++, frames.length - 1)]);
        shots.push(frame.toString());
        return frame;
      },
      shots,
    };
  };
  const noWait = async () => {};

  it("shoots until two consecutive captures match: a half-way frame is never kept", async () => {
    const { shoot, shots } = sequence("fading-1", "fading-2", "settled", "settled");
    assert.equal((await captureSettled(shoot, noWait)).toString(), "settled");
    assert.deepEqual(shots, ["fading-1", "fading-2", "settled", "settled"]);
  });

  it("stops after a bounded number of tries on a region that never settles", async () => {
    const { shoot, shots } = sequence(..."abcdefghij".split(""));
    assert.equal((await captureSettled(shoot, noWait)).toString(), "f");
    assert.equal(shots.length, 6);
  });
});
