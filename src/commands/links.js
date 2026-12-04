import { writeFileSync } from "node:fs";
import {
  assertServerReachable,
  createQaContext,
  createResilientBrowser,
  joinUrl,
  mapPool,
  safeOrigin,
  wasBlockedByQaSweep,
} from "../lib/browser.js";
import { runCheck } from "../lib/command.js";
import { canonicalRoute, createCrawlFrontier, pathOnBase, resolveOriginAliases, siteRoute } from "../lib/crawl-url.js";
import { failureMessage, notAuditedFinding } from "../lib/findings.js";
import { createAppFetch } from "../lib/http.js";
import { assertWritableFile } from "../lib/output-paths.js";
import { fetchPageHead } from "../lib/page-head.js";
import { recordSection } from "../lib/report.js";
import { finding } from "../lib/rules.js";
import { openScreen } from "../lib/screen.js";
import { isNoindex, sitemapCrawlFindings } from "../lib/seo-site.js";
import { discoverSitemaps } from "../lib/sitemap.js";
import { isSameRoute, routeFromUrl } from "../lib/urls.js";

const SKIPPED_SCHEMES = /^(mailto|tel|sms|javascript|data|blob|about|chrome|file):/i;
const SKIPPED_FILES = /\.(pdf|zip|png|jpe?g|gif|svg|webp|mp4|mp3)$/i;
/** Answers that bot protection and rate limiting give to scripts: not proof the link is broken. */
const UNVERIFIABLE_STATUSES = new Set([401, 403, 429, 999]);
const PERMANENT_REDIRECTS = new Set([301, 308]);
const MAX_TWIN_PROBES = 20;

/**
 * Crawls the site in a real browser (so client-rendered links count) and
 * reports broken links, links to redirects, failed subresources, mixed
 * content, a truncated crawl and the sitemap reconciled with the crawl.
 *
 * @param {Record<string, any>} config
 * @param {{ log?: (line: string) => void, run?: import("../lib/report.js").Run, fetchImpl?: typeof fetch }} [io]
 */
export function runLinks(config, { fetchImpl = fetch, ...io } = {}) {
  return runCheck(config, io, async (run, log) => {
    await assertServerReachable(config.baseUrl, fetchImpl, config);
    const appFetch = createAppFetch(config, { fetchImpl });
    const crawl = await crawlSite(config, { log, appFetch, run });
    const reported = crawl.pages.filter((page) => page.reportable);
    const targets = linkTargets(reported, crawl.aliases, config);
    const checkUrls = [...new Set([...targets.values()].map((target) => target.checkUrl))];
    log(`   ${crawl.pages.length} page(s) crawled · ${checkUrls.length} distinct link(s) to check`);
    const results = await checkLinks(checkUrls, config, appFetch);

    const rows = reported.map((page) => pageRow(page, { targets, results, config }));
    if (crawl.unvisited.length) rows.push(truncationRow(crawl.unvisited.length, config.links.maxPages));
    const reconciled = await sitemapRow(crawl, reported, { config, appFetch });
    if (reconciled) rows.push(reconciled);
    recordSection(run, { command: "links", name: "links", title: "Links, assets and mixed content", rows }, log);
  });
}

/**
 * Route discovery only: sitemaps + same-site crawl. Prints the routes and
 * optionally writes them to a JSON file usable as "routes" or with --routes.
 *
 * @param {Record<string, any>} config
 * @param {{ log?: (line: string) => void, write?: string, fetchImpl?: typeof fetch }} [io]
 */
export async function runDiscover(config, { log = console.log, write, fetchImpl = fetch } = {}) {
  if (write) assertWritableFile(write, "--write");
  await assertServerReachable(config.baseUrl, fetchImpl, config);
  const crawl = await crawlSite(config, { log, appFetch: createAppFetch(config, { fetchImpl }), collectOnly: true });
  const audited = (page) => page.reportable && !page.failure && !(page.screen && !page.screen.audited);
  const routes = [...new Set(crawl.pages.filter(audited).map((page) => page.route))].sort();
  if (crawl.unvisited.length)
    log(`   ${crawl.unvisited.length} URL(s) not visited; raise links.maxPages (now ${config.links.maxPages})`);
  log(JSON.stringify(routes, null, 2));
  if (write) {
    writeFileSync(write, `${JSON.stringify(routes, null, 2)}\n`);
    log(`✓ ${routes.length} route(s) written to ${write}`);
  }
  return 0;
}

