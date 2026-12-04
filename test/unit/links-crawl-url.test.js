import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canonicalRoute,
  createCrawlFrontier,
  matchesGlob,
  pathOnBase,
  resolveOriginAliases,
  siteRoute,
  twinKey,
} from "../../src/lib/crawl-url.js";

const BASE = "http://127.0.0.1:4321/app";
const PROD = "https://www.example.com";

describe("pathOnBase", () => {
  it("strips the base path only when the URL is under it (D22)", () => {
    const table = [
      [`${PROD}/app/about?x=1`, "/about?x=1"],
      [`${PROD}/app`, "/"],
      [`${PROD}/application`, "/application"],
      [`${PROD}/about`, "/about"],
      [`${BASE}/b/`, "/b/"],
    ];
    for (const [url, route] of table) assert.equal(pathOnBase(url, BASE), route, url);
    assert.equal(pathOnBase("not a url", BASE), null);
  });
});

describe("siteRoute", () => {
  it("maps same-origin URLs through the base path and never doubles it", () => {
    assert.deepEqual(siteRoute(`${BASE}/b`, BASE), { route: "/b", mappedFrom: null });
    assert.equal(siteRoute("http://127.0.0.1:4321/other", BASE), null, "outside the base path");
  });

  it("maps alias origins onto the server under test and says where from (G127)", () => {
    assert.deepEqual(siteRoute(`${PROD}/app/termos`, BASE, [PROD]), {
      route: "/termos",
      mappedFrom: `${PROD}/app/termos`,
    });
    assert.equal(siteRoute(`${PROD}/termos`, BASE, []), null, "not an alias: another site");
    assert.equal(siteRoute("mailto:a@b.c", BASE, [PROD]), null);
  });
});

describe("canonicalRoute (D48)", () => {
  const stripParams = ["utm_*", "fbclid", "gclid"];
  it("removes tracking parameters, sorts the rest and drops the fragment", () => {
    const table = [
      ["/list?sort=a&utm_source=x&page=2", "/list?page=2&sort=a"],
      ["/list?UTM_Medium=y", "/list"],
      ["/a?fbclid=1#top", "/a"],
      ["/a?gclidx=1", "/a?gclidx=1"],
      ["/", "/"],
    ];
    for (const [route, expected] of table) assert.equal(canonicalRoute(route, { stripParams }), expected, route);
  });

  it("matches parameter globs case-insensitively and literally otherwise", () => {
    assert.ok(matchesGlob("utm_campaign", "utm_*"));
    assert.ok(!matchesGlob("xutm_a", "utm_*"));
    assert.ok(matchesGlob("a.b", "a.b"));
    assert.ok(!matchesGlob("axb", "a.b"));
  });
});

describe("createCrawlFrontier (D48)", () => {
  it("collapses trailing-slash and letter-case twins to the form seen first", () => {
    const frontier = createCrawlFrontier({ maxQueryVariants: 3 });
    assert.equal(frontier.admit("/b"), "new");
    assert.equal(frontier.admit("/b"), "seen");
    assert.equal(frontier.admit("/b/"), "twin");
    assert.equal(frontier.admit("/B"), "twin");
    assert.equal(frontier.admit("/b/"), "twin");
    assert.deepEqual(frontier.twins, [
      { route: "/b", twin: "/b/" },
      { route: "/b", twin: "/B" },
    ]);
    assert.equal(twinKey("/"), "/");
  });

  it("caps the query variants of one path", () => {
    const frontier = createCrawlFrontier({ maxQueryVariants: 2 });
    assert.equal(frontier.admit("/list"), "new");
    assert.equal(frontier.admit("/list?sort=1"), "new");
    assert.equal(frontier.admit("/list?sort=2"), "new");
    assert.equal(frontier.admit("/list?sort=3"), "capped");
    assert.equal(frontier.admit("/other?sort=3"), "new");
  });
});

describe("resolveOriginAliases (G127)", () => {
  it("auto: sitemap hosts, self-canonical hosts and canonicalOrigin, never the baseUrl origin", () => {
    const aliases = resolveOriginAliases("auto", {
      baseUrl: BASE,
      sitemapUrls: [`${PROD}/app/`, `${PROD}/app/about`, `${BASE}/x`],
      selfCanonicals: ["https://apex.example.com/app/"],
      canonicalOrigin: "https://cdn.example.com",
    });
    assert.deepEqual(aliases, [PROD, "https://apex.example.com", "https://cdn.example.com"]);
  });

  it("an explicit list replaces the automatic one", () => {
    assert.deepEqual(resolveOriginAliases([], { baseUrl: BASE, sitemapUrls: [`${PROD}/`] }), []);
    assert.deepEqual(resolveOriginAliases([`${PROD}/`], { baseUrl: BASE }), [PROD]);
  });
});
