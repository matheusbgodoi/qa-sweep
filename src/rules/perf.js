/**
 * Lab performance rules (Chromium). Network and caching diagnostics measured
 * against a loopback or private-network baseUrl are reported at info with
 * "(local server; verify on the deployed URL)": a local server's headers say
 * nothing about the CDN in production.
 */
export const PERF_RULES = Object.freeze({
  "perf/lcp": {
    severity: "warning",
    help: "Largest Contentful Paint is above the 'good' threshold (2.5 s). The message names the LCP element and its time breakdown (TTFB, load delay, load duration, render delay).",
  },
  "perf/cls": {
    severity: "warning",
    help: "Cumulative Layout Shift is above the 'good' threshold (0.1). The message names what moved in the worst session window (selector path, never page text).",
  },
  "perf/tbt": {
    severity: "warning",
    help: "Total Blocking Time (lab proxy for INP) is above 200 ms. Long tasks are clipped at First Contentful Paint, as Lighthouse does.",
  },
  "perf/fcp": {
    severity: "info",
    help: "First Contentful Paint is above the 'good' threshold (1.8 s).",
  },
  "perf/oversized-image": {
    severity: "warning",
    help: "A raster image is downloaded much larger than it is displayed (wasted bytes). SVGs are never reported; object-fit: cover/none is taken into account.",
  },
  "perf/image-without-dimensions": {
    severity: "warning",
    help: "An image has neither width/height attributes, a CSS width and height, nor an aspect-ratio, which causes layout shift while loading.",
  },
  "perf/page-weight": {
    severity: "info",
    help: "Total transferred bytes exceed the configured budget, or (no budget set) an advisory 3000 KB on mobile / 5000 KB on desktop.",
  },
  "perf/shift-moved-control": {
    severity: "warning",
    help: "A layout shift without user input moved a link, button or form control: a tap aimed at it lands on something else. Emitted on perf rows (during load) and on states rows (after the steps, Chromium).",
  },
  "perf/scroll-shift": {
    severity: "warning",
    help: "Content shifted while the page was scrolled (lazy block or image inserted above the reader). Emitted on layout rows in Chromium; WebKit has no layout-shift entries.",
  },
  "perf/late-shift": {
    severity: "warning",
    help: "Content shifted after a states scenario ran its steps, without recent input (a result inserted late, a validation message pushing the form). Emitted on states rows in Chromium.",
  },
  "perf/server-response": {
    severity: "warning",
    help: "The server took longer than budgets.serverResponseMs (default 600 ms) from request to first byte. Measured on unthrottled profiles only.",
  },
  "perf/lcp-lazy-loaded": {
    severity: "warning",
    help: "The LCP image has loading=lazy, so the browser waits for layout before fetching the most important image.",
  },
  "perf/lcp-not-discoverable": {
    severity: "info",
    help: "The LCP image is a CSS background or is absent from the initial HTML, so the preload scanner cannot find it. Reported when LCP is over budget.",
  },
  "perf/lcp-no-priority": {
    severity: "info",
    help: "The LCP image has no fetchpriority=high and no preload. Reported when LCP is over budget.",
  },
  "perf/cache-policy": {
    severity: "warning",
    help: "A content-hashed first-party asset is cached for less than 7 days (or no-store/no-cache): it never changes, so it can be max-age=31536000, immutable.",
  },
  "perf/html-long-cache": {
    severity: "warning",
    help: "An HTML document is cached by the browser for an hour or more (or immutable): after a deploy, users keep stale HTML that references deleted chunks.",
  },
  "perf/uncompressed": {
    severity: "warning",
    help: "A first-party text response (HTML, CSS, JS, JSON, SVG, XML) over 1.5 KB was sent without Content-Encoding (br, gzip, zstd).",
  },
  "perf/js-weight": {
    severity: "warning",
    help: "Script bytes transferred by the page exceed budgets.jsKb.",
  },
  "perf/render-blocking": {
    severity: "info",
    help: "A resource blocked the first render (Chromium renderBlockingStatus). Reported only when perf/fcp or perf/lcp fired, ignoring one small first-party stylesheet.",
  },
  "perf/unused-preconnect": {
    severity: "info",
    help: "A <link rel=preconnect> origin received no request during load, or a font-origin preconnect lacks crossorigin (fonts use a CORS connection, so it goes unused).",
  },
  "perf/legacy-image-format": {
    severity: "info",
    help: "A JPEG or PNG over 100 KB was transferred; AVIF or WebP is usually much smaller.",
  },
});
