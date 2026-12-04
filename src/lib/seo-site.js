/**
 * Cross-page SEO reconciliation, pure: robots directives, head tags read from
 * raw HTML, duplicate titles/descriptions, canonical consistency across routes,
 * canonical targets and hreflang reciprocity. The I/O (fetching a target page)
 * stays in the commands; these functions only judge what was fetched.
 */

import { pathOnBase } from "./crawl-url.js";
import { finding } from "./rules.js";
import { isSameRoute, safeOrigin } from "./urls.js";

const NOINDEX_TOKENS = new Set(["noindex", "none"]);
/** Directives whose value contains a colon, so `name: value` is not a user-agent prefix. */
const VALUED_DIRECTIVES = new Set(["max-snippet", "max-image-preview", "max-video-preview", "unavailable_after"]);
const OUR_AGENTS = new Set(["*", "googlebot"]);

/**
 * True when meta robots or X-Robots-Tag excludes the page from search. Values
 * are split on commas and compared as exact tokens (`max-image-preview:none`
 * is not `none`); an X-Robots-Tag entry prefixed with a user agent other than
 * googlebot applies to that crawler only. Header lines (joined with "\n") each
 * start for every crawler.
 *
 * @param {string} metaRobots meta robots/googlebot contents joined with ","
 * @param {string} [xRobotsTag]
 */
export function isNoindex(metaRobots, xRobotsTag = "") {
  const tokens = (value) =>
    value
      .split(",")
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);
  if (tokens(metaRobots).some((token) => NOINDEX_TOKENS.has(token))) return true;
  return xRobotsTag.split("\n").some((line) => {
    let agent = "*";
    for (const token of tokens(line)) {
      const prefixed = /^([a-z0-9_-]+)\s*:\s*(.*)$/.exec(token);
      let directive = token;
      if (prefixed && !VALUED_DIRECTIVES.has(prefixed[1])) {
        agent = prefixed[1];
        directive = prefixed[2];
      }
      if (OUR_AGENTS.has(agent) && NOINDEX_TOKENS.has(directive)) return true;
    }
    return false;
  });
}

/**
 * Canonical links, robots meta and hreflang alternates of a raw HTML document
 * (for pages fetched in Node, not rendered).
 *
 * @param {string} html
 * @returns {{ canonicals: string[], robots: string, alternates: Array<{ hreflang: string, href: string }> }}
 */
export function readHeadTags(html) {
  const canonicals = [];
  const robots = [];
  const alternates = [];
  for (const [, tag, rawAttributes] of html.matchAll(/<(link|meta)\b([^>]*)>/gi)) {
    const attributes = parseAttributes(rawAttributes);
    if (tag.toLowerCase() === "meta") {
      if (/^(robots|googlebot)$/i.test(attributes.name ?? "")) robots.push(attributes.content ?? "");
      continue;
    }
    const rel = (attributes.rel ?? "").toLowerCase().split(/\s+/);
    if (rel.includes("canonical") && attributes.href !== undefined) canonicals.push(attributes.href);
    if (rel.includes("alternate") && attributes.hreflang !== undefined && attributes.href !== undefined)
      alternates.push({ hreflang: attributes.hreflang, href: attributes.href });
  }
  return { canonicals, robots: robots.join(","), alternates };
}

