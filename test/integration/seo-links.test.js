/**
 * Real-browser tests for the seo-links workstream: sitemap discovery through
 * robots.txt, base paths, origin aliases, crawl canonicalisation, link
 * redirects, host-level redirect rules and cross-page SEO. The fixture site is
 * test/fixtures/routes/seo-links.js, mounted under /sl, whose "production
 * host" is the fixture's alt origin.
 * Requires: npx playwright install chromium
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { runDiscover, runLinks } from "../../src/commands/links.js";
import { runRedirects } from "../../src/commands/redirects.js";
import { runSeo } from "../../src/commands/seo.js";
import { mergeConfig } from "../../src/lib/config.js";
import { altOriginRequests } from "../fixtures/routes/seo-links.js";
import { startFixtureServer } from "../fixtures/server.js";

const silent = () => {};

let server;
let site;
before(async () => {
  server = await startFixtureServer();
  site = `${server.baseUrl}/sl`;
});
after(() => server.close());
beforeEach(() => {
  altOriginRequests.length = 0;
});

const tmp = () => mkdtempSync(join(tmpdir(), "qa-sweep-sl-"));
const configFor = (overrides) =>
  mergeConfig({
    baseUrl: site,
    outDir: tmp(),
    screenshots: false,
    networkIdleTimeoutMs: 300,
    settleMs: 50,
    engines: ["chromium"],
    ...overrides,
  });
const readJson = (config, name) => JSON.parse(readFileSync(join(config.outDir, `${name}.json`), "utf8"));
const rowOf = (rows, route) => rows.find((row) => row.route === route && !row.heading.startsWith("site:"));
const siteRow = (rows, heading) => rows.find((row) => row.heading === heading);
const messages = (row, rule) => (row?.findings ?? []).filter((f) => f.rule === rule).map((f) => f.message);
const noProductionRequests = () =>
  assert.deepEqual(
    altOriginRequests.map((r) => r.path),
    [],
    "a local run never fetches the production host",
  );

describe("discover", () => {
  it("finds every sitemap route via robots.txt, follows alias links and never doubles the base path", async () => {
    const lines = [];
    const config = configFor({ routes: ["/"], links: { maxPages: 40 } });
    assert.equal(await runDiscover(config, { log: (l) => lines.push(l) }), 0);
    const routes = JSON.parse(lines.find((l) => l.startsWith("[")));
    for (const route of ["/", "/about", "/politica-de-privacidade", "/orphan", "/en/", "/pt/", "/noindexed", "/b"])
      assert.ok(routes.includes(route), `sitemap route ${route}`);
    assert.ok(routes.includes("/alias-only"), "an absolute link to the production host is crawled on the base");
    assert.ok(!routes.some((route) => route.startsWith("/sl")), `no doubled base path: ${routes}`);
    assert.ok(!routes.includes("/missing") && !routes.includes("/gone"), "404 pages are not routes");
    assert.ok(!routes.includes("/never-crawled"), "links on a 404 page are not followed");
    assert.ok(!routes.includes("/b/"), "a trailing-slash twin is collapsed to the form seen first");
    assert.ok(!routes.some((route) => route.includes("utm_source")), "tracking parameters are stripped");
    assert.ok(routes.filter((route) => route.startsWith("/list?")).length <= 3, "query variants are capped");
    noProductionRequests();
  });
});

describe("links", () => {
  let config;
  let rows;
  let exitCode;
  before(async () => {
    altOriginRequests.length = 0;
    config = configFor({ routes: ["/"], links: { maxPages: 40 } });
    exitCode = await runLinks(config, { log: silent });
    rows = readJson(config, "links");
  });

  it("reports a 404 page once, on the page linking to it, and does not crawl it", () => {
    const home = rowOf(rows, "/");
    assert.equal(messages(home, "links/broken").filter((m) => m.includes("/sl/missing")).length, 1);
    assert.equal(rowOf(rows, "/missing"), undefined, "no row for the 404 page");
    assert.equal(rowOf(rows, "/never-crawled"), undefined);
    assert.ok(
      rows.every((row) => !messages(row, "run/failed").length),
      "no run/failed rows for crawled pages",
    );
    assert.equal(exitCode, 1);
  });

  it("reports links that point to a permanent redirect and redirect chains", () => {
    const home = rowOf(rows, "/");
    assert.deepEqual(messages(home, "links/redirected"), [
      "points to a redirect: /privacidade → /politica-de-privacidade; link the final URL",
    ]);
    assert.deepEqual(messages(home, "links/redirect-chain"), [
      "redirect chain of 2 hops: /chain → /chain-2 → /politica-de-privacidade",
    ]);
  });

  it("checks links to the production host on the server under test and says so", () => {
    const home = rowOf(rows, "/");
    assert.ok(rowOf(rows, "/alias-only"), "alias link crawled");
    assert.ok(!messages(home, "links/broken").some((m) => m.includes("alias-only") || m.includes("/about")));
    noProductionRequests();
  });

  it("caps query variants and strips tracking parameters", () => {
    const lists = rows.filter((row) => row.route.startsWith("/list?"));
    assert.ok(lists.length <= 3, lists.map((row) => row.route).join(", "));
    assert.ok(!rows.some((row) => row.route.includes("utm_")));
  });

  it("reconciles the sitemap with the crawl", () => {
    const reconciled = siteRow(rows, "site: sitemap vs crawl");
    assert.ok(reconciled, "site row present");
    const status = messages(reconciled, "seo/sitemap-url-status").join("\n");
    assert.match(status, /\/noindexed is noindex/);
    assert.match(status, /\/gone answers 404/);
    assert.match(status, /\/privacidade redirects to \/politica-de-privacidade/);
    assert.deepEqual(messages(reconciled, "seo/orphan-page"), [
      "/orphan is in the sitemap but no crawled page links to it",
    ]);
    assert.match(messages(reconciled, "seo/missing-from-sitemap").join("\n"), /\/unlisted/);
    const missing = messages(reconciled, "seo/missing-from-sitemap");
    assert.ok(!missing.some((m) => /\?|\/noindexed|\/privacidade|\/chain/.test(m)), missing.join("\n"));
    assert.deepEqual(messages(reconciled, "seo/duplicate-url"), [
      "/b and /b/ both answer 200 without a redirect or a shared canonical",
    ]);
  });

  it("never doubles the base path of the foundation /app mount (D22)", async () => {
    const app = configFor({ baseUrl: `${server.baseUrl}/app`, routes: ["/links"], links: { maxPages: 6 } });
    await runLinks(app, { log: silent });
    const appRows = readJson(app, "links");
    const text = JSON.stringify(appRows);
    assert.ok(!text.includes("/app/app"), text);
    assert.ok(
      appRows.some((row) => row.route === "/seo"),
      "sitemap URL mapped under the base path",
    );
    assert.ok(
      appRows
        .filter((row) => !row.heading.startsWith("site:"))
        .every((row) => row.url.startsWith(`${server.baseUrl}/app/`)),
    );
  });

  it("reports a truncated crawl", async () => {
    const small = configFor({ routes: ["/"], links: { maxPages: 3 } });
    await runLinks(small, { log: silent });
    const crawl = siteRow(readJson(small, "links"), "site: crawl");
    assert.match(
      messages(crawl, "links/crawl-truncated")[0],
      /^\d+ URL\(s\) not visited; raise links.maxPages \(now 3\)$/,
    );
    const reconciled = siteRow(readJson(small, "links"), "site: sitemap vs crawl");
    assert.ok(!messages(reconciled, "seo/orphan-page").length, "no orphan pages from a truncated crawl");
  });

  it("treats bot-protection answers from other sites as unverifiable, not broken", async () => {
    const externals = configFor({
      routes: ["/externals"],
      links: { external: true, originAliases: [], sitemap: false, crawl: false },
    });
    await runLinks(externals, { log: silent });
    const row = rowOf(readJson(externals, "links"), "/externals");
    assert.equal(messages(row, "links/unverifiable").length, 2, JSON.stringify(row.findings));
    assert.match(messages(row, "links/unverifiable").join("\n"), /bot-wall → 999/);
    assert.match(messages(row, "links/unverifiable").join("\n"), /forbidden → 403/);
    assert.deepEqual(
      messages(row, "links/broken").map((m) => m.replace(server.altOrigin, "ALT")),
      ["ALT/sl/gone-ext → 404"],
    );
  });
});

describe("seo", () => {
  const routes = [
    "/",
    "/about",
    "/seo/robots-tokens",
    "/seo/mismatch",
    "/seo/everything-a",
    "/seo/everything-b",
    "/seo/dup-a",
    "/seo/dup-b",
    "/seo/to-noindexed",
    "/en/",
    "/hreflang-bad",
  ];
  let rows;
  before(async () => {
    altOriginRequests.length = 0;
    const config = configFor({ routes, seo: { canonicalOrigin: server.altOrigin } });
    await runSeo(config, { log: silent });
    rows = readJson(config, "seo");
  });

  it("reads the sitemap declared in robots.txt (D77) and never fetches production", () => {
    const siteFindings = siteRow(rows, "site: robots.txt and sitemap").findings;
    assert.deepEqual(siteFindings, []);
    noProductionRequests();
  });

  it("tokenizes robots directives (D42)", () => {
    assert.deepEqual(messages(rowOf(rows, "/seo/robots-tokens"), "seo/noindex"), []);
  });

  it("compares the canonical with canonicalOrigin + route (G24, D6)", () => {
    assert.deepEqual(rowOf(rows, "/").findings, []);
    assert.deepEqual(rowOf(rows, "/seo/robots-tokens").findings, []);
    const mismatch = rowOf(rows, "/seo/mismatch").findings.filter((f) => f.rule === "seo/canonical");
    assert.deepEqual(
      mismatch.map((f) => [f.target, f.message.replaceAll(server.altOrigin, "ALT")]),
      [
        ["mismatch", "canonical ALT/sl/somewhere-else does not match this route (expected ALT/sl/seo/mismatch)"],
        ["target", "canonical target /somewhere-else answers 404"],
      ],
    );
  });

  it("reconciles canonicals and descriptions across routes (G112)", () => {
    const targets = (route) =>
      rowOf(rows, route)
        .findings.filter((f) => f.rule === "seo/canonical")
        .map((f) => f.target);
    assert.deepEqual(targets("/seo/everything-a"), ["everything-to-home"]);
    assert.deepEqual(targets("/seo/everything-b"), ["everything-to-home"]);
    assert.deepEqual(targets("/seo/dup-a"), ["duplicate"]);
    assert.deepEqual(targets("/seo/dup-b"), ["duplicate"]);
    assert.deepEqual(targets("/seo/to-noindexed"), ["mismatch", "target"]);
    assert.match(
      messages(rowOf(rows, "/seo/to-noindexed"), "seo/canonical")[1],
      /canonical target \/noindexed is noindex/,
    );
    assert.deepEqual(messages(rowOf(rows, "/about"), "seo/meta-description"), ["same meta description as /"]);
  });

  it("checks hreflang annotations and their reciprocity (G112)", () => {
    assert.deepEqual(messages(rowOf(rows, "/en/"), "seo/hreflang"), [
      'hreflang "pt" → /pt/ does not link back to this page',
    ]);
    const bad = messages(rowOf(rows, "/hreflang-bad"), "seo/hreflang").join("\n");
    assert.match(bad, /hreflang "english" is not a valid language code/);
    assert.match(bad, /hreflang "english" must be an absolute URL: \/sl\/en\//);
    assert.match(bad, /no hreflang annotation points to this page/);
  });

  it("reports a soft 404 (G113, G44) and robots.txt without a Sitemap line", async () => {
    const spa = configFor({ baseUrl: `${site}/spa`, routes: ["/"] });
    await runSeo(spa, { log: silent });
    const siteFindings = siteRow(readJson(spa, "seo"), "site: robots.txt and sitemap").findings;
    const byRule = Object.fromEntries(siteFindings.map((f) => [f.rule === "seo/robots-txt" ? f.target : f.rule, f]));
    assert.match(
      byRule["seo/soft-404"].message,
      /^\/qa-sweep-404-[a-z0-9]+ answered 200; a missing page must answer 404 or 410$/,
    );
    assert.equal(byRule["no-sitemap-line"].severity, "info");
  });

  it("excludes not-audited routes from the duplicate checks (D47)", async () => {
    const config = configFor({ baseUrl: server.baseUrl, routes: ["/private", "/login"] });
    await runSeo(config, { log: silent });
    const seo = readJson(config, "seo");
    assert.deepEqual(
      rowOf(seo, "/private").findings.map((f) => f.rule),
      ["run/not-audited"],
    );
    assert.ok(!rowOf(seo, "/login").findings.some((f) => f.target === "duplicate"));
  });
});

describe("redirects", () => {
  it("checks absolute URLs, query preservation and HTTPS (G24)", async () => {
    const config = configFor({
      auth: { headers: { "x-secret": "S" } },
      redirects: [
        { url: `${server.altOrigin}/sl/keep-query`, status: 301, location: "/sl/target", preserveQuery: true },
        { path: "/drop-query", status: 301, preserveQuery: true },
        { path: "/to-https", status: 301, expectHttps: true, preserveQuery: true },
        { path: "/keep-query", status: 301, method: "HEAD", expectHttps: true },
      ],
    });
    assert.equal(await runRedirects(config, { log: silent }), 1);
    const rows = readJson(config, "redirects");
    const rulesOf = (index) => rows[index].findings.map((f) => f.rule);
    assert.deepEqual(rulesOf(0), []);
    assert.deepEqual(rulesOf(1), ["redirects/query-dropped"]);
    assert.deepEqual(rulesOf(2), []);
    assert.deepEqual(rulesOf(3), ["redirects/not-https"]);
    assert.equal(rows[0].heading, `${server.altOrigin}/sl/keep-query → 301 /sl/target`);
    assert.deepEqual(
      altOriginRequests.map((r) => r.path),
      ["/sl/keep-query?qa_sweep_marker=1"],
    );
    assert.equal(altOriginRequests[0].headers["x-secret"], undefined, "no auth to another origin");
  });

  it("fails fast when the server is unreachable (D56)", async () => {
    const config = configFor({ baseUrl: "http://127.0.0.1:9", redirects: [{ path: "/", status: 200 }] });
    await assert.rejects(runRedirects(config, { log: silent }), /Nothing is answering at http:\/\/127\.0\.0\.1:9/);
  });
});
