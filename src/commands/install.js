import { cpSync, existsSync, lstatSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { UsageError } from "../lib/usage-error.js";
import { readPackageVersion } from "../lib/version.js";

export const SKILL_NAME = "qa-sweep";
export const SKILL_SOURCE = resolve(dirname(fileURLToPath(import.meta.url)), "../../skills", SKILL_NAME);
const MARKER = ".installed-by-qa-sweep";

/**
 * Where each agent looks for global skills. `home` is the folder whose
 * existence means "this agent is installed here"; `skills` is where the skill
 * goes. Paths are relative to the user's home directory.
 *
 * `shared: true` marks agents that also read `~/.agents/skills` (the
 * cross-agent folder). Installing into both would show the skill twice, so by
 * default those agents get the skill through `~/.agents/skills` only; their
 * own folder is used when named in --agents or with --all-agents.
 * `legacy: true` marks folders older agent versions read; same rule.
 */
export const AGENT_TARGETS = [
  {
    agent: "agents",
    home: ".agents",
    skills: ".agents/skills",
    readers: "Codex, Gemini CLI, Cursor, Copilot, OpenCode, Cline, Warp, …",
  },
  { agent: "claude", home: ".claude", skills: ".claude/skills" },
  { agent: "antigravity", home: ".gemini/config", skills: ".gemini/config/skills" },
  { agent: "windsurf", home: ".codeium/windsurf", skills: ".codeium/windsurf/skills" },
  { agent: "goose", home: ".config/goose", skills: ".config/goose/skills" },
  { agent: "kiro", home: ".kiro", skills: ".kiro/skills" },
  { agent: "amp", home: ".config/amp", skills: ".config/agents/skills" },
  { agent: "codex", home: ".codex", skills: ".codex/skills", shared: true },
  { agent: "gemini", home: ".gemini", skills: ".gemini/skills", shared: true },
  { agent: "cursor", home: ".cursor", skills: ".cursor/skills", shared: true },
  { agent: "copilot", home: ".copilot", skills: ".copilot/skills", shared: true },
  { agent: "opencode", home: ".config/opencode", skills: ".config/opencode/skills", shared: true },
  { agent: "antigravity-legacy", home: ".gemini/antigravity", skills: ".gemini/antigravity/skills", legacy: true },
  { agent: "antigravity-cli", home: ".gemini/antigravity-cli", skills: ".gemini/antigravity-cli/skills", legacy: true },
];

/**
 * Resolves the skill directories to write. Pure apart from the injected
 * `exists`/`realpath`, so it can be unit-tested against a fake home.
 *
 * Default (no --agents): `~/.agents/skills` when any agent that reads it is
 * present, plus every detected agent that does not read it. `allAgents`
 * adds every detected agent's own folder (and is what uninstall uses, so
 * copies from older versions are cleaned up too).
 *
 * `extraDirs` (--dir) alone targets ONLY those folders; detected agents and
 * $CLAUDE_CONFIG_DIR join them only when --agents or --all-agents is given.
 *
 * @param {{ home: string, env?: Record<string, string | undefined>, agents?: string[], allAgents?: boolean, extraDirs?: string[], project?: string | null, exists?: (p: string) => boolean, realpath?: (p: string) => string }} input
 * @returns {Array<{ agent: string, dir: string }>}
 */
export function resolveTargets({
  home,
  env = {},
  agents = [],
  allAgents = false,
  extraDirs = [],
  project = null,
  exists = existsSync,
  realpath = safeRealpath,
}) {
  const unknown = agents.filter((a) => !AGENT_TARGETS.some((t) => t.agent === a));
  if (unknown.length)
    throw new UsageError(
      `Unknown agent(s): ${unknown.join(", ")}. Known: ${AGENT_TARGETS.map((t) => t.agent).join(", ")}`,
    );

  const onlyExtraDirs = extraDirs.length > 0 && agents.length === 0 && !allAgents;
  const candidates = [];
  if (project) {
    candidates.push({ agent: "claude (project)", dir: join(project, ".claude/skills") });
    candidates.push({ agent: "agents (project)", dir: join(project, ".agents/skills") });
  } else if (!onlyExtraDirs) {
    candidates.push(...homeTargets({ home, env, agents, allAgents, exists }));
  }
  for (const dir of extraDirs) candidates.push({ agent: "custom", dir: resolve(dir) });

  // Two agents often share one folder through a symlink: write it once.
  const seen = new Set();
  return candidates.filter(({ dir }) => {
    const key = realpath(dir);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The agent folders under the user's home (and $CLAUDE_CONFIG_DIR) that the selection asks for. */
function homeTargets({ home, env, agents, allAgents, exists }) {
  const detected = (target) => exists(join(home, target.home));
  const sharedReaderPresent = AGENT_TARGETS.some((t) => (t.agent === "agents" || t.shared) && detected(t));
  const targets = [];
  for (const target of AGENT_TARGETS) {
    let requested;
    if (agents.length) requested = agents.includes(target.agent);
    else if (allAgents) requested = detected(target) || (target.agent === "agents" && sharedReaderPresent);
    else if (target.agent === "agents") requested = sharedReaderPresent;
    else requested = !target.shared && !target.legacy && detected(target);
    if (requested) targets.push({ agent: target.agent, dir: join(home, target.skills) });
  }
  // Extra Claude Code profiles (e.g. a second account) point CLAUDE_CONFIG_DIR elsewhere.
  if (env.CLAUDE_CONFIG_DIR && (agents.length === 0 || agents.includes("claude")))
    targets.push({ agent: "claude (CLAUDE_CONFIG_DIR)", dir: resolve(env.CLAUDE_CONFIG_DIR, "skills") });
  return targets;
}

/**
 * @param {{ agents?: string[], allAgents?: boolean, dirs?: string[], project?: boolean, force?: boolean, dryRun?: boolean, log?: (line: string) => void, home?: string, env?: Record<string, string | undefined>, cwd?: string }} options
 */
export function runInstall({
  agents = [],
  allAgents = false,
  dirs = [],
  project = false,
  force = false,
  dryRun = false,
  log = console.log,
  home = homedir(),
  env = process.env,
  cwd = process.cwd(),
} = {}) {
  const targets = resolveTargets({ home, env, agents, allAgents, extraDirs: dirs, project: project ? cwd : null });
  if (targets.length === 0) {
    log("No agent folders detected. Use --agents claude,codex,... or --dir <path> to choose where to install.");
    return 2;
  }
  const version = readPackageVersion();
  let failures = 0;
  for (const { agent, dir } of targets) {
    const destination = join(dir, SKILL_NAME);
    if (existsSync(destination) && !isOurs(destination) && !force) {
      log(`✗ ${agent}: ${destination} exists and was not installed by qa-sweep (use --force to replace it)`);
      failures++;
      continue;
    }
    if (dryRun) {
      log(`• ${agent}: would install to ${destination}`);
      continue;
    }
    rmSync(destination, { recursive: true, force: true });
    cpSync(SKILL_SOURCE, destination, { recursive: true });
    writeFileSync(join(destination, MARKER), `${version}\n`);
    log(`✓ ${agent}: ${destination}`);
  }
  if (!dryRun && failures === 0) {
    log(`\nInstalled skill "${SKILL_NAME}" v${version}. Ask your agent: "run a full QA pass on this project".`);
    const duplicates = agents.length || allAgents || project ? [] : leftoverCopies(home, targets);
    if (duplicates.length)
      log(
        `! Older copies that make the skill appear twice in some agents:\n${duplicates.map((d) => `    ${d}`).join("\n")}\n  Remove them with: npx qa-sweep uninstall --agents ${duplicates
          .map((d) => AGENT_TARGETS.find((t) => d.startsWith(join(home, t.skills)))?.agent)
          .filter(Boolean)
          .join(",")}`,
      );
  }
  return failures === 0 ? 0 : 2;
}

/**
 * Removes every copy qa-sweep installed (only folders with its marker), from
 * every known agent folder unless --agents or --dir narrows it.
 *
 * @param {{ agents?: string[], dirs?: string[], project?: boolean, log?: (line: string) => void, home?: string, env?: Record<string, string | undefined>, cwd?: string }} options
 */
export function runUninstall({
  agents = [],
  dirs = [],
  project = false,
  log = console.log,
  home = homedir(),
  env = process.env,
  cwd = process.cwd(),
} = {}) {
  const targets = resolveTargets({
    home,
    env,
    agents,
    allAgents: dirs.length === 0,
    extraDirs: dirs,
    project: project ? cwd : null,
  });
  let removed = 0;
  for (const { agent, dir } of targets) {
    const destination = join(dir, SKILL_NAME);
    if (!existsSync(destination)) continue;
    if (!isOurs(destination)) {
      log(`• ${agent}: ${destination} was not installed by qa-sweep — left untouched`);
      continue;
    }
    rmSync(destination, { recursive: true, force: true });
    removed++;
    log(`✓ ${agent}: removed ${destination}`);
  }
  if (removed === 0) log("Nothing to remove.");
  return 0;
}

/** qa-sweep copies in shared/legacy agent folders that this install did not write. */
function leftoverCopies(home, targets) {
  const written = new Set(targets.map((t) => safeRealpath(join(t.dir, SKILL_NAME))));
  return AGENT_TARGETS.filter((t) => t.shared || t.legacy)
    .map((t) => join(home, t.skills, SKILL_NAME))
    .filter((path) => existsSync(path) && isOurs(path) && !written.has(safeRealpath(path)));
}

function isOurs(destination) {
  try {
    return !lstatSync(destination).isSymbolicLink() && existsSync(join(destination, MARKER));
  } catch {
    return false;
  }
}

function safeRealpath(path) {
  try {
    return realpathSync(path);
  } catch {
    // Not created yet: resolve the closest existing parent so symlinked parents still dedupe.
    const parent = dirname(path);
    return parent === path ? path : join(safeRealpath(parent), path.slice(parent.length + 1));
  }
}

export { readPackageVersion };
