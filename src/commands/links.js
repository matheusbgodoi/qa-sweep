import { writeFileSync } from "node:fs";
import {
  assertServerReachable,
  createQaContext,
  createResilientBrowser,
  joinUrl,
  mapPool,
  safeOrigin,
} from "../lib/browser.js";
import { runCheck } from "../lib/command.js";
import { failureMessage, notAuditedFinding } from "../lib/findings.js";
import { createAppFetch } from "../lib/http.js";
import { recordSection } from "../lib/report.js";
import { finding } from "../lib/rules.js";
import { openScreen } from "../lib/screen.js";

const SKIPPED_SCHEMES = /^(mailto|tel|sms|javascript|data|blob|about|chrome|file):/i;

/**
 * Crawls the site in a real browser (so client-rendered links count) and
 * reports broken links, failed subresources and mixed content.
 *
 * @param {Record<string, any>} config
 * @param {{ log?: (line: string) => void, run?: import("../lib/report.js").Run, fetchImpl?: typeof fetch }} [io]
 */
export function runLinks(config, { fetchImpl = fetch, ...io } = {}) {
  return runCheck(config, io, async (run, log) => {
    await assertServerReachable(config.baseUrl, fetchImpl, config);
    const appFetch = createAppFetch(config, { fetchImpl });
    const crawl = await crawlSite(config, { log, appFetch, run });
    log(`   ${crawl.pages.length} page(s) crawled · ${crawl.links.size} distinct link(s) to check`);
    const status = await checkLinks([...crawl.links.keys()], config, appFetch);

    const rows = crawl.pages.map((page) => {
      if (page.screen && !page.screen.audited)
        return { heading: page.path, route: page.path, url: page.url, findings: [notAuditedFinding(page.screen)] };
      const findings = [];
      if (page.failure) findings.push(finding("run/failed", page.failure));
      for (const href of page.links) {
        const result = status.get(href);
        if (result && !result.ok)
          findings.push(finding("links/broken", `${href} → ${result.status ?? result.error}`, { target: href }));
      }
      for (const failed of page.failedRequests.slice(0, 10))
        findings.push(
          finding("links/failed-request", `${failed.type} ${failed.url} → ${failed.reason}`, { target: failed.url }),
        );
      for (const url of page.mixedContent.slice(0, 10))
        findings.push(finding("links/mixed-content", `insecure resource on an HTTPS page: ${url}`, { target: url }));
      return { heading: page.path, route: page.path, url: page.url, findings: dedupe(findings) };
    });
    recordSection(run, { command: "links", name: "links", title: "Links, assets and mixed content", rows }, log);
  });
}

/**
 * Route discovery only: sitemap + same-origin crawl. Prints the routes and
 * optionally writes them to a JSON file usable as "routes" or with --routes.
 *
 * @param {Record<string, any>} config
 * @param {{ log?: (line: string) => void, write?: string, fetchImpl?: typeof fetch }} [io]
 */
export async function runDiscover(config, { log = console.log, write, fetchImpl = fetch } = {}) {
  await assertServerReachable(config.baseUrl, fetchImpl, config);
  const crawl = await crawlSite(config, { log, appFetch: createAppFetch(config, { fetchImpl }), collectOnly: true });
  const audited = (p) => !p.failure && !(p.screen && !p.screen.audited);
  const routes = [...new Set(crawl.pages.filter(audited).map((p) => p.path))].sort();
  log(JSON.stringify(routes, null, 2));
  if (write) {
    writeFileSync(write, `${JSON.stringify(routes, null, 2)}\n`);
    log(`✓ ${routes.length} route(s) written to ${write}`);
  }
  return 0;
}

/**
 * Breadth-first crawl from the configured routes (plus sitemap URLs), limited
 * to the baseUrl origin and `links.maxPages`.
 */
