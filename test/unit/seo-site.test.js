import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sitemapFinding } from "../../src/commands/seo.js";
import { siteRoute } from "../../src/lib/crawl-url.js";
import {
  canonicalConsistencyFindings,
  canonicalTargetFinding,
  compareCanonical,
  duplicateMetadataFindings,
  hreflangFindings,
  isNoindex,
  isValidHreflang,
  readHeadTags,
  sitemapCrawlFindings,
} from "../../src/lib/seo-site.js";

const BASE = "http://127.0.0.1:4321";
const PROD = "https://www.example.com";
const mapRoute = (url) => siteRoute(url, BASE, [PROD])?.route ?? null;
const summary = (findings) => findings.map((f) => `${f.rule} ${f.target}: ${f.message}`);

describe("isNoindex (D42)", () => {
  it("matches only the exact tokens noindex and none", () => {
    assert.equal(isNoindex("noindex"), true);
    assert.equal(isNoindex("NoIndex, follow"), true);
    assert.equal(isNoindex("index,none"), true);
    assert.equal(isNoindex("index, follow, max-image-preview:none"), false);
    assert.equal(isNoindex("noindexer"), false);
    assert.equal(isNoindex(""), false);
  });

  it("ignores X-Robots-Tag entries scoped to another crawler", () => {
    assert.equal(isNoindex("", "noindex"), true);
    assert.equal(isNoindex("", "googlebot: noindex"), true);
    assert.equal(isNoindex("", "otherbot: noindex"), false);
    assert.equal(isNoindex("", "otherbot: noindex, nofollow"), false);
    assert.equal(isNoindex("", "max-snippet: 20, noindex"), true, "valued directives are not user agents");
    assert.equal(isNoindex("", "otherbot: noindex\nnone"), true, "each header line starts for every crawler");
    assert.equal(isNoindex("", "unavailable_after: 25 Jun 2010 15:00:00 PST"), false);
  });
});

describe("readHeadTags", () => {
  it("reads canonical, robots and hreflang links from raw HTML", () => {
    const html = `<head><link rel="canonical" href="https://p.test/a?x=1&amp;y=2">
<meta name="ROBOTS" content="noindex"><meta name=googlebot content='nofollow'>
<link hreflang="pt-BR" rel="alternate" href="https://p.test/pt/"><link rel="alternate" type="application/rss+xml" href="/feed">
</head>`;
    assert.deepEqual(readHeadTags(html), {
      canonicals: ["https://p.test/a?x=1&y=2"],
      robots: "noindex,nofollow",
      alternates: [{ hreflang: "pt-BR", href: "https://p.test/pt/" }],
    });
  });
});

describe("duplicateMetadataFindings (G112)", () => {
  it("flags every route reusing a title or description, naming the first one", () => {
    const findings = duplicateMetadataFindings([
      { route: "/", title: "Home page title", description: "Shared description" },
      { route: "/a", title: "Home page title", description: "Own description" },
      { route: "/b", title: "B title here", description: "Shared description" },
      { route: "/c", title: "", description: null },
    ]);
    assert.deepEqual(summary(findings.get("/")), []);
    assert.deepEqual(summary(findings.get("/a")), ['seo/title duplicate: same <title> as /: "Home page title"']);
    assert.deepEqual(summary(findings.get("/b")), ["seo/meta-description duplicate: same meta description as /"]);
    assert.deepEqual(summary(findings.get("/c")), []);
  });
});

describe("compareCanonical (G24, D6/D14)", () => {
  it("without canonicalOrigin compares the path only, ignoring a trailing slash", () => {
    const options = { baseUrl: `${BASE}/app` };
    assert.equal(compareCanonical(`${PROD}/app/about/`, "/about", options).matches, true);
    assert.equal(compareCanonical(`${PROD}/about`, "/about", options).matches, true, "production without base path");
    assert.equal(compareCanonical(`${PROD}/app/other`, "/about", options).matches, false);
    assert.equal(
      compareCanonical(`${PROD}/app/about?x=1`, "/about", options).matches,
      false,
      "no query unless the route has one",
    );
    assert.equal(
      compareCanonical(`${PROD}/app/list`, "/list?page=2", options).matches,
      true,
      "a route's query may be dropped",
    );
    assert.equal(compareCanonical(`${PROD}/app/list?page=2`, "/list?page=2", options).matches, true);
  });

  it("with canonicalOrigin requires exactly that origin (plus the base path) and the route", () => {
    const options = { baseUrl: `${BASE}/app`, canonicalOrigin: PROD };
    assert.deepEqual(compareCanonical(`${PROD}/app/about`, "/about", options), {
      matches: true,
      expected: `${PROD}/app/about`,
    });
    assert.equal(compareCanonical(`${BASE}/app/about`, "/about", options).matches, false, "the local origin");
    assert.equal(compareCanonical("https://example.com/app/about", "/about", options).matches, false, "apex vs www");
    assert.equal(compareCanonical(`${PROD}/about`, "/about", options).matches, false, "base path missing");
    const withPath = { baseUrl: `${BASE}/app`, canonicalOrigin: `${PROD}/docs` };
    assert.equal(compareCanonical(`${PROD}/docs/about`, "/about", withPath).matches, true, "an explicit path prefix");
  });
});

