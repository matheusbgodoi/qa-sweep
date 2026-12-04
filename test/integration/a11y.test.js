/**
 * Real-browser tests for the a11y check: keyboard walk (WebKit, frames, shadow
 * DOM, carousels, focus-driven menus), axe options, visible probe failures and
 * the WCAG probes axe cannot do. Fixtures: test/fixtures/pages/a11y/*.
 * Requires: npx playwright install chromium webkit
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { runA11y } from "../../src/commands/a11y.js";
import { createQaContext, createResilientBrowser, gotoAndSettle } from "../../src/lib/browser.js";
import { mergeConfig } from "../../src/lib/config.js";
import { walkKeyboard } from "../../src/probes/keyboard-walk.js";
import { startFixtureServer } from "../fixtures/server.js";

const LAPTOP = { name: "laptop", width: 1366, height: 768, dpr: 1, touch: false };
const PHONE = { name: "iphone-se", width: 375, height: 667, dpr: 2, touch: true };
const silent = () => {};

/** Every optional probe off: each test turns on what it exercises (axe always runs). */
const PROBES_OFF = {
  textSpacing: false,
  reflow: false,
  keyboard: false,
  reducedMotion: false,
  darkMode: false,
  textResize: false,
  labels: false,
  nonSemanticControls: false,
  changeOnFocus: false,
  autoplay: false,
  focusIndicatorContrast: false,
  keyboardViewports: [{ width: 640, height: 800 }],
};

let server;
before(async () => {
  server = await startFixtureServer();
});
after(() => server.close());

const configFor = ({ a11y = {}, ...overrides } = {}) =>
  mergeConfig({
    baseUrl: server.baseUrl,
    outDir: mkdtempSync(join(tmpdir(), "qa-sweep-a11y-")),
    screenshots: false,
    networkIdleTimeoutMs: 500,
    settleMs: 100,
    engines: ["chromium"],
    profiles: { a11y: [LAPTOP] },
    a11y: { ...PROBES_OFF, ...a11y },
    ...overrides,
  });

/** Runs the a11y check and returns every finding of every row, per engine. */
async function a11yFindings(config) {
  await runA11y(config, { log: silent });
  return config.engines.flatMap((engine) =>
    JSON.parse(readFileSync(join(config.outDir, `a11y-${engine}.json`), "utf8")).flatMap((row) =>
      row.findings.map((f) => ({ ...f, engine, route: row.route })),
    ),
  );
}
const ofRule = (findings, rule) => findings.filter((f) => f.rule === rule);
const describeAll = (findings) => findings.map((f) => `${f.engine} ${f.route} ${f.rule}: ${f.message}`).join("\n");

/** Opens a fixture in a QA context (DOM helpers installed) and runs the keyboard walk on it. */
async function walk(engine, route, options = {}) {
  const config = configFor();
  const browser = await createResilientBrowser(engine);
  try {
    const context = await createQaContext(await browser.get(), { viewport: { width: 1280, height: 800 } }, config);
    const page = await context.newPage();
    await gotoAndSettle(page, `${server.baseUrl}${route}`, config);
    const result = await walkKeyboard(page, { engine, maxTabs: 30, ...options });
    return { ...result, focusEvents: await page.evaluate(() => window.__focusEvents ?? null) };
  } finally {
    await browser.close();
  }
}

