import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import Ajv from "ajv";
import { DEPRECATED_RULES, isRunRule, RULES, severityRank } from "./rules.js";
import { isUnknownWorstToken, WORST_TOKENS } from "./worst-case-data.js";

const require = createRequire(import.meta.url);
const SCHEMA = require("../../schema/qa-sweep.schema.json");

/** Looked up in this order when no --config is given. */
export const CONFIG_FILES = ["qa-sweep.config.json", "qa-sweep.config.mjs", "qa-sweep.config.js"];
export const CONFIG_FILE = CONFIG_FILES[0];

const ajv = new Ajv({ allErrors: true, useDefaults: true, strict: false });
const validateAgainstSchema = ajv.compile(SCHEMA);

/**
 * Where a config came from on the command line, stored by `buildConfig` under a
 * symbol so Ajv and JSON.stringify ignore it: `{ routesFromCli, configuredRoutes,
 * checksFromCli, warnings }` (read by the coverage block and the CLI).
 */
export const CLI_SCOPE = Symbol.for("qa-sweep.cliScope");

/** Config keys holding regular expressions (compiled up front so a typo fails before the run). */
const REGEX_KEYS = [
  ["links.ignore", (c) => c.links.ignore],
  ["console.ignore", (c) => c.console.ignore],
  ["network.block", (c) => c.network.block],
  ["screen.blockedText", (c) => c.screen.blockedText.map((b) => b.pattern)],
  ["screen.retry.pattern", (c) => (c.screen.retry.pattern ? [c.screen.retry.pattern] : [])],
];

/** The fully defaulted config, derived from the schema so docs and code cannot drift. */
export const DEFAULT_CONFIG = Object.freeze(applyDefaults({}));

/** Identity helper for `qa-sweep.config.mjs`: gives editors the config type. */
export function defineConfig(config) {
  return config;
}

/** Imports a .mjs/.js config; a module that does not load is a config problem (exit 2), not a qa-sweep bug. */
async function importConfigModule(file) {
  try {
    return await import(pathToFileURL(file).href);
  } catch (error) {
    const missingQaSweep = error?.code === "ERR_MODULE_NOT_FOUND" && /'qa-sweep'/.test(String(error.message));
    const hint = missingQaSweep
      ? " Add qa-sweep as a devDependency of the project (the GitHub Action installs it in an isolated prefix), or use qa-sweep.config.json with its $schema."
      : "";
    throw new ConfigError(`${file} could not be loaded: ${String(error?.message ?? error).split("\n")[0]}.${hint}`);
  }
}

/**
 * Loads the config file (JSON, or an ES module exporting the object) and
 * returns it validated and defaulted, with non-fatal warnings (deprecated rule
 * ids, ignored run/* overrides).
 *
 * @param {{ cwd?: string, path?: string, env?: Record<string, string | undefined> }} [options]
 * @returns {Promise<{ config: Record<string, any>, source: string | null, warnings: string[] }>}
 */
export async function loadConfig({ cwd = process.cwd(), path, env = process.env } = {}) {
  const file = path ? resolve(cwd, path) : CONFIG_FILES.map((name) => resolve(cwd, name)).find((f) => existsSync(f));
  if (!file || !existsSync(file)) {
    if (path) throw new ConfigError(`Config file not found: ${resolve(cwd, path)}`);
    return { config: mergeConfig({}, { env }), source: null, warnings: [] };
  }
  let raw;
  if (/\.(mjs|js|cjs)$/.test(file)) {
    const module = await importConfigModule(file);
    raw = module.default ?? module.config;
  } else {
    try {
      raw = JSON.parse(readFileSync(file, "utf8"));
    } catch (error) {
      throw new ConfigError(`${file} is not valid JSON: ${error.message}`);
    }
  }
  const config = mergeConfig(raw, { env });
  return { config, source: file, warnings: validateRuleKeys(config) };
}

/**
 * Interpolates ${ENV} placeholders, applies defaults and validates.
 *
 * @param {unknown} raw
 * @param {{ env?: Record<string, string | undefined> }} [options]
 */
