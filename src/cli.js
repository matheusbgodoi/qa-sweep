import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { parseArgs } from "node:util";
import { runA11y } from "./commands/a11y.js";
import { runContentDiff } from "./commands/content-diff.js";
import { runDoctor } from "./commands/doctor.js";
import { runInit } from "./commands/init.js";
import { runInstall, runUninstall } from "./commands/install.js";
import { runLayout } from "./commands/layout.js";
import { runDiscover, runLinks } from "./commands/links.js";
import { CONFIG_SOURCE, runLogin } from "./commands/login.js";
import { runMerge } from "./commands/merge.js";
import { runPerf } from "./commands/perf.js";
import { runRedirects } from "./commands/redirects.js";
import { runSecurity } from "./commands/security.js";
import { runSeo } from "./commands/seo.js";
import { runStates } from "./commands/states.js";
import { runVisual } from "./commands/visual.js";
import { installBrowsers, SetupError } from "./lib/browser.js";
import { verifyRevision } from "./lib/command.js";
import { CLI_SCOPE, ConfigError, loadConfig, validateConfig } from "./lib/config.js";
import { interruptExitCode, throwIfInterrupted } from "./lib/interrupt.js";
import { assertWritableDir } from "./lib/output-paths.js";
import { createRun, finalizeRun, loadBaseline } from "./lib/report.js";
import { RULES } from "./lib/rules.js";
import { UsageError } from "./lib/usage-error.js";
import { readPackageVersion } from "./lib/version.js";

export const HELP = `qa-sweep — evidence-first QA for web apps, plus a portable agent skill.

Setup
  qa-sweep install [--agents a,b] [--all-agents] [--dir <path>] [--project] [--force] [--dry-run]
                                               install the agent skill (Claude Code, Codex, Gemini, Cursor, …)
  qa-sweep uninstall [--agents a,b] [--all-agents] [--dir <path>] [--project]
  qa-sweep init [--force]                      write a starter qa-sweep.config.json
  qa-sweep browsers [chromium] [webkit] [--with-deps]
                                               download the browsers matching qa-sweep's Playwright
  qa-sweep doctor [url]                        check Node, Playwright, browsers and the server
  qa-sweep login [url] [--route /login] [--storage-state <file>] [--until-url <regex>]
                [--until-cookie <name>] [--timeout <ms>] [--scripted]
                                               sign in by hand once (or with auth.login steps when
                                               --scripted); saves cookies for authenticated sweeps
  qa-sweep discover [url] [--write routes.json] list routes from sitemap.xml + crawl
  qa-sweep rules                               list every rule id with its default severity
  qa-sweep merge <dir…> --out <dir>            combine sliced runs (each with its own --out) into one
                                               report: rows dedupe per screen, coverage is recomputed

Checks (each writes Markdown, JSON and the run-wide HTML/JUnit/SARIF reports)
  qa-sweep layout [url]                        routes × device profiles: overflow, tap targets, iOS zoom,
                                               fixed bars, clipped text, console errors
  qa-sweep states [url] [--only a,b]           dialogs, sheets and menus opened by interaction (+ axe inside)
  qa-sweep redirects [url]                     status codes and Location headers
  qa-sweep a11y [url]                          axe-core WCAG 2.2 AA + text spacing, reflow, text resize,
                                               keyboard walk and focus, labels, motion, dark-mode contrast
  qa-sweep perf [url]                          LCP, CLS, TBT, FCP with mobile throttling, LCP breakdown,
                                               images, caching, compression and weight budgets
  qa-sweep links [url]                         crawl: broken links, failed requests, mixed content, redirects
  qa-sweep seo [url]                           title, description, canonical, robots, OG, JSON-LD, sitemap,
                                               hreflang, soft 404
  qa-sweep security [url]                      headers and CSP, cookie flags, source maps, secrets in bundles,
                                               supply chain (black-box: GET/HEAD to the app's own origin)
  qa-sweep visual [url] [--update]             screenshot baselines and pixel diffs
  qa-sweep content-diff <baseline> <candidate> visible-text diff between two servers
  qa-sweep all [url] [--checks a,b]            every check in "checks" (default: all but visual)

Options
  -c, --config <file>         config file (default: qa-sweep.config.{json,mjs,js})
  -r, --routes <list|file>    comma-separated paths or a JSON array file
  -e, --engine <name>         chromium | webkit | both
  -o, --out <dir>             output directory (default: qa-results)
      --checks <list>         checks run by "all"
      --fail-on <level>       error | warning | info | never (default: warning)
      --reporter <list>       html,junit,sarif,github (default: html,github)
      --baseline <file>       earlier results.json; findings not in it are marked new
      --only-new              with --baseline: fail only on new findings
      --workers <n>           parallel pages per engine (1–8)
      --orientation <mode>    portrait | landscape | both (touch profiles)
      --pseudo-locale <mode>  accented | rtl | worst — rewrite text to expose i18n and data layout bugs
      --storage-state <file>  signed-in session from "qa-sweep login"
      --no-screenshots        measure only (much faster on re-checks)
      --screenshot-format <f> png | jpeg (layout and states screenshots)
      --update                visual: accept the current screenshots as baselines
      --summary               compact console: totals per rule, worst findings, every NOT audited
                              screen and the report paths (default when stdout is not a terminal,
                              or with QA_SWEEP_SUMMARY=1)
      --full                  print every finding (also QA_SWEEP_SUMMARY=0)
      --expand                layout: open disclosure widgets before measuring
      --widths <from-to:step> layout: measure every width in the range, e.g. 320-1600:20
      --scroll-stops <list>   layout: scroll positions measured, e.g. 0,0.5,1
      --extended-profiles     add Windows scaling, short laptop, tablet and ultrawide profiles
      --clock <iso>           freeze Date at this instant (e.g. 2026-01-15T10:00:00Z)
      --block-third-party     abort requests to origins that are not first-party
      --page-delay <ms>       wait before every navigation (rate-limited servers)
      --label <name>          name this run (e.g. a role): rows stay apart in qa-sweep merge
  -h, --help                  show this help
  -v, --version               show the version

Exit codes: 0 clean · 1 findings at or above --fail-on · 2 usage, config or setup problem
            (also when most screens were NOT audited) · 3 internal error (a qa-sweep bug: rerun
            with QA_SWEEP_DEBUG=1 and report it) · 130 interrupted (SIGINT) · 143 terminated (SIGTERM).
Docs: https://github.com/matheusbgodoi/qa-sweep`;

