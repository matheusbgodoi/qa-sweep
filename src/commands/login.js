import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { createInterface } from "node:readline/promises";
import { createQaContext, gotoAndSettle, joinUrl, loadPlaywright, SetupError } from "../lib/browser.js";
import { ConfigError } from "../lib/config.js";
import { routeFromUrl } from "../lib/urls.js";

export const DEFAULT_STATE_PATH = ".auth/qa-sweep.json";
/** Where buildConfig records the config file's path (a symbol: ignored by JSON and the schema). */
export const CONFIG_SOURCE = Symbol.for("qa-sweep.configSource");
const DEFAULT_WAIT_MS = 300_000;
const COOKIE_POLL_MS = 500;

/**
 * Signs in once and saves cookies + localStorage as a Playwright storageState
 * file (mode 0600). Point `auth.storageState` at it afterwards.
 *
 * - `scripted` (or `auth.login` set and no TTY): runs `auth.login.steps`
 *   headless and checks `auth.login.success`; no human needed.
 * - `untilUrl` / `untilCookie`: a person signs in in the visible browser; the
 *   session is saved as soon as the URL matches / the cookie exists.
 * - otherwise, on a terminal: a person signs in and presses Enter.
 * Without a terminal and without one of these, it refuses at once (exit 2)
 * instead of waiting forever. Nothing is written unless sign-in completed.
 *
 * storageState does not include sessionStorage: apps that keep the session
 * there need a `localStorage`/init-script workaround or a test login route.
 *
 * @param {Record<string, any>} config
 * @param {{ log?: (line: string) => void, cwd?: string, out?: string, route?: string, untilUrl?: string,
 *   untilCookie?: string, timeoutMs?: number, scripted?: boolean, input?: NodeJS.ReadableStream,
 *   interactive?: boolean }} [io]
 */
export async function runLogin(
  config,
  {
    log = console.log,
    cwd = process.cwd(),
    out,
    route,
    untilUrl,
    untilCookie,
    timeoutMs,
    scripted = false,
    input = process.stdin,
    interactive = Boolean(process.stdin.isTTY),
  } = {},
) {
  const script = config.auth?.login ?? null;
  const useScript = scripted || (Boolean(script) && !interactive && !untilUrl && !untilCookie);
  if (useScript && !script)
    throw new ConfigError("--scripted needs auth.login { route, steps, success } in the config.");
  if (!useScript && !interactive && !untilUrl && !untilCookie) throw new SetupError(NO_TTY_HELP);

  const target = resolve(cwd, out ?? (useScript ? script.stateFile : config.auth?.storageState) ?? DEFAULT_STATE_PATH);
  const browser = await launchChromium({ headless: useScript });
  try {
    // A login context never loads the state it is about to write.
    const context = await createQaContext(browser, useScript ? {} : { viewport: null }, {
      ...config,
      auth: { ...config.auth, storageState: null },
    });
    const page = await context.newPage();
    if (useScript) {
      await runLoginScript(page, script, config);
    } else {
      const url = joinUrl(config.baseUrl, route ?? script?.route ?? "/");
      await page.goto(url).catch(() => {});
      log(`→ Sign in in the browser window (${url}).`);
      const signedIn = untilUrl
        ? waitForUrl(page, new RegExp(untilUrl), timeoutMs ?? DEFAULT_WAIT_MS)
        : untilCookie
          ? waitForCookie(context, untilCookie, timeoutMs ?? DEFAULT_WAIT_MS)
          : waitForEnter(input);
      await Promise.race([signedIn, browserClosed(browser)]);
    }
    saveState(target, await context.storageState());
  } finally {
    await browser.close().catch(() => {});
  }
  log(`✓ Session saved to ${target}`);
  log(
    `  Use it with:  "auth": { "storageState": "${relativeHint(cwd, target)}" }   or  --storage-state ${relativeHint(cwd, target)}`,
  );
  if (!isGitIgnored(cwd, target))
    log(
      "! This file holds live session cookies. Add it to .gitignore (e.g. a line with `.auth/`) and never commit it.",
    );
  return 0;
}

