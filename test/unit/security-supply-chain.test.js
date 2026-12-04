/** Compromised hosts, unpinned CDN URLs and SRI (G40). Pure: no request is made. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { supplyChainFindings } from "../../src/security/supply-chain.js";

const PAGE = "https://shop.test/checkout";
const script = (url, extra = {}) => ({ url, integrity: "", crossOrigin: null, kind: "script", ...extra });
const judge = (...resources) => supplyChainFindings(resources, PAGE).map((f) => `${f.rule} ${f.severity}`);

describe("security supply chain", () => {
  it("flags hosts that served malware (polyfill.io incident), subdomains included", () => {
    for (const url of [
      "https://polyfill.io/v3/polyfill.min.js",
      "https://cdn.polyfill.io/v3/polyfill.min.js?features=fetch",
      "https://cdn.bootcss.com/jquery/3.4.1/jquery.min.js",
      "https://cdn.staticfile.org/vue/2.6.14/vue.min.js",
    ])
      assert.deepEqual(judge(script(url)), ["security/compromised-script-host error"], url);
    assert.deepEqual(judge(script("https://polyfill-fastly.io.example.test/x.js")), []);
  });

  it("flags unpkg / jsDelivr URLs that can change", () => {
    const moving = [
      "https://unpkg.com/react/umd/react.production.min.js",
      "https://unpkg.com/react@latest/umd/react.production.min.js",
      "https://unpkg.com/@scope/widget/dist/w.js",
      "https://cdn.jsdelivr.net/npm/alpinejs@3/dist/cdn.min.js",
      "https://cdn.jsdelivr.net/npm/lodash@^4.17.0/lodash.min.js",
      "https://cdn.jsdelivr.net/gh/user/repo/dist/x.js",
      "https://cdn.jsdelivr.net/gh/user/repo@main/dist/x.js",
    ];
    for (const url of moving) assert.deepEqual(judge(script(url)), ["security/unpinned-cdn-script warning"], url);
  });

  it("asks for SRI on pinned static-library files, and nothing of loaders that cannot use it", () => {
    assert.deepEqual(judge(script("https://cdn.jsdelivr.net/npm/alpinejs@3.14.1/dist/cdn.min.js")), [
      "security/sri-missing info",
    ]);
    assert.deepEqual(
      judge(
        script("https://unpkg.com/@scope/widget@1.2.3/dist/w.js", { integrity: "sha384-x", crossOrigin: "anonymous" }),
      ),
      [],
    );
    assert.deepEqual(judge(script("https://cdnjs.cloudflare.com/ajax/libs/jquery/3.7.1/jquery.min.js")), [
      "security/sri-missing info",
    ]);
    for (const loader of ["https://js.stripe.com/v3/", "https://www.googletagmanager.com/gtm.js?id=GTM-X"])
      assert.deepEqual(judge(script(loader)), [], loader);
  });

  it("warns that integrity without crossorigin blocks a cross-origin file", () => {
    const findings = supplyChainFindings(
      [script("https://code.jquery.com/jquery-3.7.1.min.js", { integrity: "sha384-abc" })],
      PAGE,
    );
    assert.deepEqual(
      findings.map((f) => `${f.rule} ${f.severity}`),
      ["security/sri-missing warning"],
    );
    assert.match(findings[0].message, /browser blocks it/);
  });

  it("leaves same-origin files and stylesheets from pinned URLs alone", () => {
    assert.deepEqual(judge(script("https://shop.test/assets/app.js")), []);
    assert.deepEqual(
      judge({
        ...script("https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css"),
        kind: "stylesheet",
        integrity: "sha384-a",
        crossOrigin: "",
      }),
      [],
    );
  });
});
