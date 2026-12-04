/**
 * Agent-plugin packaging: the marketplaces of Claude Code, Codex and Cursor all point at
 * plugins/qa-sweep, every manifest carries the package version, and the plugin folder keeps
 * the rules of the plugin directories (Claude's checklist is the strictest): no top-level
 * bin/ (claude.ai and Cowork refuse it), no symlinks, small text files, a README and a license.
 */
import assert from "node:assert/strict";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(join(root, path), "utf8");
const json = (path) => JSON.parse(read(path));
const { version } = json("package.json");
const PLUGIN = "plugins/qa-sweep";

const marketplaces = {
  claude: { file: ".claude-plugin/marketplace.json", manifest: ".claude-plugin/plugin.json" },
  codex: { file: ".agents/plugins/marketplace.json", manifest: ".codex-plugin/plugin.json" },
  cursor: { file: ".cursor-plugin/marketplace.json", manifest: ".cursor-plugin/plugin.json" },
};

/** The plugin folder a marketplace entry resolves to, relative to the repository root. */
function entrySource(entry) {
  const source = typeof entry.source === "string" ? entry.source : entry.source.path;
  return source.replace(/^\.\//, "").replace(/\/$/, "");
}

function pluginFiles() {
  return readdirSync(join(root, PLUGIN), { recursive: true, withFileTypes: true }).map((entry) => ({
    path: join(entry.parentPath, entry.name).slice(join(root, PLUGIN).length + 1),
    entry,
  }));
}

describe("plugin marketplaces", () => {
  for (const [agent, { file, manifest }] of Object.entries(marketplaces)) {
    it(`${agent}: ${file} lists qa-sweep from ${PLUGIN}, which has ${manifest}`, () => {
      const market = json(file);
      assert.equal(market.name, "qa-sweep");
      const entries = market.plugins.filter((plugin) => plugin.name === "qa-sweep");
      assert.equal(entries.length, 1);
      assert.equal(entrySource(entries[0]), PLUGIN);
      assert.ok(existsSync(join(root, PLUGIN, manifest)), `${PLUGIN}/${manifest} is missing`);
    });
  }

  it("codex entries carry the policy and category Codex expects", () => {
    const [entry] = json(marketplaces.codex.file).plugins;
    assert.equal(entry.source.source, "local");
    assert.ok(["AVAILABLE", "INSTALLED_BY_DEFAULT", "NOT_AVAILABLE"].includes(entry.policy.installation));
    assert.ok(["ON_INSTALL", "ON_USE"].includes(entry.policy.authentication));
    assert.equal(typeof entry.category, "string");
  });

  it("the Claude marketplace entry carries the package version", () => {
    assert.equal(json(marketplaces.claude.file).plugins[0].version, version);
  });
});

describe("plugin manifests", () => {
  for (const { manifest } of Object.values(marketplaces)) {
    it(`${manifest}: name qa-sweep, version ${version}, license and author`, () => {
      const plugin = json(join(PLUGIN, manifest));
      assert.equal(plugin.name, "qa-sweep");
      assert.equal(plugin.version, version);
      assert.equal(plugin.license, "MIT");
      assert.ok(plugin.author?.name);
      assert.ok(plugin.description.length > 40);
    });
  }

  it("every image a manifest names exists inside the plugin", () => {
    const claude = json(`${PLUGIN}/.claude-plugin/plugin.json`);
    const codex = json(`${PLUGIN}/.codex-plugin/plugin.json`);
    const cursor = json(`${PLUGIN}/.cursor-plugin/plugin.json`);
    for (const image of [claude.icon, codex.interface.logo, codex.interface.composerIcon, cursor.logo]) {
      assert.ok(!image.includes(".."), image);
      assert.ok(existsSync(join(root, PLUGIN, image)), `${image} is missing`);
    }
  });

  it("the Claude directory URLs are https", () => {
    const claude = json(`${PLUGIN}/.claude-plugin/plugin.json`);
    for (const key of ["documentationUrl", "supportUrl", "privacyPolicyUrl", "termsOfServiceUrl", "homepage"])
      assert.match(claude[key], /^https:\/\//, key);
  });

  it("the Codex interface keeps the directory's length and colour limits", () => {
    const ui = json(`${PLUGIN}/.codex-plugin/plugin.json`).interface;
    assert.ok(ui.displayName.length <= 30);
    assert.ok(ui.shortDescription.length <= 30);
    assert.ok(ui.longDescription.length <= 4000);
    assert.ok(ui.developerName.length <= 80);
    assert.ok(ui.defaultPrompt.length <= 3 && ui.defaultPrompt.every((prompt) => prompt.length <= 128));
    assert.match(ui.brandColor, /^#[0-9A-F]{6}$/i);
    assert.match(ui.brandColorDark, /^#[0-9A-F]{6}$/i);
    for (const key of ["websiteURL", "supportURL", "privacyPolicyURL", "termsOfServiceURL"])
      assert.match(ui[key], /^https:\/\//, key);
  });

  it("the Gemini extension and the skill carry the package version", () => {
    const extension = json("gemini-extension.json");
    assert.equal(extension.name, "qa-sweep");
    assert.equal(extension.version, version);
    assert.match(
      read("skills/qa-sweep/SKILL.md"),
      new RegExp(`^\\s+version: "${version.replaceAll(".", "\\.")}"$`, "m"),
    );
  });
});

describe(`${PLUGIN} keeps the plugin directory rules`, () => {
  const files = pluginFiles();

  it("has no top-level bin/ (claude.ai and Cowork would refuse the plugin)", () => {
    assert.ok(!existsSync(join(root, PLUGIN, "bin")));
  });

  it("holds only regular files and folders, with portable names", () => {
    for (const { path, entry } of files) {
      assert.ok(!lstatSync(join(root, PLUGIN, path)).isSymbolicLink(), `${path} is a symlink`);
      assert.ok(entry.isFile() || entry.isDirectory(), path);
      assert.match(entry.name, /^[A-Za-z0-9._-]+$/, path);
      assert.ok(![".DS_Store", "Thumbs.db", "desktop.ini"].includes(entry.name), path);
    }
  });

  it("stays under 512 files, with text files under 256 KiB and images under 5 MiB", () => {
    const regular = files.filter(({ entry }) => entry.isFile());
    assert.ok(regular.length <= 512, `${regular.length} files`);
    for (const { path } of regular) {
      const { size } = lstatSync(join(root, PLUGIN, path));
      const limit = /\.(png|jpe?g|gif|webp)$/i.test(path) ? 5 * 1024 * 1024 : 256 * 1024;
      assert.ok(size < limit, `${path} is ${size} bytes`);
    }
  });

  it("has a LICENSE and a README of at least 40 words outside code blocks", () => {
    assert.ok(existsSync(join(root, PLUGIN, "LICENSE")));
    const prose = read(`${PLUGIN}/README.md`).replace(/```[\s\S]*?```/g, "");
    assert.ok(prose.split(/\s+/).filter(Boolean).length >= 40);
  });

  it("bundles the skill and nothing that runs on its own (no hooks, MCP servers or launchers)", () => {
    assert.ok(existsSync(join(root, PLUGIN, "skills/qa-sweep/SKILL.md")));
    for (const runnable of ["hooks", ".mcp.json", "mcp.json", "package.json", ".npmrc"])
      assert.ok(!existsSync(join(root, PLUGIN, runnable)), runnable);
  });
});