/**
 * Breadth-first crawl from the configured routes (plus sitemap URLs), limited
 * to the site (baseUrl origin inside its base path, plus origin aliases) and
 * `links.maxPages`. Routes are canonicalised before queueing (tracking
 * parameters, query order, trailing-slash twins, query-variant cap). A crawled
 * page that answers 4xx/5xx or redirects elsewhere is not crawled further.
 */
export async function crawlSite(config, { log, appFetch, collectOnly = false, run }) {
  const { baseUrl, links: options } = config;
  const ignore = options.ignore.map((pattern) => new RegExp(pattern));
  const isIgnored = (url) => ignore.some((re) => re.test(url));
  const toCrawlRoute = (route) => canonicalRoute(route, { stripParams: options.stripParams });

  const sitemaps = options.sitemap ? await discoverSitemaps(baseUrl, appFetch, { timeoutMs: options.timeoutMs }) : null;
  const sitemapRoutes = [
    ...new Set(
      (sitemaps?.pageUrls ?? [])
        .map((url) => pathOnBase(url, baseUrl))
        .filter(Boolean)
        .map(toCrawlRoute),
    ),
  ];
  if (sitemapRoutes.length) log(`   sitemap: ${sitemapRoutes.length} URL(s)`);
  const aliasSources = {
    baseUrl,
    sitemapUrls: sitemaps?.pageUrls ?? [],
    selfCanonicals: [],
    canonicalOrigin: config.seo?.canonicalOrigin,
  };
  let aliases = resolveOriginAliases(options.originAliases, aliasSources);
  for (const alias of aliases) log(`   origin alias: ${alias} (mapped onto ${baseUrl})`);

  const frontier = createCrawlFrontier({ maxQueryVariants: options.maxQueryVariants });
  const queue = [];
  const enqueue = (route) => {
    if (!isIgnored(joinUrl(baseUrl, route)) && frontier.admit(route) === "new") queue.push(route);
  };
  const follow = (href) => {
    const target = options.crawl && !isIgnored(href) ? siteRoute(href, baseUrl, aliases) : null;
    if (target && !SKIPPED_FILES.test(target.route.split("?")[0])) enqueue(toCrawlRoute(target.route));
  };
  for (const route of config.routes) enqueue(route);
  for (const route of sitemapRoutes) enqueue(route);
  const configured = new Set(config.routes);
  const seenHrefs = new Set();
  const pages = [];
  log(`→ ${collectOnly ? "discover" : "links"} · crawling ${safeOrigin(baseUrl)} (max ${options.maxPages} pages)`);

  const browser = await createResilientBrowser("chromium", { run });
  try {
    while (queue.length && pages.length < options.maxPages) {
      const route = queue.shift();
      // Configured routes go through the wrong-screen guard; crawled pages keep their crawl semantics.
      const page = await visit(browser, route, config, { guard: configured.has(route) });
      pages.push(page);
      const alias = learnedAlias(page, options.originAliases, aliases, baseUrl);
      if (alias) {
        aliases = [...aliases, alias];
        log(`   origin alias: ${alias} (canonical of ${route}, mapped onto ${baseUrl})`);
        for (const href of seenHrefs) follow(href);
      }
      if (!page.reportable && page.finalRoute !== null && !isSameRoute(page.finalRoute, route))
        enqueue(toCrawlRoute(page.finalRoute));
      for (const href of page.links) {
        seenHrefs.add(href);
        follow(href);
      }
    }
  } finally {
    await browser.close();
  }
  return { pages, unvisited: queue, sitemaps, sitemapRoutes, aliases, twins: frontier.twins };
}

