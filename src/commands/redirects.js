import { joinUrl } from "../lib/browser.js";
import { runCheck } from "../lib/command.js";
import { redirectFindings } from "../lib/findings.js";
import { createAppFetch } from "../lib/http.js";
import { recordSection } from "../lib/report.js";
import { finding } from "../lib/rules.js";

/**
 * Hits each configured path WITHOUT following redirects and checks the status
 * and Location header. No browser needed.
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
    log(`→ redirects · ${config.redirects.length} rule(s)`);
    const appFetch = createAppFetch(config, { fetchImpl });
    const rows = [];
    for (const rule of config.redirects) {
      let findings;
      let actual = null;
      try {
        const response = await appFetch(joinUrl(config.baseUrl, rule.path), { redirect: "manual", maxBodyBytes: 0 });
        actual = { status: response.status, location: response.headers.get("location") };
        findings = redirectFindings(actual, rule, config.baseUrl);
      } catch (error) {
        findings = [finding("run/failed", String(error).slice(0, 160))];
      }
      rows.push({
        heading: `${rule.path} → ${rule.status}${rule.location ? ` ${rule.location}` : ""}`,
        route: rule.path,
        url: joinUrl(config.baseUrl, rule.path),
        findings,
        raw: { rule, actual },
      });
    }
    recordSection(run, { command: "redirects", name: "redirects", title: "Redirects and status codes", rows }, log);
  });
}
