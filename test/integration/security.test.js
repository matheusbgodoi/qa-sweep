/**
 * The security check in a real browser against deterministic fixtures
 * (test/fixtures/routes/security.js). Requires: npx playwright install chromium webkit
 */
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { runLayout } from "../../src/commands/layout.js";
import { runSecurity } from "../../src/commands/security.js";
import { createResilientBrowser } from "../../src/lib/browser.js";
import { mergeConfig } from "../../src/lib/config.js";
import { loadDocument } from "../../src/lib/document.js";
import { insecureFormFindings } from "../../src/security/forms.js";
import { inspectSecurityDom } from "../../src/security/page-inspect.js";
import { securityRequests } from "../fixtures/routes/security.js";
import { startFixtureServer } from "../fixtures/server.js";

const LAPTOP = { name: "laptop", width: 1366, height: 768, dpr: 1, touch: false };
const silent = () => {};
/** The fixture's synthetic values, rebuilt the same way (never written whole in the repository). */
const FAKE_STRIPE_LIVE_KEY = ["sk_", "live_", "0123456789abcdef", "0123456789abcdef"].join("");
const FAKE_AWS_SECRET = ["Zq8vB3nL5m", "K2pR7tX9wY", "4cH6jF1dG0", "sA3eU8iO2u"].join("");

let server;
before(async () => {
  server = await startFixtureServer();
});
after(() => server.close());

const tmp = () => mkdtempSync(join(tmpdir(), "qa-sweep-security-"));
const configFor = (overrides) =>
  mergeConfig({
    baseUrl: server.baseUrl,
    outDir: tmp(),
    screenshots: false,
    networkIdleTimeoutMs: 300,
    settleMs: 50,
    engines: ["chromium"],
    profiles: { chromium: [LAPTOP], webkit: ["iPhone 15"], states: [LAPTOP], a11y: [LAPTOP] },
    ...overrides,
  });
const readJson = (config, name) => JSON.parse(readFileSync(join(config.outDir, `${name}.json`), "utf8"));
const rowOf = (rows, heading) => rows.find((row) => row.heading === heading);
const rulesOf = (row) => (row?.findings ?? []).map((f) => f.rule);
const withSecurity = (security) => ({ security: { expectHeadersLocally: true, ...security } });

describe("security: localhost (D12)", () => {
  it("downgrades missing headers to info on a local host and exits 0", async () => {
    const config = configFor({ routes: ["/clean"] });
    assert.equal(await runSecurity(config, { log: silent }), 0);
    const rows = readJson(config, "security");
    const clean = rowOf(rows, "/clean");
    assert.ok(rulesOf(clean).includes("security/csp"));
    assert.ok(
      clean.findings.every((f) => f.severity === "info"),
      JSON.stringify(clean.findings),
    );
    assert.deepEqual(rulesOf(rowOf(rows, "site: local host")), ["security/local-headers"]);
  });

  it("keeps the v1.0 behaviour with security.expectHeadersLocally", async () => {
    const config = configFor({ routes: ["/clean"], ...withSecurity({}) });
    assert.equal(await runSecurity(config, { log: silent }), 1);
    const clean = rowOf(readJson(config, "security"), "/clean");
    assert.equal(clean.findings.find((f) => f.rule === "security/csp").severity, "warning");
    assert.equal(rowOf(readJson(config, "security"), "site: local host"), undefined);
  });
});

