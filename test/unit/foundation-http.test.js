import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { authHeadersFor, cookieHeaderFor, createAppFetch } from "../../src/lib/http.js";

const BASE = "https://preview.example.com";
const SECRET = "Bearer s3cr3t-token";

/** A fake fetch that serves a route table and records what each request carried. */
function fakeServer(routes) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method, headers: { ...init.headers }, redirect: init.redirect });
    const answer = routes[url] ?? { status: 404 };
    const headers = new Headers(answer.location ? { location: answer.location } : {});
    return new Response(answer.status >= 300 && answer.status < 400 ? null : (answer.body ?? ""), {
      status: answer.status,
      headers,
    });
  };
  return { fetchImpl, calls };
}

const configWith = (auth = {}, extra = {}) => ({
  baseUrl: BASE,
  auth: { storageState: null, httpCredentials: null, headers: {}, ...auth },
  cookies: [],
  ...extra,
});
const lower = (headers) => Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));

describe("createAppFetch", () => {
  it("sends auth headers to the baseUrl origin", async () => {
    const { fetchImpl, calls } = fakeServer({ [`${BASE}/a`]: { status: 200, body: "ok" } });
    const appFetch = createAppFetch(configWith({ headers: { Authorization: SECRET } }), { fetchImpl });
    const response = await appFetch(`${BASE}/a`);
    assert.equal(response.status, 200);
    assert.equal(response.ok, true);
    assert.equal(await response.text(), "ok");
    assert.equal(lower(calls[0].headers).authorization, SECRET);
    assert.equal(calls[0].redirect, "manual", "redirects are always followed by appFetch itself");
  });

  it("drops auth AND caller headers after a 302 to another origin", async () => {
    const { fetchImpl, calls } = fakeServer({
      [`${BASE}/hop`]: { status: 302, location: "https://evil.example.net/collect" },
      "https://evil.example.net/collect": { status: 200, body: "x" },
    });
    const config = configWith(
      { headers: { "x-secret": "S" }, httpCredentials: { username: "qa", password: "pw" } },
      { cookies: [{ name: "session", value: "abc" }] },
    );
    const response = await createAppFetch(config, { fetchImpl })(`${BASE}/hop`, { headers: { "x-caller": "1" } });
    assert.equal(response.status, 200);
    assert.equal(response.redirected, true);
    assert.equal(response.url, "https://evil.example.net/collect");
    assert.deepEqual(response.chain, [
      { url: `${BASE}/hop`, status: 302, location: "https://evil.example.net/collect" },
    ]);
    const first = lower(calls[0].headers);
    assert.equal(first["x-secret"], "S");
    assert.equal(first["x-caller"], "1");
    assert.match(first.authorization, /^Basic /);
    assert.equal(first.cookie, "session=abc");
    assert.deepEqual(calls[1].headers, {}, "nothing reaches the other origin");
  });

  it("treats another port or scheme of the same host as another origin", () => {
    const config = configWith({ headers: { "x-secret": "S" } });
    assert.deepEqual(authHeadersFor("https://preview.example.com:8443/a", config), {});
    assert.deepEqual(authHeadersFor("http://preview.example.com/a", config), {});
    assert.deepEqual(authHeadersFor("https://cdn.example.com/a", config), {}, "same site is not same origin");
  });

  it("adds Basic auth from httpCredentials unless auth.headers sets Authorization", () => {
    const basic = authHeadersFor(`${BASE}/`, configWith({ httpCredentials: { username: "qa", password: "pw" } }));
    assert.equal(basic.Authorization, `Basic ${Buffer.from("qa:pw").toString("base64")}`);
    const explicit = authHeadersFor(
      `${BASE}/`,
      configWith({ httpCredentials: { username: "qa", password: "pw" }, headers: { authorization: SECRET } }),
    );
    assert.deepEqual(explicit, { authorization: SECRET });
  });

  it("reads storageState cookies once and filters them for the URL", () => {
    const dir = mkdtempSync(join(tmpdir(), "qa-sweep-http-"));
    const state = join(dir, "state.json");
    writeFileSync(
      state,
      JSON.stringify({
        cookies: [
          { name: "sid", value: "1", domain: "preview.example.com", path: "/", secure: true, expires: -1 },
          { name: "admin", value: "2", domain: "preview.example.com", path: "/admin", secure: false, expires: -1 },
          { name: "other", value: "3", domain: "other.example.com", path: "/", secure: false, expires: -1 },
        ],
      }),
    );
    const config = configWith({ storageState: state });
    assert.equal(authHeadersFor(`${BASE}/`, config).Cookie, "sid=1");
    assert.equal(authHeadersFor(`${BASE}/admin/users`, config).Cookie, "sid=1; admin=2");
    writeFileSync(state, JSON.stringify({ cookies: [] }));
    assert.equal(authHeadersFor(`${BASE}/`, config).Cookie, "sid=1", "cached per config");
  });

  it("stops after maxRedirects hops", async () => {
    const { fetchImpl, calls } = fakeServer({
      [`${BASE}/a`]: { status: 302, location: "/b" },
      [`${BASE}/b`]: { status: 302, location: "/a" },
    });
    await assert.rejects(
      createAppFetch(configWith(), { fetchImpl })(`${BASE}/a`, { maxRedirects: 3 }),
      /too many redirects/,
    );
    assert.equal(calls.length, 4);
  });

  it("returns the 3xx itself with redirect: manual", async () => {
    const { fetchImpl, calls } = fakeServer({ [`${BASE}/old`]: { status: 308, location: "/new" } });
    const response = await createAppFetch(configWith(), { fetchImpl })(`${BASE}/old`, { redirect: "manual" });
    assert.equal(response.status, 308);
    assert.equal(response.headers.get("location"), "/new");
    assert.equal(calls.length, 1);
  });

  it("refuses any method but GET and HEAD", async () => {
    const { fetchImpl, calls } = fakeServer({});
    const appFetch = createAppFetch(configWith(), { fetchImpl });
    for (const method of ["POST", "PUT", "DELETE", "PATCH", "OPTIONS"])
      await assert.rejects(appFetch(`${BASE}/`, { method }), /appFetch only sends GET\/HEAD/);
    assert.equal(calls.length, 0);
    await appFetch(`${BASE}/`, { method: "HEAD" });
    assert.equal(calls[0].method, "HEAD");
  });

  it("reads at most maxBodyBytes of the body", async () => {
    const { fetchImpl } = fakeServer({ [`${BASE}/big`]: { status: 200, body: "x".repeat(100_000) } });
    const response = await createAppFetch(configWith(), { fetchImpl })(`${BASE}/big`, { maxBodyBytes: 1000 });
    assert.equal((await response.text()).length, 1000);
  });
});

