/**
 * Foundation behaviour in real browsers: the wrong-screen guard in every
 * check, origin-scoped auth, preflight, DOM helpers, base paths, classic
 * scrollbars and third-party console tagging.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { main } from "../../src/cli.js";
import { runA11y } from "../../src/commands/a11y.js";
import { runContentDiff } from "../../src/commands/content-diff.js";
import { runLayout } from "../../src/commands/layout.js";
import { runLinks } from "../../src/commands/links.js";
import { runPerf } from "../../src/commands/perf.js";
import { runRedirects } from "../../src/commands/redirects.js";
import { runSecurity } from "../../src/commands/security.js";
import { runSeo } from "../../src/commands/seo.js";
import { runStates } from "../../src/commands/states.js";
import { runVisual } from "../../src/commands/visual.js";
import { createQaContext, createResilientBrowser } from "../../src/lib/browser.js";
import { mergeConfig } from "../../src/lib/config.js";
import { createAppFetch } from "../../src/lib/http.js";
import { FIXTURE_BASIC_AUTH, startFixtureServer } from "../fixtures/server.js";

const LAPTOP = { name: "laptop", width: 1366, height: 768, dpr: 1, touch: false };
const silent = () => {};

let server;
before(async () => {
  server = await startFixtureServer();
});
after(() => server.close());

const tmp = () => mkdtempSync(join(tmpdir(), "qa-sweep-foundation-"));
const configFor = (overrides) =>
  mergeConfig({
    baseUrl: server.baseUrl,
    outDir: tmp(),
    screenshots: false,
    networkIdleTimeoutMs: 300,
    settleMs: 50,
    engines: ["chromium"],
    failOn: "error",
    profiles: { chromium: [LAPTOP], states: [LAPTOP], a11y: [LAPTOP], perf: [LAPTOP], visual: [LAPTOP] },
    a11y: { reducedMotion: false, darkMode: false },
    links: { sitemap: false, crawl: false },
    ...overrides,
  });
const readJson = (config, name) => JSON.parse(readFileSync(join(config.outDir, `${name}.json`), "utf8"));
const rulesOf = (row) => row.findings.map((f) => f.rule);
const onlyNotAudited = (row, detail) => {
  assert.deepEqual(rulesOf(row), ["run/not-audited"], JSON.stringify(row.findings));
  assert.equal(row.status, "not-audited");
  if (detail) assert.match(row.findings[0].message, detail);
};

describe("wrong-screen guard: /private → 302 /login in every check", () => {
  const LOGIN = /NOT audited: redirected to \/login/;
  const checks = [
    ["layout", runLayout, "layout-chromium"],
    ["a11y", runA11y, "a11y-chromium"],
    ["perf", (c, io) => runPerf({ ...c, perf: { ...c.perf, runs: 1 } }, io), "perf"],
    ["visual", runVisual, "visual-chromium"],
    ["seo", runSeo, "seo"],
    ["security", runSecurity, "security"],
    ["links", runLinks, "links"],
  ];
  for (const [name, runner, file] of checks)
    it(`${name} reports run/not-audited and exits 1 with failOn error`, async () => {
      const config = configFor({ routes: ["/private"], visual: { baselineDir: tmp() } });
      assert.equal(await runner(config, { log: silent }), 1);
      const row = readJson(config, file).find((r) => r.route === "/private");
      onlyNotAudited(row, LOGIN);
    });

  it("states reports run/not-audited before running the steps", async () => {
    const config = configFor({
      states: [{ name: "menu", route: "/private", steps: [{ click: { text: "Open" } }] }],
    });
    assert.equal(await runStates(config, { log: silent }), 1);
    onlyNotAudited(readJson(config, "states-chromium")[0], LOGIN);
  });

  it("content-diff reports run/not-audited for the side that redirected", async () => {
    const config = configFor({ routes: ["/private"] });
    const code = await runContentDiff(config, {
      baselineUrl: server.baseUrl,
      candidateUrl: server.baseUrl,
      log: silent,
    });
    assert.equal(code, 1);
    onlyNotAudited(readJson(config, "content-diff")[0], /NOT audited: baseline redirected to \/login/);
  });

  it("visual never writes a baseline for a screen that is not the route", async () => {
    const baselineDir = tmp();
    const config = configFor({ routes: ["/private"], visual: { baselineDir } });
    await runVisual(config, { log: silent });
    const { readdirSync } = await import("node:fs");
    assert.deepEqual(readdirSync(baselineDir), []);
  });

  it("exits 2 when more than half of the screens were not audited", async () => {
    const config = configFor({ routes: ["/private", "/server-error", "/clean"], failOn: "never" });
    const lines = [];
    assert.equal(await runLayout(config, { log: (l) => lines.push(l) }), 2);
    assert.ok(lines.some((l) => /Most screens were NOT audited \(2 of 3\)/.test(l)));
  });
});

describe("wrong-screen guard: statuses, blocking screens, empty pages", () => {
  it("does not audit a 500 page in layout and a11y", async () => {
    const config = configFor({ routes: ["/server-error"] });
    await runLayout(config, { log: silent });
    onlyNotAudited(readJson(config, "layout-chromium")[0], /answered 500/);
    await runA11y(config, { log: silent });
    onlyNotAudited(readJson(config, "a11y-chromium")[0], /answered 500/);
  });

  it("treats blocked text as not audited, except on listed routes", async () => {
    const screen = {
      blockedText: [{ name: "plan-limit", pattern: "upgrade your plan", except: ["/foundation/blocked?billing=1"] }],
    };
    const config = configFor({ routes: ["/foundation/blocked", "/foundation/blocked?billing=1"], screen });
    await runLayout(config, { log: silent });
    const [blocked, billing] = readJson(config, "layout-chromium");
    onlyNotAudited(blocked, /blocked screen "plan-limit"/);
    assert.equal(billing.status, "audited");
  });

  it("treats an empty page and a missing app shell as not audited", async () => {
    const config = configFor({
      routes: ["/foundation/empty", "/clean"],
      screen: { readyByRoute: { "/clean": "#app-shell" }, readyTimeoutMs: 300, maxNotAuditedRatio: 1 },
    });
    await runLayout(config, { log: silent });
    const [empty, clean] = readJson(config, "layout-chromium");
    onlyNotAudited(empty, /page is empty/);
    onlyNotAudited(clean, /app shell "#app-shell" not visible after 300 ms/);
  });

  it("does not audit an empty light-DOM custom element (it has no closed shadow root)", async () => {
    const config = configFor({
      routes: ["/foundation/light-shell-empty"],
      engines: ["chromium", "webkit"],
      profiles: { chromium: [LAPTOP], webkit: [LAPTOP] },
    });
    await runLayout(config, { log: silent });
    for (const name of ["layout-chromium", "layout-webkit"]) onlyNotAudited(readJson(config, name)[0], /page is empty/);
  });

  it("does not audit a page still rate-limited after the screen.retry reload; audits one that recovered", async () => {
    await fetch(`${server.baseUrl}/foundation/hits?reset`);
    const config = configFor({
      // /clean first: the preflight loads the first route once more.
      routes: ["/clean", "/foundation/rate-limited", "/foundation/rate-once?key=a"],
      screen: { retry: { pattern: "too many requests", waitMs: 50 } },
    });
    await runLayout(config, { log: silent });
    const [, limited, recovered] = readJson(config, "layout-chromium");
    onlyNotAudited(limited, /still rate-limited after one retry/);
    assert.ok(!rulesOf(recovered).includes("run/not-audited"), JSON.stringify(recovered.findings));
    const { hits } = await (await fetch(`${server.baseUrl}/foundation/hits`)).json();
    assert.equal(hits["GET /foundation/rate-limited"], 2, "one load plus one reload");
  });

  it("audits web-component shells and a page that writes its state into the query", async () => {
    const routes = ["/foundation/shadow-app", "/foundation/shadow-closed", "/foundation/query-sync"];
    const config = configFor({
      routes,
      engines: ["chromium", "webkit"],
      profiles: { chromium: [LAPTOP], webkit: [LAPTOP] },
    });
    await runLayout(config, { log: silent });
    for (const name of ["layout-chromium", "layout-webkit"])
      for (const row of readJson(config, name))
        assert.ok(!rulesOf(row).includes("run/not-audited"), `${name} ${row.heading}: ${JSON.stringify(row.findings)}`);
  });
});

describe("origin-scoped auth", () => {
  const protectedConfig = (overrides = {}) =>
    configFor({
      baseUrl: `${server.baseUrl}/protected`,
      routes: ["/"],
      auth: { httpCredentials: FIXTURE_BASIC_AUTH },
      redirects: [{ path: "/", status: 200 }],
      // /protected/* serves one page for every path (a soft 404 by design of the fixture).
      seo: { soft404: false },
      ...overrides,
    });

  it("links, seo and redirects authenticate on a Basic-auth preview", async () => {
    const config = protectedConfig();
    await runLinks(config, { log: silent });
    const links = readJson(config, "links");
    assert.ok(links.length > 0);
    for (const row of links) assert.deepEqual(rulesOf(row), [], JSON.stringify(row.findings));

    await runSeo(config, { log: silent });
    const seo = readJson(config, "seo");
    assert.equal(seo[0].status, "audited");
    const site = seo.find((row) => row.heading.startsWith("site:"));
    assert.deepEqual(rulesOf(site), [], "robots.txt and sitemap.xml are read with the credentials");

    assert.equal(await runRedirects(config, { log: silent }), 0);
  });

  it("the same preview without credentials is not audited and fails the probes", async () => {
    const config = protectedConfig({ auth: {} });
    await runSeo(config, { log: silent });
    const seo = readJson(config, "seo");
    onlyNotAudited(seo[0], /answered 401/);
    assert.ok(rulesOf(seo.at(-1)).includes("seo/robots-txt"));
    assert.equal(await runRedirects(config, { log: silent }), 1);
  });

  it("Node probes never carry auth across a cross-origin redirect", async () => {
    const config = configFor({ auth: { headers: { "x-secret": "S" } } });
    const appFetch = createAppFetch(config);
    const direct = JSON.parse(await (await appFetch(`${server.baseUrl}/echo-headers`)).text());
    assert.equal(direct["x-secret"], "S", "same origin gets the header");
    const hop = `${server.baseUrl}/hop?to=${encodeURIComponent(`${server.altOrigin}/echo-headers`)}`;
    const echoed = JSON.parse(await (await appFetch(hop)).text());
    assert.equal(echoed.host, new URL(server.altOrigin).host, "the hop reached the alt origin");
    assert.equal(echoed["x-secret"], undefined);
    assert.equal(echoed.authorization, undefined);
  });

  it("browser subresources never carry auth across a cross-origin redirect", async () => {
    const config = configFor({ auth: { headers: { "x-secret": "S" } } });
    const browser = await createResilientBrowser("chromium");
    try {
      const context = await createQaContext(await browser.get(), {}, config);
      const page = await context.newPage();
      await page.goto(`${server.baseUrl}/foundation/hop-subresource`);
      await page.waitForFunction(() => document.body.dataset.echo, null, { timeout: 5000 });
      const echoed = JSON.parse(await page.evaluate(() => document.body.dataset.echo));
      assert.equal(echoed.host, new URL(server.altOrigin).host);
      assert.equal(echoed["x-secret"], undefined);
    } finally {
      await browser.close();
    }
  });
});

describe("redirects through qa-sweep's request handler", () => {
  // WebKit refuses a fulfilled 3xx: every handled redirect used to hang page.goto until the timeout.
  const echoAfter = async (engine, config, path) => {
    const browser = await createResilientBrowser(engine);
    try {
      const context = await createQaContext(await browser.get(), {}, config);
      const page = await context.newPage();
      await page.goto(`${server.baseUrl}${path}`, { timeout: 8000 });
      return { url: page.url(), echoed: JSON.parse(await page.textContent("body")) };
    } finally {
      await browser.close();
    }
  };
  const sameOriginHop = `/hop?to=${encodeURIComponent("/echo-headers")}`;
  const crossOriginHop = () => `/hop?to=${encodeURIComponent(`${server.altOrigin}/echo-headers`)}`;
  const chainLeavingOrigin = () => `/hop?to=${encodeURIComponent(crossOriginHop())}`;

  // Synthetic credentials: a session cookie and an Authorization header, both scoped to the app's origin.
  const withCredentials = () =>
    configFor({
      cookies: [{ name: "sid", value: "synthetic" }],
      auth: { headers: { "x-secret": "S", Authorization: "Bearer configured" } },
    });

  for (const engine of ["chromium", "webkit"]) {
    it(`${engine}: follows a same-origin redirect on a local host (strip on) and with auth.headers`, async () => {
      const strip = await echoAfter(engine, configFor({}), sameOriginHop);
      assert.equal(strip.url, `${server.baseUrl}/echo-headers`);
      const withHeaders = await echoAfter(engine, withCredentials(), sameOriginHop);
      assert.equal(withHeaders.url, `${server.baseUrl}/echo-headers`);
      assert.equal(withHeaders.echoed["x-secret"], "S", "a chain that stays on the origin keeps the header");
      assert.equal(withHeaders.echoed.authorization, "Bearer configured");
      assert.equal(withHeaders.echoed.cookie, "sid=synthetic", "the app's own cookie still reaches the app");
    });

    it(`${engine}: follows a cross-origin redirect without carrying auth.headers or the app's cookies`, async () => {
      for (const path of [crossOriginHop(), chainLeavingOrigin()]) {
        const { url, echoed } = await echoAfter(engine, withCredentials(), path);
        assert.equal(url, `${server.altOrigin}/echo-headers`);
        assert.equal(echoed["x-secret"], undefined, path);
        assert.equal(echoed.authorization, undefined, path);
        assert.equal(echoed.cookie, undefined, path);
      }
    });
  }

  const hitsAfter = async (engine, config, action) => {
    await fetch(`${server.baseUrl}/foundation/hits?reset`);
    const browser = await createResilientBrowser(engine);
    try {
      const context = await createQaContext(await browser.get(), {}, config);
      const page = await context.newPage();
      await action(page);
      return { url: page.url(), ...(await (await fetch(`${server.baseUrl}/foundation/hits`)).json()) };
    } finally {
      await browser.close();
    }
  };
  const withSecret = () => configFor({ auth: { headers: { "x-secret": "S" } } });

  for (const config of [() => configFor({}), withSecret])
    it(`chromium: a redirecting document reaches the server once (one-time links work)${config === withSecret ? " with auth.headers" : ""}`, async () => {
      const { url, hits } = await hitsAfter("chromium", config(), (page) =>
        page.goto(`${server.baseUrl}/foundation/count/once?token=abc`, { timeout: 8000 }),
      );
      assert.equal(url, `${server.baseUrl}/foundation/count/ok`);
      assert.deepEqual(hits, { "GET /once?token=abc": 1, "GET /ok": 1 });
    });

  for (const engine of ["chromium", "webkit"])
    for (const config of [() => configFor({}), withSecret])
      it(`${engine}: a form post answered 303 lands on the Location${config === withSecret ? " with auth.headers" : ""}`, async () => {
        const { url, hits } = await hitsAfter(engine, config(), async (page) => {
          await page.goto(`${server.baseUrl}/foundation/count/form`, { timeout: 8000 });
          await Promise.all([page.waitForURL(/\/done$/, { timeout: 8000 }), page.click("button")]);
        });
        assert.equal(url, `${server.baseUrl}/foundation/count/done`);
        assert.deepEqual(hits, { "GET /form": 1, "POST /submit": 1, "GET /done": 1 });
      });

  for (const engine of ["chromium", "webkit"])
    for (const config of [() => configFor({}), withSecret])
      it(`${engine}: a fetch POST answered 303 or 307 lands on the Location once${config === withSecret ? " with auth.headers" : ""}`, async () => {
        let answers;
        const { hits } = await hitsAfter(engine, config(), async (page) => {
          await page.goto(`${server.baseUrl}/foundation/count/api-page`, { timeout: 8000 });
          await page.waitForFunction(() => document.body.dataset.answers, null, { timeout: 8000 });
          answers = JSON.parse(await page.evaluate(() => document.body.dataset.answers));
        });
        const secret = config === withSecret ? "S" : null;
        assert.deepEqual(answers, [
          { method: "GET", body: "", secret },
          { method: "POST", body: "payload", secret },
        ]);
        assert.deepEqual(hits, {
          "GET /api-page": 1,
          "POST /api/see-other": 1,
          "GET /api/done": 1,
          "POST /api/temporary": 1,
          "POST /api/moved": 1,
        });
      });

  for (const engine of ["chromium", "webkit"])
    it(`${engine}: a same-origin image redirected to another origin never carries auth.headers or cookies there`, async () => {
      const { altSeen } = await hitsAfter(engine, withCredentials(), async (page) => {
        await page.goto(`${server.baseUrl}/foundation/avatar`, { timeout: 8000 });
        await page.waitForLoadState("networkidle");
      });
      assert.equal(altSeen.length, 1, JSON.stringify(altSeen));
      assert.deepEqual([altSeen[0].secret, altSeen[0].authorization, altSeen[0].cookie], [null, null, null]);
    });

  for (const engine of ["chromium", "webkit"])
    it(`${engine}: the page's own Authorization header to another origin is left alone`, async () => {
      let status;
      const { altSeen } = await hitsAfter(engine, withCredentials(), async (page) => {
        await page.goto(`${server.baseUrl}/foundation/own-auth`, { timeout: 8000 });
        await page.waitForFunction(() => document.body.dataset.status, null, { timeout: 8000 });
        status = await page.evaluate(() => document.body.dataset.status);
      });
      assert.equal(status, "200");
      assert.deepEqual(
        altSeen.map((seen) => [seen.path, seen.authorization, seen.secret, seen.cookie]),
        [["/foundation/alt/api", "Bearer page-token", null, null]],
      );
    });

  // Documented limitation (README, stripUpgradeInsecureRequests): WebKit cannot take a fulfilled 3xx, so a
  // redirecting local document it had to fetch (to strip the directive) is requested again by the browser.
  it("webkit: a redirecting local document is requested twice while stripUpgradeInsecureRequests is on, once when off", async () => {
    const once = (page) => page.goto(`${server.baseUrl}/foundation/count/once?token=abc`, { timeout: 8000 });
    const stripped = await hitsAfter("webkit", configFor({}), once);
    assert.deepEqual(stripped.hits, { "GET /once?token=abc": 2, "GET /used": 1 });
    const kept = await hitsAfter("webkit", configFor({ stripUpgradeInsecureRequests: false }), once);
    assert.equal(kept.url, `${server.baseUrl}/foundation/count/ok`);
    assert.deepEqual(kept.hits, { "GET /once?token=abc": 1, "GET /ok": 1 });
  });

  it("webkit: the wrong-screen guard reports a login redirect instead of a timeout", async () => {
    const config = configFor({
      routes: ["/private", "/clean"],
      engines: ["webkit"],
      profiles: { webkit: [LAPTOP] },
      navigationTimeoutMs: 8000,
    });
    assert.equal(await runLayout(config, { log: silent }), 1);
    const [privateRow] = readJson(config, "layout-webkit");
    onlyNotAudited(privateRow, /redirected to \/login/);
  });
});

describe("preflight", () => {
  it("stops the run with exit 2 when the app's stylesheet does not load", async () => {
    const dir = tmp();
    const file = join(dir, "qa-sweep.config.json");
    writeFileSync(
      file,
      JSON.stringify({
        baseUrl: server.baseUrl,
        routes: ["/foundation/unstyled"],
        screenshots: false,
        networkIdleTimeoutMs: 300,
        settleMs: 50,
        profiles: { chromium: [LAPTOP] },
        reporters: [],
      }),
    );
    const lines = [];
    assert.equal(await main(["layout", "-c", file], { log: (l) => lines.push(l), cwd: dir, env: {} }), 2);
    assert.match(
      lines.join("\n"),
      /Preflight \(chromium\): the app's styles did not load — .*\/foundation\/missing\.css answered 404/,
    );
  });
});

describe("preflight with a stylesheet redirected to another origin", () => {
  it("counts the unreadable cross-origin sheet as loaded and runs the sweep", async () => {
    const dir = tmp();
    const file = join(dir, "qa-sweep.config.json");
    writeFileSync(
      file,
      JSON.stringify({
        baseUrl: server.baseUrl,
        routes: ["/foundation/style-hop"],
        screenshots: false,
        networkIdleTimeoutMs: 300,
        settleMs: 50,
        profiles: { chromium: [LAPTOP] },
        reporters: [],
      }),
    );
    const lines = [];
    const code = await main(["layout", "-c", file], { log: (l) => lines.push(l), cwd: dir, env: {} });
    assert.doesNotMatch(lines.join("\n"), /Preflight/);
    assert.notEqual(code, 2);
  });
});

describe("preflight on a first route that does not load", () => {
  it("leaves the failure to the screen rows (exit 1), never an internal error (exit 3)", async () => {
    const dir = tmp();
    const file = join(dir, "qa-sweep.config.json");
    writeFileSync(
      file,
      JSON.stringify({
        baseUrl: server.baseUrl,
        routes: ["/slow?ms=4000", "/clean"],
        screenshots: false,
        navigationTimeoutMs: 1000,
        networkIdleTimeoutMs: 300,
        settleMs: 50,
        profiles: { chromium: [LAPTOP] },
        reporters: [],
      }),
    );
    const lines = [];
    assert.equal(await main(["layout", "-c", file], { log: (l) => lines.push(l), cwd: dir, env: {} }), 1);
    assert.doesNotMatch(lines.join("\n"), /Internal error|qa-sweep bug/);
    assert.match(lines.join("\n"), /\/slow\?ms=4000 @ laptop .* TimeoutError/);
  });
});

describe("DOM helpers", () => {
  it("are installed in every page and frame of a qa context", async () => {
    const browser = await createResilientBrowser("chromium");
    try {
      const context = await createQaContext(await browser.get(), {}, configFor({}));
      const page = await context.newPage();
      await page.goto(`${server.baseUrl}/foundation/dom-helpers`);
      const result = await page.evaluate(() => {
        const dom = window.__qaSweepDom;
        const $ = (id) => document.getElementById(id);
        const shadowButton = $("host").shadowRoot.getElementById("shadow-button");
        shadowButton.focus();
        const deepShadow = dom.deepActiveElement() === shadowButton;
        const frame = $("frame").contentDocument;
        frame.getElementById("inner").focus();
        const deepFrame = dom.deepActiveElement()?.id;
        return {
          frozen: Object.isFrozen(dom),
          srOnly: ["wp", "radix", "inset", "visible"].map((id) => dom.isScreenReaderOnly($(id))),
          ignored: dom.isScreenReaderOnly($("ignored"), [".ignored-by-config"]),
          invisible: [dom.isInvisible($("ghost")), dom.isInvisible($("visible"))],
          inert: [
            dom.isInertOrHidden($("inert-button")),
            dom.isInertOrHidden($("hidden-link")),
            dom.isInertOrHidden($("visible")),
          ],
          label: dom.label($("visible")),
          shortLabel: dom.label($("visible"), { classes: 1, text: 5 }),
          lightDom: [dom.inLightDom($("visible")), dom.inLightDom(shadowButton)],
          identity: [dom.identity($("visible")), dom.identity($("visible")), dom.identity($("ghost"))],
          deepShadow,
          deepFrame,
          inFrame: Boolean(frame.defaultView.__qaSweepDom),
        };
      });
      assert.equal(result.frozen, true);
      assert.deepEqual(result.srOnly, [true, true, true, false]);
      assert.equal(result.ignored, true);
      assert.deepEqual(result.invisible, [true, false]);
      assert.deepEqual(result.inert, [true, true, false]);
      assert.equal(result.label, "p#visible.card.one.two «A perfectly visible paragraph wi»");
      assert.equal(result.shortLabel, "p#visible.card «A per»");
      assert.deepEqual(result.lightDom, [true, false]);
      assert.equal(result.identity[0], result.identity[1]);
      assert.notEqual(result.identity[0], result.identity[2]);
      assert.equal(result.deepShadow, true);
      assert.equal(result.deepFrame, "inner");
      assert.equal(result.inFrame, true);
    } finally {
      await browser.close();
    }
  });
});

describe("base path", () => {
  it("audits routes of an app mounted under /app without doubling the prefix", async () => {
    const config = configFor({ baseUrl: `${server.baseUrl}/app`, routes: ["/clean"] });
    assert.equal(await runLayout(config, { log: silent }), 0);
    const [row] = readJson(config, "layout-chromium");
    assert.equal(row.status, "audited");
    assert.equal(row.url, `${server.baseUrl}/app/clean`);
    assert.equal(row.raw.screen.finalRoute, "/clean");
  });
});

describe("classic scrollbars", () => {
  it("make a 100vw banner scroll horizontally on a desktop profile", async () => {
    const withBars = configFor({ routes: ["/foundation/vw"] });
    await runLayout(withBars, { log: silent });
    assert.ok(rulesOf(readJson(withBars, "layout-chromium")[0]).includes("layout/horizontal-scroll"));

    const overlay = configFor({ routes: ["/foundation/vw"], classicScrollbars: false });
    await runLayout(overlay, { log: silent });
    assert.ok(!rulesOf(readJson(overlay, "layout-chromium")[0]).includes("layout/horizontal-scroll"));
  });
});

describe("console signal", () => {
  it("tags errors from another origin's script as third-party", async () => {
    const config = configFor({ routes: ["/foundation/third-party"], console: { thirdParty: "warning" } });
    await runLayout(config, { log: silent });
    const [row] = readJson(config, "layout-chromium");
    const byRule = Object.fromEntries(row.findings.map((f) => [f.rule, f]));
    assert.match(byRule["page/console-error"].message, /first-party boom/);
    assert.doesNotMatch(byRule["page/console-error"].message, /widget vendor failure/);
    assert.match(byRule["page/third-party-console-error"].message, /widget vendor failure/);
    assert.equal(byRule["page/third-party-console-error"].severity, "warning");
  });

  it("reports a failing first-party fetch as page/failed-request", async () => {
    const config = configFor({ routes: ["/foundation/fetch-fail"] });
    await runLayout(config, { log: silent });
    const [row] = readJson(config, "layout-chromium");
    const failed = row.findings.find((f) => f.rule === "page/failed-request");
    assert.equal(failed?.message, "GET /api/fail → 500");
  });

  it("reports a failing fetch once, in both engines: no 'Failed to load resource' console twin", async () => {
    const config = configFor({
      routes: ["/foundation/fetch-fail"],
      engines: ["chromium", "webkit"],
      profiles: { chromium: [LAPTOP], webkit: [LAPTOP] },
    });
    await runLayout(config, { log: silent });
    for (const name of ["layout-chromium", "layout-webkit"]) {
      const [row] = readJson(config, name);
      assert.deepEqual(rulesOf(row), ["page/failed-request"], `${name}: ${JSON.stringify(row.findings)}`);
    }
  });
});

describe("context seeding and network blocking", () => {
  it("freezes Date, seeds Math.random and sets host-only cookies on the baseUrl origin", async () => {
    const config = configFor({
      clock: "2026-01-15T10:00:00Z",
      seedRandom: 7,
      cookies: [{ name: "consent", value: "yes" }],
    });
    const browser = await createResilientBrowser("chromium");
    try {
      const sample = async () => {
        const context = await createQaContext(await browser.get(), {}, config);
        const page = await context.newPage();
        await page.goto(`${server.baseUrl}/clean`);
        const values = await page.evaluate(() => ({
          now: new Date().toISOString(),
          random: [Math.random(), Math.random()],
          cookie: document.cookie,
        }));
        const echoed = await page.evaluate(async () => (await fetch("/echo-headers")).json());
        const cookies = await context.cookies();
        await context.close();
        return { ...values, echoedCookie: echoed.cookie, cookies };
      };
      const first = await sample();
      const second = await sample();
      assert.equal(first.now.slice(0, 16), "2026-01-15T10:00");
      assert.deepEqual(first.random, second.random, "same seed, same sequence");
      assert.notEqual(first.random[0], first.random[1]);
      assert.equal(first.cookie, "consent=yes");
      assert.equal(first.echoedCookie, "consent=yes");
      assert.deepEqual(
        first.cookies.map((c) => [c.name, c.domain]),
        [["consent", "127.0.0.1"]],
        "host-only cookie of the baseUrl origin",
      );
    } finally {
      await browser.close();
    }
  });

  it("aborts third-party requests and lists the blocked origins on the row", async () => {
    const config = configFor({ routes: ["/foundation/third-party"], network: { blockThirdParty: true } });
    await runLayout(config, { log: silent });
    const [row] = readJson(config, "layout-chromium");
    assert.deepEqual(row.blockedOrigins, [server.altOrigin]);
    assert.ok(!rulesOf(row).includes("page/third-party-console-error"), "the vendor script never ran");
  });

  it("never reports a request qa-sweep blocked itself as a failed request", async () => {
    const blocked = configFor({ routes: ["/foundation/third-party"], network: { blockThirdParty: true } });
    await runLinks(blocked, { log: silent });
    const links = readJson(blocked, "links");
    assert.ok(!links.flatMap(rulesOf).includes("links/failed-request"), JSON.stringify(links.map((r) => r.findings)));

    const config = configFor({ routes: ["/foundation/fetch-fail"], network: { block: ["/api/fail"] } });
    await runLayout(config, { log: silent });
    const [row] = readJson(config, "layout-chromium");
    assert.ok(!rulesOf(row).includes("page/failed-request"), JSON.stringify(row.findings));
  });
});
