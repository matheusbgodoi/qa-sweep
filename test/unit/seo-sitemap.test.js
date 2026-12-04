import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { discoverSitemaps, parseSitemap, readSitemap, sitemapLinesOf } from "../../src/lib/sitemap.js";

const BASE = "http://127.0.0.1:4321";

/** A fake appFetch serving `files` (url → body) and recording every requested URL. */
function fakeAppFetch(files) {
  const requested = [];
  const appFetch = async (url) => {
    requested.push(url);
    const body = files[url];
    return { status: body === undefined ? 404 : 200, ok: body !== undefined, text: async () => body ?? "" };
  };
  return { appFetch, requested };
}

const urlset = (...locs) => `<urlset>${locs.map((loc) => `<url><loc>${loc}</loc></url>`).join("")}</urlset>`;
const index = (...locs) =>
  `<sitemapindex>${locs.map((loc) => `<sitemap><loc>${loc}</loc></sitemap>`).join("")}</sitemapindex>`;

describe("sitemapLinesOf", () => {
  it("reads every Sitemap: line, case-insensitive, resolving relative values", () => {
    const robots = "User-agent: *\nAllow: /\nsitemap: https://prod.test/sitemap-index.xml\nSitemap: /extra.xml # x\n";
    assert.deepEqual(sitemapLinesOf(robots, `${BASE}/robots.txt`), [
      "https://prod.test/sitemap-index.xml",
      `${BASE}/extra.xml`,
    ]);
    assert.deepEqual(sitemapLinesOf("User-agent: *\nDisallow:", `${BASE}/robots.txt`), []);
  });
});

describe("parseSitemap", () => {
  it("tells urlsets from indexes and decodes entities and CDATA", () => {
    assert.deepEqual(parseSitemap(urlset("https://p.test/a?b=1&amp;c=2", "<![CDATA[https://p.test/c]]>")), {
      kind: "urlset",
      locs: ["https://p.test/a?b=1&c=2", "https://p.test/c"],
    });
    assert.equal(parseSitemap(index("https://p.test/s.xml")).kind, "sitemapindex");
    assert.deepEqual(parseSitemap("<html>not a sitemap</html>"), { kind: null, locs: [] });
  });
});

describe("discoverSitemaps (D77)", () => {
  it("follows the robots.txt Sitemap: line to an Astro-style index, mapped onto the server under test", async () => {
    const { appFetch, requested } = fakeAppFetch({
      [`${BASE}/robots.txt`]: "User-agent: *\nAllow: /\nSitemap: https://www.prod.test/sitemap-index.xml\n",
      [`${BASE}/sitemap-index.xml`]: index(
        "https://www.prod.test/sitemap-0.xml",
        "https://www.prod.test/sitemap-1.xml",
      ),
      [`${BASE}/sitemap-0.xml`]: urlset("https://www.prod.test/", "https://www.prod.test/about"),
      [`${BASE}/sitemap-1.xml`]: urlset("https://www.prod.test/blog/"),
    });
    const site = await discoverSitemaps(BASE, appFetch);
    assert.equal(site.found, true);
    assert.deepEqual(site.declared, ["https://www.prod.test/sitemap-index.xml"]);
    assert.deepEqual(site.pageUrls, [
      "https://www.prod.test/",
      "https://www.prod.test/about",
      "https://www.prod.test/blog/",
    ]);
    assert.ok(
      requested.every((url) => url.startsWith(BASE)),
      "never fetches the production host",
    );
    assert.ok(!requested.includes(`${BASE}/sitemap.xml`), "no fallback once robots.txt resolved");
  });

  it("falls back to /sitemap.xml, /sitemap-index.xml and /sitemap_index.xml in order", async () => {
    const { appFetch, requested } = fakeAppFetch({ [`${BASE}/sitemap_index.xml`]: urlset(`${BASE}/yoast`) });
    const site = await discoverSitemaps(BASE, appFetch);
    assert.equal(site.found, true);
    assert.deepEqual(site.pageUrls, [`${BASE}/yoast`]);
    assert.deepEqual(requested, [
      `${BASE}/robots.txt`,
      `${BASE}/sitemap.xml`,
      `${BASE}/sitemap-index.xml`,
      `${BASE}/sitemap_index.xml`,
    ]);
  });

  it("reports every attempt when nothing resolves, and caps index recursion", async () => {
    const none = await discoverSitemaps(BASE, fakeAppFetch({}).appFetch);
    assert.equal(none.found, false);
    assert.deepEqual(
      none.attempts.map((a) => [a.url, a.status]),
      [
        [`${BASE}/sitemap.xml`, 404],
        [`${BASE}/sitemap-index.xml`, 404],
        [`${BASE}/sitemap_index.xml`, 404],
      ],
    );

    const deep = fakeAppFetch({
      [`${BASE}/sitemap.xml`]: index(`${BASE}/1.xml`),
      [`${BASE}/1.xml`]: index(`${BASE}/2.xml`),
      [`${BASE}/2.xml`]: index(`${BASE}/3.xml`),
      [`${BASE}/3.xml`]: urlset(`${BASE}/too-deep`),
    });
    const site = await discoverSitemaps(BASE, deep.appFetch);
    assert.ok(!deep.requested.includes(`${BASE}/3.xml`), "depth 2 at most");
    assert.deepEqual(site.pageUrls, []);
  });
});

describe("readSitemap", () => {
  it("returns routes relative to the base path, never doubling it (D22)", async () => {
    const base = `${BASE}/app`;
    const { appFetch } = fakeAppFetch({
      [`${base}/sitemap.xml`]: urlset("https://prod.test/app/", "https://prod.test/app/a?b=1&amp;c=2", `${base}/b`),
    });
    assert.deepEqual(await readSitemap(base, appFetch), ["/", "/a?b=1&c=2", "/b"]);
  });
});