function parseAttributes(text) {
  const attributes = {};
  for (const [, name, , doubleQuoted, singleQuoted, bare] of text.matchAll(
    /([^\s=/>]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/g,
  ))
    attributes[name.toLowerCase()] = decodeEntities(doubleQuoted ?? singleQuoted ?? bare);
  return attributes;
}

const decodeEntities = (text) =>
  text
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

/**
 * "same <title> as /x" and "same meta description as /x" for every route but
 * the first one using the text.
 *
 * @param {Array<{ route: string, title: string, description: string | null }>} pages audited routes only
 * @returns {Map<string, import("./rules.js").Finding[]>}
 */
export function duplicateMetadataFindings(pages) {
  const out = new Map(pages.map((page) => [page.route, []]));
  const firstTitle = new Map();
  const firstDescription = new Map();
  for (const page of pages) {
    const title = page.title.trim();
    const description = page.description?.trim() ?? "";
    if (title && firstTitle.has(title))
      out
        .get(page.route)
        .push(finding("seo/title", `same <title> as ${firstTitle.get(title)}: "${title}"`, { target: "duplicate" }));
    else if (title) firstTitle.set(title, page.route);
    if (description && firstDescription.has(description))
      out.get(page.route).push(
        finding("seo/meta-description", `same meta description as ${firstDescription.get(description)}`, {
          target: "duplicate",
        }),
      );
    else if (description) firstDescription.set(description, page.route);
  }
  return out;
}

/**
 * Where a canonical URL points relative to the site: the expected canonical of
 * `route` and whether `canonical` is it. With `canonicalOrigin` the whole URL
 * must be canonicalOrigin (+ the base path of baseUrl unless canonicalOrigin
 * has a path) + the route; without it only the path is compared. Trailing
 * slashes are ignored; a route with a query may drop it in its canonical.
 *
 * @param {string} canonical absolute URL
 * @param {string} route
 * @param {{ baseUrl: string, canonicalOrigin?: string | null }} options
 * @returns {{ matches: boolean, expected: string }}
 */
export function compareCanonical(canonical, route, { baseUrl, canonicalOrigin }) {
  const prefix = canonicalPrefix(baseUrl, canonicalOrigin);
  const expected = prefix ? `${prefix}${route}` : `path ${route}`;
  let url;
  try {
    url = new URL(canonical);
  } catch {
    return { matches: false, expected };
  }
  let path;
  if (prefix) {
    const prefixUrl = new URL(prefix);
    const prefixPath = prefixUrl.pathname.replace(/\/+$/, "");
    const underPrefix = !prefixPath || url.pathname === prefixPath || url.pathname.startsWith(`${prefixPath}/`);
    if (url.origin !== prefixUrl.origin || !underPrefix) return { matches: false, expected };
    path = (url.pathname.slice(prefixPath.length) || "/") + url.search;
  } else {
    path = pathOnBase(url.href, baseUrl);
  }
  const queryless = route.split("?")[0];
  return { matches: isSameRoute(path, route) || (route.includes("?") && isSameRoute(path, queryless)), expected };
}

function canonicalPrefix(baseUrl, canonicalOrigin) {
  if (!canonicalOrigin) return null;
  const origin = new URL(canonicalOrigin);
  if (origin.pathname.replace(/\/+$/, "")) return canonicalOrigin.replace(/\/+$/, "");
  return origin.origin + new URL(baseUrl).pathname.replace(/\/+$/, "");
}

/**
 * Canonical consistency across the audited routes, one finding per route at
 * most. A canonical that does not name its route is "everything-to-home" when
 * two or more other routes also point to the home page, "duplicate" when
 * routes with different paths share it, otherwise "mismatch".
 *
 * @param {Array<{ route: string, canonicals: string[], indexable: boolean }>} pages audited routes
 * @param {{ baseUrl: string, canonicalOrigin?: string | null, mapRoute: (url: string) => string | null }} context
 * @returns {Map<string, import("./rules.js").Finding>}
 */
export function canonicalConsistencyFindings(pages, context) {
  const misses = pages
    .filter((page) => page.canonicals.length === 1 && /^https?:\/\//i.test(page.canonicals[0]))
    .map((page) => ({
      page,
      canonical: page.canonicals[0],
      ...compareCanonical(page.canonicals[0], page.route, context),
    }))
    .filter((miss) => !miss.matches);
  const toHome = misses.filter((miss) => miss.page.route !== "/" && isSameRoute(context.mapRoute(miss.canonical), "/"));
  const sharedBy = groupBy(
    misses.filter((miss) => miss.page.indexable),
    (miss) => canonicalKey(miss.canonical),
  );

  const out = new Map();
  for (const miss of misses) {
    const { route } = miss.page;
    const shared = (sharedBy.get(canonicalKey(miss.canonical)) ?? []).filter(
      (other) => pathOf(other.page.route) !== pathOf(route),
    );
    if (toHome.length >= 2 && toHome.includes(miss))
      out.set(
        route,
        finding(
          "seo/canonical",
          `canonical points to the home page (${miss.canonical}), like ${toHome.length - 1} other route(s)`,
          {
            target: "everything-to-home",
          },
        ),
      );
    else if (miss.page.indexable && shared.length)
      out.set(
        route,
        finding("seo/canonical", `same canonical as ${shared[0].page.route}: ${miss.canonical}`, {
          target: "duplicate",
        }),
      );
    else
      out.set(
        route,
        finding("seo/canonical", `canonical ${miss.canonical} does not match this route (expected ${miss.expected})`, {
          target: "mismatch",
        }),
      );
  }
  return out;
}

const pathOf = (route) => route.split("?")[0].replace(/(.)\/+$/, "$1");

function canonicalKey(url) {
  const parsed = new URL(url);
  return `${safeOrigin(url)}${pathOf(parsed.pathname)}${parsed.search}`;
}

function groupBy(items, keyOf) {
  const groups = new Map();
  for (const item of items) groups.set(keyOf(item), [...(groups.get(keyOf(item)) ?? []), item]);
  return groups;
}

/**
 * @typedef {{ status: number | null, location?: string | null, noindex: boolean, canonicals: string[],
 *   alternates: Array<{ hreflang: string, href: string }> }} FetchedPage
 */

/**
 * The canonical target `targetRoute` must answer 200 without redirecting, be
 * indexable and name itself as canonical.
 *
 * @param {string} targetRoute
 * @param {FetchedPage} target
 * @param {(url: string) => string | null} mapRoute
 * @returns {import("./rules.js").Finding | null}
 */
export function canonicalTargetFinding(targetRoute, target, mapRoute) {
  const report = (problem) =>
    finding("seo/canonical", `canonical target ${targetRoute} ${problem}`, { target: "target" });
  if (target.status === null) return report("does not answer");
  if (target.status >= 300 && target.status < 400)
    return report(`redirects (${target.status} → ${target.location ?? "no Location"})`);
  if (target.status !== 200) return report(`answers ${target.status}`);
  if (target.noindex) return report("is noindex");
  const [own] = target.canonicals;
  if (target.canonicals.length === 1 && !isSameRoute(mapRoute(own), targetRoute))
    return report(`declares another canonical: ${own}`);
  return null;
}

/** BCP 47 language[-script][-region], as search engines accept it, or x-default. */
export function isValidHreflang(code) {
  return /^(x-default|[a-z]{2,3}(-[a-z]{4})?(-([a-z]{2}|\d{3}))?)$/i.test(code);
}

/**
 * hreflang checks of one page: absolute URLs, valid codes, a self reference,
 * and every alternate on the site under test linking back.
 *
 * @param {string} route
 * @param {Array<{ hreflang: string, href: string }>} alternates
 * @param {{ baseUrl: string, mapRoute: (url: string) => string | null, alternatesOf: (route: string) => FetchedPage | undefined }} context
 * @returns {import("./rules.js").Finding[]}
 */
export function hreflangFindings(route, alternates, { baseUrl, mapRoute, alternatesOf }) {
  if (!alternates.length) return [];
  const out = [];
  const report = (message, target) => out.push(finding("seo/hreflang", message, { target }));
  for (const { hreflang, href } of alternates) {
    if (!isValidHreflang(hreflang)) report(`hreflang "${hreflang}" is not a valid language code`, "code");
    if (!/^https?:\/\//i.test(href)) report(`hreflang "${hreflang}" must be an absolute URL: ${href}`, "relative");
  }
  const absolute = alternates
    .filter(({ href }) => /^https?:\/\//i.test(href))
    .map((alternate) => ({ ...alternate, route: mapRoute(alternate.href) }));
  if (!absolute.length) return out;
  const pointsHere = (alternate) =>
    alternate.route === null
      ? isSameRoute(pathOnBase(alternate.href, baseUrl), route)
      : isSameRoute(alternate.route, route);
  if (!absolute.some(pointsHere)) report("no hreflang annotation points to this page (self reference missing)", "self");

  const checked = new Set();
  for (const alternate of absolute) {
    if (alternate.route === null || pointsHere(alternate) || checked.has(alternate.route)) continue;
    checked.add(alternate.route);
    const other = alternatesOf(alternate.route);
    if (!other) continue;
    const label = `hreflang "${alternate.hreflang}" → ${alternate.route}`;
    if (other.status !== 200) report(`${label} answers ${other.status ?? "nothing"}`, "reciprocal");
    else if (!other.alternates.some(({ href }) => isSameRoute(mapRoute(href), route)))
      report(`${label} does not link back to this page`, "reciprocal");
  }
  return out;
}

/**
 * @typedef {{ route: string, status: number | null, finalRoute: string | null, noindex: boolean,
 *   canonicalRoute: string | null, audited: boolean }} CrawledPage
 */

/**
 * The sitemap reconciled with the crawl: sitemap URLs that are not final and
 * indexable (`seo/sitemap-url-status`), sitemap URLs nothing links to
 * (`seo/orphan-page`, only when the crawl visited every queued URL) and
 * indexable crawled pages missing from the sitemap (`seo/missing-from-sitemap`,
 * query-string pages excluded).
 *
 * @param {{ sitemapRoutes: string[], pages: CrawledPage[], linkedRoutes: string[], complete: boolean }} input
 * @returns {import("./rules.js").Finding[]}
 */
export function sitemapCrawlFindings({ sitemapRoutes, pages, linkedRoutes, complete }) {
  const out = [];
  const pageOf = (route) => pages.find((page) => page.route === route);
  const healthy = [];
  for (const route of sitemapRoutes) {
    const page = pageOf(route);
    if (!page) continue;
    const problem = sitemapUrlProblem(page);
    if (problem) out.push(finding("seo/sitemap-url-status", `${route} ${problem}`, { target: route }));
    else healthy.push(route);
  }
  if (complete)
    for (const route of healthy)
      if (route !== "/" && !linkedRoutes.some((linked) => isSameRoute(linked, route)))
        out.push(
          finding("seo/orphan-page", `${route} is in the sitemap but no crawled page links to it`, { target: route }),
        );
  for (const page of pages)
    if (
      page.audited &&
      !page.route.includes("?") &&
      !sitemapUrlProblem(page) &&
      !sitemapRoutes.some((route) => isSameRoute(route, page.route))
    )
      out.push(
        finding("seo/missing-from-sitemap", `${page.route} is indexable but not in the sitemap`, {
          target: page.route,
        }),
      );
  return out;
}

/** Why a URL should not be in a sitemap, or null when it answers 200 directly, indexable and self-canonical. */
function sitemapUrlProblem(page) {
  if (page.status === null) return "did not load";
  if (page.status !== 200) return `answers ${page.status}`;
  if (page.finalRoute !== page.route) return `redirects to ${page.finalRoute ?? "another site"}`;
  if (page.noindex) return "is noindex";
  if (page.canonicalRoute !== null && !isSameRoute(page.canonicalRoute, page.route))
    return `declares canonical ${page.canonicalRoute}`;
  return null;
}
