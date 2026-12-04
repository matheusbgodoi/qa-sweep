/**
 * Security response headers, judged by VALUE, not presence (D9): HSTS,
 * X-Content-Type-Options, clickjacking protection, Referrer-Policy, plus the
 * localhost downgrade (D12) and version disclosure (G49). Pure functions over
 * lower-cased header maps as Playwright's `allHeaders()` returns them
 * (repeated headers joined with "\n" or ", ").
 */
import { finding } from "../lib/rules.js";
import { frameAncestorsVerdict } from "./csp.js";

/** 180 days: the minimum max-age HSTS preload lists and most scanners accept. */
const HSTS_MIN_MAX_AGE = 15552000;

/** The only X-Frame-Options values browsers still honour (ALLOW-FROM is ignored). */
const VALID_FRAME_OPTIONS = new Set(["DENY", "SAMEORIGIN"]);

const REFERRER_POLICY_TOKENS = new Set([
  "no-referrer",
  "no-referrer-when-downgrade",
  "origin",
  "origin-when-cross-origin",
  "same-origin",
  "strict-origin",
  "strict-origin-when-cross-origin",
  "unsafe-url",
]);

/**
 * Rules about headers a hosting platform (Vercel, Netlify, Cloudflare, nginx)
 * usually adds in production. A local run cannot see them, so they are
 * downgraded to info on loopback/private hosts (D12).
 */
export const PLATFORM_HEADER_RULES = Object.freeze([
  "security/hsts",
  "security/csp",
  "security/csp-meta-only",
  "security/csp-no-script-restriction",
  "security/csp-unsafe-inline",
  "security/csp-wildcard-script",
  "security/csp-hardening",
  "security/content-type-options",
  "security/frame-options",
  "security/referrer-policy",
]);

/** Headers that name server software; a version number in them is disclosed (G49). */
const VERSION_HEADERS = ["server", "x-powered-by", "x-aspnet-version", "x-aspnetmvc-version", "x-generator"];
const VERSION_NUMBER = /\d+\.\d+/;

/**
 * @param {Record<string, string>} headers lower-cased names
 * @param {{ https: boolean, interactive: boolean }} page
 *   interactive: the page has a form, password field or submit button (clickjacking matters there)
 * @returns {import("../lib/rules.js").Finding[]}
 */
export function headerFindings(headers, { https, interactive }) {
  return [
    ...(https ? hstsFindings(headers["strict-transport-security"]) : []),
    ...contentTypeOptionsFindings(headers["x-content-type-options"]),
    ...frameOptionsFindings(headers, interactive),
    ...referrerPolicyFindings(headers["referrer-policy"]),
  ];
}

/** @param {string | undefined} value */
export function hstsFindings(value) {
  const target = { target: "strict-transport-security" };
  if (!value) return [finding("security/hsts", "missing Strict-Transport-Security", target)];
  const maxAge = /(?:^|;)\s*max-age\s*=\s*"?(\d+)"?/i.exec(firstValue(value));
  if (!maxAge)
    return [finding("security/hsts", "Strict-Transport-Security has no max-age: browsers ignore it", target)];
  const seconds = Number(maxAge[1]);
  if (seconds === 0) return [finding("security/hsts", "HSTS disabled: Strict-Transport-Security max-age=0", target)];
  if (seconds < HSTS_MIN_MAX_AGE)
    return [
      finding("security/hsts", `HSTS max-age=${seconds} is under 180 days (${HSTS_MIN_MAX_AGE})`, {
        ...target,
        severity: "info",
      }),
    ];
  return [];
}

/** @param {string | undefined} value */
export function contentTypeOptionsFindings(value) {
  if (firstValue(value ?? "").toLowerCase() === "nosniff") return [];
  return [
    finding("security/content-type-options", "X-Content-Type-Options is not nosniff", {
      target: "x-content-type-options",
    }),
  ];
}

/**
 * Clickjacking protection. A CSP frame-ancestors directive, when present,
 * replaces X-Frame-Options entirely (browsers then ignore XFO), so XFO only
 * counts when no header policy has frame-ancestors. Meta CSPs cannot set it.
 *
 * @param {Record<string, string>} headers
 * @param {boolean} interactive warning on pages with something to click into, info elsewhere
 */
