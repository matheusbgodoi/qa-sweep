/** Redirect and status-code rules. */
export const REDIRECTS_RULES = Object.freeze({
  "redirects/status": {
    severity: "error",
    help: "The HTTP status differs from the expected one.",
  },
  "redirects/location": {
    severity: "error",
    help: "The Location header differs from the expected target.",
  },
  "redirects/query-dropped": {
    severity: "error",
    help: "With preserveQuery, the redirect lost the query string (a qa_sweep_marker=1 parameter is sent and must survive in Location): campaign and tracking parameters would be lost.",
  },
  "redirects/not-https": {
    severity: "error",
    help: "With expectHttps, the redirect's Location is not an https:// URL.",
  },
});
