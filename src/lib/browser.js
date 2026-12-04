import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { installDomHelpers } from "../probes/dom-helpers.js";
import { listenForPageErrors } from "../signals/console.js";
import { createAppFetch } from "./http.js";
import { InterruptedError, isInterrupted, onInterrupt } from "./interrupt.js";
import { isFirstParty, isLoopbackOrPrivateHost, safeOrigin } from "./urls.js";

export { joinUrl, routeSlug, safeOrigin } from "./urls.js";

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
 * Any HTTP answer counts. With `config`, the probe goes through the
 * origin-scoped client (auth on the baseUrl origin only).
 *
 * @param {string} url
 * @param {typeof fetch} [fetchImpl]
 * @param {Record<string, any>} [config]
 */
export async function assertServerReachable(url, fetchImpl = fetch, config = { baseUrl: url }) {
  try {
    await createAppFetch(config, { fetchImpl })(url, { redirect: "manual", maxBodyBytes: 0 });
  } catch {
    throw new SetupError(`Nothing is answering at ${url}. Start the app first (production build), then rerun.`);
  }
}

/** Chromium flags for classic scrollbars: they take layout space, like Windows/Linux desktops. */
const CLASSIC_SCROLLBAR_OPTIONS = {
  ignoreDefaultArgs: ["--hide-scrollbars"],
  args: ["--disable-features=OverlayScrollbar,OverlayScrollbars"],
};

/** Extra launch args for the test suite only (e.g. local-network flags); never set in production. */
function testLaunchArgs() {
  const value = process.env.QA_SWEEP_TEST_LAUNCH_ARGS;
  return value ? value.split(/\s+/).filter(Boolean) : [];
}

/** qa-sweep handles SIGINT / SIGTERM itself (src/lib/interrupt.js): the browser must not die under a live run. */
const SIGNALS_HANDLED_BY_QA_SWEEP = { handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false };

function launchOptions(engineName, classicScrollbars) {
  if (engineName !== "chromium") return SIGNALS_HANDLED_BY_QA_SWEEP;
  const base = classicScrollbars ? CLASSIC_SCROLLBAR_OPTIONS : { args: [] };
  const args = mergeDisabledFeatures([...base.args, ...testLaunchArgs()]);
  return { ...SIGNALS_HANDLED_BY_QA_SWEEP, ...base, ...(args.length ? { args } : {}) };
}

/** Chromium honours only the last --disable-features flag: merge them into one. */
function mergeDisabledFeatures(args) {
  const prefix = "--disable-features=";
  const features = args.filter((a) => a.startsWith(prefix)).flatMap((a) => a.slice(prefix.length).split(","));
  const others = args.filter((a) => !a.startsWith(prefix));
  return features.length ? [...others, `${prefix}${[...new Set(features)].join(",")}`] : others;
}

