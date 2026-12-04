/** Links, subresources and mixed content. */
export const LINKS_RULES = Object.freeze({
  "links/broken": {
    severity: "error",
    help: "A link points to a URL that answers 4xx/5xx or does not answer.",
  },
  "links/failed-request": {
    severity: "error",
    help: "A subresource (script, style, image, font, XHR) failed or returned 4xx/5xx.",
  },
  "links/mixed-content": {
    severity: "error",
    help: "An HTTPS page loads an http:// resource, which browsers block or warn about.",
  },
});
