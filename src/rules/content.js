/** Visible-content diff rules. */
export const CONTENT_RULES = Object.freeze({
  "content/removed": {
    severity: "error",
    help: "Visible text present on the baseline is missing on the candidate.",
  },
  "content/added": {
    severity: "warning",
    help: "Visible text appears on the candidate that the baseline does not have.",
  },
});
