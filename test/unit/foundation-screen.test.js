import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mergeConfig } from "../../src/lib/config.js";
import { allowedRedirects, assessScreen } from "../../src/lib/screen.js";

const BASE = "https://app.example.com";
const snapshot = (extra = {}) => ({
  status: 200,
  finalUrl: `${BASE}/dashboard`,
  text: "Welcome back, here is your dashboard",
  readyFound: null,
  hasMedia: false,
  ...extra,
});
const configWith = (screen = {}, extra = {}) => mergeConfig({ baseUrl: BASE, screen, ...extra });
const assess = (snap, { route = "/dashboard", config = configWith(), baseUrl } = {}) =>
  assessScreen(snap, { route, config, ...(baseUrl ? { baseUrl } : {}) });

describe("assessScreen", () => {
  const cases = [
    ["the requested screen", {}, {}, null, ""],
    ["a 500", { status: 500 }, {}, "status", "answered 500"],
    ["a 404", { status: 404 }, {}, "status", "answered 404"],
    ["a redirect to the login", { finalUrl: `${BASE}/login` }, {}, "redirect", "redirected to /login"],
    [
      "a redirect to another origin",
      { finalUrl: "https://sso.example.net/authorize" },
      {},
      "redirect",
      "redirected to https://sso.example.net/authorize",
    ],
    ["a trailing-slash-only difference", { finalUrl: `${BASE}/dashboard/` }, {}, null, ""],
    ["reordered query params", { finalUrl: `${BASE}/dashboard?b=2&a=1` }, { route: "/dashboard?a=1&b=2" }, null, ""],
    ["state the SPA wrote into the query", { finalUrl: `${BASE}/dashboard?page=1&sort=popular` }, {}, null, ""],
    ["an added query param", { finalUrl: `${BASE}/dashboard?tab=a&page=2` }, { route: "/dashboard?tab=a" }, null, ""],
    [
      "a changed query param",
      { finalUrl: `${BASE}/dashboard?tab=b` },
      { route: "/dashboard?tab=a" },
      "redirect",
      "redirected to /dashboard?tab=b",
    ],
    [
      "a dropped query param",
      { finalUrl: `${BASE}/dashboard` },
      { route: "/dashboard?tab=a" },
      "redirect",
      "redirected to /dashboard",
    ],
    [
      "a path change that keeps the query",
      { finalUrl: `${BASE}/login?next=/dashboard` },
      {},
      "redirect",
      "redirected to /login?next=/dashboard",
    ],
    [
      "an app shell that never appeared",
      { readyFound: false },
      { screen: { ready: "#app-shell" } },
      "not-ready",
      'app shell "#app-shell" not visible after 5000 ms',
    ],
    ["an empty page", { text: "   \n " }, {}, "empty", "page is empty"],
    ["an empty page with an image", { text: "", hasMedia: true }, {}, null, ""],
  ];
  for (const [name, snap, { route, screen }, reason, detail] of cases)
    it(`classifies ${name}`, () => {
      const verdict = assess(snapshot(snap), { route, config: configWith(screen) });
      assert.equal(verdict.reason, reason);
      assert.equal(verdict.audited, reason === null);
      assert.equal(verdict.detail, detail);
    });

  it("checks in order: status beats redirect beats blocked text", () => {
    const config = configWith({ blockedText: [{ name: "login-wall", pattern: "sign in" }] });
    const all = snapshot({ status: 404, finalUrl: `${BASE}/login`, text: "Please sign in" });
    assert.equal(assess(all, { config }).reason, "status");
    assert.equal(assess({ ...all, status: 200 }, { config }).reason, "redirect");
    assert.equal(assess({ ...all, status: 200, finalUrl: `${BASE}/dashboard` }, { config }).reason, "blocked-text");
  });

  it("honours expectStatus both ways", () => {
    const config = configWith({ expectStatus: { "/missing": 404, "/dashboard": 200 } });
    const missing = snapshot({ status: 404, finalUrl: `${BASE}/missing` });
    assert.equal(assess(missing, { route: "/missing", config }).audited, true);
    const found = assess({ ...missing, status: 200 }, { route: "/missing", config });
    assert.equal(found.reason, "status");
    assert.equal(found.detail, "answered 200 (expected 404)");
  });

  it("matches blocked text case-insensitively, except on listed routes", () => {
    const config = configWith({
      blockedText: [{ name: "plan-limit", pattern: "upgrade your plan", except: ["/billing"] }],
    });
    const blocked = snapshot({ text: "You reached the limit. UPGRADE YOUR PLAN to continue." });
    const verdict = assess(blocked, { config });
    assert.equal(verdict.reason, "blocked-text");
    assert.equal(verdict.detail, 'blocked screen "plan-limit"');
    assert.equal(assess({ ...blocked, finalUrl: `${BASE}/billing` }, { route: "/billing", config }).audited, true);
  });

  it("uses readyByRoute over the global ready selector", () => {
    const config = configWith({ ready: "#app", readyByRoute: { "/login": "form.login" }, readyTimeoutMs: 1200 });
    const verdict = assess(snapshot({ readyFound: false, finalUrl: `${BASE}/login` }), { route: "/login", config });
    assert.equal(verdict.detail, 'app shell "form.login" not visible after 1200 ms');
  });

  it("lets allowed and configured redirects land elsewhere, but never on another origin", () => {
    const config = configWith({ allowRedirects: ["/old-home"] }, { redirects: [{ path: "/legacy", status: 301 }] });
    assert.deepEqual(allowedRedirects(config), ["/old-home", "/legacy"]);
    assert.equal(assess(snapshot(), { route: "/old-home", config }).audited, true);
    assert.equal(assess(snapshot(), { route: "/legacy", config }).audited, true);
    const offsite = snapshot({ finalUrl: "https://other.example.net/" });
    assert.equal(assess(offsite, { route: "/old-home", config }).reason, "redirect");
  });

  it("disables the empty check with minTextChars 0 and counts visible characters", () => {
    assert.equal(assess(snapshot({ text: "" }), { config: configWith({ minTextChars: 0 }) }).audited, true);
    const config = configWith({ minTextChars: 10 });
    assert.equal(assess(snapshot({ text: "a b c d e" }), { config }).reason, "empty");
  });

  it("does not audit a page still rate-limited after the retry (screen.retry alone, no blockedText)", () => {
    const config = configWith({ retry: { pattern: "too many requests", waitMs: 0 } });
    const limited = snapshot({ text: "Too many requests. Try again in a minute.", retried: true });
    const verdict = assess(limited, { config });
    assert.equal(verdict.reason, "blocked-text");
    assert.match(verdict.detail, /still rate-limited after one retry/);
    assert.equal(assess(snapshot({ retried: true }), { config }).audited, true, "a page that recovered is audited");
  });

  it("maps the final URL through the base path and reports it", () => {
    const config = mergeConfig({ baseUrl: `${BASE}/app` });
    const verdict = assessScreen(snapshot({ finalUrl: `${BASE}/app/dashboard`, retried: true }), {
      route: "/dashboard",
      config,
    });
    assert.equal(verdict.audited, true);
    assert.equal(verdict.finalRoute, "/dashboard");
    assert.equal(verdict.retried, true);
    assert.equal(verdict.status, 200);
    assert.deepEqual(verdict.devMarkers, {});
  });
});
