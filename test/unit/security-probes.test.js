/**
 * Network probes of the security check, with an injected fetch: error pages
 * (G44), HTTP→HTTPS (G45), exposed files (G33), CORS reflection (G35), static
 * nonces (G32), source maps (D11), insecure forms (G48) — and the safety
 * rules (GET only, own origin only, no credentials elsewhere).
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mergeConfig } from "../../src/lib/config.js";
import { createAppFetch } from "../../src/lib/http.js";
import { insecureFormFindings } from "../../src/security/forms.js";
import {
  classifyCors,
  classifyHttpRedirect,
  corsFindings,
  errorDisclosureFindings,
  errorSignature,
  exposedFileFindings,
  fetchNotFoundPage,
  httpsRedirectFindings,
  notFoundDisclosureFindings,
  responseNoncePolicies,
  staticNonceFindings,
} from "../../src/security/site-probes.js";
import { inspectSourceMap, sourceMapFindings, sourceMapUrl } from "../../src/security/source-maps.js";

const BASE = "https://app.example.com";
const brief = (findings) => findings.map((f) => `${f.rule} ${f.severity}`);

/** A fake server: `routes[url]` → { status, headers, body }; records every request. */
function fakeServer(routes) {
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url, method: init.method, headers: { ...init.headers } });
    const route = typeof routes === "function" ? routes(url, init) : routes[url];
    if (!route) return new Response("not found", { status: 404 });
    if (route.error) throw route.error;
    return new Response(route.body ?? "", { status: route.status ?? 200, headers: route.headers ?? {} });
  };
  return { requests, fetchImpl };
}

const appFetchFor = (fetchImpl, overrides = {}) =>
  createAppFetch(
    mergeConfig({ baseUrl: BASE, auth: { headers: { Authorization: "Bearer synthetic" } }, ...overrides }),
    {
      fetchImpl,
    },
  );

describe("error disclosure (G44)", () => {
  it("recognises debug consoles as errors and stack traces as warnings", () => {
    const cases = [
      ["<title>Werkzeug Debugger</title>", "Werkzeug interactive debugger", "error"],
      [
        "You're seeing this error because you have <code>DEBUG = True</code> in your Django settings",
        "Django DEBUG = True page",
        "error",
      ],
      ["<h1>Whoops! There was an error.</h1>", "Laravel Whoops/Ignition debug page", "error"],
      ['Traceback (most recent call last):\n  File "/srv/app.py", line 3', "Python traceback", "warning"],
      [
        "TypeError: x is undefined\n    at Object.<anonymous> (/srv/app/server.js:12:5)",
        "Node.js stack trace",
        "warning",
      ],
      ["\tat org.springframework.web.Servlet.doGet(Servlet.java:42)", "Java stack trace", "warning"],
      [
        "<b>Fatal error</b>:  Uncaught Error in <b>/var/www/index.php</b> on line <b>7</b>",
        "PHP fatal error",
        "warning",
      ],
    ];
    for (const [body, name, severity] of cases) assert.deepEqual(errorSignature(body), { name, severity }, name);
    assert.equal(errorSignature("<h1>Not found</h1><p>Try the home page.</p>"), null);
  });

  it("scans only first-party 4xx/5xx document/fetch/xhr bodies, once per signature and path", () => {
    const trace = "Traceback (most recent call last):";
    const entry = (over) => ({
      url: `${BASE}/api/orders/1`,
      method: "GET",
      resourceType: "fetch",
      status: 500,
      firstParty: true,
      body: trace,
      ...over,
    });
    const findings = errorDisclosureFindings(
      [
        entry({}),
        entry({}),
        entry({ status: 200 }),
        entry({ firstParty: false }),
        entry({ resourceType: "script" }),
        entry({ url: `${BASE}/blog/python-errors`, status: 200, resourceType: "document" }),
      ],
      BASE,
    );
    assert.deepEqual(brief(findings), ["security/error-disclosure warning"]);
    assert.match(findings[0].message, /GET \/api\/orders\/1 → 500 shows a Python traceback/);
    assert.doesNotMatch(findings[0].message, /most recent call/, "the trace itself is never copied");
  });

  it("probes one random path and scans its error page", async () => {
    const django = "seeing this error because you have DEBUG = True";
    const server = fakeServer((url) => (url.includes("/qa-sweep-404-") ? { status: 404, body: django } : null));
    const notFound = await fetchNotFoundPage(BASE, appFetchFor(server.fetchImpl));
    assert.match(notFound.path, /^\/qa-sweep-404-[0-9a-f-]{12}$/);
    assert.deepEqual(brief(notFoundDisclosureFindings(notFound)), ["security/error-disclosure error"]);
    assert.deepEqual(notFoundDisclosureFindings({ ...notFound, status: 200 }), [], "a soft 404 is not an error page");
  });
});

