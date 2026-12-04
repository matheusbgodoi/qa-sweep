/**
 * The wrong-screen guard. Before anything is measured, every check asks: is
 * the screen in the browser the one that was requested? A login wall, a 404,
 * a plan-limit page, a missing app shell or an empty page is NOT the route —
 * auditing it would report a clean (or broken) screen nobody asked about.
 * Such rows become one `run/not-audited` finding instead.
 */
import { gotoAndSettle } from "./browser.js";
import { isSameRoute, joinUrl, landsOnRoute, routeFromUrl } from "./urls.js";

const MAX_TEXT = 20_000;

/**
 * @typedef {{ audited: boolean, reason: null|"status"|"redirect"|"blocked-text"|"not-ready"|"empty", detail: string,
 *   status: number|null, finalUrl: string, finalRoute: string|null, retried: boolean,
 *   devMarkers: { nextBuildId?: string|null, nextPortal?: boolean } }} ScreenVerdict
 * @typedef {{ status: number|null, finalUrl: string, text: string, readyFound: boolean|null, hasMedia: boolean,
 *   retried?: boolean, devMarkers?: ScreenVerdict["devMarkers"] }} ScreenSnapshot
 */

/**
 * Navigates (after `screen.pageDelayMs`), waits for the ready selector,
 * snapshots and assesses the screen; reloads once after `screen.retry.waitMs`
 * when `screen.retry.pattern` matches the page text (rate limits).
 *
 * @param {import("playwright").Page} page
 * @param {{ route: string, config: Record<string, any>, baseUrl?: string }} options
 * @returns {Promise<ScreenVerdict>}
 */
export async function openScreen(page, { route, config, baseUrl = config.baseUrl }) {
  const screen = config.screen;
  if (screen.pageDelayMs > 0) await page.waitForTimeout(screen.pageDelayMs);
  let response = await gotoAndSettle(page, joinUrl(baseUrl, route), config);
  let snapshot = await takeSnapshot(page, response, readySelectorFor(route, config), screen.readyTimeoutMs);
  const retryPattern = screen.retry.pattern ? new RegExp(screen.retry.pattern, "i") : null;
  if (retryPattern?.test(snapshot.text)) {
    await page.waitForTimeout(screen.retry.waitMs);
    response = await page.reload({ waitUntil: "domcontentloaded", timeout: config.navigationTimeoutMs });
    if (config.networkIdleTimeoutMs > 0)
      await page.waitForLoadState("networkidle", { timeout: config.networkIdleTimeoutMs }).catch(() => {});
    await page.waitForTimeout(config.settleMs);
    snapshot = {
      ...(await takeSnapshot(page, response, readySelectorFor(route, config), screen.readyTimeoutMs)),
      retried: true,
    };
  }
  return assessScreen(snapshot, { route, config, baseUrl });
}

/** The ready selector for a route: `screen.readyByRoute[route]`, else `screen.ready`, else null. */
function readySelectorFor(route, config) {
  return config.screen.readyByRoute[route] ?? config.screen.ready ?? null;
}

async function takeSnapshot(page, response, readySelector, readyTimeoutMs) {
  const readyFound = readySelector
    ? await page
        .locator(readySelector)
        .first()
        .waitFor({ state: "visible", timeout: readyTimeoutMs })
        .then(
          () => true,
          () => false,
        )
    : null;
  const dom = await page.evaluate(readScreen, MAX_TEXT);
  return { status: response?.status() ?? null, finalUrl: page.url(), readyFound, ...dom };
}

/**
 * Runs inside the page: visible text, media and dev-build markers. Text and
 * media inside open shadow roots count (web-component apps render there), and
 * a shown element with a closed shadow root (recorded by the DOM helpers as the
 * page attaches it) counts as media: its content is rendered but unreadable.
 * A light-DOM custom element that rendered nothing is still an empty page.
 */
