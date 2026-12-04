import { assertServerReachable } from "../lib/browser.js";
import { runCheck } from "../lib/command.js";
import { redirectRequestUrl } from "../lib/findings/redirects.js";
import { redirectFindings } from "../lib/findings.js";
import { createAppFetch } from "../lib/http.js";
import { recordSection } from "../lib/report.js";
import { finding } from "../lib/rules.js";
import { routeFromUrl } from "../lib/urls.js";

/**
 * Requests each configured path or URL (GET or HEAD) WITHOUT following
 * redirects and checks the status, Location header, query preservation and
 * HTTPS. Credentials go only to the baseUrl origin. No browser needed.
 *
 * @param {Record<string, any>} config
 * @param {{ log?: (line: string) => void, run?: import("../lib/report.js").Run, fetchImpl?: typeof fetch }} [io]
 */
export function runRedirects(config, { fetchImpl = fetch, ...io } = {}) {
  return runCheck(config, io, async (run, log) => {
    if (config.redirects.length === 0) {
      log('→ redirects · skipped: no "redirects" in the config.');
      return;
    }
    await assertServerReachable(config.baseUrl, fetchImpl, config);
    log(`→ redirects · ${config.redirects.length} rule(s)`);
    const appFetch = createAppFetch(config, { fetchImpl });
    const rows = [];
    for (const rule of config.redirects) {
      const url = redirectRequestUrl(rule, config.baseUrl);
      let findings;
      let actual = null;
      try {
        const response = await appFetch(url, { method: rule.method, redirect: "manual", maxBodyBytes: 0 });
        actual = { status: response.status, location: response.headers.get("location") };
        findings = redirectFindings(actual, rule, config.baseUrl);
      } catch (error) {
        findings = [finding("run/failed", String(error).slice(0, 160))];
      }
      const requested = rule.url ?? rule.path;
      rows.push({
        heading: `${requested} → ${rule.status}${rule.location ? ` ${rule.location}` : ""}`,
        route: rule.path ?? routeFromUrl(rule.url, config.baseUrl) ?? rule.url,
        url,
        findings,
        raw: { rule, actual },
      });
    }
    recordSection(run, { command: "redirects", name: "redirects", title: "Redirects and status codes", rows }, log);
  });
}
