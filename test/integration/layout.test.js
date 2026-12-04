/**
 * Layout probe accuracy against deterministic fixtures (test/fixtures/pages/layout/*):
 * every false-positive page must stay clean, and every planted defect must be
 * reported by exactly the intended rule.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { runLayout } from "../../src/commands/layout.js";
import { mergeConfig } from "../../src/lib/config.js";
import { startFixtureServer } from "../fixtures/server.js";

const PHONE = { name: "iphone-se", width: 375, height: 667, dpr: 2, touch: true };
const LAPTOP = { name: "laptop", width: 1366, height: 768, dpr: 1, touch: false };
const WEBKIT_PHONE = "iPhone SE";
const WEBKIT_DESKTOP = {
  name: "desktop-safari",
  width: 1366,
  height: 768,
  dpr: 1,
  touch: false,
  device: "Desktop Safari",
};
const silent = () => {};

let server;
before(async () => {
  server = await startFixtureServer();
});
after(() => server.close());

const configFor = (overrides) =>
  mergeConfig({
    baseUrl: server.baseUrl,
    outDir: mkdtempSync(join(tmpdir(), "qa-sweep-layout-")),
    screenshots: false,
    networkIdleTimeoutMs: 500,
    settleMs: 100,
    profiles: { chromium: [PHONE, LAPTOP], webkit: [WEBKIT_PHONE, WEBKIT_DESKTOP] },
    checks: ["layout"],
    ...overrides,
  });

/** Runs layout and returns the rows of every engine section. */
async function sweep(routes, overrides = {}) {
  const config = configFor({ routes, ...overrides });
  await runLayout(config, { log: silent });
  return config.engines.flatMap((engine) =>
    JSON.parse(readFileSync(join(config.outDir, `layout-${engine}.json`), "utf8")),
  );
}

const rulesOf = (row) => [...new Set(row.findings.map((f) => f.rule))].sort();
const rowFor = (rows, { route, profile, engine = "chromium", variant }) =>
  rows.find((r) => r.route === route && r.profile === profile && r.engine === engine && r.variant === variant);
const findingsOf = (row, rule) => row.findings.filter((f) => f.rule === rule);
const describeRow = (row) => `${row.heading}\n${row.findings.map((f) => `  ${f.rule}: ${f.message}`).join("\n")}`;

describe("layout: false positives stay clean in Chromium and WebKit", () => {
  const CLEAN = [
    "/layout/drawer-right",
    "/layout/sr-only-variants",
    "/layout/marquee",
    "/layout/label-wrap-exceptions",
    "/layout/transition-header",
    "/layout/details-faq",
    "/layout/scaled-hero",
    "/layout/label-block-lines",
  ];

  it("reports nothing on off-canvas drawers, sr-only variants, marquees, wrap exceptions, a shrinking header and closed details", async () => {
    const rows = await sweep(CLEAN, { engines: ["chromium", "webkit"] });
    assert.equal(rows.length, CLEAN.length * 4);
    for (const row of rows) assert.deepEqual(row.findings, [], describeRow(row));
  });

  it("does not report a scroll-driven sticky scene: neither its wiped panel nor its full-viewport stage", async () => {
    const rows = await sweep(["/layout/sticky-wipe"], { engines: ["chromium", "webkit"] });
    for (const row of rows) {
      const scene = row.findings.filter((f) =>
        ["layout/clipped-by-parent", "layout/fixed-layers-too-tall"].includes(f.rule),
      );
      assert.deepEqual(scene, [], describeRow(row));
    }
  });

  it("does not report a pinned horizontal gallery, a wide decorative panel or a peek carousel as clipped (D74)", async () => {
    const routes = ["/layout/hscroll-gallery", "/layout/wide-panel", "/layout/wide-svg-panel", "/layout/peek-carousel"];
    const rows = await sweep(routes, { engines: ["chromium", "webkit"] });
    assert.equal(rows.length, routes.length * 4);
    for (const row of rows) assert.deepEqual(findingsOf(row, "layout/clipped-by-parent"), [], describeRow(row));
  });

  it("does not report invisible reveal animations; the desktop viewport with overflow-x hidden does not scroll", async () => {
    const rows = await sweep(["/layout/aos-hidden"], { engines: ["chromium", "webkit"] });
    for (const row of rows) {
      const touch = row.profile === PHONE.name || row.profile === WEBKIT_PHONE;
      // A phone still pans the visual viewport sideways, so the document-level finding is real there.
      assert.deepEqual(rulesOf(row), touch ? ["layout/horizontal-scroll"] : [], describeRow(row));
    }
  });
});