describe("canonicalConsistencyFindings (G112)", () => {
  const page = (route, canonical, indexable = true) => ({ route, canonicals: [canonical], indexable });
  const run = (pages, canonicalOrigin = null) =>
    canonicalConsistencyFindings(pages, { baseUrl: BASE, canonicalOrigin, mapRoute });

  it("reports one finding per route: everything-to-home, duplicate or mismatch", () => {
    const findings = run([
      page("/", `${PROD}/`),
      page("/a", `${PROD}/`),
      page("/b", `${PROD}/`),
      page("/c", `${PROD}/shared`),
      page("/d", `${PROD}/shared/`),
      page("/e", `${PROD}/elsewhere`),
      page("/f", `${PROD}/f`),
      page("/g", "relative/ignored"),
    ]);
    assert.deepEqual(
      [...findings].map(([route, f]) => `${route} ${f.target}`),
      ["/a everything-to-home", "/b everything-to-home", "/c duplicate", "/d duplicate", "/e mismatch"],
    );
    assert.equal(findings.get("/c").message, `same canonical as /d: ${PROD}/shared`);
    assert.equal(
      findings.get("/e").message,
      `canonical ${PROD}/elsewhere does not match this route (expected path /e)`,
    );
  });

  it("does not call facets of one path or noindex pages duplicates, nor a single page pointing home", () => {
    const findings = run([
      page("/list?sort=a", `${PROD}/list`),
      page("/list?sort=b", `${PROD}/list`),
      page("/x", `${PROD}/shared`, false),
      page("/y", `${PROD}/shared`),
      page("/index.html", `${PROD}/`),
    ]);
    assert.deepEqual(
      [...findings].map(([route, f]) => `${route} ${f.target}`),
      ["/x mismatch", "/y mismatch", "/index.html mismatch"],
    );
  });
});

describe("canonicalTargetFinding (G112)", () => {
  const ok = { status: 200, noindex: false, canonicals: [`${PROD}/t`], alternates: [] };
  it("accepts a 200, indexable, self-canonical target", () => {
    assert.equal(canonicalTargetFinding("/t", ok, mapRoute), null);
    assert.equal(canonicalTargetFinding("/t", { ...ok, canonicals: [] }, mapRoute), null);
  });

  it("reports a redirecting, failing, noindex or re-canonicalised target", () => {
    const message = (target) => canonicalTargetFinding("/t", { ...ok, ...target }, mapRoute)?.message;
    assert.equal(message({ status: 301, location: "/u" }), "canonical target /t redirects (301 → /u)");
    assert.equal(message({ status: 404 }), "canonical target /t answers 404");
    assert.equal(message({ status: null }), "canonical target /t does not answer");
    assert.equal(message({ noindex: true }), "canonical target /t is noindex");
    assert.equal(message({ canonicals: [`${PROD}/u`] }), `canonical target /t declares another canonical: ${PROD}/u`);
  });
});