describe("HTTP to HTTPS (G45)", () => {
  const HTTP = "http://app.example.com/";

  it("classifies the plain-HTTP answer", () => {
    assert.deepEqual(brief(classifyHttpRedirect(200, null, HTTP)), ["security/http-not-redirected error"]);
    assert.deepEqual(brief(classifyHttpRedirect(301, "http://app.example.com/home", HTTP)), [
      "security/http-not-redirected error",
    ]);
    assert.deepEqual(brief(classifyHttpRedirect(301, "https://www.example.com/", HTTP)), [
      "security/http-not-redirected info",
    ]);
    assert.deepEqual(classifyHttpRedirect(308, "https://app.example.com/", HTTP), []);
    assert.deepEqual(classifyHttpRedirect(403, null, HTTP), []);
  });

  it("asks port 80 once, without credentials, and treats a refused port as a pass", async () => {
    const server = fakeServer({ [HTTP]: { status: 200, body: "<h1>shop</h1>" } });
    const findings = await httpsRedirectFindings(BASE, appFetchFor(server.fetchImpl));
    assert.deepEqual(brief(findings), ["security/http-not-redirected error"]);
    assert.deepEqual(
      server.requests.map((r) => [r.method, r.url]),
      [["GET", HTTP]],
    );
    assert.deepEqual(server.requests[0].headers, {}, "http:// is another origin: no Authorization, no cookies");

    const refused = fakeServer({ [HTTP]: { error: new TypeError("fetch failed") } });
    assert.deepEqual(await httpsRedirectFindings(BASE, appFetchFor(refused.fetchImpl)), []);
  });

  it("skips http base URLs, loopback, private hosts and IPs", async () => {
    const server = fakeServer({});
    for (const base of [
      "http://app.example.com",
      "https://localhost:8443",
      "https://192.168.0.10",
      "https://203.0.113.9",
    ])
      assert.deepEqual(await httpsRedirectFindings(base, appFetchFor(server.fetchImpl, { baseUrl: base })), []);
    assert.equal(server.requests.length, 0);
  });
});

describe("exposed files (G33, opt-in)", () => {
  const spa = "<!doctype html><html><body><div id=root></div></body></html>";

  it("needs the file format, not just a 200: SPA fallbacks and soft 404s never match", async () => {
    const server = fakeServer((url) => {
      if (url.endsWith("/.git/HEAD")) return { status: 206, body: "ref: refs/heads/main\n" };
      if (url.endsWith("/.env.production")) return { body: "# prod\nDATABASE_URL=synthetic\nAPI_KEY=synthetic\n" };
      return { body: spa };
    });
    const appFetch = appFetchFor(server.fetchImpl);
    const notFound = await fetchNotFoundPage(BASE, appFetch);
    const findings = await exposedFileFindings(BASE, appFetch, notFound);
    assert.deepEqual(
      findings.map((f) => f.target),
      ["/.git/HEAD", "/.env.production"],
    );
    assert.ok(findings.every((f) => f.rule === "security/exposed-file" && f.severity === "error"));
    assert.doesNotMatch(JSON.stringify(findings), /DATABASE_URL|refs\/heads/, "content is never stored");
  });

  it("sends GET with Range, never follows redirects, and stays on the app origin", async () => {
    const server = fakeServer((url) =>
      url.endsWith("/.env") ? { status: 302, headers: { location: "https://other.test/.env" } } : null,
    );
    const appFetch = appFetchFor(server.fetchImpl, { baseUrl: `${BASE}/app` });
    await exposedFileFindings(`${BASE}/app`, appFetch, null);
    assert.deepEqual(
      server.requests.map((r) => r.url),
      ["/.git/HEAD", "/.git/config", "/.env", "/.env.local", "/.env.production"].map((p) => `${BASE}/app${p}`),
    );
    for (const request of server.requests) {
      assert.equal(request.method, "GET");
      assert.equal(request.headers.Range, "bytes=0-4095");
    }
  });
});