const OPTIONS = {
  config: { type: "string", short: "c" },
  routes: { type: "string", short: "r" },
  engine: { type: "string", short: "e" },
  out: { type: "string", short: "o" },
  checks: { type: "string" },
  "fail-on": { type: "string" },
  reporter: { type: "string" },
  baseline: { type: "string" },
  "only-new": { type: "boolean" },
  workers: { type: "string" },
  orientation: { type: "string" },
  "pseudo-locale": { type: "string" },
  "storage-state": { type: "string" },
  "no-screenshots": { type: "boolean" },
  "screenshot-format": { type: "string" },
  update: { type: "boolean" },
  summary: { type: "boolean" },
  full: { type: "boolean" },
  expand: { type: "boolean" },
  widths: { type: "string" },
  "scroll-stops": { type: "string" },
  "extended-profiles": { type: "boolean" },
  clock: { type: "string" },
  "block-third-party": { type: "boolean" },
  "page-delay": { type: "string" },
  label: { type: "string" },
  "until-url": { type: "string" },
  "until-cookie": { type: "string" },
  timeout: { type: "string" },
  scripted: { type: "boolean" },
  only: { type: "string" },
  route: { type: "string" },
  write: { type: "string" },
  agents: { type: "string" },
  "all-agents": { type: "boolean" },
  dir: { type: "string", multiple: true },
  project: { type: "boolean" },
  force: { type: "boolean" },
  "dry-run": { type: "boolean" },
  "with-deps": { type: "boolean" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
};

/** Order of `all`: cheap HTTP checks first, then the browser sweeps. */
export const CHECK_ORDER = ["redirects", "seo", "security", "layout", "states", "a11y", "links", "perf", "visual"];
const CHECK_RUNNERS = {
  redirects: runRedirects,
  seo: runSeo,
  security: runSecurity,
  layout: runLayout,
  states: runStates,
  a11y: runA11y,
  links: runLinks,
  perf: runPerf,
  visual: runVisual,
};

/**
 * @param {string[]} argv arguments after the executable
 * @param {{ log?: (line: string) => void, cwd?: string, env?: Record<string, string | undefined>, stdoutIsTTY?: boolean }} [io]
 * @returns {Promise<number>} exit code
 */
export async function main(
  argv,
  { log = console.log, cwd = process.cwd(), env = process.env, stdoutIsTTY = Boolean(process.stdout.isTTY) } = {},
) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  } catch (error) {
    log(`${error.message}\n\nRun qa-sweep --help for usage.`);
    return 2;
  }
  const { values, positionals } = parsed;
  const [command, ...args] = positionals;
  if (values.version) {
    log(readPackageVersion());
    return 0;
  }
  if (values.help || !command) {
    log(HELP);
    return values.help ? 0 : 2;
  }

  const config = async (url = args[0]) => {
    const built = await buildConfig(values, url, cwd, env);
    built.consoleOutput = consoleOutputFor(values, env, built.consoleOutput, stdoutIsTTY);
    for (const warning of built[CLI_SCOPE].warnings) log(`! config: ${warning}`);
    return built;
  };
  try {
    switch (command) {
      case "install":
        return runInstall({ ...installOptions(values), dryRun: values["dry-run"], force: values.force, log, cwd });
      case "uninstall":
        return runUninstall({ agents: list(values.agents), dirs: values.dir ?? [], project: values.project, log, cwd });
      case "init":
        return runInit({ cwd, force: values.force, log });
      case "browsers":
        return installBrowsers(browserNames(args), { withDeps: values["with-deps"] });
      case "rules":
        return printRules(log);
      case "merge":
        return runMerge({
          dirs: args,
          out: values.out,
          failOn: values["fail-on"],
          reporters: values.reporter ? list(values.reporter) : undefined,
          onlyNew: values["only-new"],
          cwd,
          log,
          env,
        });
      case "doctor":
        return await runDoctor(await config(), { log });
      case "login": {
        const options = loginOptions(values);
        return await runLogin(await config(), { log, cwd, ...options });
      }
      case "discover":
        return await runDiscover(await config(), { log, write: values.write && resolve(cwd, values.write) });
      case "states":
        return await runStates(await config(), { only: list(values.only), log });
      case "visual":
        return await runVisual(await config(), { update: values.update, log });
      case "content-diff": {
        if (args.length < 2) {
          log("content-diff needs <baseline-url> <candidate-url>");
          return 2;
        }
        return await runContentDiff(await config(undefined), { baselineUrl: args[0], candidateUrl: args[1], log });
      }
      case "all":
        return await runAll(await config(), { log, update: values.update, only: list(values.only) });
      default: {
        const runner = CHECK_RUNNERS[command];
        if (runner) return await runner(await config(), { log });
        log(`Unknown command: ${command}\n\nRun qa-sweep --help for usage.`);
        return 2;
      }
    }
  } catch (error) {
    return handleCliError(error, { log, env });
  }
}

