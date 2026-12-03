import { joinUrl } from "../lib/browser.js";
import { redirectFindings } from "../lib/findings.js";
import { writeReport } from "../lib/report.js";

/**
 * Hits each configured path WITHOUT following redirects and checks the status
 * and Location header. No browser needed.
 *
 * @param {ReturnType<typeof import("../lib/config.js").mergeConfig>} config
 * @param {{ log?: (line: string) => void, fetchImpl?: typeof fetch }} [io]
 */
export async function runRedirects(config, { log = console.log, fetchImpl = fetch } = {}) {
  if (config.redirects.length === 0) {
    log('No redirect rules. Add entries to "redirects" in qa-sweep.config.json.');
    return 0;
  }
  const rows = [];
  for (const rule of config.redirects) {
    let findings;
    let actual = null;
    try {
      const response = await fetchImpl(joinUrl(config.baseUrl, rule.path), { redirect: "manual", method: "GET" });
      actual = { status: response.status, location: response.headers.get("location") };
      findings = redirectFindings(actual, rule, config.baseUrl);
    } catch (error) {
      findings = [`FAILED: ${String(error).slice(0, 160)}`];
    }
    rows.push({
      heading: `${rule.path} → ${rule.status}${rule.location ? ` ${rule.location}` : ""}`,
      findings,
      raw: { rule, actual },
    });
  }
  return writeReport({ outDir: config.outDir, name: "redirects", title: "Redirects and status codes", rows, log })
    .failing === 0
    ? 0
    : 1;
}
