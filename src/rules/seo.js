/** SEO and sharing metadata. */
export const SEO_RULES = Object.freeze({
  "seo/title": {
    severity: "warning",
    help: "The <title> is missing, duplicated or outside 10–60 characters.",
  },
  "seo/meta-description": {
    severity: "warning",
    help: "The meta description is missing or outside 50–160 characters.",
  },
  "seo/canonical": {
    severity: "warning",
    help: "The canonical link is missing, relative, multiple or cross-origin.",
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
    help: "robots.txt is missing, unreachable or blocks the whole site.",
  },
  "seo/sitemap": {
    severity: "info",
    help: "sitemap.xml is missing or invalid.",
  },
});
