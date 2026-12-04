import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { runA11y } from "./commands/a11y.js";
import { runContentDiff } from "./commands/content-diff.js";
import { runDoctor } from "./commands/doctor.js";
import { runInit } from "./commands/init.js";
import { runInstall, runUninstall } from "./commands/install.js";
import { runLayout } from "./commands/layout.js";
import { runDiscover, runLinks } from "./commands/links.js";
import { runLogin } from "./commands/login.js";
import { runPerf } from "./commands/perf.js";
import { runRedirects } from "./commands/redirects.js";
import { runSecurity } from "./commands/security.js";
import { runSeo } from "./commands/seo.js";
import { runStates } from "./commands/states.js";
import { runVisual } from "./commands/visual.js";
import { installBrowsers, SetupError } from "./lib/browser.js";
import { ConfigError, loadConfig, validateConfig } from "./lib/config.js";
import { createRun, finalizeRun, loadBaseline } from "./lib/report.js";
import { RULES } from "./lib/rules.js";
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
  qa-sweep login [url] [--route /login] [--storage-state <file>]
                                               sign in by hand once; saves cookies for authenticated sweeps
  qa-sweep discover [url] [--write routes.json] list routes from sitemap.xml + crawl
  qa-sweep rules                               list every rule id with its default severity

Checks (each writes Markdown, JSON and the run-wide HTML/JUnit/SARIF reports)
  qa-sweep layout [url]                        routes × device profiles: overflow, tap targets, iOS zoom,
                                               fixed bars, clipped text, console errors
  qa-sweep states [url] [--only a,b]           dialogs, sheets and menus opened by interaction (+ axe inside)
  qa-sweep redirects [url]                     status codes and Location headers
  qa-sweep a11y [url]                          axe-core WCAG 2.2 AA + text spacing, reflow, keyboard focus,
                                               reduced motion, dark-mode contrast
  qa-sweep perf [url]                          LCP, CLS, TBT, FCP with mobile throttling, image and weight budgets
  qa-sweep links [url]                         crawl: broken links, failed requests, mixed content
  qa-sweep seo [url]                           title, description, canonical, robots, OG, JSON-LD, sitemap
  qa-sweep security [url]                      security headers, cookie flags, public source maps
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
      --pseudo-locale <mode>  accented | rtl — rewrite text to expose i18n layout bugs
      --storage-state <file>  signed-in session from "qa-sweep login"
      --no-screenshots        measure only (much faster on re-checks)
      --update                visual: accept the current screenshots as baselines
  -h, --help                  show this help
  -v, --version               show the version

Exit codes: 0 clean · 1 findings at or above --fail-on · 2 usage, config or setup problem.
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
  update: { type: "boolean" },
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
 * @param {{ log?: (line: string) => void, cwd?: string, env?: Record<string, string | undefined> }} [io]
 * @returns {Promise<number>} exit code
 */
export async function main(argv, { log = console.log, cwd = process.cwd(), env = process.env } = {}) {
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

  const config = () => buildConfig(values, args[0], cwd, env);
  try {
    switch (command) {
      case "install":
        return runInstall({ ...installOptions(values), dryRun: values["dry-run"], force: values.force, log, cwd });
      case "uninstall":
        return runUninstall({ agents: list(values.agents), dirs: values.dir ?? [], project: values.project, log, cwd });
      case "init":
        return runInit({ cwd, force: values.force, log });
      case "browsers":
        return installBrowsers(args.length ? args : ["chromium", "webkit"], { withDeps: values["with-deps"] });
      case "rules":
        return printRules(log);
      case "doctor":
        return await runDoctor(await config(), { log });
      case "login":
        return await runLogin(await config(), { log, cwd, out: values["storage-state"], route: values.route });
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
        const resolved = await buildConfig(values, undefined, cwd, env);
        return await runContentDiff(resolved, { baselineUrl: args[0], candidateUrl: args[1], log });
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
    if (error instanceof ConfigError || error instanceof SetupError) {
      log(error.message);
      return 2;
    }
    throw error;
  }
}

/** Runs the configured checks into one run, so HTML/JUnit/SARIF cover everything. */
export async function runAll(config, { log = console.log, update = false, only = [] } = {}) {
  const run = createRun(config, readPackageVersion());
  const checks = CHECK_ORDER.filter((check) => config.checks.includes(check));
  log(`qa-sweep ${readPackageVersion()} · ${config.baseUrl} · checks: ${checks.join(", ")}`);
  for (const check of checks) {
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

/** Config file first, then CLI flags on top; relative paths resolve against cwd. */
export async function buildConfig(values, url, cwd, env = process.env) {
  const { config } = await loadConfig({ cwd, path: values.config, env });
  if (url) config.baseUrl = url;
  if (values.routes) config.routes = parseRoutes(values.routes, cwd);
  if (values.engine) config.engines = values.engine === "both" ? ["chromium", "webkit"] : [values.engine];
  if (values.out) config.outDir = values.out;
  if (values.checks) config.checks = list(values.checks);
  if (values["fail-on"]) config.failOn = values["fail-on"];
  if (values.reporter) config.reporters = list(values.reporter);
  if (values.baseline) config.baseline = values.baseline;
  if (values["only-new"]) config.onlyNew = true;
  if (values.workers) config.workers = Number(values.workers);
  if (values.orientation) config.orientation = values.orientation;
  if (values["pseudo-locale"]) config.pseudoLocale = values["pseudo-locale"];
  if (values["storage-state"]) config.auth = { ...config.auth, storageState: values["storage-state"] };
  if (values["no-screenshots"]) config.screenshots = false;
  validateConfig(config);
  if (config.onlyNew && !config.baseline) throw new ConfigError("--only-new needs --baseline <results.json>.");

  config.outDir = resolve(cwd, config.outDir);
  if (config.baseline) {
    config.baseline = resolve(cwd, config.baseline);
    loadBaseline(config.baseline);
  }
  if (config.auth?.storageState) config.auth.storageState = resolve(cwd, config.auth.storageState);
  config.visual.baselineDir = resolve(cwd, config.visual.baselineDir);
  return config;
}

function parseRoutes(value, cwd) {
  const file = resolve(cwd, value);
  if (value.endsWith(".json")) {
    if (!existsSync(file)) throw new ConfigError(`Routes file not found: ${file}`);
    return JSON.parse(readFileSync(file, "utf8"));
  }
  return list(value);
}
