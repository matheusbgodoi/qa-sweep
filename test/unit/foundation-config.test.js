import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { buildConfig, main } from "../../src/cli.js";
import {
  CLI_SCOPE,
  ConfigError,
  DEFAULT_CONFIG,
  interpolateEnv,
  loadConfig,
  mergeConfig,
  validateRuleKeys,
} from "../../src/lib/config.js";

const tmp = () => mkdtempSync(join(tmpdir(), "qa-sweep-config-"));
const rejects = (raw, pattern) => assert.throws(() => mergeConfig(raw), pattern ?? ConfigError, JSON.stringify(raw));

describe("v1.1 config defaults", () => {
  it("applies every new top-level default", () => {
    const d = DEFAULT_CONFIG;
    assert.equal(d.minTapTargetAA, 24);
    assert.equal(d.minTapTarget, 44);
    assert.equal(d.screenshotFormat, "png");
    assert.deepEqual(d.cookies, []);
    assert.equal(d.clock, null);
    assert.equal(d.seedRandom, null);
    assert.equal(d.classicScrollbars, true);
    assert.equal(d.profileSet, "default");
    assert.equal(d.consoleOutput, "full");
    assert.equal(d.expectRevision, null);
    assert.deepEqual(d.waivers, []);
    assert.equal(d.auth.login, null);
  });

  it("applies the screen, console, network and layout defaults", () => {
    assert.deepEqual(DEFAULT_CONFIG.screen, {
      ready: null,
      readyByRoute: {},
      readyTimeoutMs: 5000,
      blockedText: [],
      minTextChars: 1,
      expectStatus: {},
      allowRedirects: [],
      maxNotAuditedRatio: 0.5,
      pageDelayMs: 0,
      retry: { pattern: null, waitMs: 65000 },
    });
    assert.deepEqual(DEFAULT_CONFIG.console, { ignore: [], thirdParty: "info" });
    assert.deepEqual(DEFAULT_CONFIG.network, { blockThirdParty: false, allowOrigins: [], block: [] });
    assert.deepEqual(DEFAULT_CONFIG.layout, {
      scrollStops: [0, 0.5, 1],
      expand: false,
      widthSweep: null,
      fixedLayerMaxRatio: 0.35,
    });
  });

  it("applies the per-check additions", () => {
    const d = DEFAULT_CONFIG;
    assert.deepEqual(d.a11y.keyboardViewports, [
      { width: 390, height: 844 },
      { width: 640, height: 800 },
    ]);
    for (const key of [
      "textResize",
      "labels",
      "nonSemanticControls",
      "changeOnFocus",
      "autoplay",
      "focusIndicatorContrast",
    ])
      assert.equal(d.a11y[key], true, key);
    assert.equal(d.perf.budgets.jsKb, null);
    assert.equal(d.perf.budgets.serverResponseMs, 600);
    assert.equal(d.perf.diagnostics, true);
    assert.equal(d.links.originAliases, "auto");
    assert.deepEqual(d.links.stripParams, ["utm_*", "fbclid", "gclid", "mc_eid"]);
    assert.equal(d.links.maxQueryVariants, 3);
    assert.equal(d.links.reportRedirects, true);
    assert.equal(d.seo.canonicalOrigin, null);
    assert.equal(d.seo.hreflang, true);
    assert.equal(d.seo.soft404, true);
    assert.equal(d.security.expectHeadersLocally, false);
    assert.equal(d.security.cspViolations, true);
    assert.equal(d.security.secrets, true);
    assert.equal(d.security.maxScriptBytes, 10485760);
    assert.deepEqual(d.security.firstPartyOrigins, []);
    assert.deepEqual(d.security.probes, { httpsRedirect: true, exposedFiles: false, cors: false, staticNonce: true });
    assert.equal(d.visual.stepped, false);
    assert.equal(d.visual.blankBandRatio, 0.25);
    assert.equal(d.contentDiff.profiles, null);
  });

  it("fills nested defaults inside objects the user opens", () => {
    const config = mergeConfig({
      layout: { expand: {} },
      states: [{ name: "s", route: "/", network: [{ url: "**/api/items" }] }],
      redirects: [{ url: "http://example.com/", status: 301 }],
      auth: { login: { route: "/login", steps: [{ click: { css: "button" } }], success: { notPath: "/login" } } },
    });
    assert.deepEqual(config.layout.expand, { inFlow: true, overlays: false, max: 20 });
    assert.deepEqual(mergeConfig({ layout: { expand: true } }).layout.expand, config.layout.expand, "true = {}");
    assert.equal(config.states[0].keyboard, "auto");
    assert.equal(config.states[0].expectFocus, true);
    assert.equal(config.redirects[0].method, "GET");
    assert.equal(config.redirects[0].preserveQuery, false);
    assert.equal(config.auth.login.timeoutMs, 30000);
    assert.equal(config.auth.login.stateFile, ".auth/qa-sweep-login.json");
  });

  it("accepts every documented new shape", () => {
    assert.doesNotThrow(() =>
      mergeConfig({
        cookies: [{ name: "consent", value: "yes", path: "/" }],
        clock: "2026-01-15T10:00:00+02:00",
        seedRandom: 42,
        expectRevision: { url: "/version.json", json: "build.sha", equals: "abc123" },
        waivers: [{ rule: "seo/h1", route: "/", reason: "legacy page", until: "2027-01-31" }],
        rules: { "seo/h1": { severity: "off", reason: "not our page", until: "2027-01-31" }, "a11y/axe/*": "warning" },
        pseudoLocale: "worst",
        screen: {
          ready: "#app",
          readyByRoute: { "/login": "form" },
          blockedText: [{ name: "plan-limit", pattern: "upgrade your plan", except: ["/billing"] }],
          expectStatus: { "/404": 404 },
          retry: { pattern: "too many requests" },
        },
        console: { ignore: ["ResizeObserver loop"], thirdParty: "off" },
        network: { blockThirdParty: true, allowOrigins: ["https://api.example.com"], block: ["google-analytics"] },
        layout: { widthSweep: { from: 320, to: 1600, step: 20 }, scrollStops: [0, 1] },
        profiles: {
          webkit: [
            "iPhone 15",
            { name: "desktop-safari-1280", width: 1280, height: 800, dpr: 2, touch: false, device: "Desktop Safari" },
          ],
        },
        states: [
          {
            name: "list",
            route: "/",
            network: [
              { url: "**/api/items", method: "GET", transform: "many:500" },
              { url: "**/api/x", status: 500, json: { error: true }, delayMs: 100 },
              { url: "**/api/y", abort: true },
            ],
            keyboard: "visual-viewport",
            primaryAction: { role: "button", name: "Save" },
            steps: [
              { offline: true },
              { expect: { visible: { css: "#list" }, url: "/items*" } },
              { fill: { css: "input" }, value: "@worst:email" },
            ],
          },
        ],
        redirects: [{ url: "http://example.com/", status: 301, method: "HEAD", expectHttps: true }],
        links: { originAliases: ["https://www.example.com"] },
        seo: { canonicalOrigin: "https://example.com" },
        security: { probes: { exposedFiles: true } },
        contentDiff: { profiles: [{ name: "p", width: 390, height: 844, dpr: 3, touch: true }] },
      }),
    );
  });

  it("rejects every new key when mistyped", () => {
    const bad = [
      { minTapTargetAA: 0 },
      { screenshotFormat: "gif" },
      { cookies: [{ name: "", value: "x" }] },
      { cookies: [{ name: "a", value: "x", path: "nope" }] },
      { clock: "yesterday" },
      { seedRandom: 1.5 },
      { classicScrollbars: "yes" },
      { profileSet: "all" },
      { consoleOutput: "quiet" },
      { expectRevision: { url: "/v", equals: "x" } },
      { expectRevision: { url: "/v", json: "a", header: "b", equals: "x" } },
      { waivers: [{ rule: "seo/h1", reason: "no" }] },
      { waivers: [{ rule: "seo/h1", reason: "fine", until: "31/01/2027" }] },
      { waivers: [{ rule: "seo/h1", reason: "fine", engine: "firefox" }] },
      { rules: { "seo/h1": { severity: "off" } } },
      { screen: { readyTimeoutMs: -1 } },
      { screen: { maxNotAuditedRatio: 2 } },
      { screen: { expectStatus: { "/a": 700 } } },
      { screen: { blockedText: [{ name: "x" }] } },
      { screen: { readyByRoute: { nope: "#a" } } },
      { screen: { bogus: 1 } },
      { console: { thirdParty: "error" } },
      { network: { allowOrigins: ["example.com"] } },
      { layout: { scrollStops: [] } },
      { layout: { scrollStops: [1.5] } },
      { layout: { expand: { max: 0 } } },
      { layout: { widthSweep: { from: 100, to: 200, step: 1 } } },
      { layout: { widthSweep: { from: 800, to: 400, step: 10 } } },
      { layout: { fixedLayerMaxRatio: 1.5 } },
      { profiles: { webkit: [{ name: "x", width: 1 }] } },
      { states: [{ name: "s", route: "/", network: [{ url: "" }] }] },
      { states: [{ name: "s", route: "/", network: [{ url: "x", method: "OPTIONS" }] }] },
      { states: [{ name: "s", route: "/", network: [{ url: "x", transform: "many:0" }] }] },
      { states: [{ name: "s", route: "/", network: [{ url: "x", transform: "many:5001" }] }] },
      { states: [{ name: "s", route: "/", keyboard: "virtual" }] },
      { states: [{ name: "s", route: "/", steps: [{ expect: {} }] }] },
      { states: [{ name: "s", route: "/", steps: [{ offline: "yes" }] }] },
      { redirects: [{ status: 301 }] },
      { redirects: [{ path: "/a", url: "http://example.com/", status: 301 }] },
      { redirects: [{ path: "/a", status: 301, method: "POST" }] },
      { a11y: { keyboardViewports: [{ width: 100, height: 800 }] } },
      { a11y: { textResize: "yes" } },
      { perf: { budgets: { jsKb: -1 } } },
      { perf: { diagnostics: 1 } },
      { links: { originAliases: "all" } },
      { links: { maxQueryVariants: 0 } },
      { seo: { canonicalOrigin: "example.com" } },
      { security: { probes: { portScan: true } } },
      { security: { maxScriptBytes: -1 } },
      { visual: { blankBandRatio: 2 } },
      { contentDiff: { profiles: [] } },
      { auth: { login: { route: "/login", steps: [], success: {} } } },
      { auth: { login: { route: "/login", steps: [{ press: "Enter" }], success: {} } } },
      { pseudoLocale: "chaos" },
    ];
    for (const raw of bad) rejects(raw);
  });
});

