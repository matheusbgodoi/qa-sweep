import { assertServerReachable, createResilientBrowser, joinUrl, safeOrigin } from "../lib/browser.js";
import { runCheck } from "../lib/command.js";
import { loadDocument } from "../lib/document.js";
import { devBuildRow, failedFinding, notAuditedFinding } from "../lib/findings.js";
import { createAppFetch } from "../lib/http.js";
import { recordSection } from "../lib/report.js";
import { isFirstParty, isLoopbackOrPrivateHost } from "../lib/urls.js";
import { cookieFindings } from "../security/cookies.js";
import { cspFindings } from "../security/csp.js";
import { insecureFormFindings } from "../security/forms.js";
import {
  disclosedVersions,
  downgradeLocalHeaderFindings,
  headerFindings,
  localHeadersFinding,
  versionDisclosureFindings,
} from "../security/headers.js";
import { inspectSecurityDom } from "../security/page-inspect.js";
import { scanForSecrets, secretFinding } from "../security/secrets.js";
import {
  corsFindings,
  errorDisclosureFindings,
  exposedFileFindings,
  fetchNotFoundPage,
  httpsRedirectFindings,
  notFoundDisclosureFindings,
  staticNonceFindings,
} from "../security/site-probes.js";
import { MAX_MAP_PROBES, sourceMapFindings } from "../security/source-maps.js";
import { supplyChainFindings } from "../security/supply-chain.js";

const MAX_SECRET_FINDINGS_PER_ROUTE = 10;

/**
 * Security hygiene visible from the outside: header values and the effective
 * CSP, first-party cookies, secrets and supply chain of shipped scripts,
 * public source maps, leaking error pages, HTTP→HTTPS, and the opt-in site
 * probes. Not a penetration test: every probe is a GET to the app's own
 * origin (see src/security/site-probes.js). On a local host, header findings
 * are info: the hosting platform usually adds them in production.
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
    const sweep = createSweep(config, appFetch);
    const browser = await createResilientBrowser("chromium", { run });
    const rows = [];
    let devEvidence = null;
    try {
      for (const route of routes) {
        const url = joinUrl(config.baseUrl, route);
        let findings;
        try {
          const doc = await loadDocument(browser, url, config, inspectSecurityDom, { captureBody: capturesBody });
          devEvidence ??= doc.devBuild.evidence;
          if (!doc.screen.audited) {
            rows.push({ heading: route, route, url, findings: [notAuditedFinding(doc.screen)] });
            continue;
          }
          recordVersions(sweep.versions, doc);
          findings = sweep.localize(await routeFindings(doc, route, sweep));
        } catch (error) {
          findings = [failedFinding(error)];
        }
        rows.push({ heading: route, route, url, findings });
      }
    } finally {
      await browser.close();
    }
    if (devEvidence) rows.push(devBuildRow(devEvidence));
    rows.push(...(await siteRows(config, appFetch, sweep)));
    recordSection(
      run,
      { command: "security", name: "security", title: "Security headers, CSP and scripts", rows },
      log,
    );
  });
}

/** Run-wide state: what was already probed or reported, and the localhost downgrade. */
function createSweep(config, appFetch) {
  const firstPartyOrigins = [...config.security.firstPartyOrigins, ...(config.network?.allowOrigins ?? [])];
  const local = isLoopbackOrPrivateHost(new URL(config.baseUrl).hostname) && !config.security.expectHeadersLocally;
  const sweep = {
    config,
    appFetch,
    isFirstPartyUrl: (url) => isFirstParty(url, config.baseUrl, firstPartyOrigins),
    probedMaps: new Set(),
    mapBudget: { remaining: MAX_MAP_PROBES },
    secretsSeen: new Set(),
    versions: new Map(),
    downgraded: 0,
    localize(findings) {
      if (!local) return findings;
      const result = downgradeLocalHeaderFindings(findings);
      sweep.downgraded += result.downgraded;
      return result.findings;
    },
  };
  return sweep;
}

/** Bodies the checks read: first-party scripts and stylesheets, and first-party error responses. */
function capturesBody(entry) {
  if (!entry.firstParty) return false;
  if (entry.resourceType === "script" || entry.resourceType === "stylesheet") return true;
  return (entry.status ?? 0) >= 400 && ["document", "fetch", "xhr"].includes(entry.resourceType);
}

