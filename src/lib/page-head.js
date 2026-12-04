/**
 * One page fetched in Node (no browser) for the cross-page checks: status,
 * Location, robots and head links. Never follows redirects, so a redirect is
 * reported as such; relative hrefs are resolved against the page URL.
 */
import { isNoindex, readHeadTags } from "./seo-site.js";
import { routeFromUrl } from "./urls.js";

/**
 * @param {string} url
 * @param {(url: string, init?: Record<string, any>) => Promise<import("./http.js").AppResponse>} appFetch
 * @param {{ baseUrl: string, timeoutMs?: number }} options
 * @returns {Promise<import("./seo-site.js").FetchedPage>}
 */
export async function fetchPageHead(url, appFetch, { baseUrl, timeoutMs = 10000 }) {
  const absolute = (href) => {
    try {
      return new URL(href, url).href;
    } catch {
      return href;
    }
  };
  try {
    const response = await appFetch(url, { redirect: "manual", timeoutMs });
    const location = response.headers.get("location");
    const tags = readHeadTags(response.status === 200 ? await response.text() : "");
    return {
      status: response.status,
      location: location && (routeFromUrl(absolute(location), baseUrl) ?? location),
      noindex: isNoindex(tags.robots, response.headers.get("x-robots-tag") ?? ""),
      canonicals: tags.canonicals.map(absolute),
      alternates: tags.alternates.map((alternate) => ({ ...alternate, href: absolute(alternate.href) })),
    };
  } catch {
    return { status: null, location: null, noindex: false, canonicals: [], alternates: [] };
  }
}
