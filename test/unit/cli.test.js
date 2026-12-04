import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { buildConfig, CHECK_ORDER, main } from "../../src/cli.js";
import { removeCspDirective, routeSlug } from "../../src/lib/browser.js";
import { mergeConfig } from "../../src/lib/config.js";
import { startFixtureServer } from "../fixtures/server.js";

/** The fixture server runs in this process, so the child must not block the event loop. */
const spawnAsync = (file, args, options) =>
  new Promise((resolve) => {
    execFile(file, args, { ...options, encoding: "utf8" }, (error, stdout, stderr) =>
      resolve({ status: error ? (error.code ?? 1) : 0, stdout, stderr }),
    );
  });

const capture = () => {
  const lines = [];
  return { lines, log: (line) => lines.push(line) };
};

describe("cli", () => {
  it("prints help and the version", async () => {
    const out = capture();
    assert.equal(await main(["--help"], out), 0);
    assert.match(out.lines.join(), /qa-sweep install/);
    const version = capture();
    assert.equal(await main(["--version"], version), 0);
    assert.match(version.lines[0], /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/);
    const pkg = JSON.parse(readFileSync(fileURLToPath(new URL("../../package.json", import.meta.url)), "utf8"));
    assert.equal(version.lines[0], pkg.version);
  });

  it("exits 2 on unknown commands and bad flags", async () => {
    assert.equal(await main(["explode"], capture()), 2);
    assert.equal(await main(["layout", "--nope"], capture()), 2);
  });

  it("writes a starter config that is itself valid", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "qa-sweep-init-"));
    assert.equal(await main(["init"], { ...capture(), cwd }), 0);
    const written = JSON.parse(readFileSync(join(cwd, "qa-sweep.config.json"), "utf8"));
    assert.doesNotThrow(() => mergeConfig(written));
    assert.equal(await main(["init"], { ...capture(), cwd }), 2, "refuses to overwrite without --force");
  });

  it("reports config errors with exit code 2 instead of a stack trace", async () => {
    const out = capture();
    assert.equal(await main(["redirects", "not-a-url"], out), 2);
    assert.match(out.lines.join(), /baseUrl/);
  });
});

describe("flags", () => {
  const cwd = mkdtempSync(join(tmpdir(), "qa-sweep-flags-"));

  it("apply on top of the config and resolve paths against cwd", async () => {
    mkdirSync(join(cwd, "old"), { recursive: true });
    writeFileSync(join(cwd, "old/results.json"), JSON.stringify({ sections: [] }));
    const config = await buildConfig(
      {
        engine: "both",
        checks: "seo,a11y",
        "fail-on": "error",
        reporter: "junit,sarif",
        workers: "4",
        orientation: "both",
        "pseudo-locale": "rtl",
        "storage-state": ".auth/state.json",
        baseline: "old/results.json",
        "only-new": true,
        "no-screenshots": true,
        routes: "/,/about",
      },
      "https://staging.example.test",
      cwd,
      {},
    );
    assert.equal(config.baseUrl, "https://staging.example.test");
    assert.deepEqual(config.engines, ["chromium", "webkit"]);
    assert.deepEqual(config.checks, ["seo", "a11y"]);
    assert.deepEqual(config.reporters, ["junit", "sarif"]);
    assert.deepEqual(config.routes, ["/", "/about"]);
    assert.equal(config.failOn, "error");
    assert.equal(config.workers, 4);
    assert.equal(config.orientation, "both");
    assert.equal(config.pseudoLocale, "rtl");
    assert.equal(config.screenshots, false);
    assert.equal(config.auth.storageState, join(cwd, ".auth/state.json"));
    assert.equal(config.baseline, join(cwd, "old/results.json"));
    assert.equal(config.outDir, join(cwd, "qa-results"));
  });

  it("validates flag values like config values", async () => {
    await assert.rejects(buildConfig({ "fail-on": "fatal" }, undefined, cwd, {}), /failOn/);
    await assert.rejects(buildConfig({ workers: "99" }, undefined, cwd, {}), /workers/);
    await assert.rejects(buildConfig({ "only-new": true }, undefined, cwd, {}), /--only-new needs --baseline/);
  });

  it("runs every check in a stable order", () => {
    assert.deepEqual(CHECK_ORDER, [
      "redirects",
      "seo",
      "security",
      "layout",
      "states",
      "a11y",
      "links",
      "perf",
      "visual",
    ]);
  });

  it("lists the rule catalog", async () => {
    const out = capture();
    assert.equal(await main(["rules"], out), 0);
    assert.match(out.lines.join("\n"), /layout\/overflow +error/);
    assert.match(out.lines.join("\n"), /a11y\/axe\/<rule-id>/);
  });
});

describe("browser helpers", () => {
  it("removes only upgrade-insecure-requests from a CSP", () => {
    assert.equal(
      removeCspDirective("default-src 'self'; upgrade-insecure-requests; img-src *", "upgrade-insecure-requests"),
      "default-src 'self'; img-src *",
    );
  });

  it("turns routes into folder names", () => {
    assert.equal(routeSlug("/"), "home");
    // 1.0 returned "admin_users_42", which /admin/users/42?tab=2 shared (D27); lossy routes now carry a hash.
    assert.match(routeSlug("/admin/users/42?tab=1"), /^admin_users_42-[0-9a-f]{8}$/);
  });
});

describe("examples", () => {
  it("ships an example config that passes validation", () => {
    const example = JSON.parse(readFileSync(new URL("../../examples/qa-sweep.config.json", import.meta.url), "utf8"));
    assert.doesNotThrow(() => mergeConfig(example));
  });
});

describe("setup errors", () => {
  it("stops before sweeping when the server is not answering", async () => {
    const out = capture();
    assert.equal(await main(["layout", "http://127.0.0.1:9", "--routes", "/"], out), 2);
    assert.match(out.lines.join(), /Nothing is answering at http:\/\/127\.0\.0\.1:9/);
  });

  it("stops before sweeping when --out or discover --write cannot be written (exit 2, not a qa-sweep bug)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "qa-sweep-out-"));
    const file = join(dir, "a-file");
    writeFileSync(file, "");
    const layout = capture();
    assert.equal(await main(["layout", "http://127.0.0.1:9", "--routes", "/", "--out", join(file, "out")], layout), 2);
    const text = layout.lines.join("\n");
    assert.match(text, /Cannot write the report to .*a-file\/out/);
    assert.doesNotMatch(text, /Nothing is answering|qa-sweep bug/, "checked before anything else runs");
    const discover = capture();
    const target = join(file, "routes.json");
    assert.equal(await main(["discover", "http://127.0.0.1:9", "--write", target], discover), 2);
    assert.match(discover.lines.join("\n"), /Cannot write .*a-file\/routes\.json.*Choose another --write\./);
  });

  it("prints a missing browser as a one-line fix with exit code 2, not a stack trace", async () => {
    const server = await startFixtureServer();
    const emptyBrowsers = mkdtempSync(join(tmpdir(), "qa-sweep-no-browsers-"));
    const bin = fileURLToPath(new URL("../../bin/qa-sweep.js", import.meta.url));
    const run = await spawnAsync(process.execPath, [bin, "layout", server.baseUrl, "--routes", "/"], {
      cwd: emptyBrowsers,
      env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: emptyBrowsers },
    }).finally(() => server.close());
    assert.equal(run.status, 2, run.stderr);
    assert.match(run.stdout, /is not installed\. Run: npx qa-sweep browsers/);
    assert.doesNotMatch(run.stderr, /\bat \w+ \(/, "no stack trace");
  });
});
