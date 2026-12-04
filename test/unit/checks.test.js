import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PNG } from "pngjs";
import { normalizeHref } from "../../src/commands/links.js";
import { perfFindings, summarize } from "../../src/commands/perf.js";
import { blocksEverything, seoFindings } from "../../src/commands/seo.js";
import { compareImages, imagesDiffer } from "../../src/lib/image-diff.js";
import { readSitemap } from "../../src/lib/sitemap.js";
import { cookieFindings } from "../../src/security/cookies.js";
import { cspFindings } from "../../src/security/csp.js";
import { headerFindings } from "../../src/security/headers.js";

const rules = (findings) => findings.map((f) => f.rule);
const budgets = { lcpMs: 2500, cls: 0.1, tbtMs: 200, fcpMs: 1800, pageWeightKb: null };
const metrics = (over = {}) => ({
  lcpMs: 1200,
  fcpMs: 800,
  cls: 0.01,
  tbtMs: 50,
  transferKb: 300,
  images: { oversized: [], withoutDimensions: [] },
  ...over,
});

describe("perf", () => {
  it("takes the median of every metric", () => {
    const m = summarize([metrics({ lcpMs: 3000 }), metrics({ lcpMs: 1000 }), metrics({ lcpMs: 2000 })]);
    assert.equal(m.lcpMs, 2000);
    assert.equal(summarize([metrics({ cls: 0.1 }), metrics({ cls: 0.3 })]).cls, 0.2);
  });

  it("flags metrics over budget and raises 'poor' values to error", () => {
    assert.deepEqual(perfFindings(metrics(), budgets), []);
    const over = perfFindings(metrics({ lcpMs: 3000, cls: 0.3, tbtMs: 250 }), budgets);
    assert.deepEqual(
      over.map((f) => [f.rule, f.severity]),
      [
        ["perf/lcp", "warning"],
        ["perf/cls", "error"],
        ["perf/tbt", "warning"],
      ],
    );
  });

  it("checks page weight only when budgeted, and reports image problems", () => {
    const heavy = metrics({
      transferKb: 900,
      images: {
        oversized: [{ target: "hero.jpg", natural: 4000, displayed: 375, dpr: 2 }],
        withoutDimensions: [{ target: "a.png" }],
      },
    });
    assert.deepEqual(rules(perfFindings(heavy, budgets)), ["perf/oversized-image", "perf/image-without-dimensions"]);
    assert.ok(rules(perfFindings(heavy, { ...budgets, pageWeightKb: 500 })).includes("perf/page-weight"));
  });
});

describe("seo", () => {
  const good = {
    title: "Pricing — Acme Analytics",
    description: "Simple pricing for teams of every size. Start free, upgrade when you need more seats and history.",
    canonicals: ["https://acme.test/pricing"],
    robots: "",
    lang: "en",
    viewport: "width=device-width, initial-scale=1",
    h1: 1,
    og: { title: "Pricing", description: "Simple pricing", image: "https://acme.test/og.png" },
    jsonLd: ['{"@context":"https://schema.org"}'],
  };

  it("accepts a complete head", () => {
    assert.deepEqual(seoFindings(good, {}, { expectIndexable: true }), []);
  });

  it("reports missing and malformed metadata", () => {
    const bad = {
      ...good,
      title: "",
      description: null,
      canonicals: ["/pricing"],
      lang: null,
      viewport: "width=device-width, user-scalable=no",
      h1: 2,
      og: { ...good.og, image: null },
      jsonLd: ["{ nope"],
    };
    assert.deepEqual(rules(seoFindings(bad, {}, { expectIndexable: true })), [
      "seo/title",
      "seo/meta-description",
      "seo/canonical",
      "seo/lang",
      "seo/viewport",
      "seo/h1",
      "seo/open-graph",
      "seo/structured-data",
    ]);
  });

  it("flags noindex from the meta tag or X-Robots-Tag only when the site should be indexable", () => {
    assert.deepEqual(rules(seoFindings({ ...good, robots: "noindex" }, {}, { expectIndexable: true })), [
      "seo/noindex",
    ]);
    assert.deepEqual(rules(seoFindings(good, { "x-robots-tag": "noindex" }, { expectIndexable: true })), [
      "seo/noindex",
    ]);
    assert.deepEqual(seoFindings({ ...good, robots: "noindex" }, {}, { expectIndexable: false }), []);
  });

  it("recognises a robots.txt that blocks the whole site", () => {
    assert.equal(blocksEverything("User-agent: *\nDisallow: /"), true);
    assert.equal(blocksEverything("User-agent: *\nDisallow: /admin"), false);
    assert.equal(blocksEverything("User-agent: BadBot\nDisallow: /\n\nUser-agent: *\nDisallow:"), false);
  });
});

