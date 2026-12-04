/** Login argument matrix and the session-expired hint (D52, G20). No browser is launched here. */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { loginOptions } from "../../src/cli.js";
import { runLogin } from "../../src/commands/login.js";
import { SetupError } from "../../src/lib/browser.js";
import { ConfigError, mergeConfig } from "../../src/lib/config.js";
import { createRun, finalizeRun, recordSection } from "../../src/lib/report.js";
import { finding } from "../../src/lib/rules.js";
import { UsageError } from "../../src/lib/usage-error.js";

const LOGIN = {
  route: "/login",
  steps: [{ click: { css: "form#login button" } }],
  success: { notPath: "/login" },
};

describe("runLogin without a terminal", () => {
  const config = mergeConfig({ baseUrl: "http://127.0.0.1:9" });

  it("refuses at once, naming every unattended option", async () => {
    await assert.rejects(runLogin(config, { interactive: false, log: () => {} }), (error) => {
      assert.ok(error instanceof SetupError);
      for (const option of ["--scripted", "--until-url", "--until-cookie", "auth.headers"])
        assert.ok(error.message.includes(option), option);
      return true;
    });
  });

  it("--scripted without auth.login is a ConfigError", async () => {
    await assert.rejects(runLogin(config, { scripted: true, interactive: false }), ConfigError);
  });
});

describe("loginOptions", () => {
  it("validates --route, --timeout and --until-url", () => {
    assert.throws(() => loginOptions({ route: "login" }), UsageError);
    assert.throws(() => loginOptions({ timeout: "soon" }), UsageError);
    assert.throws(() => loginOptions({ timeout: "-5" }), UsageError);
    assert.throws(() => loginOptions({ "until-url": "(" }), UsageError);
    assert.deepEqual(loginOptions({ route: "/login", timeout: "1000", "until-url": "/home$", scripted: true }), {
      out: undefined,
      route: "/login",
      untilUrl: "/home$",
      untilCookie: undefined,
      timeoutMs: 1000,
      scripted: true,
    });
  });
});

describe("run-level guard hint", () => {
  const bouncedRow = (route) => ({
    heading: route,
    route,
    findings: [finding("run/not-audited", "NOT audited: redirected to /login", { target: "redirect" })],
  });

  const finalize = (auth) => {
    const config = { ...mergeConfig({ auth, reporters: [] }), outDir: mkdtempSync(join(tmpdir(), "qa-sweep-hint-")) };
    const run = createRun(config);
    recordSection(
      run,
      { command: "layout", name: "l", title: "L", rows: [bouncedRow("/a"), bouncedRow("/b")] },
      () => {},
    );
    const lines = [];
    const code = finalizeRun(run, { log: (line) => lines.push(line), env: {} });
    return { code, text: lines.join("\n") };
  };

  it("suggests login --scripted when screens bounced to auth.login.route", () => {
    const { code, text } = finalize({ login: LOGIN });
    assert.equal(code, 2);
    assert.match(text, /session missing or expired\? Run: qa-sweep login --scripted/);
  });

  it("does not suggest it without auth.login", () => {
    const { code, text } = finalize({});
    assert.equal(code, 2);
    assert.doesNotMatch(text, /login --scripted/);
  });
});