describe("config.js guards (D56, D57, D64, D65)", () => {
  it("refuses credentials in baseUrl without echoing them", () => {
    const error = captureError(() =>
      mergeConfig({ baseUrl: "https://user:${PASS}@example.com" }, { env: { PASS: "s3cr3t" } }),
    );
    assert.match(error.message, /baseUrl must not contain credentials; use auth\.httpCredentials/);
    assert.doesNotMatch(error.message, /s3cr3t/);
  });

  it("escapes a literal ${ with $${", () => {
    assert.equal(interpolateEnv("price $${AMOUNT} and ${A}", { A: "x" }), "price ${AMOUNT} and x");
  });

  it("names the key holding a function in a JS config", () => {
    const error = captureError(() => mergeConfig({ screen: { ready: () => "#app" } }));
    assert.ok(error instanceof ConfigError);
    assert.match(error.message, /screen\.ready: must be plain data/);
  });

  it("shows keys with a slash in brackets, unescaped", () => {
    const error = captureError(() => mergeConfig({ rules: { "a11y/axe/*": "fatal" } }));
    assert.match(error.message, /rules\["a11y\/axe\/\*"\]/);
    assert.doesNotMatch(error.message, /~1/);
  });

  it("rejects unknown rule ids with a suggestion, in rules and waivers", () => {
    assert.throws(() => mergeConfig({ rules: { "layout/tap-targets": "off" } }), /did you mean "layout\/tap-target"/);
    assert.throws(
      () => mergeConfig({ waivers: [{ rule: "seo/titel", reason: "legacy" }] }),
      /waivers\.0\.rule: unknown rule "seo\/titel" \(did you mean "seo\/title"\?\)/,
    );
    assert.throws(() => mergeConfig({ rules: { "nope/*": "off" } }), /unknown rule "nope\/\*"/);
  });

  it("accepts catalog ids, axe ids, existing wildcards and warns on deprecated ids", () => {
    const config = mergeConfig({
      rules: { "seo/h1": "off", "a11y/axe/region": "info", "a11y/axe/*": "warning", "layout/*": "info" },
      waivers: [{ rule: "layout/redirected", reason: "old id" }],
    });
    assert.deepEqual(validateRuleKeys(config), [
      'waivers.0.rule: "layout/redirected" is deprecated; use "run/not-audited"',
    ]);
    const deprecated = mergeConfig({ rules: { "layout/redirected": "off" } });
    assert.match(validateRuleKeys(deprecated)[0], /deprecated/);
  });

  it("warns that run/* overrides cannot lower a run rule", () => {
    const warnings = validateRuleKeys(mergeConfig({ rules: { "run/not-audited": "off", "run/*": "info" } }));
    assert.equal(warnings.length, 2);
    assert.match(warnings[0], /never lowered/);
    assert.deepEqual(validateRuleKeys(mergeConfig({ rules: { "run/dev-build": "error" } })), []);
  });

  it("compiles every configured regular expression up front", () => {
    for (const raw of [
      { links: { ignore: ["("] } },
      { console: { ignore: ["[a-"] } },
      { network: { block: ["*.js"] } },
      { screen: { blockedText: [{ name: "x", pattern: "(" }] } },
      { screen: { retry: { pattern: "(" } } },
    ])
      assert.throws(() => mergeConfig(raw), /is not a valid regular expression/, JSON.stringify(raw));
  });

  it("returns warnings from loadConfig", async () => {
    const dir = tmp();
    writeFileSync(join(dir, "qa-sweep.config.json"), JSON.stringify({ rules: { "layout/redirected": "off" } }));
    const { warnings } = await loadConfig({ cwd: dir });
    assert.equal(warnings.length, 1);
  });
});