/** With originAliases "auto", the origin of a canonical that names the page's own path on another host. */
function learnedAlias(page, setting, aliases, baseUrl) {
  if (setting !== "auto" || !page.canonical) return null;
  const origin = safeOrigin(page.canonical);
  if (!origin || origin === safeOrigin(baseUrl) || aliases.includes(origin)) return null;
  return isSameRoute(pathOnBase(page.canonical, baseUrl), page.route) ? origin : null;
}

/**
 * Opens one route and collects its links, canonical, robots directives,
 * failed subresources and mixed content.
 */
async function visit(browser, route, config, { guard }) {
  const { baseUrl } = config;
  const url = joinUrl(baseUrl, route);
  const context = await createQaContext(await browser.get(), { viewport: { width: 1366, height: 768 } }, config);
  const page = await context.newPage();
  const result = {
    route,
    url,
    configured: guard,
    reportable: guard,
    status: null,
    finalRoute: null,
    links: [],
    canonical: null,
    noindex: false,
    failedRequests: [],
    mixedContent: [],
    failure: null,
    screen: null,
  };
  const secure = url.startsWith("https:");
  let documentResponse = null;
  page.on("requestfailed", (request) => {
    const reason = request.failure()?.errorText ?? "failed";
    if (/ERR_ABORTED|NS_BINDING_ABORTED|cancelled/i.test(reason)) return; // navigation away / lazy-load cancel
    if (wasBlockedByQaSweep(request)) return; // network.block / --block-third-party
    result.failedRequests.push({ type: request.resourceType(), url: request.url(), reason });
  });
  page.on("response", (response) => {
    if (response.request().isNavigationRequest() && response.frame() === page.mainFrame()) documentResponse = response;
    else if (response.status() >= 400)
      result.failedRequests.push({
        type: response.request().resourceType(),
        url: response.url(),
        reason: String(response.status()),
      });
  });
  page.on("request", (request) => {
    if (secure && request.url().startsWith("http:")) result.mixedContent.push(request.url());
  });
  try {
    if (guard) {
      result.screen = await openScreen(page, { route, config });
      if (!result.screen.audited) return result;
    } else {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: config.navigationTimeoutMs });
      await page.waitForLoadState("networkidle", { timeout: config.networkIdleTimeoutMs }).catch(() => {});
    }
    result.status = documentResponse?.status() ?? null;
    result.finalRoute = routeFromUrl(page.url(), baseUrl);
    const headers = documentResponse ? await documentResponse.allHeaders() : {};
    // A crawled 4xx/5xx page is reported once, as links/broken on the pages linking to it; a crawled
    // redirect is reported as links/redirected and its target is queued instead.
    if (!guard && (result.status >= 400 || !isSameRoute(result.finalRoute, route))) return result;
    result.reportable = true;
    const head = await page.evaluate(() => ({
      hrefs: [...document.querySelectorAll("a[href]")].map((a) => a.href),
      canonical: document.querySelector('link[rel="canonical"]')?.href ?? null,
      robots: [...document.querySelectorAll('meta[name="robots" i], meta[name="googlebot" i]')]
        .map((m) => m.getAttribute("content") ?? "")
        .join(","),
    }));
    result.links = [...new Set(head.hrefs.map(normalizeHref).filter(Boolean))];
    result.canonical = head.canonical;
    result.noindex = isNoindex(head.robots, headers["x-robots-tag"] ?? "");
  } catch (error) {
    result.reportable = true;
    result.failure = failureMessage(error);
  } finally {
    await context.close().catch(() => {});
  }
  return result;
}

/** Drops fragments and non-HTTP schemes. */
export function normalizeHref(href) {
  if (!href || SKIPPED_SCHEMES.test(href)) return null;
  try {
    const url = new URL(href);
    if (!/^https?:$/.test(url.protocol)) return null;
    url.hash = "";
    return url.href;
  } catch {
    return null;
  }
}

/**
 * Where each href is checked. Same-site hrefs (alias origins included) are
 * checked on the server under test, so production is never fetched from a
 * local run; other origins only with `links.external`.
 *
 * @returns {Map<string, { checkUrl: string, mappedFrom: string | null, sameSite: boolean }>}
 */
