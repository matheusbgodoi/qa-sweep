import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { linkFindings, pageRow } from "../../src/commands/links.js";
import { redirectFindings, redirectRequestUrl } from "../../src/lib/findings/redirects.js";

const BASE = "http://127.0.0.1:4321/app";
const config = { baseUrl: BASE, links: { reportRedirects: true } };
const site = (path) => ({ checkUrl: `${BASE}${path}`, mappedFrom: null, sameSite: true });
const external = (url) => ({ checkUrl: url, mappedFrom: null, sameSite: false });
const summary = (findings) => findings.map((f) => `${f.rule}: ${f.message}`);

describe("linkFindings", () => {
  it("reports broken links, saying when the href was mapped from the production host (G127)", () => {
    const mapped = { ...site("/termos"), mappedFrom: "https://www.example.com/app/termos" };
    assert.deepEqual(summary(linkFindings(mapped, { ok: false, status: 404 }, config)), [
      `links/broken: ${BASE}/termos (mapped from https://www.example.com/app/termos) → 404`,
    ]);
    assert.deepEqual(summary(linkFindings(site("/x"), { ok: false, error: "timeout" }, config)), [
      `links/broken: ${BASE}/x → timeout`,
    ]);
  });

  it("calls bot-protection answers from other sites unverifiable, not broken (D48)", () => {
    for (const status of [401, 403, 429, 999])
      assert.deepEqual(
        linkFindings(external("https://linkedin.test/in/x"), { ok: false, status }, config).map((f) => f.rule),
        ["links/unverifiable"],
        String(status),
      );
    assert.deepEqual(
      linkFindings(external("https://x.test/gone"), { ok: false, status: 404 }, config).map((f) => f.rule),
      ["links/broken"],
    );
    assert.deepEqual(
      linkFindings(site("/admin"), { ok: false, status: 403 }, config).map((f) => f.rule),
      ["links/broken"],
      "a same-site 403 is still broken",
    );
  });

  it("reports same-site links to permanent redirects and chains, not temporary ones (G22, G62)", () => {
    const hop = (path, status) => ({ url: `${BASE}${path}`, status });
    const result = (chain, final) => ({ ok: true, status: 200, url: `${BASE}${final}`, chain });
    assert.deepEqual(summary(linkFindings(site("/old"), result([hop("/old", 301)], "/new"), config)), [
      "links/redirected: points to a redirect: /old → /new; link the final URL",
    ]);
    assert.deepEqual(summary(linkFindings(site("/old"), result([hop("/old", 308)], "/new"), config)).length, 1);
    assert.deepEqual(linkFindings(site("/account"), result([hop("/account", 302)], "/login"), config), []);
    assert.deepEqual(linkFindings(site("/account"), result([hop("/account", 307)], "/login"), config), []);
    assert.deepEqual(summary(linkFindings(site("/a"), result([hop("/a", 302), hop("/b", 301)], "/c"), config)), [
      "links/redirect-chain: redirect chain of 2 hops: /a → /b → /c",
    ]);
    const quiet = { ...config, links: { reportRedirects: false } };
    assert.deepEqual(linkFindings(site("/old"), result([hop("/old", 301)], "/new"), quiet), []);
    assert.deepEqual(
      linkFindings(external("https://x.test/old"), { ...result([], "/"), chain: [hop("/old", 301)] }, config),
      [],
      "other sites' redirects are not ours to fix",
    );
  });
});

describe("redirect rules (G24)", () => {
  it("requests path or absolute url, adding the marker for preserveQuery", () => {
    assert.equal(redirectRequestUrl({ path: "/old" }, BASE), `${BASE}/old`);
    assert.equal(
      redirectRequestUrl({ url: "http://www.example.com/a?x=1", preserveQuery: true }, BASE),
      "http://www.example.com/a?x=1&qa_sweep_marker=1",
    );
  });

  it("reports a dropped query and a non-HTTPS Location", () => {
    const rule = { url: "http://www.example.com/a", status: 308, preserveQuery: true, expectHttps: true };
    const rules = (location) => redirectFindings({ status: 308, location }, rule, BASE).map((f) => f.rule);
    assert.deepEqual(rules("https://example.com/a?qa_sweep_marker=1"), []);
    assert.deepEqual(rules("https://example.com/a"), ["redirects/query-dropped"]);
    assert.deepEqual(rules("/a?qa_sweep_marker=1"), ["redirects/not-https"]);
    assert.deepEqual(rules(null).length, 0, "no Location: only the status rule can speak");
  });

  it("compares Location without the marker and relative to the requested origin", () => {
    const rule = { url: "http://www.example.com/a", status: 301, location: "/b", preserveQuery: true };
    assert.deepEqual(redirectFindings({ status: 301, location: "/b?qa_sweep_marker=1" }, rule, BASE), []);
    assert.deepEqual(
      redirectFindings({ status: 301, location: "http://www.example.com/b?qa_sweep_marker=1" }, rule, BASE),
      [],
    );
    assert.deepEqual(
      redirectFindings({ status: 301, location: "/c?qa_sweep_marker=1" }, rule, BASE).map((f) => f.rule),
      ["redirects/location"],
    );
  });
});

describe("pageRow", () => {
  it("reports insecure resources of an HTTPS page as links/mixed-content, at most 10", () => {
    const insecure = Array.from({ length: 12 }, (_, i) => `http://cdn.example.com/img-${i}.png`);
    const row = pageRow(
      {
        route: "/",
        url: "https://shop.example.com/",
        screen: { audited: true },
        failure: null,
        links: [],
        failedRequests: [],
        mixedContent: insecure,
      },
      { targets: new Map(), results: new Map(), config: { baseUrl: "https://shop.example.com" } },
    );
    const mixed = row.findings.filter((f) => f.rule === "links/mixed-content");
    assert.equal(mixed.length, 10);
    assert.equal(mixed[0].severity, "error");
    assert.equal(mixed[0].message, "insecure resource on an HTTPS page: http://cdn.example.com/img-0.png");
  });
});