describe("layout: planted defects", () => {
  it("reports visible content cut off by overflow-x hidden on desktop, and horizontal scroll on a phone", async () => {
    const rows = await sweep(["/layout/cut-off"]);
    const laptop = rowFor(rows, { route: "/layout/cut-off", profile: LAPTOP.name });
    const phone = rowFor(rows, { route: "/layout/cut-off", profile: PHONE.name });
    assert.deepEqual(rulesOf(laptop), ["layout/content-cut-off", "layout/overflow"], describeRow(laptop));
    assert.match(findingsOf(laptop, "layout/content-cut-off")[0].message, /cut off by overflow-x hidden/);
    assert.deepEqual(rulesOf(phone), ["layout/horizontal-scroll", "layout/overflow"], describeRow(phone));
  });

  it("reports text below minTextFontPx on touch profiles, not decorative aria-hidden or SVG text (D82)", async () => {
    const rows = await sweep(["/layout/tiny-text"]);
    const phone = rowFor(rows, { route: "/layout/tiny-text", profile: PHONE.name });
    const tiny = phone.findings.filter((f) => f.rule === "layout/tiny-text");
    assert.equal(tiny.length, 1, describeRow(phone));
    assert.equal(tiny[0].severity, "info");
    assert.match(tiny[0].message, /text below 12px: p\.note «Illustrative example.*» 9px/);
    const desktop = rowFor(rows, { route: "/layout/tiny-text", profile: LAPTOP.name });
    assert.ok(!desktop.findings.some((f) => f.rule === "layout/tiny-text"), describeRow(desktop));
  });

  it("reports tiny text anywhere on a long page, not only in the scroll-stop viewports (D82)", async () => {
    const rows = await sweep(["/layout/tiny-between-stops"], { engines: ["chromium", "webkit"] });
    for (const row of rows.filter((r) => [PHONE.name, WEBKIT_PHONE].includes(r.profile))) {
      const tiny = findingsOf(row, "layout/tiny-text");
      assert.equal(tiny.length, 1, describeRow(row));
      assert.match(tiny[0].message, /^text below 12px: p\.disclaimer «Illustrative example.*» 9px$/);
    }
  });

  it("reports a card half-cut by its parent (layout/clipped-by-parent)", async () => {
    const rows = await sweep(["/layout/half-clipped"]);
    for (const row of rows) {
      assert.deepEqual(rulesOf(row), ["layout/clipped-by-parent"], describeRow(row));
      assert.match(row.findings[0].message, /half-clipped: div\.card .*inside div\.row/);
    }
  });

  it("reports a picture that could fit its window but is half-cut by the edge", async () => {
    const rows = await sweep(["/layout/half-clipped-image"]);
    for (const row of rows) {
      assert.deepEqual(rulesOf(row), ["layout/clipped-by-parent"], describeRow(row));
      assert.match(row.findings[0].message, /half-clipped: img\.shot −\d+px \(inside div\.row\)/);
    }
  });

  it("reports a clip on a long page even between the scroll stops", async () => {
    const rows = await sweep(["/layout/clipped-between-stops"], { engines: ["chromium", "webkit"] });
    // Phones only: clipped-by-parent judges content that reaches past the viewport, as on a 375 px screen.
    const phones = rows.filter((r) => [PHONE.name, WEBKIT_PHONE].includes(r.profile));
    assert.equal(phones.length, 2);
    for (const row of phones) {
      assert.deepEqual(rulesOf(row), ["layout/clipped-by-parent"], describeRow(row));
      assert.match(row.findings[0].message, /div\.row «Total due today/);
    }
  });

  it("reports every touching label-wrapped chip under 24 px (its own label text is not an occluder)", async () => {
    const rows = await sweep(["/layout/label-chips"]);
    const phone = rowFor(rows, { route: "/layout/label-chips", profile: PHONE.name });
    const small = findingsOf(phone, "layout/tap-target").map((f) => f.target.split(" ")[0]);
    assert.deepEqual(small, ["input#c-XS", "input#c-S", "input#c-M", "input#c-L", "input#c-XL"], describeRow(phone));
  });

  it("checks nav links in list items (WCAG 2.5.8) but not a link inside a sentence", async () => {
    const rows = await sweep(["/layout/nav-li-links"]);
    const phone = rowFor(rows, { route: "/layout/nav-li-links", profile: PHONE.name });
    assert.deepEqual(rulesOf(phone), ["layout/tap-target"], describeRow(phone));
    const targets = findingsOf(phone, "layout/tap-target").map((f) => f.target);
    assert.equal(targets.length, 2, describeRow(phone));
    assert.ok(
      targets.every((t) => /^a\.nav-(home|about)/.test(t)),
      describeRow(phone),
    );
    assert.deepEqual(rowFor(rows, { route: "/layout/nav-li-links", profile: LAPTOP.name }).findings, []);
  });

  it("does not count links hidden under an opaque fixed header as neighbours of a narrow logo", async () => {
    const rows = await sweep(["/layout/header-over-links"], { engines: ["chromium", "webkit"] });
    for (const row of rows) assert.deepEqual(findingsOf(row, "layout/tap-target"), [], describeRow(row));
  });

  it("reports 40px footer links and a spaced 20px icon as advisory info, not as WCAG 2.5.8 warnings", async () => {
    const rows = await sweep(["/layout/footer-links-40px"]);
    const phone = rowFor(rows, { route: "/layout/footer-links-40px", profile: PHONE.name });
    assert.deepEqual(rulesOf(phone), ["layout/tap-target-advisory"], describeRow(phone));
    assert.ok(phone.findings.every((f) => f.severity === "info"));
    assert.deepEqual(
      phone.findings.map((f) => f.target.split(" ")[0]),
      ["button.icon", "a.footer-link", "a.footer-link"],
      describeRow(phone),
    );
  });

  it("hit-tests a floating action button sitting on the last button (layout/obscured-control)", async () => {
    const rows = await sweep(["/layout/fab-over-button"]);
    for (const row of rows) {
      assert.deepEqual(rulesOf(row), ["layout/obscured-control"], describeRow(row));
      assert.match(row.findings[0].message, /covered by button\.fab .*: button\.save/);
    }
  });

  it("an invisible (opacity 0) layer over a control is info, never layout/obscured-control", async () => {
    const rows = await sweep(["/layout/invisible-cover"]);
    for (const row of rows) {
      assert.deepEqual(rulesOf(row), ["layout/invisible-cover"], describeRow(row));
      assert.equal(row.findings[0].severity, "info");
      assert.match(row.findings[0].message, /invisible select .* over a\.logo/);
    }
  });

  it("hit-tests a cookie banner stacked above the tab bar", async () => {
    const rows = await sweep(["/layout/banner-above-tabbar"]);
    for (const row of rows) {
      assert.deepEqual(rulesOf(row), ["layout/obscured-control"], describeRow(row));
      assert.match(row.findings[0].message, /covered by div\.banner .*: button\.last/);
    }
  });

  it("keeps covered-by-fixed-bar for a control under the tab bar at the end of scroll, without a duplicate hit-test finding", async () => {
    const rows = await sweep(["/covered"]);
    const phone = rowFor(rows, { route: "/covered", profile: PHONE.name });
    assert.deepEqual(rulesOf(phone), ["layout/covered-by-fixed-bar"], describeRow(phone));
  });

  it("reports overlapping tap targets on touch profiles only", async () => {
    const rows = await sweep(["/layout/overlap-targets"]);
    const phone = rowFor(rows, { route: "/layout/overlap-targets", profile: PHONE.name });
    assert.deepEqual(rulesOf(phone), ["layout/overlapping-targets"], describeRow(phone));
    assert.match(phone.findings[0].message, /tapping a\.terms .* hits a\.privacy/);
    assert.deepEqual(rowFor(rows, { route: "/layout/overlap-targets", profile: LAPTOP.name }).findings, []);
  });

  it("reports a bottom sticky bar that comes loose at the end of the page", async () => {
    const rows = await sweep(["/layout/sticky-release"]);
    for (const row of rows) {
      assert.deepEqual(rulesOf(row), ["layout/fixed-bar-detached"], describeRow(row));
      assert.match(row.findings[0].message, /sticky bar comes loose: div\.save-bar .* 0px from the bottom at 0%/);
    }
  });

  it("reports stacked fixed layers and a consent banner that eat a phone screen", async () => {
    const rows = await sweep(["/layout/tall-layers", "/layout/consent-banner"]);
    const stacked = rowFor(rows, { route: "/layout/tall-layers", profile: PHONE.name });
    assert.deepEqual(rulesOf(stacked), ["layout/fixed-layers-too-tall"], describeRow(stacked));
    assert.match(stacked.findings[0].message, /layers cover 3\d% of the viewport height: header\.top .*nav\.bottom/);
    const consent = rowFor(rows, { route: "/layout/consent-banner", profile: PHONE.name });
    assert.deepEqual(rulesOf(consent), ["layout/fixed-layers-too-tall"], describeRow(consent));
    assert.match(consent.findings[0].message, /div\.consent .*pre-dismiss it \(cookies\/localStorage\)/);
    for (const route of ["/layout/tall-layers", "/layout/consent-banner"])
      assert.deepEqual(rowFor(rows, { route, profile: LAPTOP.name }).findings, [], "touch profiles only");
  });

  it("reports amounts split across lines but not a currency in running prose", async () => {
    const rows = await sweep(["/layout/split-number"]);
    for (const row of rows) {
      assert.deepEqual(rulesOf(row), ["layout/split-number"], describeRow(row));
      assert.deepEqual(row.findings.map((f) => f.target.split(" ")[0]).sort(), ["div.digits", "div.price"]);
    }
  });

  it("reports a squeezed text column and a squeezed checkbox", async () => {
    const rows = await sweep(["/layout/squeezed-column"], { profiles: { chromium: [LAPTOP] } });
    const [laptop] = rows;
    assert.deepEqual(rulesOf(laptop), ["layout/squeezed"], describeRow(laptop));
    assert.deepEqual(laptop.findings.map((f) => f.target.split(" ")[0]).sort(), ["div.body", "input.check"]);
  });

  it("reports a short label that wraps (info)", async () => {
    const rows = await sweep(["/layout/label-wrap"], { profiles: { chromium: [LAPTOP] } });
    const [laptop] = rows;
    assert.deepEqual(rulesOf(laptop), ["layout/label-wraps"], describeRow(laptop));
    assert.match(laptop.findings[0].message, /label wraps onto 2 lines: button\.narrow «Save draft»/);
    assert.equal(laptop.findings[0].severity, "info");
  });

  it("reports a stretched image, but not object-fit cover nor an SVG", async () => {
    const rows = await sweep(["/layout/distorted-image"], { engines: ["chromium", "webkit"] });
    for (const row of rows) {
      assert.deepEqual(rulesOf(row), ["layout/distorted-image"], describeRow(row));
      assert.equal(row.findings.length, 1, describeRow(row));
      assert.match(row.findings[0].message, /stretched image: img\.avatar 1200x1200 shown at 200x50/);
    }
  });

  it("reports a visible broken image by file name, not an image without a source", async () => {
    const rows = await sweep(["/layout/broken-image"], { engines: ["chromium", "webkit"] });
    for (const row of rows) {
      assert.deepEqual(rulesOf(row), ["layout/broken-image"], describeRow(row));
      assert.deepEqual(
        row.findings.map((f) => f.target),
        ["not-an-image.png"],
      );
    }
  });

  it("reports a truncated amount, not a truncated name", async () => {
    const rows = await sweep(["/layout/truncated-price"]);
    for (const row of rows) {
      assert.deepEqual(rulesOf(row), ["layout/truncated-value"], describeRow(row));
      assert.match(row.findings[0].message, /value truncated: div\.cell\.total .*\(full: R\$ 1\.234\.567,89\)/);
    }
  });
});

