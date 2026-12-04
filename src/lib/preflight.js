/**
 * Preflight: before a browser sweep, prove the app's styles load. An unstyled
 * page makes every layout, a11y and visual finding a false positive (a
 * stylesheet 404, a TLS failure after an http→https upgrade, a wrong asset
 * prefix), so the run stops with the cause instead (exit 2).
 */
import { createQaContext, gotoAndSettle, SetupError } from "./browser.js";
import { joinUrl, safeOrigin } from "./urls.js";

/**
 * Loads the first route once per engine per run (memoized on `run.preflight`)
 * and throws SetupError when a same-origin stylesheet or font failed or
 * answered ≥ 400, or when `<link rel=stylesheet>` exists but no same-origin
 * stylesheet loaded a single rule. When the first route itself does not load
 * (timeout, connection error) the preflight is inconclusive and passes.
 *
 * @param {{ preflight?: Record<string, Promise<void>> } | null} run
 * @param {"chromium"|"webkit"} engine
 * @param {{ get: () => Promise<import("playwright").Browser> }} browser
 * @param {Record<string, any>} config
 */
export function preflightStyles(run, engine, browser, config) {
  if (!run) return checkStyles(engine, browser, config);
  run.preflight ??= {};
  run.preflight[engine] ??= checkStyles(engine, browser, config);
  return run.preflight[engine];
}

async function checkStyles(engine, browser, config) {
  const origin = safeOrigin(config.baseUrl);
  const context = await createQaContext(await browser.get(), { viewport: { width: 1280, height: 800 } }, config);
  try {
    const page = await context.newPage();
    const failures = [];
    const isAsset = (request) =>
      ["stylesheet", "font"].includes(request.resourceType()) && safeOrigin(request.url()) === origin;
    page.on("response", (response) => {
      if (response.status() >= 400 && isAsset(response.request()))
        failures.push(`${response.url()} answered ${response.status()}`);
    });
    page.on("requestfailed", (request) => {
      const reason = request.failure()?.errorText ?? "failed";
      if (!/ERR_ABORTED|cancelled/i.test(reason) && isAssetOrUpgraded(request, origin))
        failures.push(`${request.url()} failed (${reason})${upgradeHint(request.url(), config.baseUrl)}`);
    });
    // A first route that does not load says nothing about the styles: the screen rows report it (run/failed).
    const loaded = await gotoAndSettle(page, joinUrl(config.baseUrl, config.routes[0]), config).then(
      () => true,
      () => false,
    );
    if (!loaded) return;
    if (failures.length)
      throw new SetupError(
        `Preflight (${engine}): the app's styles did not load — ${failures[0]}. Fix it before auditing.`,
      );
    const sheets = await page.evaluate(readStylesheets);
    if (sheets.linked > 0 && sheets.withRules === 0)
      throw new SetupError(
        `Preflight (${engine}): <link rel=stylesheet> is on the page but no stylesheet from ${origin} loaded any rule (unstyled page).`,
      );
  } finally {
    await context.close().catch(() => {});
  }
}

/** A same-origin asset, or the https:// twin of one (upgrade-insecure-requests). */
function isAssetOrUpgraded(request, origin) {
  if (!["stylesheet", "font"].includes(request.resourceType())) return false;
  const url = new URL(request.url());
  const asHttp = url.protocol === "https:" ? `http://${url.host}` : url.origin;
  return url.origin === origin || asHttp === origin;
}

function upgradeHint(url, baseUrl) {
  return url.startsWith("https:") && baseUrl.startsWith("http:")
    ? "; the page's CSP upgrade-insecure-requests directive upgraded it to https"
    : "";
}

/** Runs inside the page: same-origin linked stylesheets and how many loaded rules. */
function readStylesheets() {
  const sameOrigin = (href) => {
    try {
      return new URL(href, location.href).origin === location.origin;
    } catch {
      return false;
    }
  };
  const linked = [...document.querySelectorAll('link[rel~="stylesheet"]')].filter((l) => sameOrigin(l.href)).length;
  let withRules = 0;
  for (const sheet of document.styleSheets) {
    if (!sheet.href || !sameOrigin(sheet.href)) continue;
    try {
      if (sheet.cssRules.length > 0) withRules++;
    } catch {
      // Same-origin href, cross-origin response (redirected to a CDN): it loaded, its rules are just unreadable.
      withRules++;
    }
  }
  return { linked, withRules };
}
