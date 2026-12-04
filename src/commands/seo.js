import { randomBytes } from "node:crypto";
import { assertServerReachable, createResilientBrowser, joinUrl, mapPool } from "../lib/browser.js";
import { runCheck } from "../lib/command.js";
import { pathOnBase, resolveOriginAliases, siteRoute } from "../lib/crawl-url.js";
import { loadDocument } from "../lib/document.js";
import { devBuildRow, failedFinding, notAuditedFinding } from "../lib/findings.js";
import { createAppFetch } from "../lib/http.js";
import { fetchPageHead } from "../lib/page-head.js";
import { recordSection } from "../lib/report.js";
import { finding } from "../lib/rules.js";
import {
  canonicalConsistencyFindings,
  canonicalTargetFinding,
  duplicateMetadataFindings,
  hreflangFindings,
  isNoindex,
} from "../lib/seo-site.js";
import { discoverSitemaps } from "../lib/sitemap.js";
import { isSameRoute, routeFromUrl } from "../lib/urls.js";

const TARGET_CONCURRENCY = 4;

/**
 * Search and sharing metadata per route (title, description, canonical,
 * robots, lang, viewport, headings, Open Graph, JSON-LD, hreflang), the same
 * metadata reconciled across routes, and site-level robots.txt, sitemaps and
 * soft 404.
 *
 * @param {Record<string, any>} config
 * @param {{ log?: (line: string) => void, run?: import("../lib/report.js").Run, fetchImpl?: typeof fetch }} [io]
 */
export function runSeo(config, { fetchImpl = fetch, ...io } = {}) {
  return runCheck(config, io, async (run, log) => {
    await assertServerReachable(config.baseUrl, fetchImpl, config);
    const routes = config.seo.routes ?? config.routes;
    log(`→ seo · ${routes.length} route(s)`);
    const appFetch = createAppFetch(config, { fetchImpl });
    const sitemaps = await discoverSitemaps(config.baseUrl, appFetch, { timeoutMs: config.links.timeoutMs });
    const { rows, audited, devEvidence } = await auditRoutes(config, routes, run);
    await addCrossPageFindings(audited, { config, sitemaps, appFetch });
    if (devEvidence) rows.push(devBuildRow(devEvidence));
    rows.push({
      heading: "site: robots.txt and sitemap",
      route: "/robots.txt",
      findings: await siteFindings(config, sitemaps, appFetch),
    });
    recordSection(run, { command: "seo", name: "seo", title: "SEO and metadata", rows }, log);
  });
}

/** One row per route; audited routes are also returned with their metadata for the cross-page checks. */
async function auditRoutes(config, routes, run) {
  const browser = await createResilientBrowser("chromium", { run });
  const rows = [];
  const audited = [];
  let devEvidence = null;
  try {
    for (const route of routes) {
      const url = joinUrl(config.baseUrl, route);
      const row = { heading: route, route, url, findings: [] };
      rows.push(row);
      try {
        const doc = await loadDocument(browser, url, config, readHeadMetadata);
        devEvidence ??= doc.devBuild.evidence;
        if (!doc.screen.audited) {
          row.findings.push(notAuditedFinding(doc.screen));
          continue;
        }
        row.findings.push(...seoFindings(doc.data, doc.headers, config.seo));
        const indexable = !isNoindex(doc.data.robots, doc.headers["x-robots-tag"]);
        audited.push({ route, row, data: doc.data, indexable });
      } catch (error) {
        row.findings.push(failedFinding(error));
      }
    }
  } finally {
    await browser.close();
  }
  return { rows, audited, devEvidence };
}

/**
 * Duplicate titles and descriptions, canonical consistency, canonical targets
 * and hreflang reciprocity. Targets are fetched only when they map onto the
 * server under test (baseUrl origin or an origin alias), never on production.
 */