describe("layout: measurement procedure", () => {
  it("measures a header that shrinks while scrolled after it has grown back, in Chromium and WebKit alike", async () => {
    const rows = await sweep(["/layout/transition-header"], {
      engines: ["chromium", "webkit"],
      profiles: { chromium: [PHONE], webkit: [WEBKIT_PHONE] },
    });
    assert.equal(rows.length, 2);
    for (const row of rows) assert.deepEqual(findingsOf(row, "layout/tap-target"), [], describeRow(row));
  });

  it("opens closed details with --expand and audits them in an [expanded] row", async () => {
    const rows = await sweep(["/layout/details-faq"], { profiles: { chromium: [PHONE] }, layout: { expand: {} } });
    const closed = rowFor(rows, { route: "/layout/details-faq", profile: PHONE.name });
    assert.deepEqual(closed.findings, [], "closed, the FAQ is fine");
    const expanded = rowFor(rows, { route: "/layout/details-faq", profile: PHONE.name, variant: "expanded" });
    assert.ok(expanded, "an [expanded] row is recorded");
    assert.match(expanded.heading, /^\/layout\/details-faq \[expanded\] @ iphone-se/);
    assert.deepEqual(rulesOf(expanded), ["layout/horizontal-scroll", "layout/not-expanded", "layout/overflow"]);
    assert.deepEqual(
      findingsOf(expanded, "layout/overflow").map((f) => f.target.split(" ")[0]),
      ["div.wide"],
      "overlays stay closed unless layout.expand.overlays is set",
    );
    assert.match(findingsOf(expanded, "layout/not-expanded")[0].message, /NOT audited: summary «Locked answer»/);
  });

  it("opens aria-expanded overlays when asked, and never clicks a button that would submit a form", async () => {
    const rows = await sweep(["/layout/details-faq"], {
      profiles: { chromium: [PHONE] },
      layout: { expand: { overlays: true } },
    });
    const expanded = rowFor(rows, { route: "/layout/details-faq", profile: PHONE.name, variant: "expanded" });
    assert.deepEqual(
      findingsOf(expanded, "layout/overflow")
        .map((f) => f.target.split(" ")[0])
        .sort(),
      ["div#menu.menu", "div.wide"],
      describeRow(expanded),
    );
    assert.deepEqual(
      findingsOf(expanded, "layout/not-expanded").map((f) => f.target),
      ["summary «Locked answer»"],
      "the submit button is skipped, not tried",
    );
  });

  it("folds a width sweep into the width ranges where each finding appears", async () => {
    const rows = await sweep(["/layout/nav-li-links"], {
      profiles: { chromium: [LAPTOP] },
      layout: { widthSweep: { from: 320, to: 960, step: 160 } },
    });
    const swept = rows.find((r) => r.variant === "width-sweep");
    assert.ok(swept, "a [width sweep] row is recorded");
    assert.match(swept.heading, /^\/layout\/nav-li-links \[width sweep\] @ 320–960px step 160 \(chromium\)/);
    assert.deepEqual(rulesOf(swept), ["layout/tap-target"]);
    for (const f of swept.findings) assert.match(f.message, / @ 320–640px$/, "touch below 768 px only");
  });
});
