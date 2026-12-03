import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import Ajv from "ajv";

const require = createRequire(import.meta.url);
const SCHEMA = require("../../schema/qa-sweep.schema.json");

/** Looked up in this order when no --config is given. */
export const CONFIG_FILES = ["qa-sweep.config.json", "qa-sweep.config.mjs", "qa-sweep.config.js"];
export const CONFIG_FILE = CONFIG_FILES[0];

const ajv = new Ajv({ allErrors: true, useDefaults: true, strict: false });
const validateAgainstSchema = ajv.compile(SCHEMA);

/** The fully defaulted config, derived from the schema so docs and code cannot drift. */
export const DEFAULT_CONFIG = Object.freeze(applyDefaults({}));

/** Identity helper for `qa-sweep.config.mjs`: gives editors the config type. */
export function defineConfig(config) {
  return config;
}

/**
 * Loads the config file (JSON, or an ES module exporting the object) and
 * returns it validated and defaulted.
 *
 * @param {{ cwd?: string, path?: string, env?: Record<string, string | undefined> }} [options]
 */
export async function loadConfig({ cwd = process.cwd(), path, env = process.env } = {}) {
  const file = path ? resolve(cwd, path) : CONFIG_FILES.map((name) => resolve(cwd, name)).find((f) => existsSync(f));
  if (!file || !existsSync(file)) {
    if (path) throw new ConfigError(`Config file not found: ${resolve(cwd, path)}`);
    return { config: mergeConfig({}, { env }), source: null };
  }
  let raw;
  if (/\.(mjs|js|cjs)$/.test(file)) {
    const module = await import(pathToFileURL(file).href);
    raw = module.default ?? module.config;
  } else {
    try {
      raw = JSON.parse(readFileSync(file, "utf8"));
    } catch (error) {
      throw new ConfigError(`${file} is not valid JSON: ${error.message}`);
    }
  }
  return { config: mergeConfig(raw, { env }), source: file };
}

/**
 * Interpolates ${ENV} placeholders, applies defaults and validates.
 *
 * @param {unknown} raw
 * @param {{ env?: Record<string, string | undefined> }} [options]
 */
export function mergeConfig(raw, { env = process.env } = {}) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new ConfigError("Config must be an object.");
  return applyDefaults(interpolateEnv(structuredClone(raw), env));
}

/** Re-validates a config after CLI flags changed it. */
export function validateConfig(config) {
  applyDefaults(config);
}

function applyDefaults(config) {
  if (!validateAgainstSchema(config)) throw new ConfigError(formatErrors(validateAgainstSchema.errors));
  const names = new Set();
  for (const state of config.states) {
    if (names.has(state.name)) throw new ConfigError(`Invalid config:\n  - states: name "${state.name}" is duplicated`);
    names.add(state.name);
  }
  return config;
}

/**
 * Replaces ${NAME} and ${NAME:-fallback} in every string, so secrets stay in
 * the environment instead of the config file.
 */
export function interpolateEnv(value, env) {
  if (typeof value === "string")
    return value.replace(/\$\{([A-Z0-9_]+)(?::-([^}]*))?\}/gi, (_, name, fallback) => {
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
        const at = e.instancePath.slice(1).replace(/\//g, ".") || "(root)";
        return /steps\.\d+$/.test(at)
          ? `${at}: a step needs exactly one of click {css|text|role}, fill + value, press, wait, goto`
          : `${at}: has an invalid shape (see schema/qa-sweep.schema.json)`;
      }
      const at = e.instancePath ? e.instancePath.slice(1).replace(/\//g, ".") : "(root)";
      if (e.keyword === "additionalProperties") return `${at}: unknown key "${e.params.additionalProperty}"`;
      if (e.keyword === "enum") return `${at}: must be one of ${e.params.allowedValues.map(JSON.stringify).join(", ")}`;
      return `${at}: ${e.message}`;
    });
  return `Invalid config:\n  - ${[...new Set(lines)].slice(0, 15).join("\n  - ")}`;
}

export class ConfigError extends Error {
  name = "ConfigError";
}
