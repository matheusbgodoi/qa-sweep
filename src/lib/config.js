import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export const CONFIG_FILE = "qa-sweep.config.json";

/**
 * Defaults. Every key here is documented in the README's configuration table;
 * a key that is not here is rejected, so a typo fails loudly instead of being
 * silently ignored.
 */
export const DEFAULT_CONFIG = Object.freeze({
  baseUrl: "http://127.0.0.1:3000",
  routes: ["/"],
  engines: ["chromium"],
  outDir: "qa-results",
  screenshots: true,
  screenshotsPerRoute: 3,
  maxScrollSteps: 10,
  minTapTarget: 44,
  minInputFontPx: 16,
  /**
   * Remove `upgrade-insecure-requests` from the document CSP. WebKit honours it
   * even on http://localhost and upgrades every subresource to HTTPS, so a local
   * build loads without CSS and the whole WebKit run turns into false positives.
   */
  stripUpgradeInsecureRequests: true,
  /** Values written to localStorage before any page script runs (e.g. a dismissed cookie banner). */
  localStorage: {},
  /** Elements that are never findings (screen-reader-only content, honeypots). */
  ignoreSelectors: [".sr-only", "[data-sr-only]", ".visually-hidden"],
  /** Inline links inside these containers are prose, not standalone tap targets. */
  proseSelectors: ["p", "li", "blockquote", "td"],
  navigationTimeoutMs: 45000,
  networkIdleTimeoutMs: 5000,
  settleMs: 700,
  profiles: { chromium: null, webkit: null, states: null },
  states: [],
  redirects: [],
  contentDiff: { routes: null, width: 1440, height: 900 },
});

const STEP_KEYS = new Set(["click", "fill", "press", "wait"]);

/**
 * Loads `qa-sweep.config.json` (or an explicit path) and merges it over the defaults.
 *
 * @param {{ cwd?: string, path?: string }} [options]
 * @returns {{ config: typeof DEFAULT_CONFIG, source: string | null }}
 */
export function loadConfig({ cwd = process.cwd(), path } = {}) {
  const file = path ? resolve(cwd, path) : resolve(cwd, CONFIG_FILE);
  if (!existsSync(file)) {
    if (path) throw new ConfigError(`Config file not found: ${file}`);
    return { config: structuredClone(DEFAULT_CONFIG), source: null };
  }
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new ConfigError(`${file} is not valid JSON: ${error.message}`);
  }
  return { config: mergeConfig(raw), source: file };
}

/**
 * @param {unknown} raw
 * @returns {typeof DEFAULT_CONFIG}
 */
export function mergeConfig(raw) {
  if (!isPlainObject(raw)) throw new ConfigError("Config must be a JSON object.");
  const { $schema: _schema, ...user } = /** @type {Record<string, unknown>} */ (raw);
  const unknownKeys = Object.keys(user).filter((key) => !(key in DEFAULT_CONFIG));
  if (unknownKeys.length) throw new ConfigError(`Unknown config key(s): ${unknownKeys.join(", ")}`);

  const config = {
    ...structuredClone(DEFAULT_CONFIG),
    ...user,
    profiles: { ...DEFAULT_CONFIG.profiles, ...(user.profiles ?? {}) },
    contentDiff: { ...DEFAULT_CONFIG.contentDiff, ...(user.contentDiff ?? {}) },
  };
  validateConfig(config);
  return config;
}

