/**
 * CSP violations the browser reported while the screen was measured (G30,
 * L4): `securitypolicyviolation` events, in Chromium and WebKit alike.
 * Enforced → security/csp-blocked (a feature is broken now); Report-Only →
 * security/csp-report-only (it breaks when the policy is enforced).
 *
 * Attached in layout and states only: the a11y phase injects its own styles
 * (text-spacing) and would report qa-sweep's violations, not the app's.
 */
import { finding } from "../lib/rules.js";
import { isFirstParty, safeOrigin } from "../lib/urls.js";

const MAX_RECORDED = 50;
const MAX_FINDINGS = 10;
/** The Vercel preview toolbar loads from these hosts and is not part of the app. */
const PREVIEW_TOOLBAR_HOSTS = [/(^|\.)vercel\.live$/, /(^|\.)pusher\.com$/];

/**
 * @typedef {{ effectiveDirective: string, blockedURI: string, disposition: "enforce"|"report",
 *   sourceFile: string, lineNumber: number, sample: string }} CspViolation
 */

/** Runs in the page before any of its scripts: records violations in window.__qaSweepCsp. */
function recordCspViolations(maxRecorded) {
  if (window.__qaSweepCsp) return;
  const violations = [];
  Object.defineProperty(window, "__qaSweepCsp", { value: violations, enumerable: false });
  window.addEventListener(
    "securitypolicyviolation",
    (event) => {
      if (violations.length >= maxRecorded) return;
      violations.push({
        effectiveDirective: event.effectiveDirective || event.violatedDirective || "",
        blockedURI: event.blockedURI || "",
        disposition: event.disposition === "report" ? "report" : "enforce",
        sourceFile: event.sourceFile || "",
        lineNumber: event.lineNumber || 0,
        sample: (event.sample || "").slice(0, 40),
      });
    },
    true,
  );
}

/**
 * One finding per disposition, directive and blocked origin. Pure.
 *
 * @param {CspViolation[]} violations
 * @param {{ pageUrl: string }} context
 * @returns {import("../lib/rules.js").Finding[]}
 */
export function cspViolationFindings(violations, { pageUrl }) {
  const byKey = new Map();
  for (const violation of violations) {
    if (isPreviewToolbar(violation, pageUrl)) continue;
    const blocked = blockedLabel(violation.blockedURI);
    const key = `${violation.disposition} ${violation.effectiveDirective} ${blocked}`;
    if (!byKey.has(key)) byKey.set(key, { violation, blocked });
  }
  return [...byKey.values()].slice(0, MAX_FINDINGS).map(({ violation, blocked }) => {
    const enforced = violation.disposition === "enforce";
    const where = violation.sourceFile
      ? ` (from ${violation.sourceFile.split(/[?#]/)[0]}:${violation.lineNumber})`
      : "";
    const sample = violation.sample ? ` — "${violation.sample}"` : "";
    const message = enforced
      ? `CSP blocked ${blocked} (${violation.effectiveDirective})${where}${sample}`
      : `Report-Only CSP would block ${blocked} (${violation.effectiveDirective})${where}${sample}`;
    return finding(enforced ? "security/csp-blocked" : "security/csp-report-only", message, {
      target: `${violation.effectiveDirective} ${blocked}`,
    });
  });
}

/** "inline", "eval", "data", … stay as keywords; URLs become their origin. */
function blockedLabel(blockedURI) {
  if (!blockedURI) return "inline";
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(blockedURI)) return blockedURI.replace(/:$/, "");
  return safeOrigin(blockedURI) ?? blockedURI;
}

function isPreviewToolbar(violation, pageUrl) {
  if (!/\.vercel\.app$/i.test(new URL(pageUrl).hostname)) return false;
  const origin = safeOrigin(violation.blockedURI);
  if (!origin) return false;
  const host = new URL(origin).hostname;
  return PREVIEW_TOOLBAR_HOSTS.some((pattern) => pattern.test(host));
}

/**
 * The init script runs in every frame: a first-party embed with its own policy
 * records its own violations. A third-party embed (a video, a map, a payment or
 * chat widget) runs under the vendor's policy, which the app does not control:
 * its violations are not the app's findings.
 */
async function violationsInFirstPartyFrames(page, ctx) {
  const firstPartyOrigins = [
    ...(ctx.config.network?.allowOrigins ?? []),
    ...(ctx.config.security?.firstPartyOrigins ?? []),
  ];
  const frames = page.frames().filter((frame) => isFirstPartyFrame(frame.url(), ctx.baseUrl, firstPartyOrigins));
  const perFrame = await Promise.all(
    frames.map((frame) => frame.evaluate(() => window.__qaSweepCsp ?? []).catch(() => [])),
  );
  return perFrame.flat();
}

/** about:blank, srcdoc and blob frames inherit the embedding document's origin and policy. */
const isFirstPartyFrame = (url, baseUrl, firstPartyOrigins) =>
  !/^https?:/.test(url) || isFirstParty(url, baseUrl, firstPartyOrigins);

/** @type {import("./index.js").PageSignal} */
export const cspViolationsSignal = {
  name: "csp-violations",
  enabled: (config) => config.security?.cspViolations !== false,
  async attach(page, ctx) {
    if (ctx.phase === "a11y") return { collect: async () => [] };
    await page.addInitScript(recordCspViolations, MAX_RECORDED);
    return {
      async collect() {
        return cspViolationFindings(await violationsInFirstPartyFrames(page, ctx), {
          pageUrl: page.url() || ctx.baseUrl,
        });
      },
    };
  },
};
