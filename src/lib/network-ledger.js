/**
 * Network ledger: every request a page made while it was measured, from
 * Playwright events only (engine-agnostic), plus pure helpers over it.
 */
import { isFirstParty, safeOrigin } from "./urls.js";

/**
 * @typedef {{ url: string, method: string, resourceType: string, status: number | null, failure: string | null,
 *   firstParty: boolean, sameOrigin: boolean, headers: Record<string, string>, protocol: string | null,
 *   transferBytes: number | null, decodedBytes: number | null, fromServiceWorker: boolean,
 *   redirectedFrom: string | null, body?: string, bodyTruncated?: boolean }} LedgerEntry
 *   headers: response headers, lower-case, set-cookie lines joined by "\n";
 *   protocol: TLS protocol of the connection (null over http or when unknown);
 *   transferBytes: encoded body + headers (null when the engine does not report);
 *   decodedBytes: length of the captured body (null when not captured).
 * @typedef {{ name: string, value: string, secure: boolean, httpOnly: boolean, sameSite: string | null,
 *   domain: string | null, path: string | null, maxAge: number | null, expires: string | null }} ParsedSetCookie
 */

/** URL fragments only development servers serve. */
const DEV_URL_MARKERS = [
  "/@vite/client",
  "/_next/webpack-hmr",
  "/__webpack_hmr",
  "/sockjs-node",
  "/ng-cli-ws",
  "react-dom.development.js",
  "react-dom-client.development.js",
];

/**
 * Records every request of a page. Attach BEFORE navigation.
 *
 * @param {import("playwright").Page} page
 * @param {{ baseUrl: string, firstPartyOrigins?: string[], captureBody?: (entry: LedgerEntry) => boolean,
 *   maxBodyBytes?: number }} options captureBody: which responses keep their body (e.g. first-party scripts)
 * @returns {{ entries: () => Promise<LedgerEntry[]>, blockedOrigins: () => string[] }}
 */
export function recordNetwork(
  page,
  { baseUrl, firstPartyOrigins = [], captureBody = () => false, maxBodyBytes = 2_000_000 },
) {
  const byRequest = new Map();
  const pending = new Set();
  const baseOrigin = safeOrigin(baseUrl);
  const track = (promise) => {
    const settled = promise.catch(() => {}).finally(() => pending.delete(settled));
    pending.add(settled);
  };

  page.on("request", (request) => {
    const url = request.url();
    byRequest.set(request, {
      url,
      method: request.method(),
      resourceType: request.resourceType(),
      status: null,
      failure: null,
      firstParty: /^https?:/.test(url) && isFirstParty(url, baseUrl, firstPartyOrigins),
      sameOrigin: safeOrigin(url) === baseOrigin,
      headers: {},
      protocol: null,
      transferBytes: null,
      decodedBytes: null,
      fromServiceWorker: false,
      redirectedFrom: request.redirectedFrom()?.url() ?? null,
    });
  });
  page.on("response", (response) => {
    const entry = byRequest.get(response.request());
    if (!entry) return;
    entry.status = response.status();
    entry.fromServiceWorker = response.fromServiceWorker();
    track(
      (async () => {
        entry.headers = await response.allHeaders();
        entry.protocol = (await response.securityDetails())?.protocol ?? null;
      })(),
    );
  });
  page.on("requestfinished", (request) => {
    const entry = byRequest.get(request);
    if (!entry) return;
    track(
      (async () => {
        const sizes = await request.sizes();
        entry.transferBytes = sizes.responseBodySize + sizes.responseHeadersSize;
        if (!captureBody(entry)) return;
        const response = await request.response();
        const body = await response?.body();
        if (!body) return;
        entry.decodedBytes = body.length;
        entry.bodyTruncated = body.length > maxBodyBytes;
        entry.body = body.subarray(0, maxBodyBytes).toString("utf8");
      })(),
    );
  });
  page.on("requestfailed", (request) => {
    const entry = byRequest.get(request);
    if (entry) entry.failure = request.failure()?.errorText ?? "failed";
  });

  return {
    async entries() {
      while (pending.size) await Promise.all([...pending]);
      return [...byRequest.values()];
    },
    blockedOrigins: () => [...(page.context().__qaSweepBlocked ?? [])],
  };
}

/**
 * Was the page served by a development build? Pure.
 *
 * @param {Array<{ url: string }>} entries
 * @param {{ nextBuildId?: string | null, nextPortal?: boolean }} [domMarkers] read from the page
 * @returns {{ devBuild: boolean, evidence: string | null }}
 */
export function detectDevBuild(entries, domMarkers = {}) {
  for (const entry of entries) {
    const marker = DEV_URL_MARKERS.find((m) => entry.url.includes(m));
    if (marker) return { devBuild: true, evidence: marker };
  }
  if (domMarkers.nextBuildId === "development")
    return { devBuild: true, evidence: "__NEXT_DATA__.buildId development" };
  if (domMarkers.nextPortal) return { devBuild: true, evidence: "<nextjs-portal> dev overlay" };
  return { devBuild: false, evidence: null };
}

/**
 * Every Set-Cookie of first-party responses, parsed. Pure.
 *
 * @param {LedgerEntry[]} entries
 * @returns {Array<{ url: string, cookie: ParsedSetCookie }>}
 */
export function setCookieHeaders(entries) {
  return entries
    .filter((entry) => entry.firstParty && entry.headers["set-cookie"])
    .flatMap((entry) =>
      entry.headers["set-cookie"]
        .split("\n")
        .filter((line) => line.trim())
        .map((line) => ({ url: entry.url, cookie: parseSetCookie(line) })),
    );
}

/**
 * Parses one Set-Cookie header line. Pure.
 *
 * @param {string} line
 * @returns {ParsedSetCookie}
 */
export function parseSetCookie(line) {
  const [pair, ...attributes] = line.split(";");
  const equals = pair.indexOf("=");
  const cookie = {
    name: (equals === -1 ? pair : pair.slice(0, equals)).trim(),
    value: equals === -1 ? "" : pair.slice(equals + 1).trim(),
    secure: false,
    httpOnly: false,
    sameSite: null,
    domain: null,
    path: null,
    maxAge: null,
    expires: null,
  };
  for (const attribute of attributes) {
    const [rawKey, ...rest] = attribute.split("=");
    const key = rawKey.trim().toLowerCase();
    const value = rest.join("=").trim();
    if (key === "secure") cookie.secure = true;
    else if (key === "httponly") cookie.httpOnly = true;
    else if (key === "samesite") cookie.sameSite = value ? value[0].toUpperCase() + value.slice(1).toLowerCase() : null;
    else if (key === "domain") cookie.domain = value.toLowerCase() || null;
    else if (key === "path") cookie.path = value || null;
    else if (key === "max-age") cookie.maxAge = Number.isFinite(Number(value)) ? Number(value) : null;
    else if (key === "expires") cookie.expires = value || null;
  }
  return cookie;
}