describe("a11y keyboard walk", () => {
  it("visits links and buttons in WebKit (Alt+Tab), not only form fields (D1, D37)", async () => {
    const result = await walk("webkit", "/a11y/kbd-basic");
    assert.equal(result.raw.key, "Alt+Tab");
    const visited = result.visited.join(" | ");
    for (const stop of ["Link one", "Button one", "input#field"]) assert.match(visited, new RegExp(stop), visited);
  });

  it("walks through a focus-driven submenu without blur side effects (D38)", async () => {
    const result = await walk("chromium", "/a11y/focus-menu");
    const visited = result.visited.join(" | ");
    for (const item of ["Sub one", "Sub two", "Sub three", "Sub four", "After one"])
      assert.match(visited, new RegExp(item), visited);
    for (const item of ["Sub one", "Sub two", "Sub three", "Sub four"]) {
      assert.equal(result.focusEvents.in[item], 1, `${item} focused once: ${JSON.stringify(result.focusEvents)}`);
      assert.equal(result.focusEvents.out[item], 1, `${item} blurred once: ${JSON.stringify(result.focusEvents)}`);
    }
    assert.deepEqual(result.findings, []);
  });

  it("walks into same-origin and cross-origin iframes and shadow roots (D15)", async () => {
    for (const engine of ["chromium", "webkit"]) {
      const frame = await walk(engine, "/a11y/iframe-kbd");
      assert.match(frame.visited.join(" | "), /Bold.*Italic.*Underline.*Link.*After the frame/, engine);
      const shadow = await walk(engine, "/a11y/shadow-kbd");
      assert.match(shadow.visited.join(" | "), /Cut.*Copy.*Paste.*After the component/, engine);
      assert.deepEqual([...frame.findings, ...shadow.findings], [], engine);
    }
    const crossOrigin = await walk("chromium", "/a11y/xo-iframe-kbd");
    assert.match(crossOrigin.visited.join(" | "), /Bold.*Italic.*Underline.*Link.*After the frame/);
    assert.deepEqual(crossOrigin.findings, []);
  });

  it("tells five identical carousel buttons apart: no trap, the walk continues (D71)", async () => {
    const result = await walk("chromium", "/a11y/carousel-more");
    assert.equal(result.visited.filter((stop) => /Read more/.test(stop)).length, 5, result.visited.join(" | "));
    assert.match(result.visited.join(" | "), /FAQ.*Footer/);
    assert.deepEqual(result.findings, []);
  });

  it("reports a real trap: the same element keeps focus (a11y/keyboard-trap)", async () => {
    const result = await walk("chromium", "/a11y/trap");
    assert.deepEqual(
      result.findings.map((f) => [f.rule, f.target]),
      [["a11y/keyboard-trap", "input#code"]],
    );
  });

  it("walks past date/time inputs, closed shadow roots and video controls: no trap (D15, D71)", async () => {
    for (const engine of ["chromium", "webkit"]) {
      const result = await walk(engine, "/a11y/internal-stops");
      const traps = result.findings.filter((f) => f.rule === "a11y/keyboard-trap");
      assert.deepEqual(traps, [], `${engine}: ${result.visited.join(" | ")}`);
      assert.match(result.visited.join(" | "), /Send/, `${engine}: ${result.visited.join(" | ")}`);
    }
  });

  it("walks past a closed shadow root with twelve focus stops: no trap", async () => {
    for (const engine of ["chromium", "webkit"]) {
      const result = await walk(engine, "/a11y/closed-nav");
      const traps = result.findings.filter((f) => f.rule === "a11y/keyboard-trap");
      assert.deepEqual(traps, [], `${engine}: ${result.visited.join(" | ")}`);
      assert.match(result.visited.join(" | "), /After nav/, `${engine}: ${result.visited.join(" | ")}`);
    }
  });

  it("reports focus hidden behind a fixed banner (a11y/focus-obscured)", async () => {
    const result = await walk("chromium", "/a11y/obscured");
    const obscured = result.findings.filter((f) => f.rule === "a11y/focus-obscured");
    assert.deepEqual(
      obscured.map((f) => f.target),
      ["button#hidden-one «Covered button»"],
      describeAll(result.findings),
    );
  });

  it("reports focus mostly hidden by a side panel (a11y/focus-partly-obscured)", async () => {
    const result = await walk("chromium", "/a11y/partly-obscured");
    assert.deepEqual(
      result.findings.map((f) => [f.rule, f.severity, f.target]),
      [["a11y/focus-partly-obscured", "warning", "button#save.wide «Save all settings»"]],
    );
    assert.match(result.findings[0].message, /\(6 of 9 points\) by aside\.panel/);
  });

  it("reports a faint focus indicator as info (a11y/focus-indicator-contrast)", async () => {
    const result = await walk("chromium", "/a11y/focus-low-contrast");
    assert.deepEqual(
      result.findings.map((f) => [f.rule, f.severity]),
      [["a11y/focus-indicator-contrast", "info"]],
    );
    assert.match(result.findings[0].message, /contrasts 1\.\d\d:1/);
    const good = await walk("chromium", "/a11y/kbd-basic");
    assert.deepEqual(good.findings, []);
  });

  it("does not judge the contrast of the browser's own focus ring (2.4.13 exemption)", async () => {
    for (const engine of ["chromium", "webkit"]) {
      const result = await walk(engine, "/a11y/ua-ring");
      assert.match(result.visited.join(" | "), /A button/, engine);
      assert.deepEqual(result.findings, [], engine);
    }
  });

  it("does not call focus hidden by an invisible (opacity: 0) layer", async () => {
    const result = await walk("chromium", "/a11y/invisible-layers");
    assert.match(result.visited.join(" | "), /Product link/);
    assert.deepEqual(result.findings, []);
  });

  it("reports change of context on focus: a dialog and a navigation (a11y/change-on-focus)", async () => {
    const result = await walk("chromium", "/a11y/change-on-focus");
    assert.deepEqual(
      result.findings.map((f) => f.rule),
      ["a11y/change-on-focus", "a11y/change-on-focus"],
    );
    assert.match(result.findings[0].message, /focusing a#help «Help» opened a dialog/);
    assert.match(result.findings[1].message, /navigated to .*\/a11y\/change-target/);
    const off = await walk("chromium", "/a11y/change-on-focus", { changeOnFocus: false });
    assert.deepEqual(off.findings, []);
  });
});

describe("a11y check", () => {
  it("has no error-level false positives on iframe, shadow DOM and carousel pages in both engines", async () => {
    const config = configFor({
      engines: ["chromium", "webkit"],
      routes: ["/a11y/iframe-kbd", "/a11y/xo-iframe-kbd", "/a11y/shadow-kbd", "/a11y/carousel-more"],
      a11y: { keyboard: true, keyboardViewports: [{ width: 640, height: 800 }] },
    });
    const errors = (await a11yFindings(config)).filter((f) => f.severity === "error");
    assert.deepEqual(errors, [], describeAll(errors));
  });

  it("runs every probe under a strict CSP instead of failing the row (D16)", async () => {
    const config = configFor({
      engines: ["chromium", "webkit"],
      routes: ["/a11y/csp-strict"],
      a11y: { textSpacing: true, keyboard: true, reflow: true },
    });
    const findings = await a11yFindings(config);
    assert.deepEqual(ofRule(findings, "run/failed"), []);
    assert.deepEqual(ofRule(findings, "a11y/probe-failed"), [], describeAll(findings));
    assert.deepEqual(ofRule(findings, "a11y/axe-failed"), [], describeAll(findings));
    assert.deepEqual(
      ofRule(findings, "a11y/text-spacing").map((f) => `${f.engine} ${f.target}`),
      ["chromium div.tight", "webkit div.tight"],
    );
  });

  it("keeps the page's CSP: a script the policy forbids is never requested", async () => {
    await fetch(`${server.baseUrl}/foundation/hits?reset`);
    const config = configFor({
      engines: ["chromium", "webkit"],
      routes: ["/a11y/csp-blocks-vendor"],
      a11y: { textSpacing: true, keyboard: true, reflow: true, reducedMotion: true, darkMode: true },
    });
    const findings = await a11yFindings(config);
    const { altSeen } = await (await fetch(`${server.baseUrl}/foundation/hits`)).json();
    assert.deepEqual(altSeen, [], "the alt origin received a request the page's CSP forbids");
    assert.deepEqual(
      findings.filter((f) => f.rule.startsWith("page/")),
      [],
      "the CSP block is security/csp-blocked in layout, not a console error here",
    );
  });

  it("reports every probe that cannot run as a11y/probe-failed, and axe as a11y/axe-failed (D16, D46)", async () => {
    const config = configFor({
      routes: ["/a11y/probe-throws"],
      profiles: { a11y: [LAPTOP] },
      a11y: {
        textSpacing: true,
        reflow: true,
        keyboard: true,
        reducedMotion: true,
        darkMode: true,
        textResize: true,
        labels: true,
        nonSemanticControls: true,
        autoplay: true,
      },
    });
    const findings = await a11yFindings(config);
    assert.deepEqual(ofRule(findings, "run/failed"), []);
    const axeFailed = ofRule(findings, "a11y/axe-failed");
    assert.deepEqual(
      axeFailed.map((f) => f.target),
      ["axe"],
    );
    assert.match(axeFailed[0].message, /axe rule\(s\) could not run .*sabotaged by the fixture/);
    const failed = ofRule(findings, "a11y/probe-failed");
    assert.deepEqual(
      failed.map((f) => f.target).sort(),
      [
        "autoplay",
        "darkMode",
        "keyboard",
        "keyboard @ 640px",
        "labels",
        "nonSemanticControls",
        "reducedMotion",
        "reflow",
        "textResize",
        "textSpacing",
      ],
      describeAll(failed),
    );
    assert.ok(
      failed.every((f) => /sabotaged by the fixture/.test(f.message)),
      describeAll(failed),
    );
  });

  it("runs the configured tags only and honours disableRules (D50)", async () => {
    const strictTags = configFor({
      routes: ["/a11y/best-practice-only"],
      a11y: { tags: ["wcag2a", "wcag2aa", "best-practice"] },
    });
    assert.ok(
      (await a11yFindings(strictTags)).some((f) => f.rule === "a11y/axe/region"),
      "the fixture does break best-practice rules",
    );
    const defaults = configFor({ routes: ["/a11y/best-practice-only"] });
    assert.deepEqual(await a11yFindings(defaults), []);

    const contrast = configFor({ routes: ["/a11y/dark"] });
    assert.equal(ofRule(await a11yFindings(contrast), "a11y/axe/color-contrast").length, 1);
    const disabled = configFor({ routes: ["/a11y/dark"], a11y: { disableRules: ["color-contrast"] } });
    assert.deepEqual(ofRule(await a11yFindings(disabled), "a11y/axe/color-contrast"), []);
  });

  it("explains contrast failures with axe's ratio and colours (D78)", async () => {
    const config = configFor({ routes: ["/a11y/dark"] });
    const [contrast] = ofRule(await a11yFindings(config), "a11y/axe/color-contrast");
    assert.match(contrast.message, /#a .*insufficient color contrast of \d+(\.\d+)? \(foreground color: #bbbbbb/);
  });

  it("reports axe's undecided checks when asked (a11y/axe-incomplete)", async () => {
    const config = configFor({ routes: ["/a11y/incomplete"], a11y: { reportIncomplete: true } });
    const [incomplete] = ofRule(await a11yFindings(config), "a11y/axe-incomplete");
    assert.match(incomplete.message, /color-contrast \(\d+\)/);
  });

  it("finds dark-only contrast failures per node (D34)", async () => {
    const config = configFor({ routes: ["/a11y/dark"], a11y: { darkMode: true } });
    const contrast = ofRule(await a11yFindings(config), "a11y/axe/color-contrast");
    assert.deepEqual(
      contrast.map((f) => f.target),
      ["#a", "dark:color-contrast"],
      describeAll(contrast),
    );
    assert.match(contrast[1].message, /^dark mode: color-contrast — #b /);
  });

  it("finds spacing clips in boxes whose text sits in a child (D36)", async () => {
    const config = configFor({ routes: ["/a11y/spacing-span"], a11y: { textSpacing: true } });
    const targets = ofRule(await a11yFindings(config), "a11y/text-spacing").map((f) => f.target);
    assert.deepEqual(targets.sort(), ["div#a.chip", "div#b.chip"]);
  });

  it("does not judge text spacing on invisible text", async () => {
    const config = configFor({ routes: ["/a11y/invisible-layers"], a11y: { textSpacing: true } });
    const findings = await a11yFindings(config);
    assert.deepEqual(ofRule(findings, "a11y/text-spacing"), [], describeAll(findings));
  });

  it("does not judge text spacing inside an aria-hidden decorative mockup", async () => {
    const config = configFor({
      engines: ["chromium", "webkit"],
      routes: ["/a11y/decorative-mockup"],
      a11y: { textSpacing: true },
    });
    const findings = await a11yFindings(config);
    assert.deepEqual(ofRule(findings, "a11y/text-spacing"), [], describeAll(findings));
  });

  it("ignores hidden infinite animations under reduced motion (D44)", async () => {
    const config = configFor({ routes: ["/a11y/hidden-spinner", "/a11y-bad"], a11y: { reducedMotion: true } });
    const motion = ofRule(await a11yFindings(config), "a11y/reduced-motion");
    assert.deepEqual(
      motion.map((f) => f.route),
      ["/a11y-bad"],
    );
  });

  it("checks reflow in a desktop context, including content cut by overflow-x: hidden (D35)", async () => {
    const config = configFor({
      routes: ["/a11y/reflow-hidden", "/a11y-good"],
      profiles: { a11y: [PHONE] },
      a11y: { reflow: true },
    });
    const reflow = ofRule(await a11yFindings(config), "a11y/reflow");
    assert.deepEqual(
      reflow.map((f) => f.route),
      ["/a11y/reflow-hidden"],
    );
    assert.match(reflow[0].message, /cut off by overflow-x: hidden .*p\.wide/);
  });

  it("explains a reflow scroll: page width, client width, the scrollbar and the widest element", async () => {
    const config = configFor({
      routes: ["/a11y/reflow-min-width"],
      profiles: { a11y: [PHONE] },
      a11y: { reflow: true },
    });
    const [reflow] = ofRule(await a11yFindings(config), "a11y/reflow");
    assert.match(
      reflow?.message ?? "",
      /at 320 CSS px \(400% zoom\) the page is 320px wide in a 30\dpx client area \(a classic scrollbar takes 1\dpx\) and scrolls horizontally: widest is div\.page-wrapper/,
    );
  });

  it("names the element that widens the page, not a fixed drawer or a clipped track before it", async () => {
    const config = configFor({ routes: ["/a11y/reflow-culprit"], profiles: { a11y: [PHONE] }, a11y: { reflow: true } });
    const [reflow] = ofRule(await a11yFindings(config), "a11y/reflow");
    assert.match(reflow?.message ?? "", /widest is table\.prices/);
  });

  it("walks the keyboard at narrow viewports on the first profile (D1, D70)", async () => {
    const config = configFor({
      routes: ["/a11y/collapsed-nav-640"],
      profiles: { a11y: [PHONE, LAPTOP] },
      a11y: { keyboard: true, keyboardViewports: [{ width: 640, height: 800 }] },
    });
    const focus = ofRule(await a11yFindings(config), "a11y/focus-not-visible");
    assert.deepEqual(
      focus.map((f) => f.target),
      ["button.burger «☰» @ 640px"],
      describeAll(focus),
    );
    assert.match(focus[0].message, /@ 640px$/);
  });

  it("reports labels that focus a hidden twin and duplicate interactive ids (G25)", async () => {
    const config = configFor({ routes: ["/a11y/twin-labels", "/a11y-good"], a11y: { labels: true } });
    const findings = await a11yFindings(config);
    assert.deepEqual(
      ofRule(findings, "a11y/label-hidden-twin").map((f) => [f.route, f.target]),
      [["/a11y/twin-labels", "#login-email"]],
    );
    assert.deepEqual(
      ofRule(findings, "a11y/duplicate-id").map((f) => [f.route, f.target]),
      [["/a11y/twin-labels", "#login-email"]],
    );
  });

  it("reports clickable elements the keyboard cannot reach (D70, G108)", async () => {
    const config = configFor({ routes: ["/a11y/div-onclick", "/a11y-good"], a11y: { nonSemanticControls: true } });
    const findings = ofRule(await a11yFindings(config), "a11y/non-semantic-control");
    assert.deepEqual(
      findings.map((f) => f.target.split(" ")[0]).sort(),
      ["div#inline.tile", "div#listener.tile", "div#react.tile"],
      describeAll(findings),
    );
    assert.ok(findings.every((f) => f.route === "/a11y/div-onclick"));
  });

  it("reports text that clips when the default font size is 200 % (G107, L8)", async () => {
    const config = configFor({
      routes: ["/a11y/font-fixed-height", "/a11y/font-min-height"],
      engines: ["chromium", "webkit"],
      a11y: { textResize: true, textSpacing: true },
    });
    const findings = await a11yFindings(config);
    assert.deepEqual(
      ofRule(findings, "a11y/text-resize").map((f) => [f.engine, f.route, f.target]),
      [["chromium", "/a11y/font-fixed-height", "span#badge.chip"]],
    );
    assert.deepEqual(ofRule(findings, "a11y/text-spacing"), [], "the box fits WCAG text spacing");
  });

  it("reports autoplaying video and auto-advancing carousels without a pause control (G110)", async () => {
    const config = configFor({
      routes: [
        "/a11y/autoplay-video",
        "/a11y/autoplay-video-controls",
        "/a11y/auto-carousel",
        "/a11y/auto-carousel-pause",
      ],
      a11y: { autoplay: true },
    });
    const findings = await a11yFindings(config);
    assert.deepEqual(
      ofRule(findings, "a11y/autoplay-media").map((f) => [f.route, f.target]),
      [["/a11y/autoplay-video", "video#hero.hero"]],
    );
    assert.deepEqual(
      ofRule(findings, "a11y/auto-advancing").map((f) => f.route),
      ["/a11y/auto-carousel"],
    );
  });
});
