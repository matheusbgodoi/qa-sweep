import { assertServerReachable, createResilientBrowser, joinUrl, safeOrigin } from "../lib/browser.js";
import { runCheck } from "../lib/command.js";
import { loadDocument } from "../lib/document.js";
import { devBuildRow, failedFinding, notAuditedFinding } from "../lib/findings.js";
import { createAppFetch } from "../lib/http.js";
import { recordSection } from "../lib/report.js";
import { finding } from "../lib/rules.js";

const SESSION_COOKIE = /sess|auth|token|sid|jwt|login/i;

/**
 * Security hygiene visible from the outside: response headers (CSP, HSTS,
 * nosniff, clickjacking protection, Referrer-Policy), cookie flags and public
 * source maps. Not a penetration test — run it against a production-like
 * server, because dev servers rarely send these headers.
 *
 * @param {Record<string, any>} config
 * @param {{ log?: (line: string) => void, run?: import("../lib/report.js").Run, fetchImpl?: typeof fetch }} [io]
 */
export function runSecurity(config, { fetchImpl = fetch, ...io } = {}) {
  return runCheck(config, io, async (run, log) => {
    await assertServerReachable(config.baseUrl, fetchImpl, config);
    const appFetch = createAppFetch(config, { fetchImpl });
    const routes = config.security.routes ?? config.routes;
    log(`→ security · ${routes.length} route(s)`);
    const browser = await createResilientBrowser("chromium", { run });
    const rows = [];
    const checkedMaps = new Set();
    let devEvidence = null;
    try {
      for (const route of routes) {
        const url = joinUrl(config.baseUrl, route);
        let findings;
        try {
          const doc = await loadDocument(browser, url, config, () => null);
          devEvidence ??= doc.devBuild.evidence;
          if (!doc.screen.audited) {
            rows.push({ heading: route, route, url, findings: [notAuditedFinding(doc.screen)] });
            continue;
          }
          findings = [
            ...headerFindings(doc.headers, doc.finalUrl.startsWith("https:")),
            ...cookieFindings(doc.cookies, doc.finalUrl.startsWith("https:")),
            ...(await sourceMapFindings(doc.scripts, config, appFetch, checkedMaps)),
          ];
        } catch (error) {
          findings = [failedFinding(error)];
        }
        rows.push({ heading: route, route, url, findings });
      }
    } finally {
      await browser.close();
    }
    if (devEvidence) rows.push(devBuildRow(devEvidence));
    recordSection(run, { command: "security", name: "security", title: "Security headers and cookies", rows }, log);
  });
}

/**
 * @param {Record<string, string>} headers lower-cased header names
 * @param {boolean} https
 */
export function headerFindings(headers, https) {
  const out = [];
  const csp = headers["content-security-policy"] ?? "";
  if (https && !headers["strict-transport-security"])
    out.push(finding("security/hsts", "missing Strict-Transport-Security", { target: "strict-transport-security" }));
  if (!csp) out.push(finding("security/csp", "missing Content-Security-Policy", { target: "content-security-policy" }));
  if ((headers["x-content-type-options"] ?? "").toLowerCase() !== "nosniff")
    out.push(
      finding("security/content-type-options", "X-Content-Type-Options is not nosniff", {
        target: "x-content-type-options",
      }),
    );
  if (!/frame-ancestors/i.test(csp) && !headers["x-frame-options"])
    out.push(
      finding("security/frame-options", "no frame-ancestors in CSP and no X-Frame-Options", {
        target: "x-frame-options",
      }),
    );
  if (!headers["referrer-policy"])
    out.push(finding("security/referrer-policy", "missing Referrer-Policy", { target: "referrer-policy" }));
  return out;
}

/** @param {Array<{ name: string, secure: boolean, httpOnly: boolean, sameSite: string }>} cookies */
export function cookieFindings(cookies, https) {
  const out = [];
  for (const cookie of cookies) {
    const problems = [];
    if (https && !cookie.secure) problems.push("no Secure");
    if (SESSION_COOKIE.test(cookie.name) && !cookie.httpOnly) problems.push("no HttpOnly");
    if (cookie.sameSite === "None" && !cookie.secure) problems.push("SameSite=None without Secure");
    if (problems.length)
      out.push(
        finding("security/cookie-flags", `cookie ${cookie.name}: ${problems.join(", ")}`, { target: cookie.name }),
      );
  }
  return out;
}

async function sourceMapFindings(scripts, config, appFetch, checked) {
  const origin = safeOrigin(config.baseUrl);
  const candidates = scripts.filter((src) => safeOrigin(src) === origin && !checked.has(src)).slice(0, 5);
  const out = [];
  for (const src of candidates) {
    checked.add(src);
    try {
      const response = await appFetch(`${src.split("?")[0]}.map`, { timeoutMs: 5000 });
      const body = response.ok ? await response.text() : "";
      if (response.ok && /"mappings"\s*:/.test(body))
        out.push(finding("security/source-map", `source map is public: ${src.split("?")[0]}.map`, { target: src }));
    } catch {
      /* unreachable map is the desired state */
    }
  }
  return out;
}
