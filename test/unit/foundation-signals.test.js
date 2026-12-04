import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { describe, it } from "node:test";
import { mapPool, progressLogger } from "../../src/lib/browser.js";
import { mergeConfig } from "../../src/lib/config.js";
import { EXTENDED_CHROMIUM_PROFILES, resolveProfiles, WEBKIT_DEVICES } from "../../src/lib/profiles.js";
import { classifyConsoleErrors } from "../../src/signals/console.js";
import { requestTemplate } from "../../src/signals/failed-requests.js";
import { attachSignals, PAGE_SIGNALS } from "../../src/signals/index.js";

const BASE = "https://shop.example.com";

/** A page double that emits Playwright-like events. */
function fakePage() {
  const page = new EventEmitter();
  page.consoleError = (text, url = "") =>
    page.emit("console", { type: () => "error", text: () => text, location: () => ({ url }) });
  page.request = (url, { type = "fetch", method = "GET", status = null, failure = null } = {}) => {
    const request = {
      url: () => url,
      method: () => method,
      resourceType: () => type,
      failure: () => (failure ? { errorText: failure } : null),
    };
    if (failure) page.emit("requestfailed", request);
    else page.emit("response", { status: () => status, request: () => request });
  };
  return page;
}

const ctx = (config) => ({
  config,
  engine: "chromium",
  profile: "phone",
  firstProfile: true,
  route: "/",
  phase: "layout",
  baseUrl: config.baseUrl,
});

describe("console signal", () => {
  it("splits first- and third-party errors and drops ignored ones", () => {
    const { firstParty, thirdParty } = classifyConsoleErrors(
      [
        { text: "boom", url: "" },
        { text: "cdn fail", url: "https://cdn.example.com/app.js" },
        { text: "widget fail", url: "https://widgets.vendor.io/w.js" },
        { text: "ResizeObserver loop limit exceeded", url: "" },
      ],
      { baseUrl: BASE, ignore: ["ResizeObserver loop"] },
    );
    assert.deepEqual(firstParty, ["boom", "cdn fail"]);
    assert.deepEqual(thirdParty, ["widget fail"]);
  });

  it("drops the errors of requests qa-sweep itself blocked (network.block / blockThirdParty)", () => {
    const { firstParty, thirdParty } = classifyConsoleErrors(
      [
        {
          text: "Failed to load resource: net::ERR_BLOCKED_BY_CLIENT (https://ads.vendor.io/a.js)",
          url: "https://ads.vendor.io/a.js",
        },
      ],
      { baseUrl: BASE },
    );
    assert.deepEqual([firstParty, thirdParty], [[], []]);
  });

  it("leaves CSP violations to the csp-violations signal unless security.cspViolations is off", async () => {
    const CSP_MESSAGES = [
      "Loading the script 'https://analytics.example.invalid/script.js' violates the following Content Security Policy directive: \"script-src 'self'\". The action has been blocked.",
      "Refused to load the script 'https://analytics.example.invalid/script.js' because it violates the following Content Security Policy directive: \"script-src 'self'\".",
      "Refused to load https://analytics.example.invalid/script.js because it does not appear in the script-src directive of the Content Security Policy.",
      "Refused to execute a script because its hash, its nonce, or 'unsafe-inline' does not appear in the script-src directive of the Content Security Policy.",
      // WebKit: the failed load of a blocked resource, and its notice about a Report-Only policy without report-to.
      "Blocked by Content Security Policy.",
      "The Content Security Policy 'script-src 'none'' was delivered in report-only mode, but does not specify a 'report-to'; the policy will have no effect. Please either add a 'report-to' directive, or deliver the policy via the 'Content-Security-Policy' header.",
    ];
    const run = async (cspViolations) => {
      const page = fakePage();
      const config = mergeConfig({ baseUrl: BASE, security: { cspViolations } });
      const signals = await attachSignals(page, ctx(config), { only: ["console"] });
      for (const text of CSP_MESSAGES) page.consoleError(text);
      page.consoleError("real boom");
      return signals.collect();
    };
    const [reported] = await run(true);
    assert.equal(reported.message.includes("Content Security Policy"), false, reported.message);
    assert.match(reported.message, /real boom/);
    const [kept] = await run(false);
    assert.match(kept.message, /Content Security Policy/);
  });

  it("redacts a key before the 200-character cut, so a key straddling it is not printed", async () => {
    const token = ["ghp_", "aB3dE5fG7hJ9kL1mN3pQ", "5sT7uV9wX1yZ2zA4"].join("");
    const page = fakePage();
    const signals = await attachSignals(page, ctx(mergeConfig({ baseUrl: BASE })), { only: ["console"] });
    page.consoleError(`${"x".repeat(180)} token ${token}`);
    const [reported] = await signals.collect();
    assert.ok(!reported.message.includes(token.slice(4, 12)), reported.message);
  });

  it("keeps a frame-ancestors refusal: the embedding page gets no violation event for it", () => {
    const refusal =
      "Framing 'https://maps.vendor.invalid/' violates the following Content Security Policy directive: \"frame-ancestors 'none'\". The request has been blocked.";
    const { firstParty } = classifyConsoleErrors([{ text: refusal, url: "" }], {
      baseUrl: BASE,
      dropCspViolations: true,
    });
    assert.deepEqual(firstParty, [refusal]);
  });

  it("reports third-party errors at console.thirdParty, or not at all with off", async () => {
    const run = async (thirdParty) => {
      const page = fakePage();
      const config = mergeConfig({ baseUrl: BASE, console: { thirdParty } });
      const signals = await attachSignals(page, ctx(config), { only: ["console"] });
      page.consoleError("first boom");
      page.consoleError("vendor boom", "https://widgets.vendor.io/w.js");
      page.consoleError("Failed to load resource: the server responded with a status of 404", `${BASE}/x.png`);
      return signals.collect();
    };
    const warning = await run("warning");
    assert.deepEqual(
      warning.map((f) => [f.rule, f.severity]),
      [
        ["page/console-error", "warning"],
        ["page/third-party-console-error", "warning"],
      ],
    );
    assert.match(warning[0].message, /Failed to load resource: .* \(https:\/\/shop\.example\.com\/x\.png\)/);
    assert.equal((await run("info"))[1].severity, "info");
    assert.deepEqual(
      (await run("off")).map((f) => f.rule),
      ["page/console-error"],
    );
  });
});

