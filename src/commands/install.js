import { cpSync, existsSync, lstatSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const SKILL_NAME = "qa-sweep";
export const SKILL_SOURCE = resolve(dirname(fileURLToPath(import.meta.url)), "../../skills", SKILL_NAME);
const MARKER = ".installed-by-qa-sweep";

/**
 * Where each agent looks for global skills. `home` is the folder whose
 * existence means "this agent is installed here"; `skills` is where the skill
 * goes. Paths are relative to the user's home directory.
 */
export const AGENT_TARGETS = [
  { agent: "claude", home: ".claude", skills: ".claude/skills" },
  { agent: "codex", home: ".codex", skills: ".codex/skills" },
  { agent: "agents", home: ".agents", skills: ".agents/skills" },
  { agent: "gemini", home: ".gemini", skills: ".gemini/skills" },
  { agent: "antigravity", home: ".gemini/antigravity", skills: ".gemini/antigravity/skills" },
  { agent: "antigravity-cli", home: ".gemini/antigravity-cli", skills: ".gemini/antigravity-cli/skills" },
  { agent: "cursor", home: ".cursor", skills: ".cursor/skills" },
  { agent: "opencode", home: ".config/opencode", skills: ".config/opencode/skills" },
];

/**
 * Resolves the skill directories to write. Pure apart from the injected
 * `exists`/`realpath`, so it can be unit-tested against a fake home.
 *
 * @param {{ home: string, env?: Record<string, string | undefined>, agents?: string[], extraDirs?: string[], project?: string | null, exists?: (p: string) => boolean, realpath?: (p: string) => string }} input
 * @returns {Array<{ agent: string, dir: string }>}
 */
export function resolveTargets({
  home,
  env = {},
  agents = [],
  extraDirs = [],
  project = null,
  exists = existsSync,
  realpath = safeRealpath,
}) {
  const unknown = agents.filter((a) => !AGENT_TARGETS.some((t) => t.agent === a));
  if (unknown.length)
    throw new Error(`Unknown agent(s): ${unknown.join(", ")}. Known: ${AGENT_TARGETS.map((t) => t.agent).join(", ")}`);

  const candidates = [];
  if (project) {
    candidates.push({ agent: "claude (project)", dir: join(project, ".claude/skills") });
    candidates.push({ agent: "agents (project)", dir: join(project, ".agents/skills") });
  } else {
    for (const target of AGENT_TARGETS) {
      const requested = agents.length === 0 ? exists(join(home, target.home)) : agents.includes(target.agent);
      if (requested) candidates.push({ agent: target.agent, dir: join(home, target.skills) });
    }
    // Extra Claude Code profiles (e.g. a second account) point CLAUDE_CONFIG_DIR elsewhere.
    if (env.CLAUDE_CONFIG_DIR && (agents.length === 0 || agents.includes("claude")))
      candidates.push({ agent: "claude (CLAUDE_CONFIG_DIR)", dir: join(env.CLAUDE_CONFIG_DIR, "skills") });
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

/**
 * @param {{ agents?: string[], dirs?: string[], project?: boolean, force?: boolean, dryRun?: boolean, log?: (line: string) => void, home?: string, env?: Record<string, string | undefined>, cwd?: string }} options
 */
export function runInstall({
  agents = [],
  dirs = [],
  project = false,
  force = false,
  dryRun = false,
  log = console.log,
  home = homedir(),
  env = process.env,
  cwd = process.cwd(),
} = {}) {
  const targets = resolveTargets({ home, env, agents, extraDirs: dirs, project: project ? cwd : null });
  if (targets.length === 0) {
    log("No agent folders detected. Use --agents claude,codex,... or --dir <path> to choose where to install.");
    return 1;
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
  if (!dryRun && failures === 0)
    log(`\nInstalled skill "${SKILL_NAME}" v${version}. Ask your agent: "run a full QA pass on this project".`);
  return failures === 0 ? 0 : 1;
}

/** @param {{ agents?: string[], dirs?: string[], project?: boolean, log?: (line: string) => void, home?: string, env?: Record<string, string | undefined>, cwd?: string }} options */
export function runUninstall({
  agents = [],
  dirs = [],
  project = false,
  log = console.log,
  home = homedir(),
  env = process.env,
  cwd = process.cwd(),
} = {}) {
  const targets = resolveTargets({ home, env, agents, extraDirs: dirs, project: project ? cwd : null });
  for (const { agent, dir } of targets) {
    const destination = join(dir, SKILL_NAME);
    if (!existsSync(destination)) continue;
    if (!isOurs(destination)) {
      log(`• ${agent}: ${destination} was not installed by qa-sweep — left untouched`);
      continue;
    }
    rmSync(destination, { recursive: true, force: true });
    log(`✓ ${agent}: removed ${destination}`);
  }
  return 0;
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

export function readPackageVersion() {
  const pkg = JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../package.json"), "utf8"));
  return pkg.version;
}
