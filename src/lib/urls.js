/**
 * URL helpers shared by every check: joining routes, mapping browser URLs back
 * to routes (base-path aware), file-name slugs and first-party/loopback tests.
 * Pure functions, no Playwright.
 */
import { createHash } from "node:crypto";
import { isIP } from "node:net";

/**
 * Public suffixes of two or more labels, so `shop.example.co.uk` and
 * `cdn.example.co.uk` are one site, plus the shared hosting and tunnel
 * suffixes of the Public Suffix List's private section, so `other.vercel.app`
 * is not `mine.vercel.app`. The longest listed suffix wins (`up.railway.app`).
 */
const MULTI_LABEL_SUFFIXES = new Set([
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "com.br",
  "net.br",
  "org.br",
  "gov.br",
  "com.au",
  "net.au",
  "org.au",
  "co.jp",
  "ne.jp",
  "or.jp",
  "co.nz",
  "co.za",
  "com.mx",
  "com.ar",
  "co.in",
  "co.kr",
  "com.cn",
  "com.tr",
  "com.sg",
  "com.hk",
  "co.il",
  "vercel.app",
  "netlify.app",
  "github.io",
  "pages.dev",
  "workers.dev",
  "cloudfront.net",
  "herokuapp.com",
  "web.app",
  "firebaseapp.com",
  "onrender.com",
  "fly.dev",
  "azurewebsites.net",
  "appspot.com",
  "amplifyapp.com",
  // Tunnels and preview hosts agents use to expose a local app.
  "trycloudflare.com",
  "ngrok-free.app",
  "ngrok-free.dev",
  "ngrok.app",
  "ngrok.dev",
  "ngrok.io",
  "loca.lt",
  "gitlab.io",
  "azurestaticapps.net",
  "surge.sh",
  "deno.dev",
  "replit.app",
  "repl.co",
  "webflow.io",
  "framer.app",
  "framer.website",
  "myshopify.com",
  "blogspot.com",
  "glitch.me",
  "railway.app",
  "up.railway.app",
  "s3.amazonaws.com",
  // Cloud dev environments, port forwards and AI app builders.
  "app.github.dev",
  "devtunnels.ms",
  "a.run.app",
  "lovable.app",
  "csb.app",
  "lhr.life",
]);
/**
 * Suffixes with a variable label: S3 regional endpoints (s3.eu-west-1.amazonaws.com,
 * s3-website-us-east-1.amazonaws.com: one tenant per bucket) and VS Code dev
 * tunnel regions (abc-3000.brs.devtunnels.ms).
 */
const PATTERN_SUFFIXES = [/^s3[.-][a-z0-9.-]+\.amazonaws\.com$/, /^[a-z0-9-]+\.devtunnels\.ms$/];
const LONGEST_SUFFIX_LABELS = 4;

