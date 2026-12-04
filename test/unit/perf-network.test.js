import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  cachePolicyFindings,
  gateLocal,
  htmlLongCacheFindings,
  isHashedAsset,
  isLocalBaseUrl,
  jsWeightFindings,
  LOCAL_SUFFIX,
  legacyImageFindings,
  networkFindings,
  parseCacheControl,
  uncompressedFindings,
  unusedPreconnectFindings,
} from "../../src/perf/network-rules.js";

const BASE = "https://shop.example.com";
const entry = (url, { type = "script", status = 200, headers = {}, transferBytes = 1000, firstParty } = {}) => ({
  url,
  method: "GET",
  resourceType: type,
  status,
  failure: null,
  firstParty: firstParty ?? url.startsWith(BASE),
  sameOrigin: url.startsWith(BASE),
  headers,
  protocol: null,
  transferBytes,
  decodedBytes: null,
  fromServiceWorker: false,
  redirectedFrom: null,
});
const rules = (findings) => findings.map((f) => f.rule);

describe("perf: hashed asset names (G55)", () => {
  for (const url of [
    "/assets/index-BxY3k9aZ.js",
    "/static/js/main.3f9a8b2c.js",
    "/static/js/787.a1b2c3d4.chunk.js",
    "/assets/style-DkqXbLzA.css",
    "/assets/logo-a1b2c3d4e5.svg",
    "/_next/static/chunks/pages/index.js",
    "/_astro/hoisted.js",
    "/_app/immutable/start.js",
  ])
    it(`hashed: ${url}`, () => assert.equal(isHashedAsset(`${BASE}${url}`), true));

  for (const url of [
    "/js/bootstrap-datepicker.js",
    "/fonts/NotoSans-SemiBold.woff2",
    "/fonts/inter-variable.woff2",
    "/fonts/roboto-v30-latin.woff2",
    "/js/jquery-3.6.0.min.js",
    "/main.js",
    "/js/app.production.js",
  ])
    it(`not hashed: ${url}`, () => assert.equal(isHashedAsset(`${BASE}${url}`), false));
});

describe("perf: cache policy (G55, G115)", () => {
  it("parses only the browser directives", () => {
    assert.deepEqual(parseCacheControl("public, s-maxage=31536000, max-age=60"), {
      maxAge: 60,
      noStore: false,
      noCache: false,
      immutable: false,
      present: true,
    });
    assert.equal(parseCacheControl(undefined).present, false);
  });

  it("flags hashed assets cached for less than a week, and leaves the rest alone", () => {
    const ledger = [
      entry(`${BASE}/assets/index-BxY3k9aZ.js`, { headers: { "cache-control": "max-age=60" } }),
      entry(`${BASE}/assets/vendor-Q9w8E7r6.js`, { headers: { "cache-control": "no-cache" } }),
      entry(`${BASE}/assets/ok-A1b2C3d4.js`, { headers: { "cache-control": "public, max-age=31536000, immutable" } }),
      entry(`${BASE}/js/bootstrap-datepicker.js`, { headers: { "cache-control": "max-age=60" } }),
      entry("https://cdn.vendor.io/lib-A1b2C3d4.js", { headers: { "cache-control": "max-age=60" } }),
      entry(`${BASE}/assets/gone-A1b2C3d4.js`, { status: 304 }),
    ];
    assert.deepEqual(
      cachePolicyFindings(ledger, BASE).map((f) => f.target),
      ["/assets/index-BxY3k9aZ.js", "/assets/vendor-Q9w8E7r6.js"],
    );
    assert.match(cachePolicyFindings(ledger, BASE)[0].message, /max-age=60; use max-age=31536000, immutable/);
  });

  it("flags HTML kept by the browser for an hour or more, or immutable", () => {
    const html = (cacheControl) =>
      entry(`${BASE}/pricing`, { type: "document", headers: { "cache-control": cacheControl } });
    assert.deepEqual(rules(htmlLongCacheFindings([html("max-age=86400")], BASE)), ["perf/html-long-cache"]);
    assert.deepEqual(rules(htmlLongCacheFindings([html("public, immutable")], BASE)), ["perf/html-long-cache"]);
    assert.deepEqual(htmlLongCacheFindings([html("max-age=0, must-revalidate")], BASE), []);
    assert.deepEqual(htmlLongCacheFindings([html("s-maxage=86400, max-age=0")], BASE), []);
    assert.deepEqual(htmlLongCacheFindings([html("no-cache")], BASE), []);
  });
});

