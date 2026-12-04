/** Pure redirect expectations: status code, Location, query preservation and HTTPS. */
import { finding } from "../rules.js";
import { joinUrl } from "../urls.js";

/** Query parameter sent with `preserveQuery` rules; it must survive in Location. */
export const QUERY_MARKER = Object.freeze({ name: "qa_sweep_marker", value: "1" });

/**
 * The URL a redirect rule requests: `url` as given (host-level checks) or
 * baseUrl + `path`, plus the query marker when `preserveQuery`.
 *
 * @param {{ path?: string, url?: string, preserveQuery?: boolean }} rule
 * @param {string} baseUrl
 */
export function redirectRequestUrl(rule, baseUrl) {
  const url = new URL(rule.url ?? joinUrl(baseUrl, rule.path));
  if (rule.preserveQuery) url.searchParams.append(QUERY_MARKER.name, QUERY_MARKER.value);
  return url.href;
}

/**
 * Status, Location, query-preservation and HTTPS findings for one configured redirect.
 *
 * @param {{ status: number, location: string | null }} actual
 * @param {{ path?: string, url?: string, status: number, location?: string, preserveQuery?: boolean, expectHttps?: boolean }} rule
 * @param {string} baseUrl
 */
export function redirectFindings(actual, rule, baseUrl) {
  const requestUrl = redirectRequestUrl(rule, baseUrl);
  const out = [];
  if (actual.status !== rule.status)
    out.push(finding("redirects/status", `expected ${rule.status}, got ${actual.status}`, { target: "status" }));
  if (rule.location !== undefined) {
    const got = normalizeLocation(withoutMarker(actual.location, requestUrl), requestUrl);
    const want = normalizeLocation(rule.location, requestUrl);
    if (got !== want)
      out.push(
        finding("redirects/location", `expected Location ${rule.location}, got ${actual.location ?? "(none)"}`, {
          target: "location",
        }),
      );
  }
  const location = resolve(actual.location, requestUrl);
  if (!location) return out;
  if (rule.preserveQuery && location.searchParams.get(QUERY_MARKER.name) !== QUERY_MARKER.value)
    out.push(
      finding(
        "redirects/query-dropped",
        `the query string was dropped: requested ?${QUERY_MARKER.name}=${QUERY_MARKER.value}, Location ${actual.location}`,
        { target: "query" },
      ),
    );
  if (rule.expectHttps && location.protocol !== "https:")
    out.push(finding("redirects/not-https", `Location is not HTTPS: ${actual.location}`, { target: "https" }));
  return out;
}

function resolve(location, requestUrl) {
  if (!location) return null;
  try {
    return new URL(location, requestUrl);
  } catch {
    return null;
  }
}

function withoutMarker(location, requestUrl) {
  const url = resolve(location, requestUrl);
  if (!url) return location;
  url.searchParams.delete(QUERY_MARKER.name);
  return url.href;
}

/** Path + query when Location stays on the requested origin, the absolute URL otherwise. */
function normalizeLocation(location, requestUrl) {
  const url = resolve(location, requestUrl);
  if (!url) return location ?? null;
  return url.origin === new URL(requestUrl).origin ? url.pathname + url.search : url.href;
}