describe("buildConfig (D56, D60, new flags)", () => {
  it("resolves config paths against the config file's folder and flag paths against cwd", async () => {
    const cwd = tmp();
    mkdirSync(join(cwd, "conf"));
    writeFileSync(
      join(cwd, "conf/qa.json"),
      JSON.stringify({
        outDir: "out",
        auth: {
          storageState: ".auth/s.json",
          login: { route: "/l", steps: [{ press: "Enter" }], success: { notPath: "/l" } },
        },
        visual: { baselineDir: "base" },
        states: [{ name: "s", route: "/", network: [{ url: "**/x", jsonFile: "mocks/x.json" }] }],
      }),
    );
    const fromConfig = await buildConfig({ config: "conf/qa.json" }, undefined, cwd, {});
    assert.equal(fromConfig.outDir, join(cwd, "conf/out"));
    assert.equal(fromConfig.auth.storageState, join(cwd, "conf/.auth/s.json"));
    assert.equal(fromConfig.auth.login.stateFile, join(cwd, "conf/.auth/qa-sweep-login.json"));
    assert.equal(fromConfig.visual.baselineDir, join(cwd, "conf/base"));
    assert.equal(fromConfig.states[0].network[0].jsonFile, join(cwd, "conf/mocks/x.json"));

    const fromFlags = await buildConfig(
      { config: "conf/qa.json", out: "o2", "storage-state": "s2.json" },
      undefined,
      cwd,
      {},
    );
    assert.equal(fromFlags.outDir, join(cwd, "o2"));
    assert.equal(fromFlags.auth.storageState, join(cwd, "s2.json"));
  });

  it("maps the new flags onto validated config", async () => {
    const config = await buildConfig(
      {
        summary: true,
        expand: true,
        widths: "320-1600:20",
        "scroll-stops": "0,0.25,1",
        "extended-profiles": true,
        clock: "2026-01-15T10:00:00Z",
        "block-third-party": true,
        "page-delay": "250",
        "screenshot-format": "jpeg",
        routes: "/,/b",
        checks: "layout",
      },
      undefined,
      tmp(),
      {},
    );
    assert.equal(config.consoleOutput, "summary");
    assert.deepEqual(config.layout.expand, { inFlow: true, overlays: false, max: 20 });
    assert.deepEqual(config.layout.widthSweep, { from: 320, to: 1600, step: 20 });
    assert.deepEqual(config.layout.scrollStops, [0, 0.25, 1]);
    assert.equal(config.profileSet, "extended");
    assert.equal(config.clock, "2026-01-15T10:00:00Z");
    assert.equal(config.network.blockThirdParty, true);
    assert.equal(config.screen.pageDelayMs, 250);
    assert.equal(config.screenshotFormat, "jpeg");
    assert.deepEqual(config[CLI_SCOPE], {
      routesFromCli: true,
      configuredRoutes: ["/"],
      checksFromCli: true,
      warnings: [],
    });
    assert.equal(JSON.stringify(config).includes("routesFromCli"), false, "the CLI scope never reaches JSON");
  });

  it("rejects bad flag values as config errors", async () => {
    const cwd = tmp();
    await assert.rejects(buildConfig({ widths: "320to1600" }, undefined, cwd, {}), ConfigError);
    await assert.rejects(buildConfig({ "screenshot-format": "gif" }, undefined, cwd, {}), ConfigError);
    await assert.rejects(buildConfig({ clock: "noon" }, undefined, cwd, {}), ConfigError);
    writeFileSync(join(cwd, "routes.json"), "[nope");
    await assert.rejects(buildConfig({ routes: "routes.json" }, undefined, cwd, {}), /not valid JSON/);
    await assert.rejects(buildConfig({ baseline: "missing.json" }, undefined, cwd, {}), /Baseline not found/);
  });

  it("exits 2 with a message for a broken --routes file and prints deprecation warnings", async () => {
    const cwd = tmp();
    writeFileSync(join(cwd, "routes.json"), "[nope");
    const lines = [];
    assert.equal(await main(["layout", "--routes", "routes.json"], { log: (l) => lines.push(l), cwd, env: {} }), 2);
    assert.match(lines.join("\n"), /not valid JSON/);

    writeFileSync(join(cwd, "qa-sweep.config.json"), JSON.stringify({ rules: { "layout/redirected": "off" } }));
    const out = [];
    assert.equal(await main(["states"], { log: (l) => out.push(l), cwd, env: {} }), 0, "no states: nothing to run");
    assert.ok(
      out.some((l) => /! config: rules: "layout\/redirected" is deprecated/.test(l)),
      out.join("\n"),
    );
  });
});

function captureError(fn) {
  try {
    fn();
  } catch (error) {
    return error;
  }
  assert.fail("expected an error");
}