describe("console + failed-requests signals", () => {
  it("one failed fetch is one finding: its 'Failed to load resource' console line is dropped", async () => {
    const page = fakePage();
    const signals = await attachSignals(page, ctx(mergeConfig({ baseUrl: BASE })), {
      only: ["console", "failed-requests"],
    });
    page.request(`${BASE}/missing.json`, { status: 404 });
    page.consoleError(
      "Failed to load resource: the server responded with a status of 404 (Not Found)",
      `${BASE}/missing.json`,
    );
    page.consoleError(
      "Failed to load resource: the server responded with a status of 404 (Not Found)",
      `${BASE}/logo.png`,
    );
    const findings = await signals.collect();
    assert.deepEqual(
      findings.map((f) => f.rule),
      ["page/console-error", "page/failed-request"],
    );
    assert.doesNotMatch(findings[0].message, /missing\.json/);
    assert.match(findings[0].message, /logo\.png/, "an image is not a failed-request finding: its console line stays");
  });
});

describe("failed-requests signal", () => {
  it("templates numeric and UUID segments", () => {
    assert.equal(requestTemplate("GET", `${BASE}/api/users/42/orders?x=1`, BASE), "GET /api/users/:id/orders");
    assert.equal(
      requestTemplate("POST", "https://api.example.com/v1/carts/3f2a9c4e-1b7d-4c8e-9f0a-6d5e4c3b2a19", BASE),
      "POST https://api.example.com/v1/carts/:id",
    );
  });

  it("reports first-party fetch/xhr failures once per endpoint, max 10", async () => {
    const page = fakePage();
    const signals = await attachSignals(page, ctx(mergeConfig({ baseUrl: BASE })), { only: ["failed-requests"] });
    page.request(`${BASE}/api/items/1`, { status: 500 });
    page.request(`${BASE}/api/items/2`, { status: 503 });
    page.request(`${BASE}/api/ok`, { status: 200 });
    page.request(`${BASE}/logo.png`, { type: "image", status: 404 });
    page.request("https://analytics.vendor.io/collect", { status: 500 });
    page.request(`${BASE}/api/search`, { failure: "net::ERR_ABORTED" });
    page.request(`${BASE}/api/offline`, { type: "xhr", failure: "net::ERR_CONNECTION_REFUSED" });
    for (let i = 0; i < 15; i++) page.request(`${BASE}/api/many${i}`, { status: 404 });
    const findings = await signals.collect();
    assert.equal(findings.length, 10);
    assert.deepEqual(findings[0], {
      rule: "page/failed-request",
      severity: "warning",
      message: "GET /api/items/:id → 500",
      target: "GET /api/items/:id",
    });
    assert.equal(findings[1].message, "GET /api/offline → net::ERR_CONNECTION_REFUSED");
  });
});

