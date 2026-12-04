/** SEO and sharing metadata. */
export const SEO_RULES = Object.freeze({
  "seo/title": {
    severity: "warning",
    help: "The <title> is missing, duplicated or outside 10–60 characters.",
  },
  "seo/meta-description": {
    severity: "warning",
    help: "The meta description is missing, outside 50–160 characters, or the same as another route's.",
  },
  "seo/canonical": {
    severity: "warning",
    help: "The canonical link is missing, relative or multiple; does not name the route (compared with seo.canonicalOrigin + the route when set, else by path); is shared by different routes or points every page to the home page; or its target, when it is on the site under test, does not answer 200 directly, is noindex or declares another canonical.",
  },
  "seo/noindex": {
    severity: "error",
    help: "The page is excluded from search (noindex in meta robots or X-Robots-Tag).",
  },
  "seo/lang": {
    severity: "warning",
    help: "The <html> element has no lang attribute.",
  },
  "seo/viewport": {
    severity: "error",
    help: "The viewport meta tag is missing or disables zoom.",
  },
  "seo/h1": {
    severity: "info",
    help: "The page should have exactly one <h1>.",
  },
  "seo/open-graph": {
    severity: "info",
    help: "Open Graph tags (og:title, og:description, og:image) are missing.",
  },
  "seo/structured-data": {
    severity: "warning",
    help: "A JSON-LD block is not valid JSON.",
  },
  "seo/robots-txt": {
    severity: "warning",
    help: "robots.txt is missing, unreachable or blocks the whole site; or (info) declares no Sitemap: line.",
  },
  "seo/sitemap": {
    severity: "info",
    help: "No sitemap resolves: neither the robots.txt Sitemap: lines nor /sitemap.xml, /sitemap-index.xml or /sitemap_index.xml answer a valid <urlset> or <sitemapindex>.",
  },
  "seo/hreflang": {
    severity: "warning",
    help: "An hreflang annotation is relative or has an invalid language code, the page has no self-referencing annotation, or an alternate on the site under test does not link back.",
  },
  "seo/soft-404": {
    severity: "error",
    help: "A random missing path (/qa-sweep-404-<random>) answers 2xx instead of 404/410: every typo and dead link looks like a real page to search engines. Only when seo.soft404 and seo.expectIndexable.",
  },
  "seo/sitemap-url-status": {
    severity: "warning",
    help: "A crawled sitemap URL does not answer 200 directly: it fails, redirects, is noindex or declares another canonical. Sitemaps should list final, indexable URLs only.",
  },
  "seo/orphan-page": {
    severity: "info",
    help: "A sitemap URL that no crawled page links to. Only reported when the crawl visited every queued URL.",
  },
  "seo/missing-from-sitemap": {
    severity: "info",
    help: "A crawled, indexable, self-canonical page (without a query string) is not listed in the sitemap.",
  },
  "seo/duplicate-url": {
    severity: "info",
    help: "Two forms of one URL (trailing slash or letter case) both answer 200 without a redirect or a shared canonical.",
  },
});
