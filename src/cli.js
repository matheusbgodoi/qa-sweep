import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { runContentDiff } from "./commands/content-diff.js";
import { runDoctor } from "./commands/doctor.js";
import { runInit } from "./commands/init.js";
import { readPackageVersion, runInstall, runUninstall } from "./commands/install.js";
import { runLayout } from "./commands/layout.js";
import { runRedirects } from "./commands/redirects.js";
import { runStates } from "./commands/states.js";
import { installBrowsers, SetupError } from "./lib/browser.js";
import { ConfigError, loadConfig, validateConfig } from "./lib/config.js";

export const HELP = `qa-sweep — evidence-first QA for web apps, plus a portable agent skill.

Usage
  qa-sweep install [--agents claude,codex,...] [--dir <path>] [--project] [--force] [--dry-run]
  qa-sweep uninstall [--agents ...] [--dir <path>] [--project]
  qa-sweep init [--force]                      write qa-sweep.config.json
  qa-sweep browsers [chromium] [webkit] [--with-deps]  download the browsers matching qa-sweep's Playwright
  qa-sweep doctor [url]                        check Playwright, browsers and the server
  qa-sweep layout [url]                        routes × device profiles: overflow, tap targets, iOS zoom, fixed bars, clipped text, console
  qa-sweep states [url] [--only a,b]           dialogs, sheets and menus opened by interaction
  qa-sweep redirects [url]                     status codes and Location headers
  qa-sweep content-diff <baseline> <candidate> visible-text diff between two servers
  qa-sweep all [url]                           redirects + layout + states

Options
  -c, --config <file>      config file (default: ./qa-sweep.config.json)
  -r, --routes <list|file> comma-separated paths or a JSON array file
  -e, --engine <name>      chromium | webkit | both
  -o, --out <dir>          output directory (default: qa-results)
      --no-screenshots     measure only (much faster on re-checks)
  -h, --help               show this help
  -v, --version            show the version

Exit code is 0 when clean and 1 when anything needs action, so every command works in CI.
Docs: https://github.com/matheusbgodoi/qa-sweep`;

const OPTIONS = {
  config: { type: "string", short: "c" },
  routes: { type: "string", short: "r" },
  engine: { type: "string", short: "e" },
  out: { type: "string", short: "o" },
  "no-screenshots": { type: "boolean" },
  only: { type: "string" },
  agents: { type: "string" },
  dir: { type: "string", multiple: true },
  project: { type: "boolean" },
  force: { type: "boolean" },
  "dry-run": { type: "boolean" },
  "with-deps": { type: "boolean" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
};

/**
 * @param {string[]} argv arguments after the executable
 * @param {{ log?: (line: string) => void, cwd?: string }} [io]
 * @returns {Promise<number>} exit code
 */
export async function main(argv, { log = console.log, cwd = process.cwd() } = {}) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  } catch (error) {
    log(`${error.message}\n\n${HELP}`);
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

  const list = (value) =>
    value
      ? value
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
  try {
    switch (command) {
      case "install":
        return runInstall({
          agents: list(values.agents),
          dirs: values.dir ?? [],
          project: values.project,
          force: values.force,
          dryRun: values["dry-run"],
          log,
          cwd,
        });
      case "uninstall":
        return runUninstall({ agents: list(values.agents), dirs: values.dir ?? [], project: values.project, log, cwd });
      case "init":
        return runInit({ cwd, force: values.force, log });
      case "browsers":
        return installBrowsers(args.length ? args : ["chromium", "webkit"], { withDeps: values["with-deps"] });
      case "doctor":
        return await runDoctor(buildConfig(values, args[0], cwd), { log });
      case "layout":
        return await runLayout(buildConfig(values, args[0], cwd), { log });
      case "states":
        return await runStates(buildConfig(values, args[0], cwd), { only: list(values.only), log });
      case "redirects":
        return await runRedirects(buildConfig(values, args[0], cwd), { log });
      case "content-diff": {
        if (args.length < 2) {
          log("content-diff needs <baseline-url> <candidate-url>");
          return 2;
        }
        return await runContentDiff(buildConfig(values, undefined, cwd), {
          baselineUrl: args[0],
          candidateUrl: args[1],
          log,
        });
      }
      case "all": {
        const config = buildConfig(values, args[0], cwd);
        const codes = [
          await runRedirects(config, { log }),
          await runLayout(config, { log }),
          await runStates(config, { log }),
        ];
        return codes.some((code) => code !== 0) ? 1 : 0;
      }
      default:
        log(`Unknown command: ${command}\n\n${HELP}`);
        return 2;
    }
  } catch (error) {
    if (error instanceof ConfigError || error instanceof SetupError) {
      log(error.message);
      return 2;
    }
    throw error;
  }
}

/** Config file first, then CLI flags on top. */
function buildConfig(values, url, cwd) {
  const { config } = loadConfig({ cwd, path: values.config });
  if (url) config.baseUrl = url;
  if (values.routes) config.routes = parseRoutes(values.routes, cwd);
  if (values.engine) config.engines = values.engine === "both" ? ["chromium", "webkit"] : [values.engine];
  if (values.out) config.outDir = values.out;
  if (values["no-screenshots"]) config.screenshots = false;
  config.outDir = resolve(cwd, config.outDir);
  validateConfig(config);
  return config;
}

function parseRoutes(value, cwd) {
  const file = resolve(cwd, value);
  if (value.endsWith(".json") && existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
  return value
    .split(",")
    .map((route) => route.trim())
    .filter(Boolean);
}
