import { readFileSync } from "node:fs";
import { createResilientBrowser, playwrightInfo, SetupError } from "../lib/browser.js";
import { createAppFetch } from "../lib/http.js";
import { preflightStyles } from "../lib/preflight.js";

/**
 * Checks that Playwright and the browser binaries are present, and that the
 * target server answers. Prints the fix for each problem.
 *
 * @param {{ baseUrl: string, engines: string[] }} config
 * @param {{ log?: (line: string) => void, fetchImpl?: typeof fetch }} [io]
 */
export async function runDoctor(config, { log = console.log, fetchImpl = fetch } = {}) {
  let problems = 0;
  const nodeProblem = nodeVersionProblem(process.version, enginesRange());
  if (nodeProblem) problems++;
  log(nodeProblem ? `✗ ${nodeProblem}` : `✓ node ${process.version}`);

  let version = null;
  try {
    version = playwrightInfo().version;
    log(`✓ playwright ${version}`);
  } catch {
    problems++;
    log("✗ playwright is not installed — run: npm install qa-sweep");
  }

  // Launching is the only reliable check: headless runs use a separate
  // browser build from the one `executablePath()` reports.
  if (version) {
    for (const engine of ["chromium", "webkit"]) {
      const needed = config.engines.includes(engine);
      try {
        const browser = await createResilientBrowser(engine);
        await browser.close();
        log(`✓ ${engine} launches`);
      } catch (error) {
        if (needed) problems++;
        log(
          `${needed ? "✗" : "•"} ${engine}: ${error instanceof SetupError ? error.message : String(error).split("\n")[0]}`,
        );
      }
    }
  }

  let answering = false;
  try {
    const response = await createAppFetch(config, { fetchImpl })(config.baseUrl, {
      redirect: "manual",
      timeoutMs: 5000,
      maxBodyBytes: 0,
    });
    answering = true;
    log(`✓ ${config.baseUrl} answered ${response.status}`);
  } catch {
    problems++;
    log(`✗ ${config.baseUrl} is not answering — start the app (see the skill's "Serve it like production" step)`);
  }
  if (answering && version) problems += await checkStyles(config, log);

  log(problems === 0 ? "\n✓ Ready." : `\n✗ ${problems} problem(s).`);
  return problems === 0 ? 0 : 1;
}

/** package.json `engines.node`, e.g. ">=22.12". */
function enginesRange() {
  return JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).engines.node;
}

/**
 * Compares a Node version with a ">=X.Y[.Z]" range (the only form qa-sweep
 * uses). Returns the problem as a sentence, or null when the version is enough.
 *
 * @param {string} version e.g. "v22.12.0"
 * @param {string} range e.g. ">=22.12"
 */
export function nodeVersionProblem(version, range) {
  const parts = (text) => (text.match(/\d+(\.\d+)*/)?.[0] ?? "0").split(".").map(Number);
  const actual = parts(version);
  const minimum = parts(range);
  for (let i = 0; i < 3; i++) {
    const difference = (actual[i] ?? 0) - (minimum[i] ?? 0);
    if (difference > 0) return null;
    if (difference < 0)
      return `qa-sweep needs Node ${range}; this is ${version}. Install a current LTS from nodejs.org.`;
  }
  return null;
}

/** The preflight every browser sweep runs: do the app's styles load? Returns the number of problems. */
async function checkStyles(config, log) {
  let browser;
  try {
    browser = await createResilientBrowser("chromium");
    await preflightStyles(null, "chromium", browser, config);
    log("✓ styles load");
    return 0;
  } catch (error) {
    log(`✗ ${error instanceof SetupError ? error.message : String(error).split("\n")[0]}`);
    return 1;
  } finally {
    await browser?.close();
  }
}
