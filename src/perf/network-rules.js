/**
 * Pure network diagnostics over the network ledger of one page load: cache
 * policy of hashed assets, long-cached HTML, missing compression, script
 * weight, legacy image formats and unused preconnects.
 *
 * Measured against a loopback/private baseUrl, header-derived findings are
 * info with LOCAL_SUFFIX: a local server's headers say nothing about the CDN.
 */
import { finding } from "../lib/rules.js";
import { isLoopbackOrPrivateHost, routeFromUrl, safeOrigin } from "../lib/urls.js";
import { formatBytes } from "./images.js";

export const LOCAL_SUFFIX = " (local server; verify on the deployed URL)";
const WEEK_S = 604_800;
const HOUR_S = 3_600;
const COMPRESSIBLE_MIN_BYTES = 1_536;
const LEGACY_IMAGE_MIN_BYTES = 100 * 1024;
const MAX_PER_RULE = 5;

/** Build output directories whose files are content-hashed by the framework. */
const IMMUTABLE_DIRS = ["/_next/static/", "/_astro/", "/_nuxt/", "/_app/immutable/"];
const HASHED_NAME = /[.-]([A-Za-z0-9_]{8,})(?:\.chunk)?\.(?:m?js|css|woff2?|png|jpe?g|webp|avif|svg)$/;
const TEXT_TYPE =
  /^(?:text\/(?:html|css|javascript|xml|plain)|application\/(?:javascript|json|xml|[\w.+-]+\+(?:json|xml))|image\/svg\+xml)/i;
const COMPRESSED = /\b(?:br|gzip|zstd|deflate)\b/i;

/** Is the baseUrl a local server (loopback or private network)? */
export function isLocalBaseUrl(baseUrl) {
  try {
    return isLoopbackOrPrivateHost(new URL(baseUrl).hostname);
  } catch {
    return false;
  }
}

/**
 * Is this URL a content-hashed build asset? Known immutable build directories,
 * or a file name ending in a hash segment: 8+ characters with a digit and a
 * letter (CRA/Angular hex, most Vite hashes) or mixed case that is not a
 * PascalCase word. "bootstrap-datepicker.js" and "NotoSans-SemiBold.woff2" are
 * not hashes.
 *
 * @param {string} url
 */
export function isHashedAsset(url) {
  let path;
  try {
    path = new URL(url).pathname;
  } catch {
    return false;
  }
  if (IMMUTABLE_DIRS.some((dir) => path.includes(dir))) return true;
  const hash = HASHED_NAME.exec(path.split("/").at(-1))?.[1];
  if (!hash) return false;
  const digit = /\d/.test(hash);
  const letter = /[A-Za-z]/.test(hash);
  const mixedCase = /[a-z]/.test(hash) && /[A-Z]/.test(hash);
  return (digit && letter) || (mixedCase && !/^(?:[A-Z][a-z]+)+$/.test(hash));
}

/**
 * Browser caching directives (s-maxage, meant for shared caches, is ignored).
 *
 * @param {string | undefined} header
 * @returns {{ maxAge: number | null, noStore: boolean, noCache: boolean, immutable: boolean, present: boolean }}
 */
export function parseCacheControl(header) {
  const directives = new Map(
    String(header ?? "")
      .toLowerCase()
      .split(",")
      .map((part) => part.trim().split("="))
      .filter(([name]) => name)
      .map(([name, value]) => [name, value]),
  );
  const maxAge = Number.parseInt(directives.get("max-age"), 10);
  return {
    maxAge: Number.isFinite(maxAge) ? maxAge : null,
    noStore: directives.has("no-store"),
    noCache: directives.has("no-cache"),
    immutable: directives.has("immutable"),
    present: directives.size > 0,
  };
}

