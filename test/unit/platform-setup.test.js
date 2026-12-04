/**
 * Setup commands and the exit-code contract (D56, D61, D63, D67):
 * 0 clean · 1 findings · 2 usage, config or setup problem · 3 internal error.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { handleCliError, main } from "../../src/cli.js";
import { nodeVersionProblem } from "../../src/commands/doctor.js";
import { STARTER_CONFIG } from "../../src/commands/init.js";
import { resolveTargets, runInstall, runUninstall } from "../../src/commands/install.js";
import { SetupError } from "../../src/lib/browser.js";
import { CONFIG_FILES, ConfigError, mergeConfig } from "../../src/lib/config.js";
import { UsageError } from "../../src/lib/usage-error.js";

const capture = () => {
  const lines = [];
  return { lines, log: (line) => lines.push(line) };
};
const tmp = (prefix = "qa-sweep-platform-") => mkdtempSync(join(tmpdir(), prefix));
const fakeHome = (...agentDirs) => {
  const home = tmp("qa-sweep-home-");
  for (const dir of agentDirs) mkdirSync(join(home, dir), { recursive: true });
  return home;
};

describe("init (D63)", () => {
  for (const name of CONFIG_FILES)
    it(`refuses with exit 2 when ${name} already exists`, async () => {
      const cwd = tmp();
      writeFileSync(join(cwd, name), name.endsWith(".json") ? "{}" : "export default {};\n");
      const out = capture();
      assert.equal(await main(["init"], { ...out, cwd }), 2);
      assert.match(out.lines.join("\n"), new RegExp(`${name.replace(/\./g, "\\.")} already exists`));
      if (name !== "qa-sweep.config.json")
        assert.ok(!existsSync(join(cwd, "qa-sweep.config.json")), "never shadows an existing config");
      else assert.equal(readFileSync(join(cwd, name), "utf8"), "{}", "never overwrites it");
    });

  it("writes the JSON config next to an existing one only with --force", async () => {
    const cwd = tmp();
    writeFileSync(join(cwd, "qa-sweep.config.mjs"), "export default {};\n");
    assert.equal(await main(["init", "--force"], { ...capture(), cwd }), 0);
    assert.ok(existsSync(join(cwd, "qa-sweep.config.json")));
  });

  it("ships a starter config with no app-specific expectations (states, redirects)", () => {
    assert.equal(STARTER_CONFIG.states, undefined);
    assert.equal(STARTER_CONFIG.redirects, undefined);
    assert.deepEqual(STARTER_CONFIG.routes, ["/"]);
    assert.doesNotThrow(() => mergeConfig(STARTER_CONFIG));
  });

  it("prints the states and redirects examples as next steps instead", async () => {
    const cwd = tmp();
    const out = capture();
    assert.equal(await main(["init"], { ...out, cwd }), 0);
    const text = out.lines.join("\n");
    assert.match(text, /"states"/);
    assert.match(text, /"redirects"/);
  });
});

describe("install / uninstall targets (D61)", () => {
  it("--dir alone targets only that folder: no detected agent, no CLAUDE_CONFIG_DIR", () => {
    const home = fakeHome(".claude", ".codex");
    const custom = join(home, "custom");
    assert.deepEqual(resolveTargets({ home, env: { CLAUDE_CONFIG_DIR: join(home, "work") }, extraDirs: [custom] }), [
      { agent: "custom", dir: custom },
    ]);
  });

  it("--dir with --agents or --all-agents adds the folder to the agents", () => {
    const home = fakeHome(".claude");
    const custom = join(home, "custom");
    assert.deepEqual(
      resolveTargets({ home, agents: ["claude"], extraDirs: [custom] }).map((t) => t.agent),
      ["claude", "custom"],
    );
    assert.deepEqual(
      resolveTargets({ home, env: {}, allAgents: true, extraDirs: [custom] }).map((t) => t.agent),
      ["claude", "custom"],
    );
  });

  it("resolves a relative CLAUDE_CONFIG_DIR to an absolute path", () => {
    const home = fakeHome(".claude");
    const targets = resolveTargets({ home, env: { CLAUDE_CONFIG_DIR: "rel-claude" } });
    assert.equal(targets.at(-1).dir, resolve("rel-claude", "skills"));
  });

  it("uninstall --dir removes only that folder's copy", () => {
    const home = fakeHome(".claude");
    const custom = join(home, "custom");
    assert.equal(runInstall({ home, env: {}, log: () => {} }), 0);
    assert.equal(runInstall({ home, env: {}, dirs: [custom], log: () => {} }), 0);
    assert.equal(runUninstall({ home, env: {}, dirs: [custom], log: () => {} }), 0);
    assert.ok(!existsSync(join(custom, "qa-sweep")));
    assert.ok(existsSync(join(home, ".claude/skills/qa-sweep")), "the Claude copy stays");
  });

  it("unknown agents are a usage error", () => {
    assert.throws(() => resolveTargets({ home: fakeHome(), agents: ["vim"] }), UsageError);
  });

  it("exits 2 with no targets and on unknown agents, without a stack trace", async () => {
    const home = fakeHome();
    assert.equal(runInstall({ home, env: {}, log: () => {} }), 2);
    const out = capture();
    assert.equal(await main(["install", "--agents", "claud", "--dry-run"], out), 2);
    assert.match(out.lines.join("\n"), /Unknown agent\(s\): claud/);
    assert.doesNotMatch(out.lines.join("\n"), /at resolveTargets/);
  });
});

describe("doctor Node version (D67)", () => {
  it("accepts the engines minimum and newer, rejects older", () => {
    assert.equal(nodeVersionProblem("v22.12.0", ">=22.12"), null);
    assert.equal(nodeVersionProblem("v24.1.0", ">=22.12"), null);
    assert.match(nodeVersionProblem("v22.11.9", ">=22.12"), /needs Node >=22\.12/);
    assert.match(nodeVersionProblem("v20.19.0", ">=22.12"), /v20\.19\.0/);
  });
});

describe("top-level error handling (D56)", () => {
  for (const ErrorClass of [ConfigError, SetupError, UsageError])
    it(`${ErrorClass.name}: message only, exit 2`, () => {
      const out = capture();
      assert.equal(handleCliError(new ErrorClass("fix this"), { log: out.log, env: {} }), 2);
      assert.deepEqual(out.lines, ["fix this"]);
    });

  it("an unexpected error prints one line and a bug hint (stack only with QA_SWEEP_DEBUG=1), exit 3", () => {
    const quiet = capture();
    assert.equal(handleCliError(new TypeError("x is undefined"), { log: quiet.log, env: {} }), 3);
    const text = quiet.lines.join("\n");
    assert.match(text, /TypeError: x is undefined/);
    assert.match(text, /report a bug/i);
    assert.doesNotMatch(text, /\n\s+at /);
    const debug = capture();
    handleCliError(new TypeError("x is undefined"), { log: debug.log, env: { QA_SWEEP_DEBUG: "1" } });
    assert.match(debug.lines.join("\n"), /\n\s+at /);
  });

  it("an unknown browser name is a usage error before anything downloads", async () => {
    const out = capture();
    assert.equal(await main(["browsers", "firefox"], out), 2);
    assert.match(out.lines.join("\n"), /Unknown browser\(s\): firefox/);
  });

  it("help documents exit code 3", async () => {
    const out = capture();
    await main(["--help"], out);
    assert.match(out.lines.join("\n"), /3 internal error/);
  });

  it("help documents the interrupt exit codes 130 and 143", async () => {
    const out = capture();
    await main(["--help"], out);
    assert.match(out.lines.join("\n"), /130 interrupted \(SIGINT\) · 143 terminated \(SIGTERM\)/);
  });

  it("an invalid --route for login is a usage error before any browser opens", async () => {
    const cwd = tmp();
    const out = capture();
    assert.equal(await main(["login", "http://127.0.0.1:9", "--route", "login"], { ...out, cwd }), 2);
    assert.match(out.lines.join("\n"), /--route must start with \//);
  });
});