export async function crawlSite(config, { log, appFetch, collectOnly = false, run }) {
  const origin = safeOrigin(config.baseUrl);
  const ignore = config.links.ignore.map((pattern) => new RegExp(pattern));
  const isIgnored = (url) => ignore.some((re) => re.test(url));
  const seeds = [...config.routes];
  if (config.links.sitemap) {
    const fromSitemap = await readSitemap(config.baseUrl, appFetch, config.links.timeoutMs);
    if (fromSitemap.length) log(`   sitemap.xml: ${fromSitemap.length} URL(s)`);
    seeds.push(...fromSitemap);
  }
  const configured = new Set(config.routes);
  const queue = [...new Set(seeds)].filter((path) => !isIgnored(joinUrl(config.baseUrl, path)));
  const queued = new Set(queue);
  const pages = [];
  const links = new Map();
  log(`→ ${collectOnly ? "discover" : "links"} · crawling ${origin} (max ${config.links.maxPages} pages)`);

  const browser = await createResilientBrowser("chromium", { run });
  try {
    while (queue.length && pages.length < config.links.maxPages) {
      const path = queue.shift();
      // Configured routes go through the wrong-screen guard; crawled pages keep their crawl semantics.
      const page = await visit(browser, path, config, { guard: configured.has(path) });
      page.path = path;
      pages.push(page);
      for (const href of page.links) {
        links.set(href, true);
        const url = new URL(href);
        if (url.origin !== origin || !config.links.crawl) continue;
        const next = url.pathname + url.search;
        if (
          !queued.has(next) &&
          !isIgnored(href) &&
          !/\.(pdf|zip|png|jpe?g|gif|svg|webp|mp4|mp3)$/i.test(url.pathname)
        ) {
          queued.add(next);
          queue.push(next);
        }
      }
    }
  } finally {
    await browser.close();
  }
  if (!config.links.external) for (const href of [...links.keys()]) if (safeOrigin(href) !== origin) links.delete(href);
  for (const href of [...links.keys()]) if (isIgnored(href)) links.delete(href);
  return { pages, links };
}

async function visit(browser, path, config, { guard }) {
  const url = joinUrl(config.baseUrl, path);
  const context = await createQaContext(await browser.get(), { viewport: { width: 1366, height: 768 } }, config);
  const page = await context.newPage();
  const result = { url, links: [], failedRequests: [], mixedContent: [], failure: null, screen: null };
  const secure = url.startsWith("https:");
  page.on("requestfailed", (request) => {
    const reason = request.failure()?.errorText ?? "failed";
    if (/ERR_ABORTED|NS_BINDING_ABORTED|cancelled/i.test(reason)) return; // navigation away / lazy-load cancel
    result.failedRequests.push({ type: request.resourceType(), url: request.url(), reason });
  });
  page.on("response", (response) => {
    if (response.status() >= 400 && response.request().resourceType() !== "document")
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
      result.screen = await openScreen(page, { route: path, config });
      if (!result.screen.audited) return result;
    } else {
      const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: config.navigationTimeoutMs });
      if (response && response.status() >= 400) result.failure = `page answered ${response.status()}`;
      await page.waitForLoadState("networkidle", { timeout: config.networkIdleTimeoutMs }).catch(() => {});
    }
    const hrefs = await page.evaluate(() => [...document.querySelectorAll("a[href]")].map((a) => a.href));
    result.links = [...new Set(hrefs.map(normalizeHref).filter(Boolean))];
  } catch (error) {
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
    return { ok: response.status < 400, status: response.status };
  } catch (error) {
    return { ok: false, error: error.name === "TimeoutError" ? "timeout" : String(error.cause?.code ?? error.message) };
  }
}

/**
 * Reads /sitemap.xml (and one level of sitemap index), returning same-origin paths.
 *
 * @param {string} baseUrl
 * @param {(url: string, init?: { timeoutMs?: number }) => Promise<{ ok: boolean, text(): Promise<string> }>} appFetch
 *   from createAppFetch (so a preview behind auth can be read)
 * @param {number} [timeoutMs]
 */
export async function readSitemap(baseUrl, appFetch, timeoutMs = 10000) {
  const read = async (url) => {
    try {
      const response = await appFetch(url, { timeoutMs });
      if (!response.ok) return [];
      return [...(await response.text()).matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => decodeXml(m[1]));
    } catch {
      return [];
    }
  };
  const top = await read(joinUrl(baseUrl, "/sitemap.xml"));
  const nested = top.filter((loc) => /\.xml(\?|$)/i.test(loc));
  const pages = top.filter((loc) => !nested.includes(loc));
  for (const sitemap of nested.slice(0, 10)) pages.push(...(await read(sitemap)));
  return [
    ...new Set(
      pages
        .map((loc) => {
          try {
            // Sitemaps usually list the production host; every entry is mapped
            // onto the server under test by keeping only path and query.
            const url = new URL(loc, baseUrl);
            return url.pathname + url.search;
          } catch {
            return null;
          }
        })
        .filter(Boolean),
    ),
  ];
}

const decodeXml = (text) =>
  text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");

function dedupe(findings) {
  const seen = new Set();
  return findings.filter((f) => {
    const key = `${f.rule}|${f.target ?? f.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
