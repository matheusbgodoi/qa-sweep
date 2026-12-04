import { createQaContext } from "./browser.js";
import { detectDevBuild, recordNetwork, setCookieHeaders } from "./network-ledger.js";
import { openScreen } from "./screen.js";
import { routeFromUrl } from "./urls.js";

/**
 * Loads a page in a real browser through the wrong-screen guard and returns
 * its document response headers, what `inspect` extracts from the rendered
 * DOM (so client-side rendered <head> tags count) and every request it made.
 * A not-audited document is still returned: the command decides (seo and
 * security emit the run/not-audited row and skip their rules).
 *
 * @template T
 * @param {{ get: () => Promise<import("playwright").Browser> }} browser
 * @param {string} url
 * @param {Record<string, any>} config
 * @param {() => T} inspect runs inside the page
 * @param {{ captureBody?: (entry: import("./network-ledger.js").LedgerEntry) => boolean }} [options]
 *   captureBody: which responses keep their body in the ledger (e.g. first-party scripts)
 * @returns {Promise<{ status: number | null, headers: Record<string, string>, finalUrl: string,
 *   finalRoute: string | null, screen: import("./screen.js").ScreenVerdict, data: T, cookies: any[],
 *   setCookies: Array<{ url: string, cookie: import("./network-ledger.js").ParsedSetCookie }>, scripts: string[],
 *   metaCsp: string[], ledger: import("./network-ledger.js").LedgerEntry[],
 *   devBuild: { devBuild: boolean, evidence: string | null } }>}
 */
export async function loadDocument(browser, url, config, inspect, { captureBody } = {}) {
  // intercept:false — header checks must see the server's real CSP.
  const context = await createQaContext(await browser.get(), { viewport: { width: 1366, height: 768 } }, config, {
    intercept: false,
  });
  try {
    const page = await context.newPage();
    let documentResponse = null;
    page.on("response", (response) => {
      if (response.request().isNavigationRequest() && response.request().frame() === page.mainFrame())
        documentResponse = response;
    });
    const recorder = recordNetwork(page, {
      baseUrl: config.baseUrl,
      firstPartyOrigins: [...(config.security?.firstPartyOrigins ?? []), ...(config.network?.allowOrigins ?? [])],
      ...(captureBody ? { captureBody, maxBodyBytes: config.security?.maxScriptBytes } : {}),
    });
    const route = routeFromUrl(url, config.baseUrl) ?? new URL(url).pathname + new URL(url).search;
    const screen = await openScreen(page, { route, config });
    const ledger = await recorder.entries();
    const finalUrl = page.url();
    return {
      status: documentResponse?.status() ?? null,
      headers: documentResponse ? await documentResponse.allHeaders() : {},
      finalUrl,
      finalRoute: screen.finalRoute,
      screen,
      data: await page.evaluate(inspect),
      cookies: await context.cookies(finalUrl),
      setCookies: setCookieHeaders(ledger),
      scripts: await page.evaluate(() => [...document.scripts].map((s) => s.src).filter(Boolean)),
      metaCsp: await page.evaluate(() =>
        [...document.querySelectorAll('meta[http-equiv="Content-Security-Policy" i]')].map(
          (m) => m.getAttribute("content") ?? "",
        ),
      ),
      ledger,
      devBuild: detectDevBuild(ledger, screen.devMarkers),
    };
  } finally {
    await context.close().catch(() => {});
  }
}
