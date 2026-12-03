/**
 * The rule catalog. Every finding qa-sweep reports carries one of these ids.
 *
 * - `severity` is the default; `rules` in the config can override it per id
 *   ("error" | "warning" | "info" | "off").
 * - `help` is the one-line explanation shown in HTML/SARIF/annotations and
 *   documented in docs/rules.md.
 *
 * Accessibility findings from axe-core use dynamic ids (`a11y/axe/<rule>`) and
 * take their severity from axe's impact; they are not listed here.
 */
export const RULES = {
  // ── run ─────────────────────────────────────────────────────────────────
  "run/failed": { severity: "error", help: "The page could not be loaded or measured; nothing about it was audited." },

  // ── layout ──────────────────────────────────────────────────────────────
  "layout/redirected": {
    severity: "warning",
    help: "The route redirected elsewhere (often: no session) — the requested screen was not audited.",
  },
  "layout/horizontal-scroll": {
    severity: "error",
    help: "The document is wider than the viewport, so the page scrolls sideways.",
  },
  "layout/overflow": {
    severity: "error",
    help: "An element extends past the viewport edge (only the outermost culprit is reported).",
  },
  "layout/clipped-by-parent": {
    severity: "warning",
    help: "Content is half-cut by a parent with overflow hidden/clip that does not scroll.",
  },
  "layout/tap-target": {
    severity: "warning",
    help: "A control on a touch profile is smaller than the minimum tap target (default 44 px).",
  },
  "layout/ios-input-zoom": {
    severity: "warning",
    help: "A text field uses a font smaller than 16 px; iOS Safari zooms in on focus and stays zoomed.",
  },
  "layout/covered-by-fixed-bar": {
    severity: "error",
    help: "A control is still under a fixed/sticky bottom bar with the page scrolled to the end — unreachable.",
  },
  "layout/clipped-text": {
    severity: "warning",
    help: "Text is cut by overflow hidden without an ellipsis, so the reader cannot tell it is truncated.",
  },
  "page/console-error": { severity: "warning", help: "The page logged console errors or threw uncaught exceptions." },

  // ── states ──────────────────────────────────────────────────────────────
  "states/not-triggered": {
    severity: "error",
    help: "The scenario's trigger was not found or not clickable — the state was NOT audited.",
  },
  "states/page-horizontal-scroll": {
    severity: "error",
    help: "Opening the layer gave the page horizontal scroll.",
  },
  "states/overflow-x": { severity: "error", help: "The dialog (or main content) overflows horizontally." },
  "states/dialog-no-scroll": {
    severity: "error",
    help: "The dialog is taller than the viewport and does not scroll internally.",
  },
  "states/unreachable-control": {
    severity: "error",
    help: "A control inside a non-scrolling dialog is outside the viewport.",
  },
  "states/tap-target": { severity: "warning", help: "A control inside the layer is smaller than the tap minimum." },
  "states/keyboard-hides-action": {
    severity: "error",
    help: "With the virtual keyboard open (45 % of the height left) the dialog does not scroll and hides controls.",
  },
  "states/escape-does-not-close": { severity: "warning", help: "Pressing Escape does not close the dialog." },

  // ── redirects ───────────────────────────────────────────────────────────
  "redirects/status": { severity: "error", help: "The HTTP status differs from the expected one." },
  "redirects/location": { severity: "error", help: "The Location header differs from the expected target." },

  // ── content ─────────────────────────────────────────────────────────────
  "content/removed": { severity: "error", help: "Visible text present on the baseline is missing on the candidate." },
  "content/added": {
    severity: "warning",
    help: "Visible text appears on the candidate that the baseline does not have.",
  },

  // ── accessibility (custom probes; axe rules are dynamic) ────────────────
  "a11y/text-spacing": {
    severity: "error",
    help: "WCAG 1.4.12: with increased line, paragraph, letter and word spacing, text is clipped or overlaps.",
  },
  "a11y/reflow": {
    severity: "error",
    help: "WCAG 1.4.10: content needs two-dimensional scrolling at 320 CSS px (400 % zoom).",
  },
  "a11y/focus-not-visible": {
    severity: "error",
    help: "WCAG 2.4.7: a control receives keyboard focus without any visible change.",
  },
  "a11y/focus-obscured": {
    severity: "error",
    help: "WCAG 2.4.11: the focused control is entirely hidden by author content such as a sticky bar.",
  },
  "a11y/keyboard-trap": { severity: "error", help: "WCAG 2.1.2: keyboard focus cannot move past a component." },
  "a11y/reduced-motion": {
    severity: "warning",
    help: "WCAG 2.3.3: animations keep running with prefers-reduced-motion: reduce.",
  },
  "a11y/axe-failed": {
    severity: "warning",
    help: "axe-core could not run on this state (often a CSP that blocks injected scripts); it was not checked for accessibility.",
  },
  "a11y/axe-incomplete": {
    severity: "info",
    help: "axe-core could not decide these checks automatically; they need a manual look.",
  },

  // ── performance ─────────────────────────────────────────────────────────
  "perf/lcp": { severity: "warning", help: "Largest Contentful Paint is above the 'good' threshold (2.5 s)." },
  "perf/cls": { severity: "warning", help: "Cumulative Layout Shift is above the 'good' threshold (0.1)." },
  "perf/tbt": { severity: "warning", help: "Total Blocking Time (lab proxy for INP) is above 200 ms." },
  "perf/fcp": { severity: "info", help: "First Contentful Paint is above the 'good' threshold (1.8 s)." },
  "perf/oversized-image": {
    severity: "warning",
    help: "An image is downloaded much larger than it is displayed (wasted bytes).",
  },
  "perf/image-without-dimensions": {
    severity: "warning",
    help: "An image has no width/height (or aspect-ratio), which causes layout shift while loading.",
  },
  "perf/page-weight": { severity: "info", help: "Total transferred bytes exceed the configured budget." },

  // ── links and network ───────────────────────────────────────────────────
  "links/broken": { severity: "error", help: "A link points to a URL that answers 4xx/5xx or does not answer." },
  "links/failed-request": {
    severity: "error",
    help: "A subresource (script, style, image, font, XHR) failed or returned 4xx/5xx.",
  },
  "links/mixed-content": {
    severity: "error",
    help: "An HTTPS page loads an http:// resource, which browsers block or warn about.",
  },

  // ── SEO / metadata ──────────────────────────────────────────────────────
  "seo/title": { severity: "warning", help: "The <title> is missing, duplicated or outside 10–60 characters." },
  "seo/meta-description": {
    severity: "warning",
    help: "The meta description is missing or outside 50–160 characters.",
  },
  "seo/canonical": { severity: "warning", help: "The canonical link is missing, relative, multiple or cross-origin." },
  "seo/noindex": {
    severity: "error",
    help: "The page is excluded from search (noindex in meta robots or X-Robots-Tag).",
  },
  "seo/lang": { severity: "warning", help: "The <html> element has no lang attribute." },
  "seo/viewport": { severity: "error", help: "The viewport meta tag is missing or disables zoom." },
  "seo/h1": { severity: "info", help: "The page should have exactly one <h1>." },
  "seo/open-graph": { severity: "info", help: "Open Graph tags (og:title, og:description, og:image) are missing." },
  "seo/structured-data": { severity: "warning", help: "A JSON-LD block is not valid JSON." },
  "seo/robots-txt": { severity: "warning", help: "robots.txt is missing, unreachable or blocks the whole site." },
  "seo/sitemap": { severity: "info", help: "sitemap.xml is missing or invalid." },

  // ── security headers ────────────────────────────────────────────────────
  "security/hsts": { severity: "warning", help: "HTTPS response without Strict-Transport-Security." },
  "security/csp": { severity: "warning", help: "No Content-Security-Policy header." },
  "security/content-type-options": { severity: "warning", help: "X-Content-Type-Options is not 'nosniff'." },
  "security/frame-options": {
    severity: "warning",
    help: "Neither CSP frame-ancestors nor X-Frame-Options protects against clickjacking.",
  },
  "security/referrer-policy": { severity: "info", help: "No Referrer-Policy header." },
  "security/cookie-flags": {
    severity: "warning",
    help: "A cookie set over HTTPS lacks Secure, or a session-like cookie lacks HttpOnly/SameSite.",
  },
  "security/source-map": { severity: "info", help: "Production JavaScript source maps are publicly reachable." },

  // ── visual ──────────────────────────────────────────────────────────────
  "visual/diff": { severity: "error", help: "The screenshot differs from the approved baseline beyond the threshold." },
  "visual/size-changed": {
    severity: "error",
    help: "The screenshot dimensions differ from the baseline (page height changed).",
  },
  "visual/new-baseline": { severity: "info", help: "No baseline existed; the current screenshot was saved as one." },
};

