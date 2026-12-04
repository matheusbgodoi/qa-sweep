/**
 * screenshotFormat (G129): layout and states save JPEG screenshots when asked,
 * with a matching extension. Visual regression is not covered here: it always
 * diffs PNG.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { runLayout } from "../../src/commands/layout.js";
import { runStates } from "../../src/commands/states.js";
import { mergeConfig } from "../../src/lib/config.js";
import { startFixtureServer } from "../fixtures/server.js";

const PHONE = { name: "iphone-se", width: 375, height: 667, dpr: 2, touch: true };
const JPEG_MAGIC = [0xff, 0xd8, 0xff];
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47];
const silent = () => {};

let server;
before(async () => {
  server = await startFixtureServer();
});
after(() => server.close());

const configFor = (overrides) =>
  mergeConfig({
    baseUrl: server.baseUrl,
    outDir: mkdtempSync(join(tmpdir(), "qa-sweep-shots-")),
    screenshots: true,
    screenshotsPerRoute: 1,
    networkIdleTimeoutMs: 500,
    settleMs: 100,
    engines: ["chromium"],
    ...overrides,
  });

const startsWith = (path, magic) => {
  const head = [...readFileSync(path).subarray(0, magic.length)];
  return magic.every((byte, i) => head[i] === byte);
};

async function layoutShots(screenshotFormat) {
  const config = configFor({
    screenshotFormat,
    routes: ["/layout/marquee"],
    profiles: { chromium: [PHONE] },
    checks: ["layout"],
  });
  await runLayout(config, { log: silent });
  const rows = JSON.parse(readFileSync(join(config.outDir, "layout-chromium.json"), "utf8"));
  return rows.flatMap((row) => row.screenshots ?? []);
}

async function statesShots(screenshotFormat) {
  const config = configFor({
    screenshotFormat,
    profiles: { states: [PHONE] },
    checks: ["states"],
    states: [{ name: "prefs", route: "/states/escape-fp", steps: [{ click: { text: "Open modal" } }] }],
  });
  await runStates(config, { log: silent });
  const rows = JSON.parse(readFileSync(join(config.outDir, "states-chromium.json"), "utf8"));
  return rows.flatMap((row) => row.screenshots ?? []);
}

describe("screenshotFormat", () => {
  it("layout writes .jpg JPEG files with jpeg and .png PNG files by default", async () => {
    const jpeg = await layoutShots("jpeg");
    assert.ok(jpeg.length > 0);
    for (const path of jpeg) {
      assert.match(path, /\.jpg$/);
      assert.ok(startsWith(path, JPEG_MAGIC), `${path} is not a JPEG`);
    }
    const png = await layoutShots("png");
    assert.ok(png.length > 0);
    for (const path of png) {
      assert.match(path, /\.png$/);
      assert.ok(startsWith(path, PNG_MAGIC), `${path} is not a PNG`);
    }
  });

  it("states writes a .jpg JPEG file with jpeg", async () => {
    const shots = await statesShots("jpeg");
    assert.equal(shots.length, 1);
    assert.match(shots[0], /\.jpg$/);
    assert.ok(startsWith(shots[0], JPEG_MAGIC), `${shots[0]} is not a JPEG`);
  });
});
