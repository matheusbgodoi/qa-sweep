/**
 * GitHub Action and release workflow guards (D53, D54, D68): no template
 * injection in shell scripts, an isolated install, a pinned version, unique
 * artifact names and SHA-pinned actions in the publish job.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const action = read("action.yml");
const release = read(".github/workflows/release.yml");
const pkg = JSON.parse(read("package.json"));

/** Every `run:` script (inline or block scalar) of a workflow/action file, with its step text. */
function runScripts(yaml) {
  const lines = yaml.split("\n");
  const scripts = [];
  for (let i = 0; i < lines.length; i++) {
    const match = /^(\s*)(?:- )?run: ?(.*)$/.exec(lines[i]);
    if (!match) continue;
    if (!/^[|>]/.test(match[2])) {
      scripts.push(match[2]);
      continue;
    }
    const indent = match[1].length;
    const body = [];
    while (i + 1 < lines.length && (lines[i + 1].trim() === "" || lines[i + 1].search(/\S/) > indent))
      body.push(lines[++i]);
    scripts.push(body.join("\n"));
  }
  return scripts;
}

/** The text of the step whose `name:` matches. */
function step(yaml, name) {
  const start = yaml.indexOf(`- name: ${name}`);
  assert.ok(start >= 0, `step "${name}" exists`);
  const next = yaml.indexOf("\n    - ", start + 1);
  return yaml.slice(start, next === -1 ? undefined : next);
}

describe("action.yml (D53, D54)", () => {
  it("has run scripts to check", () => {
    assert.ok(runScripts(action).length >= 4);
  });

  it("never expands a GitHub expression inside a run: script (inputs go through env:)", () => {
    for (const script of runScripts(action)) assert.doesNotMatch(script, /\$\{\{/, script);
  });

  it("installs qa-sweep in an isolated prefix, never in the user's project", () => {
    const install = step(action, "Install qa-sweep");
    assert.doesNotMatch(install, /working-directory/);
    const npmInstalls = runScripts(action).flatMap((script) => script.match(/npm (install|i|ci)\b[^\n]*/g) ?? []);
    assert.equal(npmInstalls.length, 1);
    assert.match(npmInstalls[0], /--prefix "\$RUNNER_TEMP\/qa-sweep"/);
    assert.match(npmInstalls[0], /--ignore-scripts/);
    assert.match(npmInstalls[0], /--no-save/);
    assert.doesNotMatch(action, /npx qa-sweep/, "runs the installed binary, not whatever npx resolves");
  });

  it("defaults to the exact version it was released with, never a range or latest", () => {
    const version = /\n {2}version:\n(?: {4}.*\n)*? {4}default: "([^"]+)"/.exec(action)?.[1];
    assert.equal(version, pkg.version);
  });

  it("keys the browser cache on the Playwright version qa-sweep installed", () => {
    assert.match(step(action, "Install qa-sweep"), /playwright-core\/package\.json/);
    assert.match(step(action, "Cache Playwright browsers"), /env\.QA_SWEEP_PLAYWRIGHT/);
  });

  it("validates the browsers input before using it unquoted", () => {
    assert.match(step(action, "Install browsers"), /=~ \^\(chromium\|webkit\)/);
  });

  it("names the artifact per job, matrix index and attempt, overridable", () => {
    const upload = step(action, "Upload report");
    assert.match(upload, /inputs\.artifact-name/);
    assert.match(upload, /github\.job/);
    assert.match(upload, /strategy\.job-index/);
    assert.match(upload, /github\.run_attempt/);
  });

  it("pins every action by commit SHA", () => {
    for (const [, ref] of action.matchAll(/^\s*(?:- )?uses: [\w-]+\/[\w-]+@(\S+)/gm))
      assert.match(ref, /^[0-9a-f]{40}$/);
  });
});

describe("release.yml (D68)", () => {
  it("pins npm and every action, and never installs @latest", () => {
    assert.doesNotMatch(release, /@latest/);
    assert.match(release, /npm install -g npm@\d+\.\d+\.\d+\n/);
    for (const [, ref] of release.matchAll(/^\s*(?:- )?uses: [\w-]+\/[\w-]+@(\S+)/gm))
      assert.match(ref, /^[0-9a-f]{40}$/);
  });

  it("runs the whole gauntlet (lint, docs:check, unit, integration) before publishing", () => {
    const gauntlet = release.indexOf("npm run test:all");
    assert.ok(gauntlet > 0);
    const publish = release.indexOf("npm publish --provenance --access public");
    assert.ok(publish > 0);
    assert.ok(gauntlet < publish);
    assert.match(pkg.scripts["test:all"], /docs:check/);
  });

  it("re-running a release whose version is already on npm skips the publish instead of failing", () => {
    const publish = runScripts(release).find((script) => script.includes("npm publish"));
    assert.match(publish, /npm view "qa-sweep@\$version" version/);
    assert.match(publish, /else\n\s+npm publish --provenance --access public\n/);
  });

  it("only the publish job holds id-token, and only the manual job may push tags", () => {
    assert.equal((release.match(/id-token: write/g) ?? []).length, 1);
    const publish = release.slice(release.indexOf("  publish:"), release.indexOf("  move-major-tag:"));
    assert.match(publish, /id-token: write/);
    assert.doesNotMatch(publish, /git push/);
    const move = release.slice(release.indexOf("  move-major-tag:"));
    assert.match(move, /github\.event_name == 'workflow_dispatch'/);
    for (const script of runScripts(release)) assert.doesNotMatch(script, /\$\{\{/, script);
  });
});
