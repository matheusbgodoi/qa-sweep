/**
 * Failed-requests signal: first-party fetch/XHR calls that answered 4xx/5xx or
 * failed while the screen was measured → page/failed-request (max 10 per row).
 */
import { wasBlockedByQaSweep } from "../lib/browser.js";
import { finding } from "../lib/rules.js";
import { isFirstParty, routeFromUrl, safeOrigin } from "../lib/urls.js";

const MAX_FINDINGS = 10;
const CANCELLED = /ERR_ABORTED|NS_BINDING_ABORTED|cancelled/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * "GET /api/users/:id" — numeric and UUID path segments become ":id" so one
 * broken endpoint is one finding. Same-origin URLs as routes, others keep the origin.
 *
 * @param {string} method
 * @param {string} url
 * @param {string} baseUrl
 */
export function requestTemplate(method, url, baseUrl) {
  const parsed = new URL(url);
  const path = parsed.pathname
    .split("/")
    .map((segment) => (/^\d+$/.test(segment) || UUID.test(segment) ? ":id" : segment))
    .join("/");
  const route = routeFromUrl(`${parsed.origin}${path}`, baseUrl);
  return `${method} ${route ?? `${safeOrigin(url)}${path}`}`;
}

/** Per page: the URLs this signal reports, so the console signal does not report them again. */
const reportedUrls = new WeakMap();

/**
 * URLs of the requests the failed-requests signal reports on `page` (empty
 * when it is not attached, e.g. in the a11y phase).
 *
 * @param {object} page
 * @returns {Set<string>}
 */
export function failedRequestUrls(page) {
  return reportedUrls.get(page) ?? new Set();
}

/** @type {import("./index.js").PageSignal} */
export const failedRequestsSignal = {
  name: "failed-requests",
  enabled: () => true,
  async attach(page, ctx) {
    const failures = new Map();
    const urls = new Set();
    reportedUrls.set(page, urls);
    const firstPartyOrigins = ctx.config.network?.allowOrigins ?? [];
    const watched = (request) =>
      ["fetch", "xhr"].includes(request.resourceType()) &&
      /^https?:/.test(request.url()) &&
      isFirstParty(request.url(), ctx.baseUrl, firstPartyOrigins);
    const record = (request, outcome) => {
      const target = requestTemplate(request.method(), request.url(), ctx.baseUrl);
      urls.add(request.url());
      if (!failures.has(target)) failures.set(target, outcome);
    };
    page.on("response", (response) => {
      if (response.status() >= 400 && watched(response.request()))
        record(response.request(), String(response.status()));
    });
    page.on("requestfailed", (request) => {
      const reason = request.failure()?.errorText ?? "failed";
      if (!CANCELLED.test(reason) && !wasBlockedByQaSweep(request) && watched(request)) record(request, reason);
    });
    return {
      async collect() {
        return [...failures]
          .slice(0, MAX_FINDINGS)
          .map(([target, outcome]) => finding("page/failed-request", `${target} → ${outcome}`, { target }));
      },
    };
  },
};
