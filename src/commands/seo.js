import { assertServerReachable, createResilientBrowser, joinUrl } from "../lib/browser.js";
import { runCheck } from "../lib/command.js";
import { loadDocument } from "../lib/document.js";
import { devBuildRow, failedFinding, notAuditedFinding } from "../lib/findings.js";
import { createAppFetch } from "../lib/http.js";
import { recordSection } from "../lib/report.js";
import { finding } from "../lib/rules.js";

/**
 * Search and sharing metadata per route (title, description, canonical,
 * robots, lang, viewport, headings, Open Graph, JSON-LD) plus site-level
 * robots.txt and sitemap.xml.
 *
 * @param {Record<string, any>} config
 * @param {{ log?: (line: string) => void, run?: import("../lib/report.js").Run, fetchImpl?: typeof fetch }} [io]
 */
export function runSeo(config, { fetchImpl = fetch, ...io } = {}) {
  return runCheck(config, io, async (run, log) => {
    await assertServerReachable(config.baseUrl, fetchImpl, config);
    const routes = config.seo.routes ?? config.routes;
    log(`→ seo · ${routes.length} route(s)`);
    const browser = await createResilientBrowser("chromium", { run });
    const rows = [];
    const titles = new Map();
    let devEvidence = null;
    try {
      for (const route of routes) {
        const url = joinUrl(config.baseUrl, route);
        let findings;
        try {
          const doc = await loadDocument(browser, url, config, readHeadMetadata);
          devEvidence ??= doc.devBuild.evidence;
          if (!doc.screen.audited) {
            rows.push({ heading: route, route, url, findings: [notAuditedFinding(doc.screen)] });
            continue;
          }
          findings = seoFindings(doc.data, doc.headers, config.seo);
          const title = doc.data.title.trim();
          if (title && titles.has(title))
            findings.push(
              finding("seo/title", `same <title> as ${titles.get(title)}: "${title}"`, { target: "duplicate" }),
            );
          else if (title) titles.set(title, route);
        } catch (error) {
          findings = [failedFinding(error)];
        }
        rows.push({ heading: route, route, url, findings });
      }
    } finally {
      await browser.close();
    }
    if (devEvidence) rows.push(devBuildRow(devEvidence));
    rows.push({
      heading: "site: robots.txt and sitemap.xml",
      route: "/robots.txt",
      findings: await siteFindings(config, createAppFetch(config, { fetchImpl })),
    });
    recordSection(run, { command: "seo", name: "seo", title: "SEO and metadata", rows }, log);
  });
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
  };
}

/**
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
  if (options.expectIndexable && /noindex|none/i.test(`${m.robots},${robotsHeader}`))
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

async function siteFindings(config, appFetch) {
  const out = [];
  const get = async (path) => {
    try {
      const response = await appFetch(joinUrl(config.baseUrl, path));
      return { status: response.status, text: response.ok ? await response.text() : "" };
    } catch {
      return { status: 0, text: "" };
    }
  };
  const robots = await get("/robots.txt");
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

  const sitemap = await get("/sitemap.xml");
  if (sitemap.status !== 200)
    out.push(finding("seo/sitemap", `sitemap.xml answered ${sitemap.status || "nothing"}`, { target: "missing" }));
  else if (!/<(urlset|sitemapindex)[\s>]/i.test(sitemap.text))
    out.push(finding("seo/sitemap", "sitemap.xml has no <urlset> or <sitemapindex>", { target: "invalid" }));
  return out;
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