const NO_TTY_HELP = `qa-sweep login needs a person at a terminal, and this one is not interactive (agent, CI or piped stdin).
Choose one:
  • qa-sweep login --scripted                  sign in with auth.login steps from the config (credentials via \${ENV})
  • qa-sweep login --until-url '<regex>'       a person signs in in the visible browser; saved when the URL matches
  • qa-sweep login --until-cookie <name>       … saved when the session cookie exists
  • run qa-sweep login in your own terminal and press Enter when signed in
  • or skip login: auth.headers, auth.httpCredentials or a test login route`;

async function launchChromium({ headless }) {
  const { chromium } = loadPlaywright();
  try {
    return await chromium.launch({ headless });
  } catch (error) {
    throw new SetupError(
      `Could not open ${headless ? "Chromium" : "a visible Chromium window"}: ${String(error).split("\n")[0]}\nRun: npx qa-sweep browsers chromium`,
    );
  }
}

/** Rejects when the person closes the browser before the session is saved. */
function browserClosed(browser) {
  const closed = new Promise((_, reject) =>
    browser.once("disconnected", () =>
      reject(new SetupError("The browser was closed before sign-in completed; nothing was saved.")),
    ),
  );
  closed.catch(() => {});
  return closed;
}

async function waitForUrl(page, pattern, timeoutMs) {
  try {
    await page.waitForURL((url) => pattern.test(url.href), { timeout: timeoutMs });
  } catch (error) {
    throw waitFailure(
      error,
      `No page matched --until-url ${pattern.source} within ${timeoutMs} ms; nothing was saved.`,
    );
  }
}

async function waitForCookie(context, name, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const cookies = await context.cookies().catch(() => {
      throw new SetupError("The browser was closed before sign-in completed; nothing was saved.");
    });
    if (cookies.some((cookie) => cookie.name === name)) return;
    await new Promise((done) => setTimeout(done, COOKIE_POLL_MS));
  }
  throw new SetupError(`Cookie "${name}" did not appear within ${timeoutMs} ms; nothing was saved.`);
}

/** Enter on the terminal; end of input (Ctrl-D, closed pipe) is a refusal, not a success. */
async function waitForEnter(input) {
  const rl = createInterface({ input, output: process.stdout });
  const ended = new Promise((_, reject) =>
    rl.once("close", () => reject(new SetupError("Input closed before sign-in was confirmed; nothing was saved."))),
  );
  try {
    await Promise.race([rl.question("  Press Enter here when you are signed in… "), ended]);
  } finally {
    rl.close();
  }
}

const waitFailure = (error, message) =>
  error?.name === "TimeoutError"
    ? new SetupError(message)
    : new SetupError(`Sign-in did not complete: ${error.message}`);

/**
 * Runs `auth.login` on its route and checks the success condition. A failed
 * sign-in is a SetupError (exit 2): auditing /login N times is never useful.
 *
 * @param {import("playwright").Page} page
 * @param {{ route: string, steps: Array<Record<string, any>>, success: { notPath?: string, selector?: string }, timeoutMs: number }} script
 * @param {Record<string, any>} config
 */
export async function runLoginScript(page, script, config) {
  await gotoAndSettle(page, joinUrl(config.baseUrl, script.route), config);
  const rawConfig = readRawConfig(config);
  for (const [index, step] of script.steps.entries()) {
    try {
      await runLoginStep(page, step, { config, rawConfig, timeoutMs: script.timeoutMs });
    } catch (error) {
      if (error instanceof ConfigError) throw error;
      throw new SetupError(`auth.login.steps[${index}] failed: ${String(error.message).split("\n")[0]}`);
    }
  }
  await waitForSuccess(page, script, config);
}

async function runLoginStep(page, step, { config, rawConfig, timeoutMs }) {
  if ("wait" in step) return page.waitForTimeout(step.wait);
  if ("press" in step) return page.keyboard.press(step.press);
  if ("goto" in step) return gotoAndSettle(page, joinUrl(config.baseUrl, step.goto), config);
  if ("click" in step) return locateTarget(page, step.click).click({ timeout: timeoutMs });
  if ("fill" in step) {
    const field = locateTarget(page, step.fill);
    await field.waitFor({ state: "visible", timeout: timeoutMs });
    if ((await field.getAttribute("type"))?.toLowerCase() === "password") assertNotLiteral(step.value, rawConfig);
    return field.fill(step.value, { timeout: timeoutMs });
  }
  if ("expect" in step) return expectOnPage(page, step.expect, config, timeoutMs);
  throw new ConfigError(
    `auth.login.steps supports click, fill, press, wait, goto and expect; got ${Object.keys(step)}`,
  );
}