async function launch(engine, engineName, options) {
  try {
    return await engine.launch(options);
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
 * Concurrent callers share one relaunch, and `close()` closes every browser
 * ever launched. After SIGINT / SIGTERM nothing is relaunched: get() throws
 * InterruptedError and the browsers are closed.
 *
 * @param {"chromium"|"webkit"} engineName
 * @param {{ run?: { provenance?: Record<string, any> }, classicScrollbars?: boolean }} [options]
 *   run: records the browser version in `run.provenance.browsers`; classicScrollbars: Chromium only
 *   (layout, states and a11y pass `config.classicScrollbars`; visual, perf, links, seo and security never do)
 */
export async function createResilientBrowser(engineName, { run, classicScrollbars = false } = {}) {
  const engine = loadPlaywright()[engineName];
  if (!engine) throw new Error(`Unknown engine: ${engineName}`);
  const options = launchOptions(engineName, classicScrollbars);
  const launched = new Set();
  let launching = null;
  const relaunch = () => {
    if (isInterrupted()) return Promise.reject(new InterruptedError("the run was interrupted"));
    launching ??= launch(engine, engineName, options)
      .then((browser) => {
        launched.add(browser);
        if (run) {
          run.provenance ??= {};
          run.provenance.browsers = { ...run.provenance.browsers, [engineName]: browser.version() };
        }
        return browser;
      })
      .finally(() => {
        launching = null;
      });
    return launching;
  };
  let browser = await relaunch();
  const closeAll = () => Promise.all([...launched].map((b) => b.close().catch(() => {}))).then(() => {});
  const forget = onInterrupt(closeAll);
  return {
    async get() {
      if (!browser.isConnected()) browser = await relaunch();
      return browser;
    },
    async close() {
      forget();
      await closeAll();
    },
  };
}

/** Requests aborted by network.block / network.blockThirdParty: never someone else's failure. */
const blockedRequests = new WeakSet();

/**
 * True when qa-sweep itself aborted `request` (network.block,
 * network.blockThirdParty): failure listeners must not report it as broken.
 *
 * @param {import("playwright").Request} request
 */
export function wasBlockedByQaSweep(request) {
  return blockedRequests.has(request);
}

/**
 * Creates a context with the QA hygiene every run needs: auth, pre-seeded
 * storage and cookies, same-origin headers, third-party blocking, a fixed
 * clock / seeded Math.random when configured, the DOM helpers every probe
 * uses, and the WebKit CSP fix.
 *
 * Origins aborted by `network.blockThirdParty` / `network.block` are collected
 * in `context.__qaSweepBlocked` (a Set) for `row.blockedOrigins`.
 *
 * @param {import("playwright").Browser} browser
 * @param {Record<string, any>} contextOptions
 * @param {Record<string, any>} config
 * @param {{ intercept?: boolean }} [options] intercept=false keeps the server's real CSP and lets the
 *   browser load every response itself (header checks, performance: CDP throttling and transfer accounting)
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

  const blocked = new Set();
  context.__qaSweepBlocked = blocked;
  const engine = browser.browserType().name();
  const headers = Object.keys(auth.headers ?? {}).length ? auth.headers : null;
  // Chromium pauses every redirect hop for a CDP client: headers are decided hop by hop, without a pre-fetch.
  const headersPerHop = Boolean(headers && origin && engine === "chromium");
  if (headersPerHop) addHeadersPerHop(context, origin, headers);
  const rules = {
    origin,
    headers,
    routeHeaders: Boolean(headers && !headersPerHop),
    strip: Boolean(intercept && config.stripUpgradeInsecureRequests),
    shouldBlock: blockPredicate(config),
    blocked,
    engine,
    apiRequest: context.request,
  };
  if (rules.strip || rules.routeHeaders || rules.shouldBlock)
    await context.route("**/*", (route) => handleRoute(route, rules));

  await context.addInitScript(installDomHelpers);
  await seedContext(context, config, origin);
  return context;
}

/**
 * Chromium: adds `headers` to every request and every redirect hop on
 * `origin`, and removes them from a redirect hop that leaves it. Requests the
 * page itself sends to other origins go out untouched (its own Authorization
 * to its API stays). A CDP Fetch client sees each hop separately (Playwright's
 * route.continue() would apply its headers to every hop, and a pre-fetch would
 * send each request twice and distort timing). Every page the context opens
 * gets the hook before its first request; a popup the page opens itself may
 * load its first document without the headers (never with them on another
 * origin).
 */
function addHeadersPerHop(context, origin, headers) {
  const names = new Set(Object.keys(headers).map((name) => name.toLowerCase()));
  const added = Object.entries(headers).map(([name, value]) => ({ name, value: String(value) }));
  const hooks = new WeakMap();
  const hook = (page) => {
    if (!hooks.has(page)) hooks.set(page, hookPage(page));
    return hooks.get(page);
  };
  const hookPage = async (page) => {
    const cdp = await context.newCDPSession(page);
    cdp.on("Fetch.requestPaused", ({ requestId, request, redirectedRequestId }) => {
      const onOrigin = safeOrigin(request.url) === origin;
      const override =
        onOrigin || redirectedRequestId ? headersForHop(request.headers, names, onOrigin ? added : []) : null;
      cdp.send("Fetch.continueRequest", { requestId, ...(override ? { headers: override } : {}) }).catch(() => {});
    });
    await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] });
  };
  const newPage = context.newPage.bind(context);
  context.newPage = async (...args) => {
    const page = await newPage(...args);
    await hook(page);
    return page;
  };
  context.on("page", (page) => {
    hook(page).catch(() => {});
  });
}

/**
 * The header list for one hop: the request's own headers without the
 * configured names, plus `added`. Never Cookie: an explicit Cookie override
 * sticks to the request and would follow a redirect to another origin, while
 * the network stack attaches the right cookies to every hop by itself.
 */
function headersForHop(requestHeaders, names, added) {
  const kept = Object.entries(requestHeaders)
    .filter(([name]) => !names.has(name.toLowerCase()) && name.toLowerCase() !== "cookie")
    .map(([name, value]) => ({ name, value }));
  return [...kept, ...added];
}

/** localStorage, cookies, fixed clock and seeded Math.random. */
async function seedContext(context, config, origin) {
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
  const cookies = config.cookies ?? [];
  // url form: a host-only cookie of the baseUrl origin, never a domain wildcard.
  if (cookies.length && origin)
    await context.addCookies(cookies.map((c) => ({ name: c.name, value: c.value, url: `${origin}${c.path ?? "/"}` })));
  if (config.clock) await context.clock.setFixedTime(new Date(config.clock));
  if (config.seedRandom !== null && config.seedRandom !== undefined)
    await context.addInitScript(installSeededRandom, config.seedRandom);
}

