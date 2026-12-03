import { createQaContext, gotoAndSettle } from "./browser.js";

/**
 * Loads a page in a real browser and returns its document response headers
 * plus whatever `inspect` extracts from the rendered DOM (so client-side
 * rendered <head> tags count).
 *
 * @template T
 * @param {{ get: () => Promise<import("playwright").Browser> }} browser
 * @param {string} url
 * @param {Record<string, any>} config
 * @param {() => T} inspect runs inside the page
 * @returns {Promise<{ status: number | null, headers: Record<string, string>, finalUrl: string, data: T, cookies: any[], scripts: string[] }>}
 */
export async function loadDocument(browser, url, config, inspect) {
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
    await gotoAndSettle(page, url, config);
    const headers = documentResponse ? await documentResponse.allHeaders() : {};
    return {
      status: documentResponse?.status() ?? null,
      headers,
      finalUrl: page.url(),
      data: await page.evaluate(inspect),
      cookies: await context.cookies(),
      scripts: await page.evaluate(() => [...document.scripts].map((s) => s.src).filter(Boolean)),
    };
  } finally {
    await context.close().catch(() => {});
  }
}