const EXPECTED_ERRORS = [ConfigError, SetupError, UsageError];

/**
 * Maps an error to the exit-code contract: after SIGINT / SIGTERM every error
 * is the interrupt's consequence (InterruptedError, a Playwright call cut
 * short by the closing browsers): nothing more is printed, exit 130 / 143.
 * Usage, config and setup problems print their message and exit 2; anything
 * else is a bug in qa-sweep: one line plus where to report it (the stack only
 * with QA_SWEEP_DEBUG=1), exit 3.
 *
 * @param {unknown} error
 * @param {{ log: (line: string) => void, env: Record<string, string | undefined> }} io
 * @returns {number}
 */
export function handleCliError(error, { log, env }) {
  const interrupted = interruptExitCode();
  if (interrupted !== null) return interrupted;
  if (EXPECTED_ERRORS.some((ErrorClass) => error instanceof ErrorClass)) {
    log(/** @type {Error} */ (error).message);
    return 2;
  }
  const debug = env.QA_SWEEP_DEBUG === "1";
  const summary = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  log(debug && error instanceof Error && error.stack ? error.stack : `✗ Internal error: ${summary}`);
  log(
    `  This is a qa-sweep bug. Please report a bug at https://github.com/matheusbgodoi/qa-sweep/issues` +
      (debug ? "" : " (rerun with QA_SWEEP_DEBUG=1 for the stack trace)."),
  );
  return 3;
}

