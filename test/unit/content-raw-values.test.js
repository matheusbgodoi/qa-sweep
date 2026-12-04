import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { rawValueFindings, rawValueKinds } from "../../src/probes/raw-values.js";

describe("rawValueKinds (G97)", () => {
  const positives = [
    ["Count: undefined items", "undefined"],
    ["undefined", "undefined"],
    ["Hello, undefined!", "undefined"],
    ["Total NaN", "NaN"],
    ["Owner: [object Object]", "object-object"],
    ["Invalid Date", "invalid-date"],
    ["Hi {{ user.name }}", "template"],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a literal template leftover is the input under test.
    ["Hi ${name}", "template"],
    ["Showing %d results", "printf"],
    ["Hello %s", "printf"],
    ["0.30000000000000004", "float-artifact"],
    ["Total 3.3000000000000003 kg", "float-artifact"],
    ["1.0999999999999999", "float-artifact"],
    ["Tom &amp; Jerry", "escaped-entity"],
    ["a &lt; b", "escaped-entity"],
    ["It&#39;s here", "escaped-entity"],
    ["This is **bold** text", "markdown"],
    ["Jos�", "replacement-char"],
    ["\uD83D", "lone-surrogate"],
    ["CafÃ© da manhÃ£", "mojibake"],
    ["Itâ€™s", "mojibake"],
    ["Â© 2026", "mojibake"],
    ["ÃŠ cp1252", "mojibake"],
    ["checkout.button.label", "i18n-key"],
    ["errors.form.required_field", "i18n-key"],
  ];
  for (const [text, kind] of positives)
    it(`flags ${JSON.stringify(text)} as ${kind}`, () =>
      assert.ok(rawValueKinds(text).includes(kind), rawValueKinds(text)));

  const negatives = [
    "www.example.com",
    "acme.com.br",
    "docs.example.org",
    "app.bundle.min.js",
    "report.final.pdf",
    "Undefined Behaviour (a band name)",
    "undefinedness",
    "Nana and Nan",
    "Banana",
    "50% off",
    "100%sure",
    "0.000000000000000001 ETH",
    "3.14159265358979",
    "12345678901234567890",
    "1.2.3",
    "v1.2.3",
    "Tom & Jerry",
    "2 * 3 * 4",
    "São Paulo",
    "NÃO",
    "ÂME",
    "Settings",
    "price: $5",
    "{ not a template }",
    "👩🏽‍💻 Priya",
  ];
  for (const text of negatives)
    it(`leaves ${JSON.stringify(text)} alone`, () => assert.deepEqual(rawValueKinds(text), []));
});

describe("rawValueFindings", () => {
  it("one content/raw-value warning per pattern and element, at most five per row", () => {
    const leaves = [
      { text: "undefined", label: "span.name" },
      { text: "undefined", label: "span.name" },
      { text: "NaN", label: "td.total" },
      { text: "checkout.button.label", label: "button" },
      { text: "Itâ€™s", label: "p" },
      { text: "[object Object]", label: "div.owner" },
      { text: "Invalid Date", label: "time" },
      { text: "Hello", label: "p.ok" },
    ];
    const findings = rawValueFindings(leaves);
    assert.equal(findings.length, 5);
    for (const f of findings) {
      assert.equal(f.rule, "content/raw-value");
      assert.equal(f.severity, "warning");
    }
    assert.equal(findings[0].target, "undefined span.name");
    assert.match(findings[0].message, /raw value "undefined" \(undefined\) in span\.name/);
  });

  it("finds nothing in clean text", () => {
    assert.deepEqual(rawValueFindings([{ text: "All good", label: "p" }]), []);
  });
});