function readScreen(maxText) {
  const isShown = (el) => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const NOT_TEXT = new Set(["STYLE", "SCRIPT", "TEMPLATE", "NOSCRIPT"]);
  const shadowRoots = [];
  const collectShadowRoots = (root) => {
    for (const el of root.querySelectorAll("*"))
      if (el.shadowRoot) {
        shadowRoots.push(el.shadowRoot);
        collectShadowRoots(el.shadowRoot);
      }
  };
  collectShadowRoots(document);
  // innerText never enters a shadow root: read each root's top-level elements (nested roots are in the list too).
  const shadowText = shadowRoots
    .flatMap((root) => [...root.children].filter((el) => !NOT_TEXT.has(el.tagName) && isShown(el)))
    // biome-ignore lint/performance/useDomNodeTextContent: rendered text only, as for the body.
    .map((el) => el.innerText)
    .join(" ");
  const MEDIA = "img, svg, canvas, video, picture, iframe";
  const media = [document, ...shadowRoots].flatMap((root) => [...root.querySelectorAll(MEDIA)]);
  const hasClosedRoot = window.__qaSweepDom?.hasClosedShadowRoot ?? (() => false);
  const closedHosts = [...document.querySelectorAll("*")].filter(hasClosedRoot);
  let nextBuildId = null;
  try {
    nextBuildId = JSON.parse(document.getElementById("__NEXT_DATA__")?.textContent ?? "null")?.buildId ?? null;
  } catch {
    nextBuildId = null;
  }
  return {
    // biome-ignore lint/performance/useDomNodeTextContent: the guard needs RENDERED text (hidden nodes excluded).
    text: `${document.body?.innerText ?? ""} ${shadowText}`.trim().slice(0, maxText),
    hasMedia: media.some(isShown) || closedHosts.some(isShown),
    devMarkers: { nextBuildId, nextPortal: Boolean(document.querySelector("nextjs-portal")) },
  };
}

/**
 * Decides from a snapshot whether the requested screen is the one shown.
 * First hit wins: status, redirect, blocked-text (a page still matching
 * screen.retry.pattern after the retry included), not-ready, empty. Pure.
 *
 * @param {ScreenSnapshot} snapshot
 * @param {{ route: string, config: Record<string, any>, baseUrl?: string }} options
 * @returns {ScreenVerdict}
 */
export function assessScreen(snapshot, { route, config, baseUrl = config.baseUrl }) {
  const finalRoute = routeFromUrl(snapshot.finalUrl, baseUrl);
  const verdict = (reason, detail) => ({
    audited: reason === null,
    reason,
    detail,
    status: snapshot.status ?? null,
    finalUrl: snapshot.finalUrl,
    finalRoute,
    retried: Boolean(snapshot.retried),
    devMarkers: snapshot.devMarkers ?? {},
  });
  const screen = config.screen;

  const expected = screen.expectStatus[route];
  if (expected !== undefined && snapshot.status !== null && snapshot.status !== expected)
    return verdict("status", `answered ${snapshot.status} (expected ${expected})`);
  if (expected === undefined && snapshot.status !== null && snapshot.status >= 400)
    return verdict("status", `answered ${snapshot.status}`);

  const allowed = allowedRedirects(config).some((r) => isSameRoute(route, r));
  if (finalRoute === null) return verdict("redirect", `redirected to ${snapshot.finalUrl}`);
  if (!landsOnRoute(finalRoute, route) && !allowed) return verdict("redirect", `redirected to ${finalRoute}`);

  if (snapshot.retried && screen.retry.pattern && new RegExp(screen.retry.pattern, "i").test(snapshot.text))
    return verdict("blocked-text", "still rate-limited after one retry");

  for (const blocked of screen.blockedText) {
    const excepted = (blocked.except ?? []).some((r) => isSameRoute(route, r));
    if (!excepted && new RegExp(blocked.pattern, "i").test(snapshot.text))
      return verdict("blocked-text", `blocked screen "${blocked.name}"`);
  }

  if (snapshot.readyFound === false)
    return verdict(
      "not-ready",
      `app shell "${readySelectorFor(route, config)}" not visible after ${screen.readyTimeoutMs} ms`,
    );

  const visibleChars = snapshot.text.replace(/\s+/g, "").length;
  if (screen.minTextChars > 0 && visibleChars < screen.minTextChars && !snapshot.hasMedia)
    return verdict("empty", "page is empty");

  return verdict(null, "");
}

/**
 * Routes allowed to land on another route: `screen.allowRedirects` plus every
 * configured `redirects[].path` (they exist to redirect).
 *
 * @param {Record<string, any>} config
 * @returns {string[]}
 */
export function allowedRedirects(config) {
  const fromRedirects = (config.redirects ?? []).filter((r) => r.path).map((r) => r.path);
  return [...new Set([...(config.screen?.allowRedirects ?? []), ...fromRedirects])];
}
