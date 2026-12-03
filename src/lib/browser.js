import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);

/** Loads Playwright lazily so `install`, `init` and `--help` work without it. */
export function loadPlaywright() {
  try {
    return require("playwright");
  } catch {
    throw new SetupError("Playwright is not installed. Run: npm install qa-sweep (it brings Playwright along).");
  }
}

/** A problem the user fixes with one command; the CLI prints it without a stack trace. */
export class SetupError extends Error {
  name = "SetupError";
}

/** The Playwright copy qa-sweep resolves — its browsers must match its version exactly. */
export function playwrightInfo() {
  const packageJson = require.resolve("playwright/package.json");
  return { version: require(packageJson).version, cliPath: join(dirname(packageJson), "cli.js") };
}

/**
 * Downloads the browsers for qa-sweep's own Playwright version. A plain
 * `npx playwright install` can resolve a different Playwright version (npx
 * fetches the latest), whose browser builds this copy cannot launch.
 *
 * @param {string[]} engines
 * @param {{ withDeps?: boolean }} [options]
 * @returns {number} exit code
 */
export function installBrowsers(engines, { withDeps = false } = {}) {
  const { cliPath } = playwrightInfo();
  const args = [cliPath, "install", ...(withDeps ? ["--with-deps"] : []), ...engines];
  return spawnSync(process.execPath, args, { stdio: "inherit" }).status ?? 1;
}

/**
 * Fails fast when nothing answers at the URL: otherwise every route × profile
 * becomes its own "connection refused" finding and the real cause is buried.
 *
 * @param {string} url
 * @param {typeof fetch} [fetchImpl]
 */
export async function assertServerReachable(url, fetchImpl = fetch) {
  try {
    await fetchImpl(url, { redirect: "manual", signal: AbortSignal.timeout(10000) });
  } catch {
    throw new SetupError(`Nothing is answering at ${url}. Start the app first (production build), then rerun.`);
  }
}