async function addCrossPageFindings(audited, { config, sitemaps, appFetch }) {
  const { baseUrl } = config;
  const selfCanonicals = audited
    .flatMap((page) => page.data.canonicals.filter((href) => isSameRoute(pathOnBase(href, baseUrl), page.route)))
    .filter(Boolean);
  const aliases = resolveOriginAliases(config.links.originAliases, {
    baseUrl,
    sitemapUrls: sitemaps.pageUrls,
    selfCanonicals,
    canonicalOrigin: config.seo.canonicalOrigin,
  });
  const mapRoute = (url) => siteRoute(url, baseUrl, aliases)?.route ?? null;

  const duplicates = duplicateMetadataFindings(
    audited.map(({ route, data }) => ({ route, title: data.title, description: data.description })),
  );
  const canonicals = canonicalConsistencyFindings(
    audited.map(({ route, data, indexable }) => ({ route, canonicals: data.canonicals, indexable })),
    { baseUrl, canonicalOrigin: config.seo.canonicalOrigin, mapRoute },
  );

  const fetchPage = memoize((route) =>
    fetchPageHead(joinUrl(baseUrl, route), appFetch, { baseUrl, timeoutMs: config.links.timeoutMs }),
  );
  const targetOf = (page) => {
    const [canonical] = page.data.canonicals;
    if (page.data.canonicals.length !== 1 || !/^https?:\/\//i.test(canonical ?? "")) return null;
    const target = mapRoute(canonical);
    return target !== null && !isSameRoute(target, page.route) ? target : null;
  };
  const hreflangTargets = (page) =>
    config.seo.hreflang
      ? page.data.alternates.map(({ href }) => mapRoute(href)).filter((r) => r !== null && !isSameRoute(r, page.route))
      : [];
  const wanted = [...new Set(audited.flatMap((page) => [targetOf(page), ...hreflangTargets(page)]).filter(Boolean))];
  await mapPool(wanted, TARGET_CONCURRENCY, fetchPage);

  for (const page of audited) {
    page.row.findings.push(...duplicates.get(page.route));
    const canonical = canonicals.get(page.route);
    if (canonical) page.row.findings.push(canonical);
    const target = targetOf(page);
    const targetFinding = target && canonicalTargetFinding(target, await fetchPage(target), mapRoute);
    if (targetFinding) page.row.findings.push(targetFinding);
    if (config.seo.hreflang)
      page.row.findings.push(
        ...hreflangFindings(page.route, page.data.alternates, {
          baseUrl,
          mapRoute,
          alternatesOf: (route) => fetchPage.peek(route),
        }),
      );
  }
}

/** @template T @param {(key: string) => Promise<T>} load */
function memoize(load) {
  const cache = new Map();
  const values = new Map();
  const get = (key) => {
    if (!cache.has(key))
      cache.set(
        key,
        load(key).then((value) => {
          values.set(key, value);
          return value;
        }),
      );
    return cache.get(key);
  };
  get.peek = (key) => values.get(key);
  return get;
}

/** Runs inside the page. */
function readHeadMetadata() {
  const meta = (selector) => document.querySelector(selector)?.getAttribute("content") ?? null;
  return {
    title: document.title ?? "",
    description: meta('meta[name="description"]'),
    canonicals: [...document.querySelectorAll('link[rel="canonical"]')].map((l) => l.getAttribute("href")),
    robots: [meta('meta[name="robots"]'), meta('meta[name="googlebot"]')].filter(Boolean).join(","),
    lang: document.documentElement.getAttribute("lang"),
    viewport: meta('meta[name="viewport"]'),
    h1: document.querySelectorAll("h1").length,
    og: {
      title: meta('meta[property="og:title"]'),
      description: meta('meta[property="og:description"]'),
      image: meta('meta[property="og:image"]'),
    },
    jsonLd: [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent ?? ""),
    alternates: [...document.querySelectorAll('link[rel~="alternate"][hreflang]')].map((l) => ({
      hreflang: l.getAttribute("hreflang") ?? "",
      href: l.getAttribute("href") ?? "",
    })),
  };
}

/**
 * Per-route metadata findings (the cross-route ones come from seo-site.js).
 *
 * @param {ReturnType<typeof readHeadMetadata>} m
 * @param {Record<string, string>} headers
 * @param {{ expectIndexable: boolean }} options
 */
export function seoFindings(m, headers, options) {
  const out = [];
  const title = m.title.trim();
  if (!title) out.push(finding("seo/title", "missing <title>", { target: "missing" }));
  else if (title.length < 10 || title.length > 60)
    out.push(
      finding("seo/title", `<title> is ${title.length} characters (aim for 10–60): "${title}"`, { target: "length" }),
    );

  const description = m.description?.trim() ?? "";
  if (!description) out.push(finding("seo/meta-description", "missing meta description", { target: "missing" }));
  else if (description.length < 50 || description.length > 160)
    out.push(
      finding("seo/meta-description", `meta description is ${description.length} characters (aim for 50–160)`, {
        target: "length",
      }),
    );

  if (m.canonicals.length === 0)
    out.push(finding("seo/canonical", "missing <link rel=canonical>", { target: "missing" }));
  else if (m.canonicals.length > 1)
    out.push(finding("seo/canonical", `${m.canonicals.length} canonical links`, { target: "multiple" }));
  else if (!/^https?:\/\//.test(m.canonicals[0] ?? ""))
    out.push(
      finding("seo/canonical", `canonical should be an absolute URL: ${m.canonicals[0]}`, { target: "relative" }),
    );

  const robotsHeader = headers["x-robots-tag"] ?? "";
  if (options.expectIndexable && isNoindex(m.robots, robotsHeader))
    out.push(
      finding(
        "seo/noindex",
        `page is noindex (${[m.robots, robotsHeader && `X-Robots-Tag: ${robotsHeader}`].filter(Boolean).join("; ")})`,
        { target: "noindex" },
      ),
    );

  if (!m.lang) out.push(finding("seo/lang", "<html> has no lang attribute", { target: "lang" }));
  if (!m.viewport) out.push(finding("seo/viewport", "missing <meta name=viewport>", { target: "viewport" }));
  else {
    const scale = /maximum-scale\s*=\s*([\d.]+)/i.exec(m.viewport);
    if (/user-scalable\s*=\s*(no|0)/i.test(m.viewport) || (scale && Number(scale[1]) < 2))
      out.push(finding("seo/viewport", `viewport blocks zoom (WCAG 1.4.4): ${m.viewport}`, { target: "zoom" }));
  }
  if (m.h1 !== 1) out.push(finding("seo/h1", `${m.h1} <h1> element(s)`, { target: "h1" }));
  const missingOg = Object.entries(m.og)
    .filter(([, value]) => !value)
    .map(([key]) => `og:${key}`);
  if (missingOg.length) out.push(finding("seo/open-graph", `missing ${missingOg.join(", ")}`, { target: "og" }));
  for (const [index, block] of m.jsonLd.entries()) {
    try {
      JSON.parse(block);
    } catch (error) {
      out.push(
        finding("seo/structured-data", `JSON-LD block ${index + 1} is invalid: ${error.message}`, {
          target: `jsonld-${index}`,
        }),
      );
    }
  }
  return out;
}

/**
 * robots.txt, sitemap discovery and the soft-404 probe.
 *
 * @param {Record<string, any>} config
 * @param {import("../lib/sitemap.js").SitemapDiscovery} sitemaps
 * @param {ReturnType<typeof createAppFetch>} appFetch
 */
async function siteFindings(config, sitemaps, appFetch) {
  const out = [];
  const { robots } = sitemaps;
  if (robots.status !== 200)
    out.push(
      finding("seo/robots-txt", `robots.txt answered ${robots.status || "nothing"}`, {
        severity: "info",
        target: "missing",
      }),
    );
  else if (config.seo.expectIndexable && blocksEverything(robots.text))
    out.push(
      finding("seo/robots-txt", "robots.txt disallows the whole site for all crawlers", {
        severity: "error",
        target: "blocked",
      }),
    );
  else if (sitemaps.declared.length === 0)
    out.push(
      finding("seo/robots-txt", "robots.txt has no Sitemap: line; declare the sitemap so crawlers find it", {
        severity: "info",
        target: "no-sitemap-line",
      }),
    );
  const sitemap = sitemapFinding(sitemaps, config.baseUrl);
  if (sitemap) out.push(sitemap);
  if (config.seo.soft404 && config.seo.expectIndexable) {
    const soft404 = await soft404Finding(config, appFetch);
    if (soft404) out.push(soft404);
  }
  return out;
}

/** seo/sitemap only when no sitemap resolves; the message lists every URL tried. */
export function sitemapFinding(sitemaps, baseUrl) {
  if (sitemaps.found) return null;
  const routeOf = (url) => routeFromUrl(url, baseUrl) ?? url;
  const answered = sitemaps.attempts.find((attempt) => attempt.status === 200);
  if (answered)
    return finding("seo/sitemap", `${routeOf(answered.url)} has no <urlset> or <sitemapindex>`, { target: "invalid" });
  const tried = sitemaps.attempts.map((a) => `${routeOf(a.url)} → ${a.status ?? a.error ?? "nothing"}`).join(", ");
  const declared = sitemaps.declared.length ? "" : "robots.txt declares none; ";
  return finding("seo/sitemap", `no sitemap found (${declared}tried ${tried})`, { target: "missing" });
}

/** GET a random missing path: anything 2xx (after redirects) is a soft 404. */
async function soft404Finding(config, appFetch) {
  const path = `/qa-sweep-404-${randomBytes(4).toString("hex")}`;
  let response;
  try {
    response = await appFetch(joinUrl(config.baseUrl, path), { timeoutMs: config.links.timeoutMs, maxBodyBytes: 0 });
  } catch {
    return null;
  }
  if (response.status < 200 || response.status >= 300) return null;
  const landed = response.redirected
    ? ` (redirected to ${routeFromUrl(response.url, config.baseUrl) ?? response.url})`
    : "";
  return finding(
    "seo/soft-404",
    `${path} answered ${response.status}${landed}; a missing page must answer 404 or 410`,
    { target: "soft-404" },
  );
}

/** `User-agent: *` group containing `Disallow: /` (and no Allow). */
export function blocksEverything(robotsTxt) {
  let inWildcardGroup = false;
  let blocks = false;
  for (const raw of robotsTxt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const [key, ...rest] = line.split(":");
    const value = rest.join(":").trim();
    if (/^user-agent$/i.test(key)) inWildcardGroup = value === "*";
    else if (inWildcardGroup && /^disallow$/i.test(key) && value === "/") blocks = true;
    else if (inWildcardGroup && /^allow$/i.test(key) && value) return false;
  }
  return blocks;
}