describe("security: CSP", () => {
  it("accepts a meta CSP as partial and still asks for header clickjacking protection (D10)", async () => {
    const config = configFor({ routes: ["/security/csp-meta"], ...withSecurity({}) });
    await runSecurity(config, { log: silent });
    const rules = rulesOf(rowOf(readJson(config, "security"), "/security/csp-meta"));
    assert.ok(rules.includes("security/csp-meta-only"), rules.join());
    assert.ok(!rules.includes("security/csp"), "a meta CSP is not a missing CSP");
    assert.ok(rules.includes("security/frame-options"), "frame-ancestors is ignored in <meta>");
  });

  it("catches a nonce that never changes, and passes a fresh one (G32)", async () => {
    const config = configFor({ routes: ["/security/static-nonce", "/security/fresh-nonce"], ...withSecurity({}) });
    await runSecurity(config, { log: silent });
    const rows = readJson(config, "security");
    const stale = rowOf(rows, "/security/static-nonce").findings.find((f) => f.rule === "security/csp-static-nonce");
    assert.equal(stale?.severity, "error");
    assert.ok(!rulesOf(rowOf(rows, "/security/fresh-nonce")).includes("security/csp-static-nonce"));
  });

  it("reports enforced and Report-Only violations in layout, in Chromium and WebKit (G30)", async () => {
    const config = configFor({ routes: ["/security/csp-violation"], engines: ["chromium", "webkit"] });
    await runLayout(config, { log: silent });
    for (const engine of ["chromium", "webkit"]) {
      const [row] = readJson(config, `layout-${engine}`);
      const blocked = row.findings.find((f) => f.rule === "security/csp-blocked");
      assert.equal(blocked?.target, `img-src ${server.altOrigin}`, `${engine}: ${JSON.stringify(row.findings)}`);
      assert.equal(blocked.severity, "error");
      const reportOnly = row.findings.find((f) => f.rule === "security/csp-report-only");
      assert.equal(reportOnly?.target, `connect-src ${server.baseUrl}`, engine);
      const console = row.findings.filter((f) => /^page\/.*console-error$/.test(f.rule));
      assert.ok(
        console.every(
          (f) => !/violates the following Content Security Policy|of the Content Security Policy/.test(f.message),
        ),
        `${engine}: the violation is reported once, not again as a console error: ${JSON.stringify(console)}`,
      );
    }
  });

  it("reports violations inside frames and a refused frame-ancestors embed", async () => {
    const config = configFor({ routes: ["/security/csp-frames"], engines: ["chromium", "webkit"] });
    await runLayout(config, { log: silent });
    for (const engine of ["chromium", "webkit"]) {
      const [row] = readJson(config, `layout-${engine}`);
      const all = JSON.stringify(row.findings);
      const inner = row.findings.find((f) => f.rule === "security/csp-blocked");
      assert.match(inner?.target ?? "", /^script-src(-elem)? inline$/, `${engine}: ${all}`);
      const refused = row.findings.find(
        (f) => /^page\/.*console-error$/.test(f.rule) && /frame-ancestors/.test(f.message),
      );
      assert.ok(refused, `${engine}: the refused embed is still reported: ${all}`);
    }
  });

  it("ignores violations inside a third-party embed: its policy is not the app's", async () => {
    const config = configFor({ routes: ["/security/third-party-embed"], engines: ["chromium", "webkit"] });
    await runLayout(config, { log: silent });
    for (const engine of ["chromium", "webkit"]) {
      const [row] = readJson(config, `layout-${engine}`);
      const all = JSON.stringify(row.findings);
      assert.ok(!rulesOf(row).some((rule) => rule.startsWith("security/")), `${engine}: ${all}`);
      assert.ok(!rulesOf(row).includes("page/console-error"), `${engine}: ${all}`);
    }
  });

  it("does not listen when security.cspViolations is false", async () => {
    const config = configFor({ routes: ["/security/csp-violation"], security: { cspViolations: false } });
    await runLayout(config, { log: silent });
    const [row] = readJson(config, "layout-chromium");
    assert.ok(!rulesOf(row).some((rule) => rule.startsWith("security/")), rulesOf(row).join());
  });
});

describe("security: shipped code", () => {
  it("finds secrets in bundles and hydration data, redacted in every report (G38)", async () => {
    const config = configFor({ routes: ["/security/bundle-secret"], reporters: ["html", "junit", "sarif"] });
    await runSecurity(config, { log: silent });
    const row = rowOf(readJson(config, "security"), "/security/bundle-secret");
    const secrets = row.findings.filter((f) => f.rule === "security/secret-in-bundle");
    assert.deepEqual(secrets.map((f) => f.message.split(" in ")[0]).sort(), [
      "AWS secret access key",
      "Stripe live secret key",
      "Supabase service_role JWT",
    ]);
    assert.ok(secrets.every((f) => f.severity === "error"));
    for (const file of readdirSync(config.outDir)) {
      const path = join(config.outDir, file);
      if (!statSync(path).isFile()) continue;
      const text = readFileSync(path, "utf8");
      assert.ok(!text.includes(FAKE_STRIPE_LIVE_KEY), `${file} leaks the key`);
      assert.ok(!text.includes(FAKE_STRIPE_LIVE_KEY.slice(8, -4)), `${file} leaks part of the key`);
      assert.ok(!text.includes(FAKE_AWS_SECRET.slice(4, -4)), `${file} leaks the AWS secret`);
      assert.ok(!/eyJ[\w-]{10,}\.eyJ[\w-]{10,}/.test(text), `${file} leaks the JWT`);
    }
  });

  it("flags compromised and unpinned script hosts from DOM attributes only (G40)", async () => {
    // network.block keeps every request to polyfill.io and unpkg.com inside the browser.
    const config = configFor({
      routes: ["/security/polyfill"],
      network: { block: ["polyfill\\.io", "unpkg\\.com"] },
    });
    await runSecurity(config, { log: silent });
    const rules = rulesOf(rowOf(readJson(config, "security"), "/security/polyfill"));
    assert.ok(rules.includes("security/compromised-script-host"), rules.join());
    assert.ok(rules.includes("security/unpinned-cdn-script"), rules.join());
  });

  it("finds public source maps for entry scripts and dynamic chunks (D11)", async () => {
    const config = configFor({ routes: ["/security/maps"] });
    await runSecurity(config, { log: silent });
    const maps = rowOf(readJson(config, "security"), "/security/maps").findings.filter(
      (f) => f.rule === "security/source-map",
    );
    assert.deepEqual(maps.map((f) => f.target).sort(), [
      `${server.baseUrl}/security/app.js`,
      `${server.baseUrl}/security/chunk.js`,
    ]);
    assert.match(maps.find((f) => f.target.endsWith("app.js")).message, /includes sourcesContent/);
  });

  it("reports a debug error page behind a failed API call (G44)", async () => {
    const config = configFor({ routes: ["/security/debug-api"] });
    assert.equal(await runSecurity(config, { log: silent }), 1);
    const disclosure = rowOf(readJson(config, "security"), "/security/debug-api").findings.find(
      (f) => f.rule === "security/error-disclosure",
    );
    assert.equal(disclosure?.severity, "error");
    assert.match(disclosure.message, /GET \/security\/api\/orders → 500 shows a Django DEBUG = True page/);
    assert.doesNotMatch(disclosure.message, /no such table/);
  });
});