function linkTargets(pages, aliases, config) {
  const ignore = config.links.ignore.map((pattern) => new RegExp(pattern));
  const isIgnored = (url) => ignore.some((re) => re.test(url));
  const baseOrigin = safeOrigin(config.baseUrl);
  const targets = new Map();
  for (const href of new Set(pages.flatMap((page) => page.links))) {
    const onSite = siteRoute(href, config.baseUrl, aliases);
    let target = null;
    if (onSite)
      target = { checkUrl: joinUrl(config.baseUrl, onSite.route), mappedFrom: onSite.mappedFrom, sameSite: true };
    else if (safeOrigin(href) === baseOrigin) target = { checkUrl: href, mappedFrom: null, sameSite: true };
    else if (config.links.external) target = { checkUrl: href, mappedFrom: null, sameSite: false };
    if (target && !isIgnored(href) && !isIgnored(target.checkUrl)) targets.set(href, target);
  }
  return targets;
}

/**
 * The row of one visited page: its links, failed subresources and mixed content.
 *
 * @param {{ route: string, url: string, screen: any, failure: string | null, links: string[],
 *   failedRequests: Array<{ type: string, url: string, reason: string }>, mixedContent: string[] }} page
 * @param {{ targets: Map<string, any>, results: Map<string, any>, config: Record<string, any> }} context
 */
export function pageRow(page, { targets, results, config }) {
  const row = { heading: page.route, route: page.route, url: page.url };
  if (page.screen && !page.screen.audited) return { ...row, findings: [notAuditedFinding(page.screen)] };
  const findings = [];
  if (page.failure) findings.push(finding("run/failed", page.failure));
  for (const href of page.links) {
    const target = targets.get(href);
    if (target) findings.push(...linkFindings(target, results.get(target.checkUrl), config));
  }
  for (const failed of page.failedRequests.slice(0, 10))
    findings.push(
      finding("links/failed-request", `${failed.type} ${failed.url} → ${failed.reason}`, { target: failed.url }),
    );
  for (const url of page.mixedContent.slice(0, 10))
    findings.push(finding("links/mixed-content", `insecure resource on an HTTPS page: ${url}`, { target: url }));
  return { ...row, findings: dedupe(findings) };
}

/**
 * Findings for one link: broken, unverifiable (another site's bot wall), or a
 * same-site link to a permanent redirect or a redirect chain.
 *
 * @param {{ checkUrl: string, mappedFrom: string | null, sameSite: boolean }} target
 * @param {{ ok: boolean, status?: number, error?: string, url?: string,
 *   chain?: Array<{ url: string, status: number }> } | undefined} result
 * @param {{ baseUrl: string, links: { reportRedirects: boolean } }} config
 */
export function linkFindings(target, result, config) {
  if (!result) return [];
  const shown = target.mappedFrom ? `${target.checkUrl} (mapped from ${target.mappedFrom})` : target.checkUrl;
  const options = { target: target.checkUrl };
  if (!result.ok) {
    if (!target.sameSite && UNVERIFIABLE_STATUSES.has(result.status))
      return [
        finding(
          "links/unverifiable",
          `${shown} → ${result.status} (bot protection or rate limit; check it by hand)`,
          options,
        ),
      ];
    return [finding("links/broken", `${shown} → ${result.status ?? result.error}`, options)];
  }
  const chain = result.chain ?? [];
  if (!target.sameSite || !config.links.reportRedirects || chain.length === 0) return [];
  const routeOf = (url) => routeFromUrl(url, config.baseUrl) ?? url;
  const hops = [...chain.map((hop) => routeOf(hop.url)), routeOf(result.url)];
  if (chain.length >= 2)
    return [finding("links/redirect-chain", `redirect chain of ${chain.length} hops: ${hops.join(" → ")}`, options)];
  if (PERMANENT_REDIRECTS.has(chain[0].status))
    return [finding("links/redirected", `points to a redirect: ${hops[0]} → ${hops[1]}; link the final URL`, options)];
  return [];
}

function truncationRow(unvisited, maxPages) {
  return {
    heading: "site: crawl",
    findings: [
      finding("links/crawl-truncated", `${unvisited} URL(s) not visited; raise links.maxPages (now ${maxPages})`, {
        target: "max-pages",
      }),
    ],
  };
}