/** Replaces Math.random with mulberry32(seed): the same sequence on every load. Runs in the page. */
function installSeededRandom(seed) {
  let state = seed >>> 0;
  Math.random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** null when nothing is blocked; else (url) → true for requests to abort. */
function blockPredicate(config) {
  const network = config.network ?? {};
  const patterns = (network.block ?? []).map((pattern) => new RegExp(pattern));
  const thirdParty = Boolean(network.blockThirdParty);
  if (!thirdParty && patterns.length === 0) return null;
  return (url) => {
    if (!/^https?:/.test(url)) return false;
    if (patterns.some((re) => re.test(url))) return true;
    return thirdParty && !isFirstParty(url, config.baseUrl, network.allowOrigins ?? []);
  };
}

/**
 * One handler for every request:
 * - blocked requests are aborted and their origin recorded;
 * - documents served over http on a loopback/private host lose
 *   `upgrade-insecure-requests` (see stripUpgradeInsecureRequests);
 * - outside Chromium, auth headers go ONLY to the app's own origin, never to
 *   analytics or CDNs. Such requests are fetched here without following
 *   redirects: Playwright never routes the later hops of a redirect again, and
 *   route.continue() applies its headers to every hop (D49).
 *   Chromium gets its headers per hop from addHeadersPerHop instead.
 */
async function handleRoute(route, rules) {
  const request = route.request();
  const url = request.url();
  if (rules.shouldBlock?.(url)) {
    const blockedOrigin = safeOrigin(url);
    if (blockedOrigin) rules.blocked.add(blockedOrigin);
    blockedRequests.add(request);
    return route.abort("blockedbyclient").catch(() => {});
  }
  const sameOrigin = rules.headers && safeOrigin(url) === rules.origin;
  const isDocument = request.resourceType() === "document";
  const strip = rules.strip && isDocument && servesLocally(url);
  if (!strip && !(rules.routeHeaders && sameOrigin)) return route.continue().catch(() => {});
  // WebKit cannot take a fulfilled redirect nor a rewritten navigation: a form post goes to the network as is.
  if (rules.engine === "webkit" && isDocument && !isReplayable(request)) return route.continue().catch(() => {});
  const merged = sameOrigin ? { ...request.headers(), ...rules.headers } : null;
  try {
    // maxRedirects: 0 hands 3xx responses back to the browser, so it follows
    // them itself and page.url() still reveals the redirect. Following them
    // here would silently serve the target's body under the original URL.
    const response = await route.fetch({ maxRedirects: 0, ...(merged ? { headers: merged } : {}) });
    if (isRedirect(response)) return await followRedirect(route, response, rules, merged);
    const responseHeaders = { ...response.headers() };
    const csp = responseHeaders["content-security-policy"];
    if (strip && csp) responseHeaders["content-security-policy"] = removeCspDirective(csp, "upgrade-insecure-requests");
    await route.fulfill({ response, headers: responseHeaders });
  } catch {
    // Never retry with the auth headers: continuing would let the browser follow a redirect with them.
    await route.continue().catch(() => {});
  }
}

const isRedirect = (response) => response.status() >= 300 && response.status() < 400 && response.headers().location;

const isReplayable = (request) => ["GET", "HEAD"].includes(request.method());

/**
 * Lets the browser follow a redirect the handler fetched. Chromium follows a
 * fulfilled 3xx itself, so each hop reaches the server once. WebKit refuses a
 * fulfilled 3xx (the navigation would hang until its timeout), so a GET or
 * HEAD hop is requested again with route.continue(), carrying the auth headers
 * only when every hop stays on the app's origin. Any other WebKit subresource
 * (a fetch POST) cannot be sent twice: its redirect chain is followed here and
 * the final answer fulfilled.
 */
async function followRedirect(route, response, rules, merged) {
  const request = route.request();
  if (rules.engine !== "webkit") return route.fulfill({ response });
  if (isReplayable(request)) {
    const keepHeaders = merged && (await chainStaysOnOrigin(route, response, rules.origin, merged));
    return route.continue(keepHeaders ? { headers: merged } : undefined);
  }
  // A hop that fails fails the request: continuing would send the POST a second time.
  const final = await followChainLikeABrowser(route, response, rules).catch(() => null);
  return final ? route.fulfill({ response: final }) : route.abort("failed");
}

const MAX_REDIRECT_HOPS = 10;

/** Walks the redirect chain (GET, same headers) and says whether it ends without leaving `origin`. */
async function chainStaysOnOrigin(route, response, origin, headers) {
  let url = route.request().url();
  let hop = response;
  for (let count = 0; count < MAX_REDIRECT_HOPS; count++) {
    if (!isRedirect(hop)) return true;
    url = new URL(hop.headers().location, url).href;
    if (safeOrigin(url) !== origin) return false;
    hop = await route.fetch({ url, maxRedirects: 0, headers, method: "GET" });
  }
  return false;
}

/**
 * Follows a non-replayable request's redirects the way the browser would: a
 * 303, or a 301/302 answering a POST, becomes a bodiless GET; a 307/308 resends
 * the method and body. The auth headers go only to hops on the app's origin.
 * Returns the final answer, or null after too many hops.
 */
async function followChainLikeABrowser(route, response, rules) {
  const request = route.request();
  const pageHeaders = withoutNames(request.headers(), Object.keys(rules.headers ?? {}));
  let url = request.url();
  let method = request.method();
  let postData = request.postDataBuffer() ?? undefined;
  let hop = response;
  for (let count = 0; count < MAX_REDIRECT_HOPS; count++) {
    if (!isRedirect(hop)) return hop;
    url = new URL(hop.headers().location, url).href;
    if (becomesGet(hop.status(), method)) {
      method = "GET";
      postData = undefined;
    }
    const headers = safeOrigin(url) === rules.origin ? { ...pageHeaders, ...rules.headers } : pageHeaders;
    // The context's own client: route.fetch() would put the original body back on a GET.
    hop = postData
      ? await route.fetch({ url, method, postData, headers, maxRedirects: 0 })
      : await rules.apiRequest.fetch(url, {
          method,
          headers: withoutNames(headers, ["content-type", "content-length"]),
          maxRedirects: 0,
        });
  }
  return null;
}

/** Fetch standard: a 303 turns anything but HEAD into GET; a 301/302 turns a POST into GET. */
const becomesGet = (status, method) =>
  (status === 303 && method !== "HEAD") || ([301, 302].includes(status) && method === "POST");

const withoutNames = (headers, names) => {
  const drop = new Set(names.map((name) => name.toLowerCase()));
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !drop.has(name.toLowerCase())));
};