describe("security", () => {
  const strong = {
    "strict-transport-security": "max-age=63072000",
    "content-security-policy": "default-src 'self'; frame-ancestors 'none'",
    "x-content-type-options": "nosniff",
    "referrer-policy": "strict-origin-when-cross-origin",
  };
  // Header values are judged in src/security/headers.js, the CSP in src/security/csp.js.
  const responseFindings = (headers, https) => [
    ...headerFindings(headers, { https, interactive: true }),
    ...cspFindings({ header: headers["content-security-policy"] }),
  ];

  it("accepts a hardened response", () => {
    assert.deepEqual(responseFindings(strong, true), []);
  });

  it("reports each missing header, and HSTS only over HTTPS", () => {
    assert.deepEqual(rules(responseFindings({}, true)).sort(), [
      "security/content-type-options",
      "security/csp",
      "security/frame-options",
      "security/hsts",
      "security/referrer-policy",
    ]);
    assert.ok(!rules(responseFindings({}, false)).includes("security/hsts"));
  });

  it("accepts X-Frame-Options instead of frame-ancestors", () => {
    const headers = { ...strong, "content-security-policy": "default-src 'self'", "x-frame-options": "DENY" };
    assert.deepEqual(responseFindings(headers, true), []);
  });

  it("checks cookie flags, HttpOnly only for session-like names", () => {
    const set = (cookie) => ({ url: "https://app.test/", cookie: { maxAge: null, expires: null, ...cookie } });
    const findings = cookieFindings(
      [
        set({ name: "session_id", secure: false, httpOnly: false, sameSite: "None" }),
        set({ name: "theme", secure: true, httpOnly: false, sameSite: "Lax" }),
      ],
      { https: true },
    );
    assert.equal(findings.length, 1);
    assert.match(findings[0].message, /no Secure, no HttpOnly, SameSite=None without Secure/);
  });
});

describe("links", () => {
  it("normalizes hrefs: drops fragments and non-HTTP schemes", () => {
    assert.equal(normalizeHref("https://a.test/x#top"), "https://a.test/x");
    for (const skip of ["mailto:a@b.c", "tel:123", "javascript:void(0)", "data:text/plain,x", ""])
      assert.equal(normalizeHref(skip), null, skip);
  });

  it("reads sitemap indexes and maps production URLs onto the server under test", async () => {
    // The child sitemap named on the production host is read from the server under test.
    const files = {
      "http://127.0.0.1:3000/sitemap.xml":
        "<sitemapindex><sitemap><loc>https://prod.test/pages.xml</loc></sitemap></sitemapindex>",
      "http://127.0.0.1:3000/pages.xml":
        "<urlset><url><loc>https://prod.test/</loc></url><url><loc> https://prod.test/a?b=1&amp;c=2 </loc></url></urlset>",
    };
    const fetchImpl = async (url) => ({
      ok: url in files,
      status: url in files ? 200 : 404,
      text: async () => files[url],
    });
    assert.deepEqual(await readSitemap("http://127.0.0.1:3000", fetchImpl), ["/", "/a?b=1&c=2"]);
  });
});

describe("image diff", () => {
  const png = (width, height, rgba) => {
    const image = new PNG({ width, height });
    for (let i = 0; i < width * height; i++) image.data.set(rgba, i * 4);
    return PNG.sync.write(image);
  };

  it("counts differing pixels and reports size changes", () => {
    const white = png(10, 10, [255, 255, 255, 255]);
    const black = png(10, 10, [0, 0, 0, 255]);
    assert.equal(compareImages(white, white).diffPixels, 0);
    assert.equal(compareImages(white, black).ratio, 1);
    assert.equal(compareImages(white, png(10, 11, [255, 255, 255, 255])).sameSize, false);
    assert.equal(imagesDiffer(white, black), true);
    assert.equal(imagesDiffer(white, white), false);
  });

  /** A white 60x40 image with a dark 20x10 block at (x, y), and an optional second block. */
  const scene = (x, y, extra = null) => {
    const image = new PNG({ width: 60, height: 40 });
    image.data.fill(255);
    const paint = (bx, by, w, h) => {
      for (let j = by; j < by + h; j++)
        for (let i = bx; i < bx + w; i++) image.data.set([20, 20, 20, 255], (j * 60 + i) * 4);
    };
    paint(x, y, 20, 10);
    if (extra) paint(...extra);
    return PNG.sync.write(image);
  };

  it("tells content moved by one pixel (edges only) from changed content", () => {
    const moved = compareImages(scene(10, 10), scene(11, 10));
    assert.ok(moved.diffPixels > 0);
    assert.equal(moved.subPixelShift, true);
    const changed = compareImages(scene(10, 10), scene(10, 10, [40, 25, 10, 10]));
    assert.equal(changed.subPixelShift, false);
  });
});