export function mergeConfig(raw, { env = process.env } = {}) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new ConfigError("Config must be an object.");
  return applyDefaults(interpolateEnv(cloneConfig(raw), env));
}

function cloneConfig(raw) {
  try {
    return structuredClone(raw);
  } catch {
    const at = uncloneablePath(raw, "") ?? "(root)";
    throw new ConfigError(`Invalid config:\n  - ${at}: must be plain data (no functions, symbols or class instances)`);
  }
}

function uncloneablePath(value, path) {
  if (typeof value === "function" || typeof value === "symbol") return path || "(root)";
  if (!value || typeof value !== "object") return null;
  for (const [key, item] of Object.entries(value)) {
    const found = uncloneablePath(item, path ? `${path}.${key}` : key);
    if (found) return found;
  }
  return null;
}

/** `layout.expand: true` is the object with every default, like the --expand flag. */
function expandShorthands(config) {
  if (config.layout?.expand === true) config.layout.expand = {};
}

/** Re-validates a config after CLI flags changed it. */
export function validateConfig(config) {
  applyDefaults(config);
}

function applyDefaults(config) {
  expandShorthands(config);
  if (!validateAgainstSchema(config)) throw new ConfigError(formatErrors(validateAgainstSchema.errors));
  const names = new Set();
  for (const state of config.states) {
    if (names.has(state.name)) throw new ConfigError(`Invalid config:\n  - states: name "${state.name}" is duplicated`);
    names.add(state.name);
  }
  assertBaseUrlHasNoCredentials(config.baseUrl);
  assertRegexesCompile(config);
  const sweep = config.layout.widthSweep;
  if (sweep && sweep.to < sweep.from)
    throw new ConfigError("Invalid config:\n  - layout.widthSweep: to must be >= from");
  assertWorstTokensKnown(config);
  validateRuleKeys(config);
  return config;
}

function assertWorstTokensKnown(config) {
  const scenarios = [
    ...config.states.map((s) => [`states "${s.name}"`, s.steps]),
    ["auth.login", config.auth.login?.steps ?? []],
  ];
  for (const [where, steps] of scenarios)
    for (const step of steps)
      if ("fill" in step && isUnknownWorstToken(step.value))
        throw new ConfigError(
          `Invalid config:\n  - ${where}: unknown fill token ${step.value}; use @worst:${Object.keys(WORST_TOKENS).join(", @worst:")}`,
        );
}

function assertBaseUrlHasNoCredentials(baseUrl) {
  let url;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new ConfigError("Invalid config:\n  - baseUrl: is not a valid URL");
  }
  if (url.username || url.password)
    throw new ConfigError("baseUrl must not contain credentials; use auth.httpCredentials");
}

function assertRegexesCompile(config) {
  for (const [key, read] of REGEX_KEYS)
    for (const pattern of read(config)) {
      try {
        new RegExp(pattern);
      } catch (error) {
        throw new ConfigError(
          `Invalid config:\n  - ${key}: ${JSON.stringify(pattern)} is not a valid regular expression (${error.message})`,
        );
      }
    }
}

/**
 * Checks every key of `rules` and every `waivers[].rule`: a catalog id, an
 * `a11y/axe/<id>`, a `<prefix>/*` wildcard whose prefix exists, or a deprecated
 * id. Unknown ids throw (with the closest id as a hint).
 *
 * @param {Record<string, any>} config
 * @returns {string[]} warnings: deprecated ids, and run/* overrides that would lower a run rule (ignored)
 */
export function validateRuleKeys(config) {
  const warnings = [];
  const ids = [
    ...Object.keys(config.rules ?? {}).map((id) => ["rules", id]),
    ...(config.waivers ?? []).map((w, i) => [`waivers.${i}.rule`, w.rule]),
  ];
  for (const [where, id] of ids) {
    if (DEPRECATED_RULES[id]) {
      warnings.push(`${where}: "${id}" is deprecated; use "${DEPRECATED_RULES[id]}"`);
      continue;
    }
    if (!isKnownRuleKey(id))
      throw new ConfigError(`Invalid config:\n  - ${where}: unknown rule "${id}"${didYouMean(id)}`);
  }
  for (const [id, value] of Object.entries(config.rules ?? {})) {
    const severity = typeof value === "object" && value !== null ? value.severity : value;
    if (lowersRunRule(id, severity))
      warnings.push(`rules["${id}"]: run/* findings can be raised but never lowered or turned off; ignored`);
  }
  return warnings;
}