/**
 * "full" or "summary" console output: --full wins, then --summary or
 * QA_SWEEP_SUMMARY=1/0, then a config that asks for summary; otherwise summary
 * when stdout is not a terminal (agents, CI logs) and full on a terminal.
 *
 * @param {Record<string, any>} values parsed flags
 * @param {Record<string, string | undefined>} env
 * @param {"full"|"summary"} configured config.consoleOutput
 * @param {boolean} stdoutIsTTY
 */
export function consoleOutputFor(values, env, configured, stdoutIsTTY) {
  if (values.full) return "full";
  if (values.summary || env.QA_SWEEP_SUMMARY === "1") return "summary";
  if (env.QA_SWEEP_SUMMARY === "0") return "full";
  if (configured === "summary") return "summary";
  return stdoutIsTTY ? "full" : "summary";
}

/** Runs the configured checks into one run, so HTML/JUnit/SARIF cover everything. */
export async function runAll(config, { log = console.log, update = false, only = [] } = {}) {
  assertWritableDir(config.outDir);
  const run = createRun(config, readPackageVersion());
  const checks = CHECK_ORDER.filter((check) => config.checks.includes(check));
  log(`qa-sweep ${readPackageVersion()} · ${config.baseUrl} · checks: ${checks.join(", ")}`);
  await verifyRevision(run, config);
  for (const check of checks) {
    throwIfInterrupted();
    const options = { log, run, ...(check === "visual" ? { update } : {}), ...(check === "states" ? { only } : {}) };
    await CHECK_RUNNERS[check](config, options);
  }
  return finalizeRun(run, { log });
}

function printRules(log) {
  const width = Math.max(...Object.keys(RULES).map((id) => id.length));
  for (const [id, rule] of Object.entries(RULES)) log(`${id.padEnd(width)}  ${rule.severity.padEnd(7)}  ${rule.help}`);
  log(
    `\n${"a11y/axe/<rule-id>".padEnd(width)}  impact   every axe-core rule; critical/serious → error, moderate → warning, minor → info`,
  );
  return 0;
}

/** Login-only flags: options for runLogin, never config keys. Throws UsageError on a bad value. */
export function loginOptions(values) {
  const route = values.route;
  if (route !== undefined && !route.startsWith("/")) throw new UsageError(`--route must start with /, got "${route}"`);
  const timeoutMs = values.timeout === undefined ? undefined : Number(values.timeout);
  if (timeoutMs !== undefined && !(Number.isInteger(timeoutMs) && timeoutMs > 0))
    throw new UsageError(`--timeout must be a positive number of milliseconds, got "${values.timeout}"`);
  const untilUrl = values["until-url"];
  if (untilUrl !== undefined) {
    try {
      new RegExp(untilUrl);
    } catch (error) {
      throw new UsageError(`--until-url is not a valid regular expression: ${error.message}`);
    }
  }
  return {
    out: values["storage-state"],
    route,
    untilUrl,
    untilCookie: values["until-cookie"],
    timeoutMs,
    scripted: Boolean(values.scripted),
  };
}

const ENGINES = ["chromium", "webkit"];

/** `qa-sweep browsers [chromium] [webkit]`: both by default; anything else is a usage error. */
function browserNames(args) {
  const unknown = args.filter((name) => !ENGINES.includes(name));
  if (unknown.length) throw new UsageError(`Unknown browser(s): ${unknown.join(", ")}. Use: chromium, webkit`);
  return args.length ? args : ENGINES;
}

function installOptions(values) {
  return {
    agents: list(values.agents),
    allAgents: values["all-agents"],
    dirs: values.dir ?? [],
    project: values.project,
  };
}