describe("CORS reflection (G35, opt-in)", () => {
  const PROBE = "https://qa-sweep-probe.invalid";

  it("needs an echoed Origin AND credentials; severity follows SameSite", () => {
    assert.equal(classifyCors(PROBE, null, PROBE, []), null, "public data, no credentials");
    assert.equal(classifyCors("*", "true", PROBE, []), null, "browsers refuse * with credentials");
    assert.equal(classifyCors("https://app.example.com", "true", PROBE, []), null, "a fixed allowlist");
    assert.equal(classifyCors(PROBE, "true", PROBE, [{ sameSite: "Lax" }]).severity, "warning");
    assert.equal(classifyCors(PROBE, "true", PROBE, [{ sameSite: "None" }]).severity, "error");
    assert.equal(classifyCors("null", "true", PROBE, []).rule, "security/cors-reflection");
  });

  it("asks only the document URL, with two probe origins, the second catching suffix matching", async () => {
    const server = fakeServer((_url, init) => {
      const origin = init.headers.Origin;
      const reflected = origin.startsWith("https://app.example.com.");
      return {
        headers: reflected ? { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" } : {},
      };
    });
    const findings = await corsFindings(`${BASE}/account`, appFetchFor(server.fetchImpl), []);
    assert.deepEqual(brief(findings), ["security/cors-reflection warning"]);
    assert.deepEqual(
      server.requests.map((r) => [r.method, r.url, r.headers.Origin]),
      [
        ["GET", `${BASE}/account`, PROBE],
        ["GET", `${BASE}/account`, "https://app.example.com.qa-sweep-probe.invalid"],
      ],
    );
  });
});

describe("static CSP nonce (G32)", () => {
  const page = (nonce) => ({
    headers: { "content-security-policy": `script-src 'nonce-${nonce}' 'strict-dynamic'; object-src 'none'` },
    body: `<script nonce="${nonce}">boot()</script>`,
  });

  it("flags a nonce that does not change between two loads", async () => {
    const server = fakeServer(() => page("c3RhdGljLW5vbmNl"));
    const findings = await staticNonceFindings(`${BASE}/`, appFetchFor(server.fetchImpl));
    assert.deepEqual(brief(findings), ["security/csp-static-nonce error"]);
    assert.equal(server.requests.length, 2);
    assert.equal(server.requests[1].headers.Authorization, "Bearer synthetic", "same auth as the first load");
  });

  it("passes a fresh nonce per response, and is only a warning when a hash-only policy also applies", async () => {
    let n = 0;
    const fresh = fakeServer(() => page(`n${n++}`));
    assert.deepEqual(await staticNonceFindings(`${BASE}/`, appFetchFor(fresh.fetchImpl)), []);
    const hashed = fakeServer(() => ({
      headers: { "content-security-policy": "script-src 'nonce-abc', script-src 'sha256-xyz='" },
      body: "<p>x</p>",
    }));
    assert.deepEqual(brief(await staticNonceFindings(`${BASE}/`, appFetchFor(hashed.fetchImpl))), [
      "security/csp-static-nonce warning",
    ]);
  });

  it("reads nonces from a <meta> CSP in the raw HTML (the DOM hides them)", () => {
    const policies = responseNoncePolicies(
      "",
      `<head><meta http-equiv="Content-Security-Policy" content="script-src 'nonce-m3ta'"></head>`,
    );
    assert.deepEqual([...policies[0].directives.get("script-src")], ["'nonce-m3ta'"]);
  });
});

describe("source maps (D11)", () => {
  const asset = (over) => ({
    url: `${BASE}/assets/chunk-1.js`,
    resourceType: "script",
    status: 200,
    firstParty: true,
    headers: {},
    body: "console.log(1)",
    ...over,
  });

  it("finds the map from the header, the trailing comment, or <asset>.map", () => {
    assert.equal(sourceMapUrl(asset({ headers: { sourcemap: "/maps/c.js.map" } })), `${BASE}/maps/c.js.map`);
    assert.equal(
      sourceMapUrl(asset({ body: "x()\n//# sourceMappingURL=chunk-1.abc.map\n" })),
      `${BASE}/assets/chunk-1.abc.map`,
    );
    assert.equal(
      sourceMapUrl(asset({ url: `${BASE}/a.css?v=2`, body: "a{}/*# sourceMappingURL=a.css.map */" })),
      `${BASE}/a.css.map`,
    );
    assert.equal(sourceMapUrl(asset({ url: `${BASE}/a.js?v=2` })), `${BASE}/a.js.map`);
  });

  it("probes first-party scripts and stylesheets only, within the run budget, and notes sourcesContent", async () => {
    const map = JSON.stringify({
      version: 3,
      sources: ["src/app.ts"],
      sourcesContent: ["export {}"],
      mappings: "AAAA",
    });
    const server = fakeServer({ [`${BASE}/assets/chunk-1.js.map`]: { body: map } });
    const budget = { remaining: 1 };
    const findings = await sourceMapFindings(
      [
        asset({}),
        asset({ url: "https://cdn.vendor.test/lib.js", firstParty: false }),
        asset({ url: `${BASE}/assets/chunk-2.js` }),
        asset({ url: `${BASE}/logo.png`, resourceType: "image" }),
      ],
      {
        appFetch: appFetchFor(server.fetchImpl),
        isFirstPartyUrl: (u) => u.startsWith(BASE),
        probed: new Set(),
        budget,
      },
    );
    assert.deepEqual(brief(findings), ["security/source-map info"]);
    assert.match(findings[0].message, /includes sourcesContent/);
    assert.deepEqual(
      server.requests.map((r) => r.url),
      [`${BASE}/assets/chunk-1.js.map`],
      "budget of 1 probe",
    );
  });

  it("reports an inline data: map without any request, and never probes a third-party map URL", async () => {
    const inline = `data:application/json;base64,${Buffer.from('{"version":3,"mappings":"AA"}').toString("base64")}`;
    const server = fakeServer({});
    const findings = await sourceMapFindings(
      [
        asset({ body: `x()\n//# sourceMappingURL=${inline}` }),
        asset({ url: `${BASE}/b.js`, headers: { "x-sourcemap": "https://maps.vendor.test/b.map" } }),
      ],
      {
        appFetch: appFetchFor(server.fetchImpl),
        isFirstPartyUrl: (u) => u.startsWith(BASE),
        probed: new Set(),
        budget: { remaining: 20 },
      },
    );
    assert.equal(findings.length, 1);
    assert.match(findings[0].message, /inline in/);
    assert.equal(server.requests.length, 0);
    assert.deepEqual(inspectSourceMap("<html>"), { isMap: false, hasSourcesContent: false });
  });
});

describe("insecure forms (G48)", () => {
  it("flags http form actions on https pages and passwords on non-local http pages", () => {
    const page = (formActions, passwordFields = 0) => ({ formActions, passwordFields });
    assert.deepEqual(brief(insecureFormFindings(page(["http://app.example.com/login"]), `${BASE}/`)), [
      "security/insecure-form-action error",
    ]);
    assert.deepEqual(insecureFormFindings(page([`${BASE}/login`]), `${BASE}/`), []);
    assert.deepEqual(brief(insecureFormFindings(page([], 1), "http://app.example.com/login")), [
      "security/insecure-form-action error",
    ]);
    assert.deepEqual(insecureFormFindings(page([], 1), "http://127.0.0.1:4173/login"), [], "local runs are exempt");
  });
});
