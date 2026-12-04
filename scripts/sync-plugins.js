#!/usr/bin/env node
// Keeps the agent-plugin packaging in step with package.json and skills/qa-sweep.
// plugins/qa-sweep/skills/qa-sweep is a copy of skills/qa-sweep (plugin directories may not
// hold symlinks or reach outside their folder), plugins/qa-sweep/LICENSE is a copy of LICENSE,
// and every manifest and the skill's metadata carry the package version.
// `--check` writes nothing and exits 1 when a file is stale; `npm run docs` fixes it.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const check = process.argv.includes("--check");
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

const SKILL_SOURCE = "skills/qa-sweep";
const SKILL_COPY = "plugins/qa-sweep/skills/qa-sweep";
const VERSIONED_MANIFESTS = [
  ".claude-plugin/marketplace.json",
  "plugins/qa-sweep/.claude-plugin/plugin.json",
  "plugins/qa-sweep/.codex-plugin/plugin.json",
  "plugins/qa-sweep/.cursor-plugin/plugin.json",
  "gemini-extension.json",
];

const read = (path) => readFileSync(join(root, path), "utf8");

function filesUnder(dir) {
  if (!existsSync(join(root, dir))) return [];
  return readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)));
}

/** Sets every `"version": "…"` in a JSON manifest, keeping its formatting. */
const withJsonVersion = (text) => text.replace(/("version":\s*")[^"]*(")/g, `$1${version}$2`);
/** Sets the skill's `metadata.version` frontmatter line. */
const withSkillVersion = (text) => text.replace(/^(\s+version:\s*")[^"]*(")/m, `$1${version}$2`);

/** Every generated or versioned file, as path → expected content. */
function expectedFiles() {
  const expected = new Map();
  for (const path of VERSIONED_MANIFESTS) expected.set(path, withJsonVersion(read(path)));
  const skillFile = `${SKILL_SOURCE}/SKILL.md`;
  expected.set(skillFile, withSkillVersion(read(skillFile)));
  for (const path of filesUnder(SKILL_SOURCE)) {
    const copy = join(SKILL_COPY, relative(SKILL_SOURCE, path));
    expected.set(copy, expected.get(path) ?? read(path));
  }
  expected.set("plugins/qa-sweep/LICENSE", read("LICENSE"));
  return expected;
}

const expected = expectedFiles();
const stale = [...expected].filter(([path, text]) => !existsSync(join(root, path)) || read(path) !== text);
const extra = filesUnder(SKILL_COPY).filter((path) => !expected.has(path));

if (check) {
  for (const [path] of stale) console.error(`✗ ${path} is stale`);
  for (const path of extra) console.error(`✗ ${path} is not in ${SKILL_SOURCE}`);
  if (stale.length || extra.length) {
    console.error("Run `npm run docs` and commit the result.");
    process.exit(1);
  }
  console.log(`✓ plugins and manifests match ${SKILL_SOURCE} and version ${version}`);
} else {
  for (const path of extra) rmSync(join(root, path));
  for (const [path, text] of stale) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  console.log(`✓ plugins and manifests (${stale.length + extra.length} file(s) updated, version ${version})`);
}