async function expectOnPage(page, expectation, config, timeoutMs) {
  if (expectation.visible)
    await locateTarget(page, expectation.visible).waitFor({ state: "visible", timeout: timeoutMs });
  if (expectation.hidden) await locateTarget(page, expectation.hidden).waitFor({ state: "hidden", timeout: timeoutMs });
  if (expectation.text)
    await page.getByText(expectation.text, { exact: false }).first().waitFor({ state: "visible", timeout: timeoutMs });
  if (expectation.url) {
    const glob = new RegExp(`^${expectation.url.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`);
    await page.waitForURL((url) => glob.test(routeFromUrl(url.href, config.baseUrl) ?? ""), { timeout: timeoutMs });
  }
}

/** A target from the config: `css`, `role` (+ `name`) or `text`. Scope `css` to the form: pages often show two. */
function locateTarget(page, target) {
  if (target.css) return page.locator(target.css).first();
  if (target.role)
    return page.getByRole(/** @type {any} */ (target.role), target.name ? { name: target.name } : {}).first();
  return page.getByText(target.text, { exact: false }).first();
}

/** Waits for every configured success condition; a timeout means sign-in failed. */
async function waitForSuccess(page, script, config) {
  const { notPath, selector } = script.success;
  const deadline = Date.now() + script.timeoutMs;
  const done = async () => {
    const route = routeFromUrl(page.url(), config.baseUrl);
    const left = !notPath || (route !== null && route.split(/[?#]/)[0] !== notPath);
    const shown =
      !selector ||
      (await page
        .locator(selector)
        .first()
        .isVisible()
        .catch(() => false));
    return left && shown;
  };
  while (!(await done())) {
    if (Date.now() > deadline)
      throw new SetupError(
        `Scripted login did not succeed within ${script.timeoutMs} ms (now on ${page.url()}): ` +
          `${notPath ? `expected to leave ${notPath}` : ""}${notPath && selector ? " and " : ""}${selector ? `expected ${selector} to be visible` : ""}. ` +
          "Check the credentials in the environment and that each fill target is scoped to the sign-in form.",
      );
    await page.waitForTimeout(250);
  }
}

/** The config file's text, to tell a literal password from one interpolated from ${ENV}. */
function readRawConfig(config) {
  const source = config[CONFIG_SOURCE];
  return source && existsSync(source) ? readFileSync(source, "utf8") : null;
}

/** Refuses a password typed into the config file: it must come from ${ENV}. The value is never printed. */
function assertNotLiteral(value, rawConfig) {
  if (!rawConfig || !value) return;
  const quoted = [JSON.stringify(value), `'${value}'`, `\`${value}\``];
  if (quoted.some((literal) => rawConfig.includes(literal)))
    throw new ConfigError(
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the message shows the placeholder syntax.
      'auth.login fills a password field with a literal value from the config file. Use an environment variable, e.g. "value": "${QA_PASSWORD}".',
    );
}

/** Writes the state atomically with owner-only permissions: a partial or world-readable session never exists. */
function saveState(target, state) {
  mkdirSync(dirname(target), { recursive: true });
  const temporary = `${target}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(state, null, 2), { mode: 0o600 });
  renameSync(temporary, target);
}

const relativeHint = (cwd, path) => {
  const rel = relative(cwd, path);
  return rel && !rel.startsWith("..") ? rel.split(sep).join("/") : path;
};

/** Best-effort: looks for a .gitignore line covering the file or its first folder. */
function isGitIgnored(cwd, target) {
  const file = join(cwd, ".gitignore");
  if (!existsSync(file)) return false;
  const rel = relativeHint(cwd, target);
  const first = rel.split("/")[0];
  return readFileSync(file, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^\//, ""))
    .some((line) => line === rel || line === first || line === `${first}/` || line === `${first}/*`);
}