export const SEVERITIES = ["error", "warning", "info"];
const RANK = { error: 3, warning: 2, info: 1, off: 0 };

/**
 * @typedef {{ rule: string, severity: "error"|"warning"|"info", message: string, target?: string }} Finding
 */

/**
 * Builds a finding with the catalog's default severity.
 *
 * @param {string} rule
 * @param {string} message
 * @param {{ target?: string, severity?: "error"|"warning"|"info" }} [extra]
 * @returns {Finding}
 */
export function finding(rule, message, extra = {}) {
  const severity = extra.severity ?? RULES[rule]?.severity;
  if (!severity) throw new Error(`Unknown rule without severity: ${rule}`);
  return { rule, severity, message, ...(extra.target ? { target: extra.target } : {}) };
}

/**
 * Applies `rules` overrides from the config. "off" removes the finding.
 * The most specific key wins: `a11y/axe/region`, then `a11y/axe/*`, then `a11y/*`.
 *
 * @param {Finding[]} findings
 * @param {Record<string, string>} overrides
 */
export function applyRuleOverrides(findings, overrides = {}) {
  return findings.flatMap((f) => {
    const override = overrideFor(f.rule, overrides);
    if (override === "off") return [];
    return override ? [{ ...f, severity: override }] : [f];
  });
}

