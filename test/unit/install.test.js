import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { resolveTargets, runInstall, runUninstall } from "../../src/commands/install.js";

const fakeHome = (...agentDirs) => {
  const home = mkdtempSync(join(tmpdir(), "qa-sweep-home-"));
  for (const dir of agentDirs) mkdirSync(join(home, dir), { recursive: true });
  return home;
};
const silent = () => {};

describe("resolveTargets", () => {
  it("installs once into ~/.agents/skills for agents that read it, plus agents that do not", () => {
    const home = fakeHome(".claude", ".codex", ".cursor", ".gemini/config");
    assert.deepEqual(
      resolveTargets({ home }).map((t) => t.agent),
      ["agents", "claude", "antigravity"],
      "Codex and Cursor read ~/.agents/skills; their own folders would show the skill twice",
    );
  });

  it("skips ~/.agents/skills when no agent that reads it is installed", () => {
    assert.deepEqual(
      resolveTargets({ home: fakeHome(".claude") }).map((t) => t.agent),
      ["claude"],
    );
  });

  it("adds every detected agent's own folder with allAgents", () => {
    const home = fakeHome(".claude", ".codex", ".gemini/antigravity");
    assert.deepEqual(
      resolveTargets({ home, allAgents: true }).map((t) => t.agent),
      ["agents", "claude", "codex", "gemini", "antigravity-legacy"],
    );
  });

  it("honours an explicit agent list even when folders are missing", () => {
    const home = fakeHome();
    assert.deepEqual(
      resolveTargets({ home, agents: ["antigravity", "codex"] }).map((t) => t.dir),
      [join(home, ".gemini/config/skills"), join(home, ".codex/skills")],
    );
  });

  it("rejects unknown agents", () => {
    assert.throws(() => resolveTargets({ home: fakeHome(), agents: ["vim"] }), /Unknown agent/);
  });

  it("adds a second Claude profile from CLAUDE_CONFIG_DIR and dedupes shared symlinked folders", () => {
    const home = fakeHome(".claude/skills");
    symlinkSync(join(home, ".claude/skills"), join(home, "linked-skills"));
    const separate = join(home, ".claude-work");
    mkdirSync(separate);
    const shared = resolveTargets({
      home,
      env: { CLAUDE_CONFIG_DIR: home },
      agents: ["claude"],
      extraDirs: [join(home, "linked-skills")],
    });
    assert.equal(shared.length, 2, "the symlinked folder is the same as ~/.claude/skills");
    const distinct = resolveTargets({ home, env: { CLAUDE_CONFIG_DIR: separate } });
    assert.deepEqual(
      distinct.map((t) => t.agent),
      ["claude", "claude (CLAUDE_CONFIG_DIR)"],
    );
  });

  it("targets the project folders with --project", () => {
    assert.deepEqual(
      resolveTargets({ home: fakeHome(".claude"), project: "/repo" }).map((t) => t.dir),
      ["/repo/.claude/skills", "/repo/.agents/skills"],
    );
  });
});

describe("runInstall / runUninstall", () => {
  it("copies the skill with its references and removes it again", () => {
    const home = fakeHome(".claude", ".codex");
    assert.equal(runInstall({ home, env: {}, log: silent }), 0);
    assert.ok(!existsSync(join(home, ".codex/skills/qa-sweep")), "Codex gets it through ~/.agents/skills");
    for (const folder of [".claude", ".agents"]) {
      const skill = join(home, folder, "skills/qa-sweep");
      assert.match(readFileSync(join(skill, "SKILL.md"), "utf8"), /^---\nname: qa-sweep/);
      assert.ok(existsSync(join(skill, "references")));
    }
    assert.equal(runUninstall({ home, env: {}, log: silent }), 0);
    assert.ok(!existsSync(join(home, ".claude/skills/qa-sweep")));
    assert.ok(!existsSync(join(home, ".agents/skills/qa-sweep")));
  });

  it("uninstall also removes copies an older version put in shared and legacy folders", () => {
    const home = fakeHome(".codex", ".gemini/antigravity");
    runInstall({ home, env: {}, agents: ["codex", "antigravity-legacy"], log: silent });
    assert.ok(existsSync(join(home, ".codex/skills/qa-sweep")));
    const out = [];
    runInstall({ home, env: {}, log: (line) => out.push(line) });
    assert.match(out.join("\n"), /Older copies[\s\S]*uninstall --agents codex,antigravity-legacy/);
    runUninstall({ home, env: {}, log: silent });
    assert.ok(!existsSync(join(home, ".codex/skills/qa-sweep")));
    assert.ok(!existsSync(join(home, ".gemini/antigravity/skills/qa-sweep")));
  });

  it("never overwrites a folder it did not install unless forced", () => {
    const home = fakeHome(".claude/skills/qa-sweep");
    writeFileSync(join(home, ".claude/skills/qa-sweep/SKILL.md"), "mine");
    assert.equal(runInstall({ home, env: {}, log: silent }), 2);
    assert.equal(readFileSync(join(home, ".claude/skills/qa-sweep/SKILL.md"), "utf8"), "mine");
    runUninstall({ home, env: {}, log: silent });
    assert.equal(readFileSync(join(home, ".claude/skills/qa-sweep/SKILL.md"), "utf8"), "mine");
    assert.equal(runInstall({ home, env: {}, force: true, log: silent }), 0);
  });

  it("writes nothing on --dry-run", () => {
    const home = fakeHome(".claude");
    runInstall({ home, env: {}, dryRun: true, log: silent });
    assert.ok(!existsSync(join(home, ".claude/skills")));
  });
});