export function frameOptionsFindings(headers, interactive) {
  const verdict = frameAncestorsVerdict(headers["content-security-policy"] ?? "");
  const problem = verdict === "absent" ? xfoProblem(headers["x-frame-options"]) : frameAncestorsProblem(verdict);
  if (!problem) return [];
  return [
    finding("security/frame-options", problem, {
      target: "x-frame-options",
      ...(interactive ? {} : { severity: "info" }),
    }),
  ];
}

function frameAncestorsProblem(verdict) {
  if (verdict === "restricts") return null;
  return "CSP frame-ancestors allows any site (* or a bare scheme): it overrides X-Frame-Options";
}

function xfoProblem(value) {
  if (!value) return "no frame-ancestors in CSP and no X-Frame-Options";
  const values = new Set(splitList(value).map((v) => v.toUpperCase()));
  const [only] = values;
  if (values.size === 1 && VALID_FRAME_OPTIONS.has(only)) return null;
  return `X-Frame-Options "${value.slice(0, 60)}" is ignored by browsers (only DENY or SAMEORIGIN work)`;
}

/**
 * The last recognised token of a Referrer-Policy list is the one browsers use.
 *
 * @param {string | undefined} value
 */
export function referrerPolicyFindings(value) {
  const target = { target: "referrer-policy" };
  if (!value) return [finding("security/referrer-policy", "missing Referrer-Policy", target)];
  const policy = splitList(value)
    .map((token) => token.toLowerCase())
    .filter((token) => REFERRER_POLICY_TOKENS.has(token))
    .at(-1);
  if (policy === "unsafe-url")
    return [
      finding("security/referrer-policy", "Referrer-Policy unsafe-url sends full URLs (path and query) to every site", {
        ...target,
        severity: "warning",
      }),
    ];
  if (policy === "no-referrer-when-downgrade")
    return [
      finding("security/referrer-policy", "Referrer-Policy no-referrer-when-downgrade sends full URLs cross-origin", {
        ...target,
        severity: "info",
      }),
    ];
  return [];
}

/**
 * Header rules downgraded to info: their headers usually come from the
 * hosting platform, which a local run does not have (D12).
 *
 * @param {import("../lib/rules.js").Finding[]} findings
 * @returns {{ findings: import("../lib/rules.js").Finding[], downgraded: number }}
 */
export function downgradeLocalHeaderFindings(findings) {
  let downgraded = 0;
  const out = findings.map((f) => {
    if (!PLATFORM_HEADER_RULES.includes(f.rule) || f.severity === "info") return f;
    downgraded++;
    return { ...f, severity: "info" };
  });
  return { findings: out, downgraded };
}

/**
 * The site row finding that explains the localhost downgrade.
 *
 * @param {number} count header findings downgraded in the section
 */
export function localHeadersFinding(count) {
  return finding(
    "security/local-headers",
    `${count} header finding(s) downgraded to info on a local host: headers are usually added by the hosting ` +
      "platform; verify on the deployed URL (or set security.expectHeadersLocally: true)",
    { target: "local-host" },
  );
}

/**
 * Software versions named in response headers (G49). Pure.
 *
 * @param {Record<string, string>} headers
 * @returns {Array<{ header: string, value: string }>}
 */
export function disclosedVersions(headers) {
  return VERSION_HEADERS.filter((name) => VERSION_NUMBER.test(headers[name] ?? "")).map((name) => ({
    header: name,
    value: headers[name].slice(0, 100),
  }));
}

/**
 * One finding per origin and header that discloses a version.
 *
 * @param {Map<string, Array<{ header: string, value: string }>>} byOrigin
 */
export function versionDisclosureFindings(byOrigin) {
  return [...byOrigin].flatMap(([origin, disclosed]) =>
    disclosed.map(({ header, value }) =>
      finding("security/version-disclosure", `${origin} sends ${header}: ${value}`, { target: `${origin} ${header}` }),
    ),
  );
}

/** First value of a header Playwright may have joined from repeats. */
function firstValue(value) {
  return value.split(/\n/)[0].trim();
}

function splitList(value) {
  return value
    .split(/[\n,]/)
    .map((v) => v.trim())
    .filter(Boolean);
}