/**
 * http: on localhost or a private network: where WebKit's upgrade to https
 * breaks every asset. Only such documents lose `upgrade-insecure-requests`.
 *
 * @param {string} url
 */
export function servesLocally(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" && isLoopbackOrPrivateHost(parsed.hostname);
  } catch {
    return false;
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
    handleRoute(route, {
      origin: null,
      headers: null,
      routeHeaders: false,
      strip: true,
      shouldBlock: null,
      blocked: new Set(),
      engine: context.browser()?.browserType().name(),
      apiRequest: context.request,
    }),
  );
}

/**
 * Runs `task` over `items` with at most `limit` in flight, preserving order.
 *
 * @template T, R
 * @param {T[]} items
 * @param {number} limit
 * @param {(item: T, index: number) => Promise<R>} task
 * @param {{ onProgress?: (done: number, total: number) => void }} [options] called after each task
 * @returns {Promise<R[]>}
 */
export async function mapPool(items, limit, task, { onProgress } = {}) {
  const results = new Array(items.length);
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index], index);
      onProgress?.(++done, items.length);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return results;
}

/**
 * Progress lines for long sweeps: `   [12/80] layout · chromium`, about twenty
 * times per sweep and always on the last item.
 *
 * @param {(line: string) => void} log
 * @param {string} label e.g. "layout · chromium"
 * @param {number} total
 * @returns {(done: number) => void}
 */
export function progressLogger(log, label, total) {
  const every = Math.max(1, Math.round(total / 20));
  return (done) => {
    if (done === total || done % every === 0) log(`   [${done}/${total}] ${label}`);
  };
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
 * @returns {Promise<import("playwright").Response | null>} the main-frame document response
 */
export async function gotoAndSettle(page, url, config) {
  const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: config.navigationTimeoutMs });
  if (config.networkIdleTimeoutMs > 0)
    await page.waitForLoadState("networkidle", { timeout: config.networkIdleTimeoutMs }).catch(() => {});
  await page.waitForTimeout(config.settleMs);
  return response;
}

/**
 * Console errors and uncaught exceptions as a live array of strings. Kept for
 * API compatibility; checks use the console page signal (src/signals/console.js).
 *
 * @param {import("playwright").Page} page
 * @returns {string[]}
 */
export function collectPageErrors(page) {
  const errors = [];
  listenForPageErrors(page, (entry) => errors.push(entry.text));
  return errors;
}
