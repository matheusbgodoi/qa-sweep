/** Cookie flags judge only first-party Set-Cookie headers (D8, D41). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseSetCookie, setCookieHeaders } from "../../src/lib/network-ledger.js";
import { cookieFindings } from "../../src/security/cookies.js";

const fromHeaders = (...lines) => lines.map((line) => ({ url: "https://app.test/", cookie: parseSetCookie(line) }));

describe("security/cookie-flags", () => {
  it("flags a server-set session cookie without HttpOnly or Secure", () => {
    const [f] = cookieFindings(fromHeaders("session=abc; Path=/"), { https: true });
    assert.equal(f.rule, "security/cookie-flags");
    assert.equal(f.target, "session");
    assert.match(f.message, /no Secure, no HttpOnly/);
  });

  it("exempts double-submit CSRF cookies from HttpOnly", () => {
    const lines = [
      "XSRF-TOKEN=1; Secure",
      "csrftoken=1; Secure",
      "_csrf=1; Secure",
      "csrf_token=1; Secure",
      "my-xsrf-auth=1; Secure",
    ];
    assert.deepEqual(cookieFindings(fromHeaders(...lines), { https: true }), []);
  });

  it("does not ask for Secure over http, but SameSite=None without Secure is always rejected", () => {
    assert.deepEqual(cookieFindings(fromHeaders("theme=dark"), { https: false }), []);
    const [f] = cookieFindings(fromHeaders("theme=dark; SameSite=None"), { https: false });
    assert.match(f.message, /SameSite=None without Secure/);
  });

  it("ignores deletion cookies and judges a repeated name once (the last header)", () => {
    const now = Date.parse("2026-12-01T00:00:00Z");
    assert.deepEqual(
      cookieFindings(fromHeaders("sid=; Max-Age=0", "auth=; Expires=Thu, 01 Jan 1970 00:00:00 GMT"), {
        https: true,
        now,
      }),
      [],
    );
    const findings = cookieFindings(fromHeaders("sid=1", "sid=2; Secure; HttpOnly"), { https: true, now });
    assert.deepEqual(findings, []);
  });

  it("judges first-party Set-Cookie headers only: third-party vendor cookies never reach it", () => {
    const ledger = [
      { url: "https://app.test/", firstParty: true, headers: { "set-cookie": "app_session=1; Secure; HttpOnly" } },
      { url: "https://js.stripe.test/v3", firstParty: false, headers: { "set-cookie": "__stripe_sid=1" } },
      { url: "https://widget.intercom.test/", firstParty: false, headers: { "set-cookie": "intercom-session-abc=1" } },
    ];
    // JS-set cookies (document.cookie, e.g. _ga, _hjSession_1) have no Set-Cookie header at all.
    assert.deepEqual(cookieFindings(setCookieHeaders(ledger), { https: true }), []);
  });
});
