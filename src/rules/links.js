/** Links, subresources, mixed content and the crawl itself. */
export const LINKS_RULES = Object.freeze({
  "links/broken": {
    severity: "error",
    help: "A link points to a URL that answers 4xx/5xx or does not answer. A crawled page that answers 4xx/5xx is reported here, on the pages linking to it, and is not crawled further.",
  },
  "links/failed-request": {
    severity: "error",
    help: "A subresource (script, style, image, font, XHR) failed or returned 4xx/5xx.",
  },
  "links/mixed-content": {
    severity: "error",
    help: "An HTTPS page loads an http:// resource, which browsers block or warn about.",
  },
  "links/unverifiable": {
    severity: "info",
    help: "A link to another site answered 401, 403, 429 or 999 (bot protection or rate limiting): it may work in a browser, check it by hand.",
  },
  "links/redirected": {
    severity: "info",
    help: "A same-site link points to a permanent redirect (301/308); link the final URL instead. Temporary redirects (302/307, e.g. login bounces) are not reported.",
  },
  "links/redirect-chain": {
    severity: "info",
    help: "A same-site link goes through two or more redirects before reaching a page; each hop costs a round trip.",
  },
  "links/crawl-truncated": {
    severity: "warning",
    help: "The crawl stopped at links.maxPages with URLs still queued, so part of the site was not checked; raise links.maxPages.",
  },
});
