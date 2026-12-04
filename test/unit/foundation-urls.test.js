import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as browser from "../../src/lib/browser.js";
import {
  isFirstParty,
  isLoopbackOrPrivateHost,
  isSameRoute,
  joinUrl,
  legacyRouteSlug,
  routeFromUrl,
  routeSlug,
  safeOrigin,
} from "../../src/lib/urls.js";

describe("routeSlug", () => {
  it("keeps every 1.0 lossless slug unchanged, so existing baselines keep working", () => {
    assert.equal(routeSlug("/"), "home");
    assert.equal(routeSlug("/pricing"), "pricing");
    assert.equal(routeSlug("/sign-up_now"), "sign-up_now");
  });

  it("never maps two different routes to one slug (D27)", () => {
    const pairs = [
      ["/a?x=1", "/a?x=2"],
      ["/a/b", "/a_b"],
      ["/produtos/café", "/produtos/caf_"],
      ["/a", "/a?x=1"],
      ["/a", "/a/"],
    ];
    for (const [a, b] of pairs) assert.notEqual(routeSlug(a), routeSlug(b), `${a} vs ${b}`);
  });

  it("starts lossy slugs with the readable 1.0 slug plus an 8-char hash", () => {
    assert.match(routeSlug("/a/b?x=1"), /^a_b-[0-9a-f]{8}$/);
    assert.equal(legacyRouteSlug("/a/b?x=1"), "a_b");
  });

  it("is re-exported from browser.js with joinUrl and safeOrigin (public API unchanged)", () => {
    assert.equal(browser.routeSlug, routeSlug);
    assert.equal(browser.joinUrl, joinUrl);
    assert.equal(browser.safeOrigin, safeOrigin);
  });
});

describe("routeFromUrl", () => {
  it("strips the base path of baseUrl, keeping the query", () => {
    assert.equal(routeFromUrl("https://x.test/app/a?b=1", "https://x.test/app"), "/a?b=1");
    assert.equal(routeFromUrl("https://x.test/app/a", "https://x.test/app/"), "/a");
    assert.equal(routeFromUrl("https://x.test/app", "https://x.test/app"), "/");
    assert.equal(routeFromUrl("https://x.test/a#frag", "https://x.test"), "/a");
  });

  it("never doubles the prefix and returns null outside the origin or base path", () => {
    assert.equal(routeFromUrl("https://x.test/app/app/a", "https://x.test/app"), "/app/a");
    assert.equal(routeFromUrl("https://x.test/application", "https://x.test/app"), null);
    assert.equal(routeFromUrl("https://other.test/app/a", "https://x.test/app"), null);
    assert.equal(routeFromUrl("not a url", "https://x.test"), null);
  });
});

describe("isSameRoute", () => {
  it("ignores trailing-slash-only differences and query order", () => {
    assert.equal(isSameRoute("/a/", "/a"), true);
    assert.equal(isSameRoute("/a?y=2&x=1", "/a?x=1&y=2"), true);
    assert.equal(isSameRoute("/", "/"), true);
  });

  it("treats a different path, a dropped query or null as another route", () => {
    assert.equal(isSameRoute("/login", "/private"), false);
    assert.equal(isSameRoute("/a", "/a?x=1"), false);
    assert.equal(isSameRoute(null, "/"), false);
  });
});

describe("isLoopbackOrPrivateHost", () => {
  it("recognizes loopback and private ranges", () => {
    for (const host of [
      "localhost",
      "app.localhost",
      "127.0.0.1",
      "127.8.0.1",
      "[::1]",
      "::1",
      "10.0.0.5",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.1",
      "169.254.10.10",
      "fd12:3456::1",
      "[fc00::1]",
    ])
      assert.equal(isLoopbackOrPrivateHost(host), true, host);
  });

  it("rejects public hosts", () => {
    for (const host of ["example.com", "8.8.8.8", "172.32.0.1", "11.0.0.1", "2001:db8::1", "localhost.example.com"])
      assert.equal(isLoopbackOrPrivateHost(host), false, host);
  });
});

describe("isFirstParty", () => {
  it("accepts subdomains of the same registrable domain", () => {
    assert.equal(isFirstParty("https://cdn.example.com/a.js", "https://www.example.com"), true);
    assert.equal(isFirstParty("https://static.loja.com.br/a.js", "https://loja.com.br"), true);
    assert.equal(isFirstParty("https://a.shop.co.uk/x", "https://b.shop.co.uk"), true);
  });

  it("rejects other sites, including siblings under a multi-label suffix", () => {
    assert.equal(isFirstParty("https://analytics.example.net/a.js", "https://example.com"), false);
    assert.equal(isFirstParty("https://other.co.uk/x", "https://shop.co.uk"), false);
    assert.equal(isFirstParty("http://localhost:4000/a.js", "http://127.0.0.1:4000"), false);
  });

  it("treats tenants of shared hosting suffixes as different sites", () => {
    for (const suffix of [
      "vercel.app",
      "netlify.app",
      "github.io",
      "pages.dev",
      "workers.dev",
      "cloudfront.net",
      "herokuapp.com",
      "web.app",
      "firebaseapp.com",
      "onrender.com",
      "fly.dev",
      "trycloudflare.com",
      "ngrok-free.app",
      "ngrok.io",
      "loca.lt",
      "gitlab.io",
      "azurestaticapps.net",
      "surge.sh",
      "deno.dev",
      "replit.app",
      "webflow.io",
      "framer.app",
      "myshopify.com",
      "blogspot.com",
      "glitch.me",
      "up.railway.app",
      "s3.amazonaws.com",
      "s3.eu-west-1.amazonaws.com",
      "s3-website-us-east-1.amazonaws.com",
      // Agent and preview tenant hosts.
      "app.github.dev",
      "brs.devtunnels.ms",
      "usw2.devtunnels.ms",
      "a.run.app",
      "lovable.app",
      "csb.app",
      "lhr.life",
    ]) {
      assert.equal(isFirstParty(`https://other.${suffix}/x.js`, `https://mine.${suffix}`), false, suffix);
      assert.equal(isFirstParty(`https://cdn.mine.${suffix}/x.js`, `https://mine.${suffix}`), true, suffix);
    }
  });

  it("keeps a three-label suffix apart from its two-label parent", () => {
    assert.equal(isFirstParty("https://x.up.railway.app/a.js", "https://y.up.railway.app"), false);
    assert.equal(isFirstParty("https://a.s3.amazonaws.com/x", "https://b.s3.amazonaws.com"), false);
    assert.equal(isFirstParty("https://api.example.com/x", "https://www.example.com"), true);
  });

  it("accepts origins listed in extraOrigins", () => {
    assert.equal(isFirstParty("https://api.vendor.io/v1", "https://example.com", ["https://api.vendor.io"]), true);
    assert.equal(isFirstParty("garbage", "https://example.com"), false);
  });
});
