/**
 * Content-Security-Policy parsing and evaluation (D10, G31, G130). Pure.
 *
 * Semantics followed (CSP Level 3):
 * - A header value may carry several policies separated by "," (and
 *   Playwright joins repeated headers with "\n"). Every enforced policy
 *   applies, so a resource loads only when ALL of them allow it.
 * - Scripts fall back script-src-elem → script-src → default-src.
 * - A nonce, a hash or 'strict-dynamic' makes the browser ignore
 *   'unsafe-inline'; 'strict-dynamic' also ignores host and scheme sources.
 * - In a <meta> policy, frame-ancestors, report-uri, report-to and sandbox are ignored.
 */
import { finding } from "../lib/rules.js";

/** @typedef {{ origin: "header"|"meta", directives: Map<string, string[]> }} Policy */

const META_IGNORED = new Set(["frame-ancestors", "report-uri", "report-to", "sandbox"]);
const SCRIPT_FALLBACK = ["script-src-elem", "script-src", "default-src"];
/** Sources that let ANY host (or data: URLs) serve scripts. */
const WILDCARD_SCRIPT_SOURCES = new Set(["*", "http:", "https:", "data:", "http://*", "https://*", "blob:"]);
const NONCE_OR_HASH = /^'(?:nonce-|sha256-|sha384-|sha512-)/i;

/**
 * Policies of one header value or meta content. Directive names are
 * lower-cased; the first occurrence of a directive wins (as in browsers).
 *
 * @param {string} value
 * @param {"header"|"meta"} origin
 * @returns {Policy[]}
 */
export function parseCsp(value, origin = "header") {
  return String(value ?? "")
    .split(/[\n,]/)
    .map((text) => parsePolicy(text, origin))
    .filter((policy) => policy.directives.size > 0);
}

/** @returns {Policy} */
function parsePolicy(text, origin) {
  const directives = new Map();
  for (const part of text.split(";")) {
    const [name, ...sources] = part.trim().split(/\s+/);
    const directive = name?.toLowerCase();
    if (!directive || directives.has(directive)) continue;
    if (origin === "meta" && META_IGNORED.has(directive)) continue;
    directives.set(directive, sources.map(normalizeSource));
  }
  return { origin, directives };
}

/** Keywords and schemes are case-insensitive; nonces and hashes are not. */
function normalizeSource(source) {
  if (!NONCE_OR_HASH.test(source)) return source.toLowerCase();
  const valueStart = source.indexOf("-") + 1;
  return source.slice(0, valueStart).toLowerCase() + source.slice(valueStart);
}

/**
 * The script sources a policy enforces, or null when it does not restrict scripts.
 *
 * @param {Policy} policy
 * @returns {string[] | null}
 */
export function effectiveScriptSources(policy) {
  const directive = SCRIPT_FALLBACK.find((name) => policy.directives.has(name));
  return directive ? policy.directives.get(directive) : null;
}

/**
 * How a policy treats scripts: whether inline scripts run, whether any host
 * may serve scripts, and the nonces it trusts.
 *
 * @param {Policy} policy
 */
export function scriptControl(policy) {
  const sources = effectiveScriptSources(policy);
  if (!sources)
    return { restricts: false, inline: true, anyHost: true, wildcard: "*", nonces: [], usesNonceOrHash: false };
  const strictDynamic = sources.includes("'strict-dynamic'");
  const usesNonceOrHash = sources.some((s) => NONCE_OR_HASH.test(s));
  const wildcard = strictDynamic ? undefined : sources.find((s) => WILDCARD_SCRIPT_SOURCES.has(s));
  return {
    restricts: true,
    inline: sources.includes("'unsafe-inline'") && !usesNonceOrHash && !strictDynamic,
    anyHost: Boolean(wildcard),
    wildcard,
    nonces: noncesOf(sources),
    usesNonceOrHash,
  };
}