async function launch(engine, engineName) {
  try {
    return await engine.launch();
  } catch (error) {
    if (/Executable doesn't exist/.test(String(error?.message)))
      throw new SetupError(
        `The ${engineName} browser for Playwright ${playwrightInfo().version} is not installed. Run: npx qa-sweep browsers`,
      );
    throw error;
  }
}

/**
 * A browser that relaunches itself.
 *
 * Long sweeps (dozens of contexts, hundreds of screenshots) eventually kill the
 * browser process. Without this, a 40-minute run dies at minute 30 and returns
 * nothing. Every caller asks for `get()` and always receives a live browser.
 *
 * @param {"chromium"|"webkit"} engineName
 */
export async function createResilientBrowser(engineName) {
  const engine = loadPlaywright()[engineName];
  if (!engine) throw new Error(`Unknown engine: ${engineName}`);
  let browser = await launch(engine, engineName);
  return {
    async get() {
      if (!browser.isConnected()) browser = await launch(engine, engineName);
      return browser;
    },
    async close() {
      await browser.close().catch(() => {});
    },
  };
}

/**
 * Creates a context with the QA hygiene every run needs: auth, pre-seeded
 * storage, same-origin headers and the WebKit CSP fix.
 *
 * @param {import("playwright").Browser} browser
 * @param {Record<string, any>} contextOptions
 * @param {Record<string, any>} config
 * @param {{ intercept?: boolean }} [options] intercept=false keeps the HTTP cache intact (performance runs)
 */
export async function createQaContext(browser, contextOptions, config, { intercept = true } = {}) {
  const auth = config.auth ?? {};
  const origin = safeOrigin(config.baseUrl);
  if (auth.storageState && !existsSync(auth.storageState))
    throw new SetupError(`auth.storageState not found: ${auth.storageState}. Create it with: npx qa-sweep login`);
  const context = await browser.newContext({
    ...contextOptions,
    ...(auth.storageState ? { storageState: auth.storageState } : {}),
    ...(auth.httpCredentials ? { httpCredentials: { ...auth.httpCredentials, origin } } : {}),
  });

  const headers = auth.headers ?? {};
  const strip = intercept && config.stripUpgradeInsecureRequests;
  const addHeaders = Object.keys(headers).length > 0;
  if (strip || addHeaders)
    await context.route("**/*", (route) => handleRoute(route, { origin, headers, strip, addHeaders }));

  const entries = Object.entries(config.localStorage ?? {});
  if (entries.length) {
    await context.addInitScript((pairs) => {
      try {
        for (const [key, value] of pairs) localStorage.setItem(key, value);
      } catch {
        /* storage blocked: the page renders its first-visit UI and the report shows it */
      }
    }, entries);
  }
  return context;
}

/**
 * One handler for every request:
 * - auth headers go ONLY to the app's own origin, never to analytics or CDNs;
 * - documents lose `upgrade-insecure-requests` (see stripUpgradeInsecureRequests).
 */
async function handleRoute(route, { origin, headers, strip, addHeaders }) {
  const request = route.request();
  const merged = addHeaders && safeOrigin(request.url()) === origin ? { ...request.headers(), ...headers } : undefined;
  if (!strip || request.resourceType() !== "document") return route.continue(merged ? { headers: merged } : undefined);
  try {
    // maxRedirects: 0 hands 3xx responses back to the browser, so it follows
    // them itself and page.url() still reveals the redirect. Following them
    // here would silently serve the target's body under the original URL.
    const response = await route.fetch({ maxRedirects: 0, ...(merged ? { headers: merged } : {}) });
    const responseHeaders = { ...response.headers() };
    const csp = responseHeaders["content-security-policy"];
    if (csp) responseHeaders["content-security-policy"] = removeCspDirective(csp, "upgrade-insecure-requests");
    await route.fulfill({ response, headers: responseHeaders });
  } catch {
    await route.continue(merged ? { headers: merged } : undefined).catch(() => {});
  }
}

/**
 * Removes only `upgrade-insecure-requests`, only from document responses.
 *
 * WebKit honours that directive on http://localhost and upgrades CSS, JS and
 * fonts to HTTPS, which fail with a TLS error: the page renders unstyled and
 * every WebKit finding becomes a false positive. Chromium exempts localhost, so
 * the symptom looks like a Safari bug. The rest of the CSP stays in force.
 *
 * @param {import("playwright").BrowserContext} context
 */
export async function stripUpgradeInsecureRequests(context) {
  await context.route("**/*", (route) =>
    handleRoute(route, { origin: null, headers: {}, strip: true, addHeaders: false }),
  );
}

/** @param {string} url */
export function safeOrigin(url) {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/**
 * Runs `task` over `items` with at most `limit` in flight, preserving order.
 *
 * @template T, R
 * @param {T[]} items
 * @param {number} limit
 * @param {(item: T, index: number) => Promise<R>} task
 * @returns {Promise<R[]>}
 */
export async function mapPool(items, limit, task) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return results;
}

/**
 * @param {string} csp
 * @param {string} directive
 */
export function removeCspDirective(csp, directive) {
  return csp
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part && part.toLowerCase() !== directive)
    .join("; ");
}

/**
 * Navigates and waits for a usable layout without hanging on pages that poll.
 *
 * @param {import("playwright").Page} page
 * @param {string} url
 * @param {{ navigationTimeoutMs: number, networkIdleTimeoutMs: number, settleMs: number }} config
 */
export async function gotoAndSettle(page, url, config) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: config.navigationTimeoutMs });
  if (config.networkIdleTimeoutMs > 0)
    await page.waitForLoadState("networkidle", { timeout: config.networkIdleTimeoutMs }).catch(() => {});
  await page.waitForTimeout(config.settleMs);
}

/** @param {import("playwright").Page} page */
export function collectPageErrors(page) {
  const errors = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text().slice(0, 200));
  });
  page.on("pageerror", (error) => errors.push(`pageerror: ${String(error).slice(0, 200)}`));
  return errors;
}

/** @param {string} baseUrl @param {string} route */
export function joinUrl(baseUrl, route) {
  return baseUrl.replace(/\/+$/, "") + route;
}

/** "/" → "home", "/a/b?x=1" → "a_b" */
export function routeSlug(route) {
  const path = route.split(/[?#]/)[0].replace(/^\/+|\/+$/g, "");
  return path ? path.replace(/[^a-zA-Z0-9-_]+/g, "_") : "home";
}
