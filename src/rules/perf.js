/** Lab performance rules (Chromium). */
export const PERF_RULES = Object.freeze({
  "perf/lcp": {
    severity: "warning",
    help: "Largest Contentful Paint is above the 'good' threshold (2.5 s).",
  },
  "perf/cls": {
    severity: "warning",
    help: "Cumulative Layout Shift is above the 'good' threshold (0.1).",
  },
  "perf/tbt": {
    severity: "warning",
    help: "Total Blocking Time (lab proxy for INP) is above 200 ms.",
  },
  "perf/fcp": {
    severity: "info",
    help: "First Contentful Paint is above the 'good' threshold (1.8 s).",
  },
  "perf/oversized-image": {
    severity: "warning",
    help: "An image is downloaded much larger than it is displayed (wasted bytes).",
  },
  "perf/image-without-dimensions": {
    severity: "warning",
    help: "An image has no width/height (or aspect-ratio), which causes layout shift while loading.",
  },
  "perf/page-weight": {
    severity: "info",
    help: "Total transferred bytes exceed the configured budget.",
  },
});