async function routeFindings(doc, route, sweep) {
  const { config, appFetch } = sweep;
  const https = doc.finalUrl.startsWith("https:");
  const findings = [
    ...headerFindings(doc.headers, { https, interactive: doc.data.interactive }),
    ...cspFindings({
      header: doc.headers["content-security-policy"],
      reportOnly: doc.headers["content-security-policy-report-only"],
      meta: doc.metaCsp,
    }),
    ...cookieFindings(doc.setCookies, { https }),
    ...insecureFormFindings(doc.data, doc.finalUrl),
    ...supplyChainFindings(doc.data.subresources, doc.finalUrl),
    ...errorDisclosureFindings(doc.ledger, config.baseUrl),
    ...(config.security.secrets ? secretFindings(doc, route, sweep.secretsSeen) : []),
    ...(await sourceMapFindings(doc.ledger, {
      appFetch,
      isFirstPartyUrl: sweep.isFirstPartyUrl,
      probed: sweep.probedMaps,
      budget: sweep.mapBudget,
    })),
  ];
  // Active probes ask only the app's own origin, never where a redirect may have led.
  const documentUrl = safeOrigin(doc.finalUrl) === safeOrigin(config.baseUrl) ? doc.finalUrl : null;
  if (documentUrl && config.security.probes.staticNonce && usesNonce(doc))
    findings.push(...(await staticNonceFindings(documentUrl, appFetch)));
  if (documentUrl && config.security.probes.cors)
    findings.push(...(await corsFindings(documentUrl, appFetch, doc.cookies)));
  return findings;
}

function usesNonce(doc) {
  return /'nonce-/i.test([doc.headers["content-security-policy"] ?? "", ...doc.metaCsp].join("\n"));
}

/**
 * Redacted secrets in first-party script bodies and inline scripts (hydration
 * data included). Each distinct secret is reported once per run.
 */
function secretFindings(doc, route, seen) {
  const sources = [
    ...doc.ledger
      .filter((entry) => entry.firstParty && entry.resourceType === "script" && entry.body)
      .map((entry) => ({ text: entry.body, file: entry.url.split(/[?#]/)[0] })),
    ...doc.data.inlineScripts.map((text, index) => ({ text, file: `inline script #${index + 1} on ${route}` })),
  ];
  const secretKey = (hit) => `${hit.provider} ${hit.redacted} ${hit.length}`;
  const fresh = new Map();
  for (const hit of sources.flatMap(({ text, file }) => scanForSecrets(text, file)))
    if (!seen.has(secretKey(hit)) && !fresh.has(secretKey(hit))) fresh.set(secretKey(hit), hit);
  const reported = [...fresh].slice(0, MAX_SECRET_FINDINGS_PER_ROUTE);
  for (const [key] of reported) seen.add(key);
  return reported.map(([, hit]) => secretFinding(hit));
}

/** Versions disclosed by first-party responses, once per origin and header. */
function recordVersions(versions, doc) {
  const responses = [{ url: doc.finalUrl, headers: doc.headers }, ...doc.ledger.filter((entry) => entry.firstParty)];
  for (const { url, headers } of responses) {
    const origin = safeOrigin(url);
    if (!origin) continue;
    const known = versions.get(origin) ?? [];
    for (const disclosed of disclosedVersions(headers))
      if (!known.some((k) => k.header === disclosed.header)) known.push(disclosed);
    if (known.length) versions.set(origin, known);
  }
}

/** Site-level rows, only when they have something to say. */
async function siteRows(config, appFetch, sweep) {
  const { probes } = config.security;
  const notFound = await fetchNotFoundPage(config.baseUrl, appFetch);
  const groups = [
    ["site: local host", sweep.downgraded ? [localHeadersFinding(sweep.downgraded)] : []],
    ["site: server versions", versionDisclosureFindings(sweep.versions)],
    ["site: error pages", notFoundDisclosureFindings(notFound)],
    ["site: HTTP to HTTPS", probes.httpsRedirect ? await httpsRedirectFindings(config.baseUrl, appFetch) : []],
    ["site: exposed files", probes.exposedFiles ? await exposedFileFindings(config.baseUrl, appFetch, notFound) : []],
  ];
  return groups.filter(([, findings]) => findings.length).map(([heading, findings]) => ({ heading, findings }));
}