describe("hreflang (G112)", () => {
  it("validates BCP 47 codes and x-default", () => {
    for (const code of ["en", "pt-BR", "zh-Hant-TW", "es-419", "x-default", "fil"])
      assert.ok(isValidHreflang(code), code);
    for (const code of ["english", "en_US", "pt-", "", "x-defaults"]) assert.ok(!isValidHreflang(code), code);
  });

  it("checks absolute URLs, the self reference and reciprocity on the site under test", () => {
    const others = {
      "/pt/": { status: 200, alternates: [{ hreflang: "pt", href: `${PROD}/pt/` }] },
      "/es/": { status: 200, alternates: [{ hreflang: "en", href: `${PROD}/en/` }] },
      "/fr/": { status: 404, alternates: [] },
    };
    const findings = hreflangFindings(
      "/en/",
      [
        { hreflang: "en", href: `${PROD}/en/` },
        { hreflang: "pt", href: `${PROD}/pt/` },
        { hreflang: "es", href: `${PROD}/es/` },
        { hreflang: "fr", href: `${PROD}/fr/` },
        { hreflang: "de", href: "https://partner.test/de/" },
        { hreflang: "x-default", href: `${PROD}/en/` },
      ],
      { baseUrl: BASE, mapRoute, alternatesOf: (route) => others[route] },
    );
    assert.deepEqual(summary(findings), [
      'seo/hreflang reciprocal: hreflang "pt" → /pt/ does not link back to this page',
      'seo/hreflang reciprocal: hreflang "fr" → /fr/ answers 404',
    ]);
  });

  it("reports invalid codes, relative URLs and a missing self reference", () => {
    const findings = hreflangFindings(
      "/a",
      [
        { hreflang: "english", href: "/en/" },
        { hreflang: "pt", href: "https://other.test/pt/" },
      ],
      { baseUrl: BASE, mapRoute, alternatesOf: () => undefined },
    );
    assert.deepEqual(
      findings.map((f) => f.target),
      ["code", "relative", "self"],
    );
    assert.deepEqual(hreflangFindings("/a", [], { baseUrl: BASE, mapRoute, alternatesOf: () => undefined }), []);
  });
});

describe("sitemapCrawlFindings (G113)", () => {
  const page = (route, overrides = {}) => ({
    route,
    status: 200,
    finalRoute: route,
    noindex: false,
    canonicalRoute: route,
    audited: true,
    ...overrides,
  });
  const pages = [
    page("/"),
    page("/linked"),
    page("/orphan"),
    page("/gone", { status: 404, audited: false }),
    page("/moved", { finalRoute: "/linked", audited: false }),
    page("/hidden", { noindex: true }),
    page("/elsewhere", { canonicalRoute: "/linked" }),
    page("/unlisted/"),
    page("/list?sort=1"),
  ];
  const sitemapRoutes = ["/", "/linked", "/orphan", "/gone", "/moved", "/hidden", "/elsewhere", "/not-crawled"];

  it("reports sitemap URLs that are not final and indexable, orphans and missing pages", () => {
    const findings = sitemapCrawlFindings({
      sitemapRoutes,
      pages,
      linkedRoutes: ["/linked", "/unlisted"],
      complete: true,
    });
    assert.deepEqual(summary(findings), [
      "seo/sitemap-url-status /gone: /gone answers 404",
      "seo/sitemap-url-status /moved: /moved redirects to /linked",
      "seo/sitemap-url-status /hidden: /hidden is noindex",
      "seo/sitemap-url-status /elsewhere: /elsewhere declares canonical /linked",
      "seo/orphan-page /orphan: /orphan is in the sitemap but no crawled page links to it",
      "seo/missing-from-sitemap /unlisted/: /unlisted/ is indexable but not in the sitemap",
    ]);
  });

  it("reports no orphans when the crawl was truncated", () => {
    const findings = sitemapCrawlFindings({ sitemapRoutes, pages, linkedRoutes: [], complete: false });
    assert.ok(!findings.some((f) => f.rule === "seo/orphan-page"));
  });
});

describe("sitemapFinding (D77)", () => {
  it("is silent when a sitemap resolved", () => {
    assert.equal(sitemapFinding({ found: true, declared: [], attempts: [] }, BASE), null);
  });

  it("lists every URL tried when none resolves, and calls a 200 without <urlset> invalid", () => {
    const missing = sitemapFinding(
      {
        found: false,
        declared: [],
        attempts: [
          { url: `${BASE}/sitemap.xml`, status: 404 },
          { url: `${BASE}/sitemap-index.xml`, status: null, error: "ECONNRESET" },
        ],
      },
      BASE,
    );
    assert.equal(missing.rule, "seo/sitemap");
    assert.equal(
      missing.message,
      "no sitemap found (robots.txt declares none; tried /sitemap.xml → 404, /sitemap-index.xml → ECONNRESET)",
    );
    const invalid = sitemapFinding(
      { found: false, declared: [`${BASE}/s.xml`], attempts: [{ url: `${BASE}/s.xml`, status: 200, kind: null }] },
      BASE,
    );
    assert.deepEqual([invalid.target, invalid.message], ["invalid", "/s.xml has no <urlset> or <sitemapindex>"]);
  });
});