describe("security: cookies, forms, headers", () => {
  it("judges only server-set first-party cookies and exempts CSRF cookies (D8, D41)", async () => {
    const config = configFor({ routes: ["/security/cookies"] });
    await runSecurity(config, { log: silent });
    const cookies = rowOf(readJson(config, "security"), "/security/cookies").findings.filter(
      (f) => f.rule === "security/cookie-flags",
    );
    assert.deepEqual(
      cookies.map((f) => f.message),
      ["cookie app_session: no HttpOnly"],
    );
  });

  it("reads form actions from attributes, even when an input named action shadows the property (G48)", async () => {
    const browser = await createResilientBrowser("chromium");
    try {
      const config = configFor({});
      const doc = await loadDocument(browser, `${server.baseUrl}/security/forms`, config, inspectSecurityDom);
      assert.deepEqual(doc.data.formActions, ["http://insecure.example.test/login"]);
      assert.equal(doc.data.passwordFields, 1);
      assert.equal(doc.data.interactive, true);
      assert.deepEqual(insecureFormFindings(doc.data, `${server.baseUrl}/security/forms`), [], "local http is exempt");
      assert.equal(
        insecureFormFindings(doc.data, "https://app.example.com/security/forms")[0].rule,
        "security/insecure-form-action",
      );
    } finally {
      await browser.close();
    }
  });

  it("reports versions in Server / X-Powered-By once per origin (G49)", async () => {
    const config = configFor({ routes: ["/security/version-header", "/clean"] });
    await runSecurity(config, { log: silent });
    const versions = rowOf(readJson(config, "security"), "site: server versions");
    assert.deepEqual(
      versions.findings.map((f) => f.target),
      [`${server.baseUrl} server`, `${server.baseUrl} x-powered-by`],
    );
  });
});

describe("security: opt-in site probes", () => {
  it("finds a readable .git/HEAD and ignores the SPA fallback for .env (G33)", async () => {
    const off = configFor({ baseUrl: `${server.baseUrl}/sec-exposed`, routes: ["/"] });
    await runSecurity(off, { log: silent });
    assert.equal(rowOf(readJson(off, "security"), "site: exposed files"), undefined, "off by default");

    const on = configFor({
      baseUrl: `${server.baseUrl}/sec-exposed`,
      routes: ["/"],
      security: { probes: { exposedFiles: true } },
    });
    assert.equal(await runSecurity(on, { log: silent }), 1);
    const exposed = rowOf(readJson(on, "security"), "site: exposed files");
    assert.deepEqual(
      exposed.findings.map((f) => `${f.rule} ${f.target}`),
      ["security/exposed-file /.git/HEAD"],
    );
  });

  it("reports an Origin reflected with credentials (G35)", async () => {
    const config = configFor({ routes: ["/security/cors-reflect"], security: { probes: { cors: true } } });
    await runSecurity(config, { log: silent });
    const cors = rowOf(readJson(config, "security"), "/security/cors-reflect").findings.find(
      (f) => f.rule === "security/cors-reflection",
    );
    assert.equal(cors?.severity, "warning", "the session cookie is SameSite=Lax");
  });

  it("never sends a probe to another origin, even with every probe on", async () => {
    securityRequests.length = 0;
    const config = configFor({
      routes: ["/security/third-party", "/security/maps", "/security/static-nonce", "/security/cors-reflect"],
      security: {
        firstPartyOrigins: [],
        probes: { exposedFiles: true, cors: true, staticNonce: true, httpsRedirect: true },
      },
    });
    await runSecurity(config, { log: silent });
    const altHost = new URL(server.altOrigin).host;
    const toAlt = securityRequests.filter((r) => r.host === altHost);
    assert.deepEqual(
      toAlt.map((r) => r.path),
      ["/security/vendor.js"],
      "only the browser's own load of the third-party script",
    );
    assert.ok(/Mozilla/.test(toAlt[0].userAgent), "made by the page, not by a probe");
    const third = rowOf(readJson(config, "security"), "/security/third-party");
    assert.ok(
      !rulesOf(third).some((rule) => rule === "security/secret-in-bundle" || rule === "security/source-map"),
      rulesOf(third).join(),
    );
  });
});