function isKnownRuleKey(id) {
  if (RULES[id]) return true;
  if (/^a11y\/axe\/[a-z0-9-]+$/.test(id)) return true;
  if (!id.endsWith("/*")) return false;
  const prefix = id.slice(0, -2);
  return prefix === "a11y/axe" || Object.keys(RULES).some((rule) => rule.startsWith(`${prefix}/`));
}

function lowersRunRule(id, severity) {
  const affected = Object.keys(RULES).filter((rule) => isRunRule(rule) && (rule === id || id === "run/*"));
  return affected.some((rule) => severityRank(severity) < severityRank(RULES[rule].severity));
}

function didYouMean(id) {
  const candidates = [...Object.keys(RULES), ...Object.keys(DEPRECATED_RULES)];
  let best = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const distance = editDistance(id, candidate);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best && bestDistance <= Math.max(3, Math.floor(id.length / 3)) ? ` (did you mean "${best}"?)` : "";
}

/** Levenshtein distance. */
function editDistance(a, b) {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++)
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    previous = current;
  }
  return previous[b.length];
}

/**
 * Replaces ${NAME} and ${NAME:-fallback} in every string, so secrets stay in
 * the environment instead of the config file. `$${` writes a literal `${`.
 */
export function interpolateEnv(value, env) {
  if (typeof value === "string")
    return value.replace(/\$?\$\{([A-Z0-9_]+)(?::-([^}]*))?\}/gi, (match, name, fallback) => {
      if (match.startsWith("$$")) return match.slice(1);
      if (env[name] !== undefined) return env[name];
      if (fallback !== undefined) return fallback;
      throw new ConfigError(`Environment variable ${name} is not set (used in the config).`);
    });
  if (Array.isArray(value)) return value.map((item) => interpolateEnv(item, env));
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, interpolateEnv(item, env)]));
  return value;
}

function formatErrors(errors) {
  // oneOf produces one error per failed branch — noise. Report the oneOf itself
  // with a readable expectation and drop the branch errors beneath it.
  const oneOfPaths = (errors ?? []).filter((e) => e.keyword === "oneOf").map((e) => e.instancePath);
  const underOneOf = (e) => e.keyword !== "oneOf" && oneOfPaths.some((p) => e.instancePath.startsWith(p));
  const lines = (errors ?? [])
    .filter((e) => !underOneOf(e))
    .map((e) => {
      if (e.keyword === "oneOf") {
        const at = formatPath(e.instancePath);
        return /steps\.\d+$/.test(at)
          ? `${at}: a step needs exactly one of click {css|text|role}, fill + value, press, wait, goto`
          : `${at}: has an invalid shape (see schema/qa-sweep.schema.json)`;
      }
      const at = formatPath(e.instancePath);
      if (e.keyword === "additionalProperties") return `${at}: unknown key "${e.params.additionalProperty}"`;
      if (e.keyword === "enum") return `${at}: must be one of ${e.params.allowedValues.map(JSON.stringify).join(", ")}`;
      return `${at}: ${e.message}`;
    });
  return `Invalid config:\n  - ${[...new Set(lines)].slice(0, 15).join("\n  - ")}`;
}

/** JSON pointer → readable path: /rules/a11y~1axe~1* → rules["a11y/axe/*"]. */
function formatPath(pointer) {
  if (!pointer) return "(root)";
  const segments = pointer
    .slice(1)
    .split("/")
    .map((segment) => segment.replace(/~1/g, "/").replace(/~0/g, "~"));
  return segments
    .map((segment, i) => (/[/.\s"]/.test(segment) ? `[${JSON.stringify(segment)}]` : i === 0 ? segment : `.${segment}`))
    .join("");
}

/** A configuration problem; the CLI prints the message and exits 2. */
export class ConfigError extends Error {
  name = "ConfigError";
}
