/**
 * Run-level rules: whether a screen was audited at all. `applyRuleOverrides`
 * never removes or downgrades them, so a screen that was not measured can never
 * be filtered into a green run.
 */
export const RUN_RULES = Object.freeze({
  "run/failed": {
    severity: "error",
    help: "The page could not be loaded or measured; nothing about it was audited.",
  },
  "run/not-audited": {
    severity: "error",
    help: "The screen measured is not the one requested (redirect, HTTP error, blocking screen, missing app shell or empty page); nothing about the route was audited.",
  },
  "run/dev-build": {
    severity: "warning",
    help: "Results come from a development build (HMR client, dev React); performance, security and SEO numbers do not represent production.",
  },
  "run/waiver-expired": {
    severity: "warning",
    help: "A waiver passed its `until` date; the finding counts again.",
  },
});