/** "site: sitemap vs crawl": sitemap reconciliation and duplicate URL forms. Null when there is nothing to compare. */
async function sitemapRow(crawl, reported, { config, appFetch }) {
  const { baseUrl } = config;
  const mapRoute = (url) => (url ? (siteRoute(url, baseUrl, crawl.aliases)?.route ?? null) : null);
  const findings = [];
  if (crawl.sitemapRoutes.length) {
    const pages = crawl.pages.map((page) => ({
      route: page.route,
      status: page.status,
      finalRoute: page.finalRoute,
      noindex: page.noindex,
      canonicalRoute: mapRoute(page.canonical),
      audited: page.reportable && !page.failure && !(page.screen && !page.screen.audited),
    }));
    const linkedRoutes = reported.flatMap((page) => page.links.map(mapRoute)).filter(Boolean);
    const complete = crawl.unvisited.length === 0 && config.links.crawl;
    findings.push(...sitemapCrawlFindings({ sitemapRoutes: crawl.sitemapRoutes, pages, linkedRoutes, complete }));
  }
  findings.push(...(await duplicateUrlFindings(crawl, { config, appFetch, mapRoute })));
  if (!findings.length && !crawl.sitemapRoutes.length) return null;
  return { heading: "site: sitemap vs crawl", route: "/sitemap.xml", findings };
}

/**
 * `/x` and `/x/` (or a letter-case variant) both answering 200 without a
 * redirect and without one shared canonical.
 */
async function duplicateUrlFindings(crawl, { config, appFetch, mapRoute }) {
  const pairs = crawl.twins
    .map((pair) => ({ ...pair, page: crawl.pages.find((page) => page.route === pair.route) }))
    .filter(({ page }) => page?.reportable && page.status === 200)
    .slice(0, MAX_TWIN_PROBES);
  const options = { baseUrl: config.baseUrl, timeoutMs: config.links.timeoutMs };
  const twins = await mapPool(pairs, config.links.concurrency, (pair) =>
    fetchPageHead(joinUrl(config.baseUrl, pair.twin), appFetch, options),
  );
  return pairs
    .filter((pair, index) => {
      const twin = twins[index];
      if (twin.status !== 200) return false;
      const [twinCanonical] = twin.canonicals;
      const shared = pair.page.canonical && twinCanonical && mapRoute(pair.page.canonical) === mapRoute(twinCanonical);
      return !shared;
    })
    .map(({ route, twin }) =>
      finding("seo/duplicate-url", `${route} and ${twin} both answer 200 without a redirect or a shared canonical`, {
        target: route,
      }),
    );
}

/**
 * HEAD first; GET when the server does not support HEAD (405/501) or forbids
 * it; one retry honouring Retry-After on 429.
 */
async function checkLinks(urls, config, appFetch) {
  const results = new Map();
  await mapPool(urls, config.links.concurrency, async (url) => {
    results.set(url, await probe(url, config, appFetch));
  });
  return results;
}

/** Auth is added by appFetch for the baseUrl origin only, and re-checked on every redirect hop. */
async function probe(url, config, appFetch, attempt = 0) {
  const request = (method) => appFetch(url, { method, timeoutMs: config.links.timeoutMs, maxBodyBytes: 0 });
  try {
    let response = await request("HEAD");
    if ([403, 405, 501].includes(response.status)) response = await request("GET");
    if (response.status === 429 && attempt === 0) {
      const wait = Math.min(10, Number(response.headers.get("retry-after")) || 2);
      await new Promise((resolve) => setTimeout(resolve, wait * 1000));
      return probe(url, config, appFetch, 1);
    }
    return { ok: response.status < 400, status: response.status, url: response.url, chain: response.chain };
  } catch (error) {
    return { ok: false, error: error.name === "TimeoutError" ? "timeout" : String(error.cause?.code ?? error.message) };
  }
}

function dedupe(findings) {
  const seen = new Set();
  return findings.filter((f) => {
    const key = `${f.rule}|${f.target ?? f.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
