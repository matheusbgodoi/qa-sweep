/** CSP violation events → findings (G30, L4). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mergeConfig } from "../../src/lib/config.js";
import { cspViolationFindings, cspViolationsSignal } from "../../src/signals/csp-violations.js";

const violation = (over) => ({
  effectiveDirective: "img-src",
  blockedURI: "https://images.vendor.test/a.png",
  disposition: "enforce",
  sourceFile: "",
  lineNumber: 0,
  sample: "",
  ...over,
});

describe("security CSP violations", () => {
  it("splits enforced blocks from Report-Only reports, one finding per directive and origin", () => {
    const findings = cspViolationFindings(
      [
        violation({}),
        violation({ blockedURI: "https://images.vendor.test/b.png" }),
        violation({
          effectiveDirective: "script-src-elem",
          blockedURI: "inline",
          sample: "alert(1)",
          sourceFile: "https://app.test/?x=1",
          lineNumber: 4,
        }),
        violation({ effectiveDirective: "connect-src", blockedURI: "https://api.app.test/v1", disposition: "report" }),
      ],
      { pageUrl: "https://app.test/" },
    );
    assert.deepEqual(
      findings.map((f) => [f.rule, f.severity, f.target]),
      [
        ["security/csp-blocked", "error", "img-src https://images.vendor.test"],
        ["security/csp-blocked", "error", "script-src-elem inline"],
        ["security/csp-report-only", "warning", "connect-src https://api.app.test"],
      ],
    );
    assert.match(findings[1].message, /\(from https:\/\/app\.test\/:4\) — "alert\(1\)"/);
  });

  it("ignores the Vercel preview toolbar on *.vercel.app only", () => {
    const toolbar = [
      violation({ blockedURI: "https://vercel.live/_next-live/feedback.js", effectiveDirective: "script-src-elem" }),
    ];
    assert.deepEqual(cspViolationFindings(toolbar, { pageUrl: "https://shop-git-x.vercel.app/" }), []);
    assert.equal(cspViolationFindings(toolbar, { pageUrl: "https://shop.test/" }).length, 1);
  });

  it("is on by default, follows security.cspViolations, and never collects in the a11y phase", async () => {
    assert.equal(cspViolationsSignal.enabled(mergeConfig({})), true);
    assert.equal(cspViolationsSignal.enabled(mergeConfig({ security: { cspViolations: false } })), false);
    const page = { addInitScript: async () => assert.fail("a11y injects styles: the listener must not be attached") };
    const attached = await cspViolationsSignal.attach(page, { phase: "a11y", baseUrl: "https://app.test" });
    assert.deepEqual(await attached.collect(), []);
  });
});