describe("cookieHeaderFor", () => {
  const cookie = (extra) => ({ name: "c", value: "v", domain: "example.com", path: "/", ...extra });

  it("matches host-only and domain cookies (RFC 6265)", () => {
    assert.equal(cookieHeaderFor("https://example.com/", [cookie()]), "c=v");
    assert.equal(cookieHeaderFor("https://www.example.com/", [cookie()]), "", "host-only");
    assert.equal(cookieHeaderFor("https://www.example.com/", [cookie({ domain: ".example.com" })]), "c=v");
    assert.equal(cookieHeaderFor("https://example.com/", [cookie({ domain: ".example.com" })]), "c=v");
    assert.equal(cookieHeaderFor("https://badexample.com/", [cookie({ domain: ".example.com" })]), "");
  });

  it("matches paths on segment boundaries", () => {
    const admin = cookie({ path: "/admin" });
    assert.equal(cookieHeaderFor("https://example.com/admin", [admin]), "c=v");
    assert.equal(cookieHeaderFor("https://example.com/admin/x", [admin]), "c=v");
    assert.equal(cookieHeaderFor("https://example.com/administrator", [admin]), "");
    assert.equal(cookieHeaderFor("https://example.com/", [admin]), "");
  });

  it("sends Secure cookies over https only and drops expired ones", () => {
    assert.equal(cookieHeaderFor("http://example.com/", [cookie({ secure: true })]), "");
    assert.equal(cookieHeaderFor("https://example.com/", [cookie({ secure: true })]), "c=v");
    const now = Date.UTC(2026, 0, 1);
    assert.equal(cookieHeaderFor("https://example.com/", [cookie({ expires: now / 1000 - 1 })], now), "");
    assert.equal(cookieHeaderFor("https://example.com/", [cookie({ expires: now / 1000 + 60 })], now), "c=v");
    assert.equal(cookieHeaderFor("https://example.com/", [cookie({ expires: -1 })], now), "c=v", "session cookie");
  });

  it("joins several cookies and survives a bad URL", () => {
    assert.equal(cookieHeaderFor("https://example.com/", [cookie(), cookie({ name: "d" })]), "c=v; d=v");
    assert.equal(cookieHeaderFor("nope", [cookie()]), "");
  });
});

describe("config cookies", () => {
  it("are host-only cookies of the baseUrl origin", () => {
    const config = configWith({}, { cookies: [{ name: "consent", value: "yes", path: "/shop" }] });
    assert.equal(authHeadersFor(`${BASE}/shop/a`, config).Cookie, "consent=yes");
    assert.equal(authHeadersFor(`${BASE}/`, config).Cookie, undefined);
  });
});
