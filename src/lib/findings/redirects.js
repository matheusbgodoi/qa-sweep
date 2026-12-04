/** Pure redirect expectations: status code and Location header. */
import { finding } from "../rules.js";

/**
 * @param {{ status: number, location: string | null }} actual
 * @param {{ path: string, status: number, location?: string }} rule
 * @param {string} baseUrl
 */
/** Status and Location findings for one configured redirect. */
export function redirectFindings(actual, rule, baseUrl) {
  const out = [];
  if (actual.status !== rule.status)
    out.push(finding("redirects/status", `expected ${rule.status}, got ${actual.status}`, { target: "status" }));
  if (rule.location !== undefined) {
    const got = normalizeLocation(actual.location, baseUrl);
    const want = normalizeLocation(rule.location, baseUrl);
    if (got !== want)
      out.push(
        finding("redirects/location", `expected Location ${rule.location}, got ${actual.location ?? "(none)"}`, {
          target: "location",
        }),
      );
  }
  return out;
}

function normalizeLocation(location, baseUrl) {
  if (!location) return null;
  try {
    const url = new URL(location, baseUrl);
    const base = new URL(baseUrl);
    return url.origin === base.origin ? url.pathname + url.search : url.href;
  } catch {
    return location;
  }
}
