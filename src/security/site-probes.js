/**
 * Network probes of the security check. SAFETY RULES (each is tested):
 * - every request goes through appFetch: GET only, auth only to the baseUrl origin;
 * - requests go only to the app's own origin (the HTTP→HTTPS probe asks the
 *   same host over port 80, WITHOUT credentials since it is another origin);
 * - no payloads, no fuzzing, no crafted Host / X-Forwarded-* headers, no
 *   parameter tampering; the only added headers are Origin (CORS) and Range;
 * - response bodies are matched against signatures and dropped: findings name
 *   the signature, never the content;
 * - the active probes (exposed files, CORS) are opt-in.
 */
import { randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { finding } from "../lib/rules.js";
import { isLoopbackOrPrivateHost, joinUrl, routeFromUrl } from "../lib/urls.js";
import { parseCsp, policyNonces, scriptControl } from "./csp.js";

const PROBE_TIMEOUT_MS = 5000;
const SMALL_READ_BYTES = 4096;
const ERROR_PAGE_READ_BYTES = 65536;

/**
 * Error pages that leak internals (G44). Debug consoles first: they are the
 * most severe (an interactive debugger is remote code execution).
 */
const ERROR_SIGNATURES = [
  { name: "Werkzeug interactive debugger", pattern: /Werkzeug Debugger|__debugger__=yes/, severity: "error" },
  {
    name: "Django DEBUG = True page",
    pattern: /seeing this error because you have (?:<code>)?DEBUG = True/,
    severity: "error",
  },
  {
    name: "Laravel Whoops/Ignition debug page",
    pattern: /Whoops! There was an error|laravel-ignition|window\.ignite\s*\(/,
    severity: "error",
  },
  { name: "Python traceback", pattern: /Traceback \(most recent call last\)/, severity: "warning" },
  {
    name: "Node.js stack trace",
    pattern: /\bat (?:Object\.<anonymous>|[\w$.<>]+) \((?:\/|file:\/\/\/|[A-Za-z]:\\)[^\s)]*:\d+:\d+\)/,
    severity: "warning",
  },
  {
    name: "Java stack trace",
    pattern: /\bat (?:java|javax|jakarta|org\.springframework|org\.apache)\.[\w.$]+\([\w$]+\.java:\d+\)/,
    severity: "warning",
  },
  {
    name: "ASP.NET error page",
    pattern: /Server Error in '[^']*' Application[\s\S]*Stack Trace:/,
    severity: "warning",
  },
  { name: "Rails exception page", pattern: /Action Controller: Exception caught/, severity: "warning" },
  {
    name: "PHP fatal error",
    pattern: /(?:Fatal|Parse) error(?:<\/b>)?:[^\n]{0,300}? on line (?:<b>)?\d+/,
    severity: "warning",
  },
];

/** Files that must never be served (G33). Bodies must match the format, not just answer 200. */
const EXPOSED_FILES = [
  { path: "/.git/HEAD", signature: "git HEAD", matches: (body) => /^(?:ref: refs\/|[0-9a-f]{40}\s*$)/.test(body) },
  { path: "/.git/config", signature: "git config", matches: (body) => /^\s*\[core\]/m.test(body) },
  { path: "/.env", signature: "dotenv", matches: isDotenv },
  { path: "/.env.local", signature: "dotenv", matches: isDotenv },
  { path: "/.env.production", signature: "dotenv", matches: isDotenv },
];

/** Unregistrable origins (RFC 6761 .invalid) used to ask the server whether it reflects any Origin. */
const CORS_PROBE_SUFFIX = "qa-sweep-probe.invalid";

/**
 * The first error-page signature in a body, or null. Pure.
 *
 * @param {string} body
 * @returns {{ name: string, severity: "error"|"warning" } | null}
 */
export function errorSignature(body) {
  const hit = ERROR_SIGNATURES.find(({ pattern }) => pattern.test(body));
  return hit ? { name: hit.name, severity: hit.severity } : null;
}

/**
 * First-party 4xx/5xx document/fetch/xhr responses of a page load whose body
 * leaks a stack trace or debug page. Only error bodies are scanned, so
 * articles that quote a stack trace never match.
 *
 * @param {import("../lib/network-ledger.js").LedgerEntry[]} ledger
 * @param {string} baseUrl
 */
