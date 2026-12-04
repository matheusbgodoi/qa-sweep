/**
 * Sitemap discovery shared by seo, links and discover: the `Sitemap:` lines of
 * robots.txt first, then the usual file names; sitemap indexes are followed.
 * Every sitemap URL is mapped onto the server under test (by path), so a
 * local run never fetches the production host a sitemap names.
 */
import { pathOnBase } from "./crawl-url.js";
import { joinUrl } from "./urls.js";

/** Tried in this order when robots.txt declares no sitemap that resolves. */
export const FALLBACK_SITEMAPS = ["/sitemap.xml", "/sitemap-index.xml", "/sitemap_index.xml"];
const MAX_DEPTH = 2;
const MAX_FILES = 20;
const MAX_SITEMAP_BYTES = 10_000_000;

/**
 * @typedef {{ url: string, status: number | null, kind: "urlset" | "sitemapindex" | null, error?: string }} SitemapAttempt
 * @typedef {{ robots: { status: number, text: string }, declared: string[], attempts: SitemapAttempt[],
 *   found: boolean, pageUrls: string[] }} SitemapDiscovery
 */

/**
 * The `Sitemap:` URLs of a robots.txt, resolved against `robotsUrl` (lenient
 * about relative values).
 *
 * @param {string} robotsTxt
 * @param {string} robotsUrl
 * @returns {string[]}
 */
export function sitemapLinesOf(robotsTxt, robotsUrl) {
  const urls = [];
  for (const raw of robotsTxt.split(/\r?\n/)) {
    const match = /^\s*sitemap\s*:\s*(\S+)/i.exec(raw.replace(/#.*/, ""));
    if (!match) continue;
    try {
      urls.push(new URL(match[1], robotsUrl).href);
    } catch {
      /* not a URL: ignored, as crawlers do */
    }
  }
  return [...new Set(urls)];
}

/**
 * @param {string} xml
 * @returns {{ kind: "urlset" | "sitemapindex" | null, locs: string[] }}
 */
export function parseSitemap(xml) {
  const root = /<(urlset|sitemapindex)[\s>]/i.exec(xml);
  if (!root) return { kind: null, locs: [] };
  const locs = [...xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\s\]]+)\s*(?:\]\]>)?\s*<\/loc>/gi)].map((m) =>
    decodeXml(m[1]),
  );
  return { kind: /** @type {"urlset"|"sitemapindex"} */ (root[1].toLowerCase()), locs };
}

/**
 * Reads robots.txt and every sitemap reachable from it (or from the fallback
 * names), following indexes to depth 2 and at most 20 files.
 *
 * @param {string} baseUrl
 * @param {(url: string, init?: Record<string, any>) => Promise<{ status: number, ok: boolean, text(): Promise<string> }>} appFetch
 * @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<SitemapDiscovery>}
 */
export async function discoverSitemaps(baseUrl, appFetch, { timeoutMs = 10000 } = {}) {
  const get = async (url, maxBodyBytes) => {
    try {
      const response = await appFetch(url, { timeoutMs, maxBodyBytes });
      return { status: response.status, text: response.ok ? await response.text() : "" };
    } catch (error) {
      return { status: null, text: "", error: String(error.cause?.code ?? error.message) };
    }
  };
  const robotsUrl = joinUrl(baseUrl, "/robots.txt");
  const robotsResponse = await get(robotsUrl, 500_000);
  const robots = { status: robotsResponse.status ?? 0, text: robotsResponse.text };
  const declared = robots.status === 200 ? sitemapLinesOf(robots.text, robotsUrl) : [];

  const attempts = [];
  const pageUrls = [];
  const visited = new Set();
  const read = async (sitemapUrl, depth) => {
    const url = joinUrl(baseUrl, pathOnBase(sitemapUrl, baseUrl));
    if (visited.has(url) || visited.size >= MAX_FILES) return false;
    visited.add(url);
    const response = await get(url, MAX_SITEMAP_BYTES);
    const { kind, locs } = response.status === 200 ? parseSitemap(response.text) : { kind: null, locs: [] };
    attempts.push({ url, status: response.status, kind, ...(response.error ? { error: response.error } : {}) });
    if (kind === "urlset") pageUrls.push(...locs);
    if (kind === "sitemapindex" && depth < MAX_DEPTH) for (const child of locs) await read(child, depth + 1);
    return kind !== null;
  };

  let found = false;
  for (const url of declared) found = (await read(url, 0)) || found;
  for (const path of FALLBACK_SITEMAPS) {
    if (found) break;
    found = await read(joinUrl(baseUrl, path), 0);
  }
  return { robots, declared, attempts, found, pageUrls: [...new Set(pageUrls)] };
}

/**
 * Same-site routes listed by the sitemaps (production URLs mapped by path).
 *
 * @param {string} baseUrl
 * @param {Parameters<typeof discoverSitemaps>[1]} appFetch
 * @param {number} [timeoutMs]
 * @returns {Promise<string[]>}
 */
export async function readSitemap(baseUrl, appFetch, timeoutMs = 10000) {
  const { pageUrls } = await discoverSitemaps(baseUrl, appFetch, { timeoutMs });
  return [...new Set(pageUrls.map((url) => pathOnBase(url, baseUrl)).filter(Boolean))];
}

const decodeXml = (text) =>
  text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