/** @param {string[]} sources */
function noncesOf(sources) {
  return sources.filter((s) => /^'nonce-/i.test(s)).map((s) => s.slice("'nonce-".length, -1));
}

/**
 * Nonces named by any enforced policy.
 *
 * @param {Policy[]} policies
 * @returns {string[]}
 */
export function policyNonces(policies) {
  return [...new Set(policies.flatMap((policy) => scriptControl(policy).nonces))];
}

/**
 * Findings for the CSP of one document: missing, meta-only, and the
 * effective script policy of all enforced policies together.
 *
 * @param {{ header?: string, reportOnly?: string, meta?: string[] }} csp
 *   header: Content-Security-Policy value; reportOnly: the Report-Only header; meta: <meta http-equiv> contents
 * @returns {import("../lib/rules.js").Finding[]}
 */
export function cspFindings({ header = "", reportOnly = "", meta = [] }) {
  const target = { target: "content-security-policy" };
  const headerPolicies = parseCsp(header, "header");
  const metaPolicies = meta.flatMap((content) => parseCsp(content, "meta"));
  const policies = [...headerPolicies, ...metaPolicies];
  if (policies.length === 0) {
    const message = parseCsp(reportOnly).length
      ? "only Content-Security-Policy-Report-Only: nothing is enforced"
      : "missing Content-Security-Policy";
    return [finding("security/csp", message, target)];
  }
  const out = [];
  if (headerPolicies.length === 0)
    out.push(
      finding(
        "security/csp-meta-only",
        "CSP only in <meta http-equiv>: frame-ancestors, report-uri/report-to and sandbox are ignored there",
        target,
      ),
    );
  return [...out, ...scriptPolicyFindings(policies)];
}

/** @param {Policy[]} policies every enforced policy (header and meta) */
function scriptPolicyFindings(policies) {
  const controls = policies.map(scriptControl);
  const target = { target: "content-security-policy" };
  if (!controls.some((c) => c.restricts))
    return [
      finding(
        "security/csp-no-script-restriction",
        "CSP sets no script-src or default-src: any script, inline or from any host, runs",
        target,
      ),
    ];
  const out = [];
  if (controls.every((c) => c.inline))
    out.push(
      finding(
        "security/csp-unsafe-inline",
        "script-src allows 'unsafe-inline' without a nonce or hash: injected inline scripts run",
        { target: "script-src 'unsafe-inline'" },
      ),
    );
  if (controls.every((c) => c.anyHost)) {
    const wildcard = controls.find((c) => c.restricts)?.wildcard ?? "*";
    out.push(
      finding("security/csp-wildcard-script", `script sources allow ${wildcard}: scripts load from any host`, {
        target: `script-src ${wildcard}`,
      }),
    );
  }
  const hardening = hardeningGaps(policies, controls);
  if (hardening.length)
    out.push(finding("security/csp-hardening", `CSP hardening: ${hardening.join("; ")}`, { target: "hardening" }));
  return out;
}

/** Info-level gaps: plugins, <base> injection, eval. */
function hardeningGaps(policies, controls) {
  const gaps = [];
  if (!policies.some(restrictsObjects)) gaps.push("no object-src 'none' (and default-src does not restrict plugins)");
  if (controls.some((c) => c.usesNonceOrHash) && !policies.some((p) => p.directives.has("base-uri")))
    gaps.push("nonce/hash policy without base-uri: an injected <base> re-points relative scripts");
  if (policies.every(allowsEval)) gaps.push("script-src allows 'unsafe-eval'");
  return gaps;
}

/** eval() is governed by script-src → default-src (not script-src-elem). */
function allowsEval(policy) {
  const sources = policy.directives.get("script-src") ?? policy.directives.get("default-src");
  return !sources || sources.includes("'unsafe-eval'");
}

/** @param {Policy} policy */
function restrictsObjects(policy) {
  const sources = policy.directives.get("object-src") ?? policy.directives.get("default-src");
  return Boolean(sources) && !sources.some((s) => WILDCARD_SCRIPT_SOURCES.has(s));
}

/**
 * Clickjacking protection from the header CSP: "absent" when no header
 * policy has frame-ancestors, "restricts" when one limits the framing sites,
 * "allows-any" when frame-ancestors is present but allows * or a bare scheme
 * (browsers then ignore X-Frame-Options too).
 *
 * @param {string} headerValue Content-Security-Policy header
 * @returns {"absent"|"restricts"|"allows-any"}
 */
export function frameAncestorsVerdict(headerValue) {
  const lists = parseCsp(headerValue, "header")
    .map((policy) => policy.directives.get("frame-ancestors"))
    .filter(Boolean);
  if (lists.length === 0) return "absent";
  const restricting = (sources) => !sources.some((s) => /^(?:\*|[a-z][a-z0-9+.-]*:(?:\/\/\*)?)$/.test(s));
  return lists.some(restricting) ? "restricts" : "allows-any";
}