describe("signal registry", () => {
  it("lists every signal in order, all implemented and enabled by default", () => {
    assert.deepEqual(
      PAGE_SIGNALS.map((s) => s.name),
      ["console", "failed-requests", "csp-violations", "raw-values", "layout-shift"],
    );
    const config = mergeConfig({});
    assert.deepEqual(
      PAGE_SIGNALS.filter((s) => s.enabled(config)).map((s) => s.name),
      ["console", "failed-requests", "csp-violations", "raw-values", "layout-shift"],
    );
  });
});

describe("progress", () => {
  it("mapPool reports each completed task", async () => {
    const seen = [];
    const out = await mapPool([1, 2, 3], 2, async (n) => n * 2, {
      onProgress: (done, total) => seen.push([done, total]),
    });
    assert.deepEqual(out, [2, 4, 6]);
    assert.deepEqual(seen, [
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
  });

  it("progressLogger prints about twenty lines and always the last", () => {
    const lines = [];
    const tick = progressLogger((l) => lines.push(l), "layout · chromium", 80);
    for (let i = 1; i <= 80; i++) tick(i);
    assert.equal(lines.length, 20);
    assert.equal(lines[0], "   [4/80] layout · chromium");
    assert.equal(lines.at(-1), "   [80/80] layout · chromium");
    const few = [];
    const small = progressLogger((l) => few.push(l), "a11y · webkit", 3);
    for (let i = 1; i <= 3; i++) small(i);
    assert.equal(few.length, 3);
  });
});

describe("profiles", () => {
  const devices = {
    "iPhone 15": { viewport: { width: 393, height: 659 }, hasTouch: true, isMobile: true, userAgent: "iPhone UA" },
    "Desktop Safari": {
      viewport: { width: 1280, height: 720 },
      hasTouch: false,
      isMobile: false,
      userAgent: "Safari UA",
    },
  };

  it("appends the extended Chromium profiles only with profileSet extended", () => {
    const base = resolveProfiles("chromium", devices, {}).profiles.length;
    const extended = resolveProfiles("chromium", devices, { profileSet: "extended" }).profiles;
    assert.equal(extended.length, base + EXTENDED_CHROMIUM_PROFILES.length);
    assert.ok(extended.some((p) => p.name === "windows-125" && p.contextOptions.deviceScaleFactor === 1.25));
    assert.equal(
      resolveProfiles("webkit", devices, { profileSet: "extended", webkit: ["iPhone 15"] }).profiles.length,
      1,
    );
  });

  it("builds WebKit viewport profiles on a descriptor base", () => {
    const { profiles, missing } = resolveProfiles("webkit", devices, {
      webkit: [
        "iPhone 15",
        { name: "safari-1600", width: 1600, height: 1000, dpr: 2, touch: false, device: "Desktop Safari" },
        { name: "bare-700", width: 700, height: 900, dpr: 1, touch: true },
        { name: "ghost", width: 1, height: 1, dpr: 1, touch: false, device: "Nope" },
      ],
    });
    assert.deepEqual(missing, ["Nope"]);
    assert.deepEqual(
      profiles.map((p) => p.name),
      ["iPhone 15", "safari-1600", "bare-700"],
    );
    const safari = profiles[1].contextOptions;
    assert.equal(safari.userAgent, "Safari UA");
    assert.deepEqual(safari.viewport, { width: 1600, height: 1000 });
    assert.equal(safari.deviceScaleFactor, 2);
    assert.equal(profiles[2].touch, true);
  });

  it("ships a desktop Safari viewport in the default WebKit list", () => {
    assert.ok(WEBKIT_DEVICES.some((d) => typeof d === "object" && d.device === "Desktop Safari" && d.width === 1440));
  });
});
