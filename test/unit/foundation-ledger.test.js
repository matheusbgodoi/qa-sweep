import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { detectDevBuild, parseSetCookie, setCookieHeaders } from "../../src/lib/network-ledger.js";

describe("parseSetCookie", () => {
  it("reads name, value and every attribute, case-insensitively", () => {
    assert.deepEqual(
      parseSetCookie(
        "sid=a=b; Path=/; Domain=.Example.com; Max-Age=3600; Expires=Wed, 21 Oct 2026 07:28:00 GMT; Secure; HttpOnly; SameSite=lax",
      ),
      {
        name: "sid",
        value: "a=b",
        secure: true,
        httpOnly: true,
        sameSite: "Lax",
        domain: ".example.com",
        path: "/",
        maxAge: 3600,
        expires: "Wed, 21 Oct 2026 07:28:00 GMT",
      },
    );
  });

  it("defaults missing attributes", () => {
    assert.deepEqual(parseSetCookie("theme=dark"), {
      name: "theme",
      value: "dark",
      secure: false,
      httpOnly: false,
      sameSite: null,
      domain: null,
      path: null,
      maxAge: null,
      expires: null,
    });
    assert.equal(parseSetCookie("flag").value, "");
  });
});

describe("setCookieHeaders", () => {
  it("returns first-party Set-Cookie lines only, one per line", () => {
    const entries = [
      { url: "https://example.com/", firstParty: true, headers: { "set-cookie": "a=1; Secure\nb=2; HttpOnly" } },
      { url: "https://tracker.example.net/p", firstParty: false, headers: { "set-cookie": "t=1" } },
      { url: "https://example.com/x", firstParty: true, headers: {} },
    ];
    assert.deepEqual(
      setCookieHeaders(entries).map(({ url, cookie }) => [url, cookie.name, cookie.secure, cookie.httpOnly]),
      [
        ["https://example.com/", "a", true, false],
        ["https://example.com/", "b", false, true],
      ],
    );
  });
});

describe("detectDevBuild", () => {
  it("recognizes HMR clients and development React builds", () => {
    for (const url of [
      "http://localhost:5173/@vite/client",
      "http://localhost:3001/_next/webpack-hmr?page=/",
      "http://localhost:8080/sockjs-node/info",
      "http://localhost:4200/ng-cli-ws",
      "http://localhost:3001/static/js/react-dom.development.js",
      "http://localhost:3001/react-dom-client.development.js",
    ])
      assert.equal(detectDevBuild([{ url }]).devBuild, true, url);
  });

  it("reads Next.js DOM markers", () => {
    assert.equal(detectDevBuild([], { nextBuildId: "development" }).devBuild, true);
    assert.equal(detectDevBuild([], { nextPortal: true }).evidence, "<nextjs-portal> dev overlay");
  });

  it("reports a production build as such, with no evidence", () => {
    assert.deepEqual(detectDevBuild([{ url: "https://example.com/assets/index-3f2a.js" }], { nextBuildId: "abc" }), {
      devBuild: false,
      evidence: null,
    });
  });
});