describe("perf: compression (G56, G126)", () => {
  it("flags first-party text over 1.5 KB without Content-Encoding", () => {
    const ledger = [
      entry(`${BASE}/app.js`, { headers: { "content-type": "text/javascript" }, transferBytes: 50_000 }),
      entry(`${BASE}/app.css`, {
        type: "stylesheet",
        headers: { "content-type": "text/css", "content-encoding": "br" },
        transferBytes: 9_000,
      }),
      entry(`${BASE}/tiny.js`, { headers: { "content-type": "text/javascript" }, transferBytes: 900 }),
      entry(`${BASE}/hero.png`, { type: "image", headers: { "content-type": "image/png" }, transferBytes: 90_000 }),
      entry("https://cdn.vendor.io/x.js", { headers: { "content-type": "text/javascript" }, transferBytes: 50_000 }),
      entry(`${BASE}/cached.js`, {
        status: 304,
        headers: { "content-type": "text/javascript" },
        transferBytes: 50_000,
      }),
    ];
    const findings = uncompressedFindings(ledger, BASE);
    assert.deepEqual(
      findings.map((f) => f.target),
      ["/app.js"],
    );
    assert.equal(findings[0].message, "/app.js: 49 KB of text/javascript sent without compression (br/gzip)");
  });
});

describe("perf: local-server gate", () => {
  it("knows a loopback or private baseUrl", () => {
    assert.equal(isLocalBaseUrl("http://127.0.0.1:4173"), true);
    assert.equal(isLocalBaseUrl("http://localhost:5173/app"), true);
    assert.equal(isLocalBaseUrl("http://192.168.0.10:8080"), true);
    assert.equal(isLocalBaseUrl(BASE), false);
  });

  it("turns cache and compression findings into info with the suffix, only on a local server", () => {
    const ledger = [
      entry(`${BASE}/assets/index-BxY3k9aZ.js`, {
        headers: { "cache-control": "max-age=60", "content-type": "text/javascript" },
        transferBytes: 50_000,
      }),
    ];
    const findings = networkFindings(ledger, { baseUrl: BASE, jsKb: null, preconnects: [] });
    assert.deepEqual(
      findings.map((f) => [f.rule, f.severity]),
      [
        ["perf/cache-policy", "warning"],
        ["perf/uncompressed", "warning"],
      ],
    );
    const local = gateLocal(findings, true);
    assert.deepEqual(
      local.map((f) => f.severity),
      ["info", "info"],
    );
    assert.ok(local.every((f) => f.message.endsWith(LOCAL_SUFFIX)));
    assert.deepEqual(gateLocal(findings, false), findings);
  });

  it("leaves page-intrinsic findings alone on a local server", () => {
    const lazy = { rule: "perf/lcp-lazy-loaded", severity: "warning", message: "x" };
    assert.deepEqual(gateLocal([lazy], true), [lazy]);
  });
});

describe("perf: script weight, legacy images, preconnects (G58, G65, G60)", () => {
  it("sums script bytes against budgets.jsKb, off when null", () => {
    const ledger = [
      entry(`${BASE}/a.js`, { transferBytes: 150 * 1024 }),
      entry("https://cdn.vendor.io/b.js", { transferBytes: 100 * 1024 }),
      entry(`${BASE}/c.css`, { type: "stylesheet", transferBytes: 500 * 1024 }),
    ];
    assert.deepEqual(jsWeightFindings(ledger, null), []);
    assert.deepEqual(jsWeightFindings(ledger, 300), []);
    const [f] = jsWeightFindings(ledger, 200);
    assert.equal(f.message, "scripts transferred 250 KB > budget 200 KB");
  });

  it("names large JPEG/PNG files with their size", () => {
    const ledger = [
      entry(`${BASE}/hero.png`, { type: "image", headers: { "content-type": "image/png" }, transferBytes: 150 * 1024 }),
      entry(`${BASE}/small.jpg`, { type: "image", headers: { "content-type": "image/jpeg" }, transferBytes: 40_000 }),
      entry(`${BASE}/hero.avif`, { type: "image", headers: { "content-type": "image/avif" }, transferBytes: 900_000 }),
    ];
    const findings = legacyImageFindings(ledger, BASE);
    assert.deepEqual(
      findings.map((f) => f.message),
      ["/hero.png: PNG, 150 KB transferred; AVIF or WebP is usually much smaller"],
    );
  });

  it("flags a preconnect with no request and a font preconnect without crossorigin", () => {
    const ledger = [
      entry("https://fonts.vendor.io/inter.woff2", { type: "font" }),
      entry("https://api.vendor.io/data", { type: "fetch" }),
    ];
    const preconnects = [
      { href: "https://unused.vendor.io/", crossorigin: false },
      { href: "https://fonts.vendor.io/", crossorigin: false },
      { href: "https://api.vendor.io/", crossorigin: false },
      { href: `${BASE}/`, crossorigin: false },
    ];
    const findings = unusedPreconnectFindings(preconnects, ledger, BASE);
    assert.deepEqual(
      findings.map((f) => f.target),
      ["https://unused.vendor.io", "https://fonts.vendor.io"],
    );
    assert.match(findings[1].message, /no crossorigin attribute/);
    const fixed = [{ href: "https://fonts.vendor.io/", crossorigin: true }];
    assert.deepEqual(unusedPreconnectFindings(fixed, ledger, BASE), []);
  });
});