function overrideFor(rule, overrides) {
  if (overrides[rule]) return overrides[rule];
  const parts = rule.split("/");
  for (let length = parts.length - 1; length > 0; length--) {
    const key = `${parts.slice(0, length).join("/")}/*`;
    if (overrides[key]) return overrides[key];
  }
  return undefined;
}

/** Markdown catalog of every rule, written to docs/rules.md by `npm run docs`. */
export function renderRulesMarkdown() {
  const groups = new Map();
  for (const [id, rule] of Object.entries(RULES)) {
    const group = id.split("/")[0];
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push([id, rule]);
  }
  const lines = [
    "# Rule reference",
    "",
    "<!-- Generated from src/lib/rules.js by `npm run docs`. Do not edit by hand. -->",
    "",
    "Every finding carries a rule id. Change a rule's severity, or turn it off, with `rules` in the config:",
    "",
    "```json",
    '{ "rules": { "layout/clipped-text": "info", "seo/open-graph": "off", "a11y/axe/*": "error" } }',
    "```",
    "",
    "`prefix/*` matches every rule under that prefix; the most specific key wins.",
    "",
  ];
  for (const [group, rules] of groups) {
    lines.push(`## ${group}`, "", "| Rule | Default | What it means |", "|---|---|---|");
    for (const [id, rule] of rules) lines.push(`| \`${id}\` | ${rule.severity} | ${rule.help.replace(/\|/g, "\\|")} |`);
    lines.push("");
  }
  lines.push(
    "## a11y/axe/*",
    "",
    "Every [axe-core rule](https://dequeuniversity.com/rules/axe/) that fails is reported as `a11y/axe/<rule-id>` " +
      "(for example `a11y/axe/color-contrast`). Severity follows axe's impact: critical and serious → error, " +
      "moderate → warning, minor → info.",
    "",
  );
  return lines.join("\n");
}

/**
 * Does any finding reach the `failOn` level?
 *
 * @param {Finding[]} findings
 * @param {"error"|"warning"|"info"|"never"} failOn
 */
export function reachesFailLevel(findings, failOn) {
  if (failOn === "never") return false;
  return findings.some((f) => RANK[f.severity] >= RANK[failOn]);
}

export function severityRank(severity) {
  return RANK[severity] ?? 0;
}
