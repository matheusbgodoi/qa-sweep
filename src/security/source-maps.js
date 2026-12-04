/**
 * Public source maps (D11): every first-party script and stylesheet the page
 * loaded (dynamic chunks and first-party CDN origins included), with the map
 * URL taken from the SourceMap header, the sourceMappingURL comment or, as a
 * last resort, "<asset>.map". Probes go through appFetch (GET only) and only
 * to first-party URLs; at most `MAX_MAP_PROBES` per run.
 */
import { finding } from "../lib/rules.js";

export const MAX_MAP_PROBES = 20;
const TAIL_BYTES = 1024;
const MAP_READ_BYTES = 1_000_000;
const MAP_COMMENT = /[#@]\s*sourceMappingURL\s*=\s*([^\s*'"]+)/g;

/**
 * Where an asset's source map lives. Pure.
 *
 * @param {{ url: string, headers: Record<string, string>, body?: string }} entry a ledger entry
 * @returns {string} absolute URL or a data: URL
 */
export function sourceMapUrl(entry) {
  const declared = entry.headers.sourcemap || entry.headers["x-sourcemap"] || commentMapUrl(entry.body ?? "");
  if (declared) return declared.startsWith("data:") ? declared : new URL(declared, entry.url).href;
  return `${entry.url.split(/[?#]/)[0]}.map`;
}

function commentMapUrl(body) {
  const matches = [...body.slice(-TAIL_BYTES).matchAll(MAP_COMMENT)];
  return matches.at(-1)?.[1] ?? null;
}

/**
 * Is this text a source map, and does it embed the original sources? Pure.
 *
 * @param {string} text
 */
export function inspectSourceMap(text) {
  return {
    isMap: /"mappings"\s*:/.test(text),
    hasSourcesContent: /"sourcesContent"\s*:\s*\[\s*"/.test(text),
  };
}

/** Body of a data: URL source map (base64 or percent-encoded). */
export function decodeDataUrl(url) {
  const comma = url.indexOf(",");
  if (comma === -1) return "";
  const meta = url.slice(0, comma);
  const data = url.slice(comma + 1);
  try {
    return meta.endsWith(";base64") ? Buffer.from(data, "base64").toString("utf8") : decodeURIComponent(data);
  } catch {
    return "";
  }
}

/**
 * @param {import("../lib/network-ledger.js").LedgerEntry[]} ledger
 * @param {{ appFetch: Function, isFirstPartyUrl: (url: string) => boolean,
 *   probed: Set<string>, budget: { remaining: number } }} options
 *   probed/budget are shared by every route of the run
 * @returns {Promise<import("../lib/rules.js").Finding[]>}
 */
export async function sourceMapFindings(ledger, { appFetch, isFirstPartyUrl, probed, budget }) {
  const out = [];
  for (const entry of ledger.filter(isMappableAsset)) {
    const mapUrl = sourceMapUrl(entry);
    if (probed.has(mapUrl)) continue;
    probed.add(mapUrl);
    const text = mapUrl.startsWith("data:")
      ? decodeDataUrl(mapUrl)
      : await fetchMap(mapUrl, appFetch, isFirstPartyUrl, budget);
    const map = inspectSourceMap(text);
    if (!map.isMap) continue;
    const where = mapUrl.startsWith("data:") ? `inline in ${entry.url}` : mapUrl;
    const content = map.hasSourcesContent ? " — includes sourcesContent (full original source)" : "";
    out.push(
      finding("security/source-map", `source map is public: ${where}${content}`, {
        target: entry.url.split(/[?#]/)[0],
      }),
    );
  }
  return out;
}

function isMappableAsset(entry) {
  return (
    entry.firstParty &&
    (entry.resourceType === "script" || entry.resourceType === "stylesheet") &&
    entry.status !== null &&
    entry.status >= 200 &&
    entry.status < 300
  );
}

async function fetchMap(url, appFetch, isFirstPartyUrl, budget) {
  // Never probe another site's server: a map on a third-party CDN is theirs.
  if (!isFirstPartyUrl(url) || budget.remaining <= 0) return "";
  budget.remaining--;
  try {
    const response = await appFetch(url, { timeoutMs: 5000, maxBodyBytes: MAP_READ_BYTES });
    return response.ok ? await response.text() : "";
  } catch {
    return ""; // an unreachable map is the desired state
  }
}