const list = (value) =>
  value
    ? value
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

/**
 * Config file first, then CLI flags on top. Relative paths from the config file
 * resolve against the config file's directory; paths from flags against cwd.
 *
 * @returns {Promise<Record<string, any>>} validated config with `config[CLI_SCOPE]`
 */
export async function buildConfig(values, url, cwd, env = process.env) {
  const { config, source, warnings } = await loadConfig({ cwd, path: values.config, env });
  resolveConfigPaths(config, source ? dirname(source) : cwd);
  const configuredRoutes = [...config.routes];
  if (url) config.baseUrl = url;
  if (values.routes) config.routes = parseRoutes(values.routes, cwd);
  if (values.engine) config.engines = values.engine === "both" ? ["chromium", "webkit"] : [values.engine];
  if (values.out) config.outDir = resolve(cwd, values.out);
  if (values.checks) config.checks = list(values.checks);
  if (values["fail-on"]) config.failOn = values["fail-on"];
  if (values.reporter) config.reporters = list(values.reporter);
  if (values.baseline) config.baseline = resolve(cwd, values.baseline);
  if (values["only-new"]) config.onlyNew = true;
  if (values.workers) config.workers = Number(values.workers);
  if (values.orientation) config.orientation = values.orientation;
  if (values["pseudo-locale"]) config.pseudoLocale = values["pseudo-locale"];
  if (values["storage-state"]) config.auth = { ...config.auth, storageState: resolve(cwd, values["storage-state"]) };
  if (values["no-screenshots"]) config.screenshots = false;
  if (values["screenshot-format"]) config.screenshotFormat = values["screenshot-format"];
  if (values.summary) config.consoleOutput = "summary";
  if (values.expand) config.layout.expand = {};
  if (values.widths) config.layout.widthSweep = parseWidths(values.widths);
  if (values["scroll-stops"]) config.layout.scrollStops = list(values["scroll-stops"]).map(Number);
  if (values["extended-profiles"]) config.profileSet = "extended";
  if (values.clock) config.clock = values.clock;
  if (values["block-third-party"]) config.network.blockThirdParty = true;
  if (values["page-delay"]) config.screen.pageDelayMs = Number(values["page-delay"]);
  if (values.label) config.label = values.label;
  validateConfig(config);
  if (config.onlyNew && !config.baseline) throw new ConfigError("--only-new needs --baseline <results.json>.");
  if (config.baseline) loadBaseline(config.baseline);
  config[CLI_SCOPE] = {
    routesFromCli: Boolean(values.routes),
    configuredRoutes,
    checksFromCli: Boolean(values.checks),
    warnings,
  };
  config[CONFIG_SOURCE] = source;
  return config;
}

/** Makes every relative path in the config absolute against `dir` (the config file's folder). */
function resolveConfigPaths(config, dir) {
  const at = (path) => (path && !isAbsolute(path) ? resolve(dir, path) : path);
  config.outDir = at(config.outDir);
  config.baseline = at(config.baseline);
  config.auth.storageState = at(config.auth.storageState);
  if (config.auth.login) config.auth.login.stateFile = at(config.auth.login.stateFile);
  config.visual.baselineDir = at(config.visual.baselineDir);
  for (const state of config.states)
    for (const mock of state.network) if (mock.jsonFile) mock.jsonFile = at(mock.jsonFile);
}

/** "320-1600:20" → { from: 320, to: 1600, step: 20 }. */
function parseWidths(value) {
  const match = /^(\d+)-(\d+):(\d+)$/.exec(value.trim());
  if (!match) throw new ConfigError(`--widths must look like 320-1600:20, got "${value}"`);
  return { from: Number(match[1]), to: Number(match[2]), step: Number(match[3]) };
}

function parseRoutes(value, cwd) {
  const file = resolve(cwd, value);
  if (!value.endsWith(".json")) return list(value);
  if (!existsSync(file)) throw new ConfigError(`Routes file not found: ${file}`);
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new ConfigError(`Routes file ${file} is not valid JSON: ${error.message}`);
  }
}