/** @param {string} url @returns {string | null} the URL's origin, or null when it does not parse */
export function safeOrigin(url) {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** @param {string} baseUrl @param {string} route @returns {string} baseUrl (any base path kept) + route */
export function joinUrl(baseUrl, route) {
  return baseUrl.replace(/\/+$/, "") + route;
}

/** The 1.0 slug, only for reading legacy visual baselines: "/" → "home", "/a/b?x=1" → "a_b". */
export function legacyRouteSlug(route) {
  const path = route.split(/[?#]/)[0].replace(/^\/+|\/+$/g, "");
  return path ? path.replace(/[^a-zA-Z0-9-_]+/g, "_") : "home";
}

/**
 * File-name slug of a route. "/" → "home"; single-segment routes keep their
 * 1.0 slug (so existing baselines keep working); any route the 1.0 slug would
 * lose information about (query, nested path, non-ASCII) gets "-<sha1[0..8]>".
 *
 * @param {string} route
 */
export function routeSlug(route) {
  const readable = legacyRouteSlug(route);
  if (/^\/[A-Za-z0-9_-]*$/.test(route)) return readable;
  return `${readable}-${createHash("sha1").update(route).digest("hex").slice(0, 8)}`;
}

/**
 * Path (+search) of `url` relative to the base path of `baseUrl`:
 * ("https://x/app/a?b", "https://x/app") → "/a?b". Null for another origin or
 * a URL outside the base path.
 *
 * @param {string} url
 * @param {string} baseUrl
 * @returns {string | null}
 */
export function routeFromUrl(url, baseUrl) {
  let target;
  let base;
  try {
    target = new URL(url);
    base = new URL(baseUrl);
  } catch {
    return null;
  }
  if (target.origin !== base.origin) return null;
  const basePath = base.pathname.replace(/\/+$/, "");
  const path = target.pathname;
  if (basePath && path !== basePath && !path.startsWith(`${basePath}/`)) return null;
  return (path.slice(basePath.length) || "/") + target.search;
}

/**
 * True when `finalRoute` is `route`, ignoring a trailing-slash-only difference
 * and the order of query parameters.
 *
 * @param {string | null} finalRoute
 * @param {string} route
 */
export function isSameRoute(finalRoute, route) {
  if (finalRoute === null || finalRoute === undefined) return false;
  return normalizeRoute(finalRoute) === normalizeRoute(route);
}

/**
 * True when `finalRoute` shows the screen of `route`: the same path (trailing
 * slash ignored) and every requested query parameter kept with its value.
 * Parameters the page added itself (an SPA writing `?page=1&sort=…` with
 * history.replaceState) do not make it another screen.
 *
 * @param {string | null} finalRoute
 * @param {string} route
 */
export function landsOnRoute(finalRoute, route) {
  if (finalRoute === null || finalRoute === undefined) return false;
  const final = splitRoute(finalRoute);
  const requested = splitRoute(route);
  if (final.path !== requested.path) return false;
  return [...requested.params].every(([key, value]) => final.params.getAll(key).includes(value));
}

function normalizeRoute(route) {
  const { path, params } = splitRoute(route);
  params.sort();
  const query = params.toString();
  return `${path}${query ? `?${query}` : ""}`;
}

/** "/a/?b=1#x" → { path: "/a", params: b=1 } */
function splitRoute(route) {
  const [pathAndQuery] = route.split("#");
  const queryAt = pathAndQuery.indexOf("?");
  const path = queryAt === -1 ? pathAndQuery : pathAndQuery.slice(0, queryAt);
  const params = new URLSearchParams(queryAt === -1 ? "" : pathAndQuery.slice(queryAt + 1));
  const trimmed = path.length > 1 ? path.replace(/\/+$/, "") : path;
  return { path: trimmed || "/", params };
}

/**
 * Loopback or private-network host: "localhost", "*.localhost", 127.0.0.0/8,
 * ::1, 10/8, 172.16/12, 192.168/16, 169.254/16, fc00::/7.
 *
 * @param {string} hostname as in `URL.hostname` (IPv6 may be bracketed)
 */
export function isLoopbackOrPrivateHost(hostname) {
  const host = String(hostname)
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  const version = isIP(host);
  if (version === 4) return isPrivateIpv4(host);
  if (version === 6) return host === "::1" || /^f[cd][0-9a-f]{0,2}:/.test(host) || isMappedPrivateIpv4(host);
  return false;
}

function isPrivateIpv4(host) {
  const [a, b] = host.split(".").map(Number);
  return (
    a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)
  );
}

function isMappedPrivateIpv4(host) {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(host);
  return Boolean(mapped && isPrivateIpv4(mapped[1]));
}

/**
 * Same registrable domain as `baseUrl` (eTLD+1 with a small built-in list of
 * two-label and shared-hosting suffixes, not the full Public Suffix List), or
 * an origin listed in `extraOrigins`. IP hosts and single-label hosts are
 * their own site.
 *
 * @param {string} url
 * @param {string} baseUrl
 * @param {string[]} [extraOrigins]
 */
export function isFirstParty(url, baseUrl, extraOrigins = []) {
  let target;
  try {
    target = new URL(url);
  } catch {
    return false;
  }
  if (extraOrigins.some((origin) => safeOrigin(origin) === target.origin)) return true;
  const base = safeOrigin(baseUrl) && new URL(baseUrl);
  if (!base) return false;
  return registrableDomain(target.hostname) === registrableDomain(base.hostname);
}

/** @param {string} hostname */
function registrableDomain(hostname) {
  const host = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  if (isIP(host) || !host.includes(".")) return host;
  const labels = host.split(".");
  return labels.slice(-(sharedSuffixLabels(labels) + 1)).join(".");
}

/** Labels of the longest listed public suffix `labels` ends with (1 when none: a plain TLD). */
function sharedSuffixLabels(labels) {
  for (let size = Math.min(LONGEST_SUFFIX_LABELS, labels.length - 1); size >= 2; size--) {
    const suffix = labels.slice(-size).join(".");
    if (MULTI_LABEL_SUFFIXES.has(suffix) || PATTERN_SUFFIXES.some((re) => re.test(suffix))) return size;
  }
  return 1;
}
