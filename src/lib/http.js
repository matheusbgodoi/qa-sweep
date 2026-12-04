/**
 * The only way Node-side probes (links, sitemap, robots, redirects, source
 * maps, security site probes, doctor, reachability) talk to servers.
 *
 * - GET/HEAD only: qa-sweep never changes server state.
 * - Credentials (auth.headers, Basic auth, cookies) go ONLY to the baseUrl
 *   origin (exact origin, not same-site).
 * - Redirects are followed here, hop by hop, so a same-origin URL that 302s to
 *   another origin never carries credentials to it.
 * - Bodies are read with a byte cap.
 */
import { readFileSync } from "node:fs";
import { safeOrigin } from "./urls.js";

/**
 * @typedef {{ method?: "GET"|"HEAD", headers?: Record<string, string>, redirect?: "follow"|"manual",
 *   maxRedirects?: number, timeoutMs?: number, maxBodyBytes?: number }} AppFetchInit
 *   maxBodyBytes: 0 discards the body (status/headers only).
 * @typedef {{ status: number, ok: boolean, url: string, redirected: boolean,
 *   chain: Array<{ url: string, status: number, location: string | null }>, headers: Headers,
 *   text(): Promise<string> }} AppResponse
 * @typedef {{ name: string, value: string, domain?: string, path?: string, secure?: boolean, expires?: number }} CookieLike
 */

const DEFAULTS = { redirect: "follow", maxRedirects: 5, timeoutMs: 10000, maxBodyBytes: 2_000_000 };
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** storageState cookies, read once per config object. */
const storageCookies = new WeakMap();

/**
 * Fetch for Node-side probes. GET/HEAD only. Adds auth ONLY for the baseUrl
 * origin; follows redirects itself so every hop is re-checked.
 *
 * @param {Record<string, any>} config
 * @param {{ fetchImpl?: typeof fetch }} [options] fetchImpl: injectable for tests
 * @returns {(url: string, init?: AppFetchInit) => Promise<AppResponse>}
 */
export function createAppFetch(config, { fetchImpl = fetch } = {}) {
  return async (url, init = {}) => {
    const options = { ...DEFAULTS, ...init };
    const method = (options.method ?? "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD") throw new TypeError("appFetch only sends GET/HEAD");
    const chain = [];
    let current = url;
    for (;;) {
      const response = await fetchImpl(current, {
        method,
        headers: headersFor(current, config, options.headers),
        redirect: "manual",
        signal: AbortSignal.timeout(options.timeoutMs),
      });
      const location = response.headers?.get?.("location") ?? null;
      if (options.redirect !== "follow" || !REDIRECT_STATUSES.has(response.status) || !location)
        return toAppResponse(response, current, chain, options.maxBodyBytes);
      chain.push({ url: current, status: response.status, location });
      await response.body?.cancel?.().catch(() => {});
      if (chain.length > options.maxRedirects) throw new Error(`too many redirects (${chain.length}) from ${url}`);
      current = new URL(location, current).href;
    }
  };
}

/** Auth + caller headers for one hop; nothing at all for another origin. */
function headersFor(url, config, callerHeaders = {}) {
  if (!isAppOrigin(url, config)) return {};
  return { ...authHeadersFor(url, config), ...callerHeaders };
}

function isAppOrigin(url, config) {
  const origin = safeOrigin(url);
  return origin !== null && origin === safeOrigin(config.baseUrl);
}

function toAppResponse(response, url, chain, maxBodyBytes) {
  if (maxBodyBytes === 0) response.body?.cancel?.().catch(() => {});
  return {
    status: response.status,
    ok: response.status >= 200 && response.status < 300,
    url,
    redirected: chain.length > 0,
    chain,
    headers: response.headers ?? new Headers(),
    text: () => readCapped(response, maxBodyBytes),
  };
}

/** Reads at most `maxBytes` of the body, cancelling the rest. */
async function readCapped(response, maxBytes) {
  const reader = response.body?.getReader?.();
  if (!reader) return typeof response.text === "function" ? (await response.text()).slice(0, maxBytes) : "";
  const chunks = [];
  let size = 0;
  while (size < maxBytes) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
  }
  await reader.cancel().catch(() => {});
  return Buffer.concat(chunks).subarray(0, maxBytes).toString("utf8");
}

/**
 * Headers that authenticate a request to the app: `auth.headers`, Basic auth
 * from `auth.httpCredentials` (unless auth.headers sets Authorization) and a
 * Cookie header from the storageState file and `cookies`. Empty for any URL
 * outside the baseUrl origin.
 *
 * @param {string} url
 * @param {Record<string, any>} config
 * @returns {Record<string, string>}
 */
export function authHeadersFor(url, config) {
  if (!isAppOrigin(url, config)) return {};
  const auth = config.auth ?? {};
  const headers = { ...(auth.headers ?? {}) };
  const hasAuthorization = Object.keys(headers).some((name) => name.toLowerCase() === "authorization");
  if (auth.httpCredentials && !hasAuthorization) {
    const { username, password } = auth.httpCredentials;
    headers.Authorization = `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
  }
  const cookie = cookieHeaderFor(url, [...readStorageCookies(config), ...configCookies(config)]);
  if (cookie) headers.Cookie = cookie;
  return headers;
}

function readStorageCookies(config) {
  const path = config.auth?.storageState;
  if (!path) return [];
  if (!storageCookies.has(config)) {
    let cookies = [];
    try {
      cookies = JSON.parse(readFileSync(path, "utf8")).cookies ?? [];
    } catch {
      /* missing or unreadable: createQaContext reports it with the fix */
    }
    storageCookies.set(config, cookies);
  }
  return storageCookies.get(config);
}

/** `cookies` from the config are host-only cookies of the baseUrl origin. */
function configCookies(config) {
  const host = safeOrigin(config.baseUrl) && new URL(config.baseUrl).hostname;
  return (config.cookies ?? []).map((c) => ({ name: c.name, value: c.value, domain: host, path: c.path ?? "/" }));
}

/**
 * The Cookie header a browser would send to `url` (RFC 6265 domain, path and
 * Secure matching; expired cookies dropped). Domains with a leading dot match
 * subdomains; others are host-only. Pure.
 *
 * @param {string} url
 * @param {CookieLike[]} cookies
 * @param {number} [now] ms since epoch
 * @returns {string} "" when nothing matches
 */
export function cookieHeaderFor(url, cookies, now = Date.now()) {
  let target;
  try {
    target = new URL(url);
  } catch {
    return "";
  }
  const host = target.hostname.toLowerCase();
  return cookies
    .filter((cookie) => domainMatches(host, cookie.domain))
    .filter((cookie) => pathMatches(target.pathname, cookie.path ?? "/"))
    .filter((cookie) => !cookie.secure || target.protocol === "https:")
    .filter((cookie) => !(cookie.expires > 0 && cookie.expires * 1000 < now))
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join("; ");
}

function domainMatches(host, domain) {
  if (!domain) return false;
  const value = domain.toLowerCase();
  if (!value.startsWith(".")) return host === value;
  const bare = value.slice(1);
  return host === bare || host.endsWith(value);
}

function pathMatches(requestPath, cookiePath) {
  if (requestPath === cookiePath) return true;
  if (!requestPath.startsWith(cookiePath)) return false;
  return cookiePath.endsWith("/") || requestPath[cookiePath.length] === "/";
}
