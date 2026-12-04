/**
 * Third-party script supply chain (G40), judged from the DOM's script and
 * link attributes only (no request is made). Pure.
 */
import { finding } from "../lib/rules.js";
import { safeOrigin } from "../lib/urls.js";

/**
 * Hosts known to have served malware to every site that embedded them: the
 * June 2024 polyfill.io supply-chain incident (the domain was sold and its
 * CDN injected malicious code) and the related Funnull-operated CDNs.
 */
const COMPROMISED_HOSTS = ["polyfill.io", "bootcss.com", "bootcdn.net", "staticfile.org", "staticfile.net"];

/**
 * Static library CDNs whose versioned files never change, so Subresource
 * Integrity is possible. Loaders that change by design (js.stripe.com, tag
 * managers, analytics) are deliberately not listed: they cannot use SRI.
 */
const STATIC_LIBRARY_HOSTS = [
  "cdn.jsdelivr.net",
  "unpkg.com",
  "cdnjs.cloudflare.com",
  "code.jquery.com",
  "ajax.googleapis.com",
  "bootstrapcdn.com",
];

/** Versions that always point at the newest release or a moving branch. */
const MOVING_VERSIONS = new Set(["latest", "master", "main", "next"]);
const EXACT_VERSION = /^v?\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

/**
 * @typedef {{ url: string, integrity: string, crossOrigin: string | null, kind: "script"|"stylesheet" }} Subresource
 *   url: absolute; crossOrigin: the attribute value, null when absent
 */

/**
 * @param {Subresource[]} resources scripts and stylesheets of the page
 * @param {string} pageUrl
 * @returns {import("../lib/rules.js").Finding[]}
 */
export function supplyChainFindings(resources, pageUrl) {
  const pageOrigin = safeOrigin(pageUrl);
  return resources.flatMap((resource) => {
    const url = parseHttpUrl(resource.url);
    if (!url) return [];
    if (matchesHost(url.hostname, COMPROMISED_HOSTS))
      return [
        finding(
          "security/compromised-script-host",
          `${resource.kind} from ${url.hostname}, a host that served malware (polyfill.io incident, June 2024): ${short(resource.url)}`,
          { target: url.hostname },
        ),
      ];
    if (url.origin === pageOrigin) return [];
    const moving = movingVersion(url);
    if (moving)
      return [
        finding(
          "security/unpinned-cdn-script",
          `${short(resource.url)} ${moving}: its content can change without review`,
          {
            target: short(resource.url),
          },
        ),
      ];
    return integrityFindings(resource, url);
  });
}

function integrityFindings(resource, url) {
  if (resource.integrity && resource.crossOrigin === null)
    return [
      finding(
        "security/sri-missing",
        `${short(resource.url)} has integrity but no crossorigin attribute: the integrity check fails and the browser blocks it`,
        { target: short(resource.url), severity: "warning" },
      ),
    ];
  if (!resource.integrity && matchesHost(url.hostname, STATIC_LIBRARY_HOSTS))
    return [
      finding("security/sri-missing", `${short(resource.url)} is a versioned CDN file without integrity (SRI)`, {
        target: short(resource.url),
      }),
    ];
  return [];
}

/**
 * Why an unpkg / jsDelivr URL is not pinned, or null when it names an exact version.
 *
 * @param {URL} url
 * @returns {string | null}
 */
export function movingVersion(url) {
  const segments = url.pathname.split("/").filter(Boolean);
  if (url.hostname === "unpkg.com") return npmVersionProblem(segments);
  if (url.hostname !== "cdn.jsdelivr.net") return null;
  if (segments[0] === "npm") return npmVersionProblem(segments.slice(1));
  if (segments[0] === "gh") return ghVersionProblem(segments.slice(1));
  return null;
}

/** "<pkg>[@version]/file" or "@scope/<pkg>[@version]/file". */
function npmVersionProblem(segments) {
  const nameSegment = segments[0]?.startsWith("@") ? segments[1] : segments[0];
  if (!nameSegment) return null;
  const at = nameSegment.indexOf("@");
  if (at === -1) return "has no @version";
  const version = nameSegment.slice(at + 1);
  if (MOVING_VERSIONS.has(version.toLowerCase())) return `uses @${version}`;
  if (!EXACT_VERSION.test(version)) return `uses the version range @${version}`;
  return null;
}

/** "user/repo[@tag]/file". */
function ghVersionProblem(segments) {
  const repo = segments[1];
  if (!repo) return null;
  const at = repo.indexOf("@");
  if (at === -1) return "has no @tag";
  const tag = repo.slice(at + 1);
  return MOVING_VERSIONS.has(tag.toLowerCase()) ? `uses the moving ref @${tag}` : null;
}

function matchesHost(hostname, hosts) {
  const host = hostname.toLowerCase();
  return hosts.some((listed) => host === listed || host.endsWith(`.${listed}`));
}

function parseHttpUrl(value) {
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

function short(url) {
  return url.split(/[?#]/)[0].slice(0, 160);
}