/** @param {Record<string, any>} config */
export function validateConfig(config) {
  const problems = [];
  const expectArray = (key, predicate, what) => {
    if (!Array.isArray(config[key]) || !config[key].every(predicate)) problems.push(`"${key}" must be ${what}`);
  };
  const expectNumber = (key, min) => {
    if (typeof config[key] !== "number" || !Number.isFinite(config[key]) || config[key] < min)
      problems.push(`"${key}" must be a number >= ${min}`);
  };

  if (typeof config.baseUrl !== "string" || !/^https?:\/\//.test(config.baseUrl))
    problems.push('"baseUrl" must start with http:// or https://');
  expectArray("routes", isRoute, 'an array of paths starting with "/"');
  if (Array.isArray(config.routes) && config.routes.length === 0) problems.push('"routes" must not be empty');
  expectArray("engines", (e) => e === "chromium" || e === "webkit", '["chromium"], ["webkit"] or both');
  expectArray("ignoreSelectors", isNonEmptyString, "an array of CSS selectors");
  expectArray("proseSelectors", isNonEmptyString, "an array of CSS selectors");
  expectNumber("screenshotsPerRoute", 0);
  expectNumber("maxScrollSteps", 1);
  expectNumber("minTapTarget", 1);
  expectNumber("minInputFontPx", 1);
  expectNumber("navigationTimeoutMs", 1000);
  expectNumber("networkIdleTimeoutMs", 0);
  expectNumber("settleMs", 0);
  if (typeof config.screenshots !== "boolean") problems.push('"screenshots" must be true or false');
  if (typeof config.stripUpgradeInsecureRequests !== "boolean")
    problems.push('"stripUpgradeInsecureRequests" must be true or false');
  if (typeof config.outDir !== "string" || !config.outDir) problems.push('"outDir" must be a path');
  if (!isPlainObject(config.localStorage) || !Object.values(config.localStorage).every((v) => typeof v === "string"))
    problems.push('"localStorage" must map keys to string values');

  problems.push(...validateProfiles(config.profiles));
  problems.push(...validateStates(config.states));
  problems.push(...validateRedirects(config.redirects));
  if (
    config.contentDiff.routes !== null &&
    !(Array.isArray(config.contentDiff.routes) && config.contentDiff.routes.every(isRoute))
  )
    problems.push('"contentDiff.routes" must be null or an array of paths');

  if (problems.length) throw new ConfigError(`Invalid config:\n  - ${problems.join("\n  - ")}`);
}

function validateProfiles(profiles) {
  const problems = [];
  for (const key of ["chromium", "states"]) {
    const list = profiles[key];
    if (list === null) continue;
    if (!Array.isArray(list) || !list.every(isViewportProfile))
      problems.push(`"profiles.${key}" must be null or an array of { name, width, height, dpr, touch }`);
  }
  if (profiles.webkit !== null && !(Array.isArray(profiles.webkit) && profiles.webkit.every(isNonEmptyString)))
    problems.push('"profiles.webkit" must be null or an array of Playwright device names');
  return problems;
}

function validateStates(states) {
  if (!Array.isArray(states)) return ['"states" must be an array'];
  const problems = [];
  const names = new Set();
  for (const [index, state] of states.entries()) {
    const at = `states[${index}]`;
    if (!isPlainObject(state)) {
      problems.push(`${at} must be an object`);
      continue;
    }
    if (!isNonEmptyString(state.name)) problems.push(`${at}.name is required`);
    else if (names.has(state.name)) problems.push(`${at}.name "${state.name}" is duplicated`);
    else names.add(state.name);
    if (!isRoute(state.route)) problems.push(`${at}.route must start with "/"`);
    if (state.only !== undefined && !(Array.isArray(state.only) && state.only.every(isNonEmptyString)))
      problems.push(`${at}.only must be an array of profile names`);
    const steps = state.steps ?? [];
    if (!Array.isArray(steps)) {
      problems.push(`${at}.steps must be an array`);
      continue;
    }
    for (const [stepIndex, step] of steps.entries()) {
      const problem = describeStepProblem(step);
      if (problem) problems.push(`${at}.steps[${stepIndex}] ${problem}`);
    }
  }
  return problems;
}

/** @param {unknown} step */
export function describeStepProblem(step) {
  if (!isPlainObject(step)) return "must be an object";
  const keys = Object.keys(step).filter((key) => STEP_KEYS.has(key));
  if (keys.length !== 1) return `must have exactly one of: ${[...STEP_KEYS].join(", ")}`;
  const [action] = keys;
  const target = step[action];
  if (action === "wait") return typeof target === "number" && target >= 0 ? null : "wait must be milliseconds";
  if (action === "press") return isNonEmptyString(target) ? null : "press must be a key name";
  if (
    !isPlainObject(target) ||
    !(isNonEmptyString(target.css) || isNonEmptyString(target.text) || isNonEmptyString(target.role))
  )
    return `${action} needs { css } or { text } or { role, name }`;
  if (action === "fill" && typeof step.value !== "string") return "fill needs a string value";
  return null;
}

function validateRedirects(redirects) {
  if (!Array.isArray(redirects)) return ['"redirects" must be an array'];
  return redirects.flatMap((rule, index) => {
    const at = `redirects[${index}]`;
    if (!isPlainObject(rule)) return [`${at} must be an object`];
    const problems = [];
    if (!isRoute(rule.path)) problems.push(`${at}.path must start with "/"`);
    if (!Number.isInteger(rule.status) || rule.status < 100 || rule.status > 599)
      problems.push(`${at}.status must be an HTTP status code`);
    if (rule.location !== undefined && typeof rule.location !== "string")
      problems.push(`${at}.location must be a string`);
    return problems;
  });
}

export class ConfigError extends Error {
  name = "ConfigError";
}

const isPlainObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const isNonEmptyString = (value) => typeof value === "string" && value.trim().length > 0;
const isRoute = (value) => typeof value === "string" && value.startsWith("/");
const isViewportProfile = (p) =>
  isPlainObject(p) &&
  isNonEmptyString(p.name) &&
  [p.width, p.height, p.dpr].every((n) => typeof n === "number" && n > 0) &&
  typeof p.touch === "boolean";