const isOk = (entry) => entry.status === 200 && !entry.fromServiceWorker && !entry.failure;
const contentType = (entry) => entry.headers?.["content-type"] ?? "";
const bodyBytes = (entry) => Number(entry.headers?.["content-length"]) || entry.transferBytes || 0;
const fileLabel = (url, baseUrl) => routeFromUrl(url, baseUrl) ?? url.split(/[?#]/)[0];

function cacheProblem(entry) {
  const cache = parseCacheControl(entry.headers?.["cache-control"]);
  if (cache.noStore) return "no-store";
  if (cache.noCache) return "no-cache";
  if (!cache.present) return "no Cache-Control";
  if (cache.maxAge === null) return `Cache-Control "${entry.headers["cache-control"]}" has no max-age`;
  return cache.maxAge < WEEK_S ? `max-age=${cache.maxAge}` : null;
}

function htmlCacheProblem(entry) {
  const cache = parseCacheControl(entry.headers?.["cache-control"]);
  if (cache.noStore || cache.noCache) return null;
  if (cache.immutable) return "immutable";
  return cache.maxAge !== null && cache.maxAge >= HOUR_S ? `max-age=${cache.maxAge}` : null;
}

/** perf/cache-policy: hashed first-party assets that are not cached for at least a week. */
export function cachePolicyFindings(ledger, baseUrl) {
  return ledger
    .filter((entry) => isOk(entry) && entry.firstParty && entry.resourceType !== "document" && isHashedAsset(entry.url))
    .map((entry) => ({ entry, problem: cacheProblem(entry) }))
    .filter(({ problem }) => problem)
    .map(({ entry, problem }) => {
      const target = fileLabel(entry.url, baseUrl);
      return finding(
        "perf/cache-policy",
        `${target}: content-hashed asset served with ${problem}; use max-age=31536000, immutable`,
        { target },
      );
    });
}

/** perf/html-long-cache: first-party HTML documents a browser keeps for an hour or more. */
export function htmlLongCacheFindings(ledger, baseUrl) {
  return ledger
    .filter((entry) => isOk(entry) && entry.firstParty && entry.resourceType === "document")
    .map((entry) => ({ entry, problem: htmlCacheProblem(entry) }))
    .filter(({ problem }) => problem)
    .map(({ entry, problem }) => {
      const target = fileLabel(entry.url, baseUrl);
      return finding(
        "perf/html-long-cache",
        `${target}: HTML served with ${problem}; after a deploy browsers keep it and request deleted chunks`,
        { target },
      );
    });
}

/** perf/uncompressed: first-party text responses over 1.5 KB without Content-Encoding. */
export function uncompressedFindings(ledger, baseUrl) {
  return ledger
    .filter(
      (entry) =>
        isOk(entry) &&
        entry.firstParty &&
        TEXT_TYPE.test(contentType(entry)) &&
        !COMPRESSED.test(entry.headers?.["content-encoding"] ?? "") &&
        bodyBytes(entry) > COMPRESSIBLE_MIN_BYTES,
    )
    .map((entry) => {
      const target = fileLabel(entry.url, baseUrl);
      return finding(
        "perf/uncompressed",
        `${target}: ${formatBytes(bodyBytes(entry))} of ${contentType(entry).split(";")[0]} sent without compression (br/gzip)`,
        { target },
      );
    });
}

/** perf/legacy-image-format: JPEG/PNG responses over 100 KB transferred. */
export function legacyImageFindings(ledger, baseUrl) {
  return ledger
    .filter(
      (entry) =>
        isOk(entry) && /^image\/(?:jpeg|png)/i.test(contentType(entry)) && bodyBytes(entry) > LEGACY_IMAGE_MIN_BYTES,
    )
    .map((entry) => {
      const target = fileLabel(entry.url, baseUrl);
      const format = /png/i.test(contentType(entry)) ? "PNG" : "JPEG";
      return finding(
        "perf/legacy-image-format",
        `${target}: ${format}, ${formatBytes(bodyBytes(entry))} transferred; AVIF or WebP is usually much smaller`,
        { target },
      );
    });
}

/**
 * perf/unused-preconnect: preconnected origins with no request during load, or
 * a font-only origin preconnected without crossorigin (fonts need a CORS
 * connection, so the preconnected one is never used).
 *
 * @param {Array<{ href: string, crossorigin: boolean }>} preconnects
 */
export function unusedPreconnectFindings(preconnects, ledger, baseUrl) {
  const pageOrigin = safeOrigin(baseUrl);
  const byOrigin = Map.groupBy(ledger, (entry) => safeOrigin(entry.url));
  const out = [];
  for (const origin of new Set(preconnects.map((link) => safeOrigin(link.href)).filter(Boolean))) {
    if (origin === pageOrigin) continue;
    const requests = byOrigin.get(origin) ?? [];
    const fontsOnly = requests.length > 0 && requests.every((entry) => entry.resourceType === "font");
    const cors = preconnects.some((link) => safeOrigin(link.href) === origin && link.crossorigin);
    if (!requests.length)
      out.push(
        finding("perf/unused-preconnect", `preconnect to ${origin}: no request to that origin during load`, {
          target: origin,
        }),
      );
    else if (fontsOnly && !cors)
      out.push(
        finding(
          "perf/unused-preconnect",
          `preconnect to ${origin} has no crossorigin attribute: fonts load over a CORS connection, so this one goes unused`,
          { target: origin },
        ),
      );
  }
  return out;
}

/** perf/js-weight: script bytes transferred above budgets.jsKb (null: off). */
export function jsWeightFindings(ledger, jsKb) {
  if (jsKb === null || jsKb === undefined) return [];
  const bytes = ledger
    .filter((entry) => isOk(entry) && entry.resourceType === "script")
    .reduce((sum, entry) => sum + (entry.transferBytes ?? 0), 0);
  const kb = bytes / 1024;
  if (kb <= jsKb) return [];
  return [
    finding("perf/js-weight", `scripts transferred ${Math.round(kb)} KB > budget ${jsKb} KB`, { target: "js-weight" }),
  ];
}

/** Rules whose evidence depends on the server or its headers: on a local server they only hint at production. */
const SERVER_DEPENDENT_RULES = new Set([
  "perf/cache-policy",
  "perf/html-long-cache",
  "perf/uncompressed",
  "perf/js-weight",
  "perf/server-response",
  "perf/page-weight",
]);

/**
 * Local-server gate: server-dependent findings become info with LOCAL_SUFFIX.
 *
 * @param {import("../lib/rules.js").Finding[]} findings
 * @param {boolean} local
 */
export function gateLocal(findings, local) {
  if (!local) return findings;
  return findings.map((f) =>
    SERVER_DEPENDENT_RULES.has(f.rule) ? { ...f, severity: "info", message: `${f.message}${LOCAL_SUFFIX}` } : f,
  );
}

/**
 * Every network diagnostic of one page load, at most five per rule. Not yet
 * local-gated: the caller gates the whole row with gateLocal.
 *
 * @param {import("../lib/network-ledger.js").LedgerEntry[]} ledger
 * @param {{ baseUrl: string, jsKb: number | null, preconnects: Array<{ href: string, crossorigin: boolean }> }} options
 */
export function networkFindings(ledger, { baseUrl, jsKb, preconnects }) {
  return [
    cachePolicyFindings(ledger, baseUrl),
    htmlLongCacheFindings(ledger, baseUrl),
    uncompressedFindings(ledger, baseUrl),
    jsWeightFindings(ledger, jsKb),
    legacyImageFindings(ledger, baseUrl),
    unusedPreconnectFindings(preconnects, ledger, baseUrl),
  ].flatMap((group) => group.slice(0, MAX_PER_RULE));
}