export function errorDisclosureFindings(ledger, baseUrl) {
  const seen = new Set();
  return ledger.flatMap((entry) => {
    if (!entry.firstParty || !entry.body || (entry.status ?? 0) < 400) return [];
    if (!["document", "fetch", "xhr"].includes(entry.resourceType)) return [];
    const signature = errorSignature(entry.body);
    const where = routeFromUrl(entry.url.split(/[?#]/)[0], baseUrl) ?? entry.url.split(/[?#]/)[0];
    const key = `${signature?.name} ${where}`;
    if (!signature || seen.has(key)) return [];
    seen.add(key);
    return [disclosureFinding(signature, `${entry.method} ${where} → ${entry.status}`, key)];
  });
}

function disclosureFinding(signature, what, target) {
  return finding("security/error-disclosure", `${what} shows a ${signature.name} (details hidden here)`, {
    target,
    severity: signature.severity,
  });
}

/**
 * GET of a path that cannot exist: the soft-404 baseline for the exposed-file
 * probe and an error page to check for disclosure (G44).
 *
 * @param {string} baseUrl
 * @param {Function} appFetch
 * @returns {Promise<{ path: string, status: number, body: string } | null>} null when unreachable
 */
export async function fetchNotFoundPage(baseUrl, appFetch) {
  const path = `/qa-sweep-404-${randomUUID().slice(0, 12)}`;
  try {
    const response = await appFetch(joinUrl(baseUrl, path), {
      redirect: "manual",
      timeoutMs: PROBE_TIMEOUT_MS,
      maxBodyBytes: ERROR_PAGE_READ_BYTES,
    });
    return { path, status: response.status, body: await response.text() };
  } catch {
    return null;
  }
}

/** @param {{ path: string, status: number, body: string } | null} notFound */
export function notFoundDisclosureFindings(notFound) {
  if (!notFound || notFound.status < 400) return [];
  const signature = errorSignature(notFound.body);
  if (!signature) return [];
  return [disclosureFinding(signature, `the error page (GET ${notFound.path} → ${notFound.status})`, signature.name)];
}

/**
 * Does plain HTTP redirect to HTTPS (G45)? One GET to http://<host>/, no
 * credentials (another origin). Skipped for http baseUrls, loopback, private
 * hosts and IPs. A timeout or refused port 80 is a pass.
 *
 * @param {string} baseUrl
 * @param {Function} appFetch
 */
export async function httpsRedirectFindings(baseUrl, appFetch) {
  const base = new URL(baseUrl);
  const host = base.hostname.replace(/^\[|\]$/g, "");
  if (base.protocol !== "https:" || isLoopbackOrPrivateHost(host) || isIP(host)) return [];
  const httpUrl = `http://${base.hostname}/`;
  let response;
  try {
    response = await appFetch(httpUrl, { redirect: "manual", timeoutMs: PROBE_TIMEOUT_MS, maxBodyBytes: 0 });
  } catch {
    return []; // port 80 closed or filtered: nothing is served over HTTP
  }
  return classifyHttpRedirect(response.status, response.headers.get("location"), httpUrl);
}

/**
 * Pure classification of the http://<host>/ answer.
 *
 * @param {number} status
 * @param {string | null} location
 * @param {string} httpUrl
 */
export function classifyHttpRedirect(status, location, httpUrl) {
  const target = { target: httpUrl };
  if (status >= 200 && status < 300)
    return [
      finding(
        "security/http-not-redirected",
        `${httpUrl} answers ${status} over plain HTTP instead of redirecting to https`,
        target,
      ),
    ];
  if (status < 300 || status >= 400 || !location) return [];
  const next = new URL(location, httpUrl);
  if (next.protocol !== "https:")
    return [finding("security/http-not-redirected", `${httpUrl} redirects to ${next.href}, not to https`, target)];
  if (next.hostname !== new URL(httpUrl).hostname)
    return [
      finding(
        "security/http-not-redirected",
        `${httpUrl} redirects to another host first (${next.origin}): HSTS preload expects the same host upgraded to https first`,
        { ...target, severity: "info" },
      ),
    ];
  return [];
}

/**
 * Opt-in (security.probes.exposedFiles): sequential GETs to a short fixed list
 * of files that must never be public, with Range: bytes=0-4095. A hit needs a
 * 2xx, a non-HTML body that matches the file's format and differs from the
 * soft-404 page. The body is never stored.
 *
 * @param {string} baseUrl
 * @param {Function} appFetch
 * @param {{ body: string } | null} notFound soft-404 baseline
 */
export async function exposedFileFindings(baseUrl, appFetch, notFound) {
  const out = [];
  for (const file of EXPOSED_FILES) {
    const body = await readSmall(joinUrl(baseUrl, file.path), appFetch);
    if (body === null || isSoft404(body, notFound) || looksLikeHtml(body) || !file.matches(body)) continue;
    out.push(
      finding(
        "security/exposed-file",
        `${file.path} is publicly readable (${file.signature} signature; content not stored)`,
        {
          target: file.path,
        },
      ),
    );
  }
  return out;
}

async function readSmall(url, appFetch) {
  try {
    const response = await appFetch(url, {
      redirect: "manual",
      timeoutMs: PROBE_TIMEOUT_MS,
      maxBodyBytes: SMALL_READ_BYTES,
      headers: { Range: `bytes=0-${SMALL_READ_BYTES - 1}` },
    });
    if (response.status !== 200 && response.status !== 206) {
      await response.text().catch(() => {}); // drain (≤ 4 KB) so the connection is released
      return null;
    }
    return await response.text();
  } catch {
    return null;
  }
}

function isSoft404(body, notFound) {
  return Boolean(notFound?.body) && body.length > 0 && notFound.body.startsWith(body.slice(0, 512));
}

function looksLikeHtml(body) {
  return /^\s*(?:<!doctype html|<html|<head|<body|<!--|<script|<div)/i.test(body);
}

/** At least two KEY=VALUE lines: the format of a dotenv file. */
function isDotenv(body) {
  return body.split(/\r?\n/).filter((line) => /^[A-Z][A-Z0-9_]*\s*=/.test(line)).length >= 2;
}

/**
 * Opt-in (security.probes.cors): does the document URL reflect an arbitrary
 * Origin with credentials (G35)? Two GETs with an Origin header; nothing else
 * changes, and only the app's own URL is asked.
 *
 * @param {string} url the route's document URL (baseUrl origin)
 * @param {Function} appFetch
 * @param {Array<{ sameSite?: string }>} cookies the session cookies for that URL
 */
export async function corsFindings(url, appFetch, cookies) {
  const host = new URL(url).hostname;
  for (const probeOrigin of [`https://${CORS_PROBE_SUFFIX}`, `https://${host}.${CORS_PROBE_SUFFIX}`]) {
    let headers;
    try {
      const response = await appFetch(url, {
        redirect: "manual",
        timeoutMs: PROBE_TIMEOUT_MS,
        maxBodyBytes: 0,
        headers: { Origin: probeOrigin },
      });
      headers = response.headers;
    } catch {
      return [];
    }
    const verdict = classifyCors(
      headers.get("access-control-allow-origin"),
      headers.get("access-control-allow-credentials"),
      probeOrigin,
      cookies,
    );
    if (verdict) return [verdict];
  }
  return [];
}

/**
 * Pure: credentialed reflection of the probe Origin (or "null"). Error when a
 * session cookie is SameSite=None (a cross-site fetch sends it), else warning.
 * Reflection without credentials, or "*", is not a finding: browsers never
 * expose credentialed responses to "*".
 *
 * @param {string | null} allowOrigin
 * @param {string | null} allowCredentials
 * @param {string} probeOrigin
 * @param {Array<{ sameSite?: string }>} cookies
 */
export function classifyCors(allowOrigin, allowCredentials, probeOrigin, cookies) {
  const reflected = allowOrigin === probeOrigin || allowOrigin === "null";
  if (!reflected || String(allowCredentials).toLowerCase() !== "true") return null;
  const crossSiteCookie = cookies.some((cookie) => cookie.sameSite === "None");
  return finding(
    "security/cors-reflection",
    `reflects Origin ${allowOrigin} with Access-Control-Allow-Credentials: true — any site can read this page as the user` +
      (crossSiteCookie ? " (SameSite=None cookies are sent cross-site)" : " (cookies are SameSite Lax/Strict today)"),
    { target: "access-control-allow-origin", severity: crossSiteCookie ? "error" : "warning" },
  );
}

/**
 * Nonces named by the CSP of a raw response (header and <meta> in the HTML). Pure.
 *
 * @param {string} header Content-Security-Policy
 * @param {string} html raw body (the DOM hides nonce values)
 */
export function responseNoncePolicies(header, html) {
  const metas = [...html.matchAll(/<meta\b[^>]*http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/gi)]
    .map((tag) => /\bcontent\s*=\s*("([^"]*)"|'([^']*)')/i.exec(tag[0]))
    .filter(Boolean)
    .map((m) => m[2] ?? m[3]);
  return [...parseCsp(header, "header"), ...metas.flatMap((content) => parseCsp(content, "meta"))];
}

/**
 * Opt-out (security.probes.staticNonce), only for documents whose CSP uses a
 * nonce (G32): two GETs of the document with the same auth; a nonce that
 * comes back unchanged protects nothing (usually CDN-cached HTML).
 *
 * @param {string} url
 * @param {Function} appFetch
 */
export async function staticNonceFindings(url, appFetch) {
  const [first, second] = [await fetchPolicies(url, appFetch), await fetchPolicies(url, appFetch)];
  if (!first || !second) return [];
  const later = new Set(policyNonces(second));
  const reused = policyNonces(first).filter((nonce) => later.has(nonce));
  if (!reused.length) return [];
  const restricting = first.filter((policy) => scriptControl(policy).restricts);
  const onlyControl = restricting.every((policy) => scriptControl(policy).nonces.includes(reused[0]));
  return [
    finding(
      "security/csp-static-nonce",
      `the CSP nonce did not change between two loads (${reused[0].slice(0, 4)}…): cached HTML makes it guessable` +
        (onlyControl ? ", and it is the only script control" : ""),
      { target: "nonce", severity: onlyControl ? "error" : "warning" },
    ),
  ];
}

async function fetchPolicies(url, appFetch) {
  try {
    const response = await appFetch(url, { redirect: "manual", timeoutMs: 10000 });
    if (!response.ok) return null;
    return responseNoncePolicies(response.headers.get("content-security-policy") ?? "", await response.text());
  } catch {
    return null;
  }
}
