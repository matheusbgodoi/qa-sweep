/**
 * URL canonicalisation for the crawler and the cross-page SEO checks: which
 * URLs belong to the site under test (base path and origin aliases), how a
 * route is normalised before queueing, and the crawl frontier that collapses
 * trailing-slash twins and caps query-string variants. Pure, no I/O.
 */
import { routeFromUrl, safeOrigin } from "./urls.js";

/**
 * Path (+search) of `url` relative to the base path of `baseUrl`, whatever its
 * origin: used for URLs that name the production host of the site under test
 * (sitemap entries, origin aliases). The base path is stripped only when the
 * URL is under it. Null when `url` does not parse.
 *
 * @param {string} url
 * @param {string} baseUrl
 * @returns {string | null}
 */
export function pathOnBase(url, baseUrl) {
  let target;
  try {
    target = new URL(url);
  } catch {
    return null;
  }
  const basePath = new URL(baseUrl).pathname.replace(/\/+$/, "");
  const path = target.pathname;
  const underBase = basePath && (path === basePath || path.startsWith(`${basePath}/`));
  return (underBase ? path.slice(basePath.length) || "/" : path) + target.search;
}

/**
 * The route `url` names on the site under test: same origin as `baseUrl`
 * (inside its base path) or one of `aliases`. `mappedFrom` is the original URL
 * when it was on an alias origin (reports say so). Null for any other URL.
 *
 * @param {string} url
 * @param {string} baseUrl
 * @param {Iterable<string>} aliases origins treated as the same site
 * @returns {{ route: string, mappedFrom: string | null } | null}
 */
export function siteRoute(url, baseUrl, aliases = []) {
  const origin = safeOrigin(url);
  if (!origin) return null;
  if (origin === safeOrigin(baseUrl)) {
    const route = routeFromUrl(url, baseUrl);
    return route === null ? null : { route, mappedFrom: null };
  }
  if (![...aliases].includes(origin)) return null;
  return { route: pathOnBase(url, baseUrl), mappedFrom: url };
}

/**
 * A route as the crawler queues it: no fragment, tracking parameters removed
 * (`stripParams` globs, `*` = any run of characters), the rest sorted.
 *
 * @param {string} route
 * @param {{ stripParams?: string[] }} [options]
 */
export function canonicalRoute(route, { stripParams = [] } = {}) {
  const url = new URL(route, "http://route.invalid");
  const kept = [...url.searchParams].filter(([name]) => !stripParams.some((glob) => matchesGlob(name, glob)));
  const params = new URLSearchParams(kept);
  params.sort();
  const query = params.toString();
  return `${url.pathname}${query ? `?${query}` : ""}`;
}

/** @param {string} name @param {string} glob `*` matches any run of characters; case-insensitive */
export function matchesGlob(name, glob) {
  const pattern = glob.split("*").map(escapeRegExp).join(".*");
  return new RegExp(`^${pattern}$`, "i").test(name);
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Key shared by URL forms that usually serve the same page: `/b`, `/b/` and
 * `/B` (the query is kept as is).
 *
 * @param {string} route
 */
export function twinKey(route) {
  const queryAt = route.indexOf("?");
  const path = queryAt === -1 ? route : route.slice(0, queryAt);
  const query = queryAt === -1 ? "" : route.slice(queryAt);
  const trimmed = path.length > 1 ? path.replace(/\/+$/, "") : path;
  return (trimmed || "/").toLowerCase() + query;
}

/**
 * Remembers which routes the crawl has queued. `admit` answers:
 * - "new": queue it;
 * - "seen": the exact route was already queued;
 * - "twin": another form of it (trailing slash, letter case) was queued first,
 *   recorded in `twins` for the duplicate-URL check;
 * - "capped": its path already has `maxQueryVariants` query variants queued.
 *
 * @param {{ maxQueryVariants: number }} options
 */
export function createCrawlFrontier({ maxQueryVariants }) {
  const seen = new Set();
  const firstFormOf = new Map();
  const variantsOfPath = new Map();
  /** @type {Array<{ route: string, twin: string }>} */
  const twins = [];

  /** @param {string} route @returns {"new"|"seen"|"twin"|"capped"} */
  function admit(route) {
    if (seen.has(route)) return "seen";
    const key = twinKey(route);
    const first = firstFormOf.get(key);
    if (first !== undefined) {
      if (!twins.some((t) => t.twin === route)) twins.push({ route: first, twin: route });
      return "twin";
    }
    const queryAt = route.indexOf("?");
    if (queryAt !== -1) {
      const path = twinKey(route.slice(0, queryAt));
      const variants = variantsOfPath.get(path) ?? 0;
      if (variants >= maxQueryVariants) return "capped";
      variantsOfPath.set(path, variants + 1);
    }
    seen.add(route);
    firstFormOf.set(key, route);
    return "new";
  }

  return { admit, twins };
}

/**
 * Origins that are the same site as `baseUrl`. An explicit list wins. "auto":
 * the hosts of the sitemap entries, the hosts of canonical links that name the
 * page's own path (a canonical to another domain's article is syndication, not
 * an alias) and `seo.canonicalOrigin`.
 *
 * @param {"auto" | string[]} setting links.originAliases
 * @param {{ baseUrl: string, sitemapUrls?: string[], selfCanonicals?: string[], canonicalOrigin?: string | null }} sources
 * @returns {string[]}
 */
export function resolveOriginAliases(setting, { baseUrl, sitemapUrls = [], selfCanonicals = [], canonicalOrigin }) {
  const base = safeOrigin(baseUrl);
  const candidates = setting === "auto" ? [...sitemapUrls, ...selfCanonicals, canonicalOrigin ?? ""] : setting;
  return [...new Set(candidates.map(safeOrigin).filter((origin) => origin && origin !== base))];
}
