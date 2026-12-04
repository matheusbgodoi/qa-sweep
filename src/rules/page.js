/** Page-level signals collected while any screen is measured (console, failed requests). */
export const PAGE_RULES = Object.freeze({
  "page/console-error": {
    severity: "warning",
    help: "The page logged console errors or threw uncaught exceptions.",
  },
  "page/third-party-console-error": {
    severity: "info",
    help: "A script from another origin logged an error; usually outside the team's control.",
  },
  "page/failed-request": {
    severity: "warning",
    help: "A first-party fetch/XHR answered 4xx/5xx or failed while the screen was measured.",
  },
});
