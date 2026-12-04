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
});
