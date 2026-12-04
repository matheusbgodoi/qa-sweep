/** CSP parsing and the effective script policy (D10, G31, G130). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  cspFindings,
  effectiveScriptSources,
  frameAncestorsVerdict,
  parseCsp,
  policyNonces,
} from "../../src/security/csp.js";

const ids = (findings) => findings.map((f) => f.rule);

describe("parseCsp", () => {
  it("splits multiple policies on commas and newlines; the first directive wins", () => {
    const policies = parseCsp("default-src 'self'; script-src 'none'; SCRIPT-SRC *, img-src *\nobject-src 'none'");
    assert.equal(policies.length, 3);
    assert.deepEqual(policies[0].directives.get("script-src"), ["'none'"]);
    assert.deepEqual([...policies[1].directives.keys()], ["img-src"]);
  });

  it("keeps nonce and hash values case-sensitive, keywords lower-cased", () => {
    const [policy] = parseCsp("script-src 'NONCE-AbC123' 'SHA256-XyZ=' 'Self'");
    assert.deepEqual(policy.directives.get("script-src"), ["'nonce-AbC123'", "'sha256-XyZ='", "'self'"]);
    assert.deepEqual(policyNonces([policy]), ["AbC123"]);
  });

  it("drops directives a <meta> policy cannot set", () => {
    const [policy] = parseCsp("default-src 'self'; frame-ancestors 'none'; report-uri /r; sandbox", "meta");
    assert.deepEqual([...policy.directives.keys()], ["default-src"]);
  });

  it("follows the CSP3 script fallback: script-src-elem → script-src → default-src", () => {
    const sources = (value) => effectiveScriptSources(parseCsp(value)[0]);
    assert.deepEqual(sources("default-src 'self'; script-src https://cdn.test; script-src-elem 'none'"), ["'none'"]);
    assert.deepEqual(sources("default-src 'self'; script-src https://cdn.test"), ["https://cdn.test"]);
    assert.deepEqual(sources("default-src 'self'"), ["'self'"]);
    assert.equal(sources("img-src *"), null);
  });

  it("judges frame-ancestors from the header only", () => {
    assert.equal(frameAncestorsVerdict(""), "absent");
    assert.equal(frameAncestorsVerdict("default-src 'self'"), "absent");
    assert.equal(frameAncestorsVerdict("frame-ancestors 'none'"), "restricts");
    assert.equal(frameAncestorsVerdict("frame-ancestors *"), "allows-any");
    assert.equal(frameAncestorsVerdict("frame-ancestors data: https:"), "allows-any");
  });
});

describe("cspFindings", () => {
  it("reports a missing CSP, and says so when only Report-Only is sent", () => {
    assert.deepEqual(ids(cspFindings({})), ["security/csp"]);
    const [reportOnly] = cspFindings({ reportOnly: "default-src 'self'" });
    assert.equal(reportOnly.rule, "security/csp");
    assert.match(reportOnly.message, /nothing is enforced/);
  });

  it("accepts a meta CSP as partial, not missing (D10)", () => {
    assert.deepEqual(ids(cspFindings({ meta: ["default-src 'self'"] })), ["security/csp-meta-only"]);
  });

  it("flags a CSP that restricts no scripts (frame-ancestors or upgrade-insecure-requests only)", () => {
    for (const header of ["upgrade-insecure-requests", "frame-ancestors 'none'", "img-src 'self', style-src 'self'"])
      assert.deepEqual(ids(cspFindings({ header })), ["security/csp-no-script-restriction"], header);
  });

  it("ignores 'unsafe-inline' when a nonce, hash or 'strict-dynamic' is present", () => {
    assert.deepEqual(ids(cspFindings({ header: "script-src 'self' 'unsafe-inline'; object-src 'none'" })), [
      "security/csp-unsafe-inline",
    ]);
    for (const extra of ["'nonce-r4nd0m'", "'sha256-abc='", "'strict-dynamic'"])
      assert.ok(
        !ids(
          cspFindings({ header: `script-src 'self' 'unsafe-inline' ${extra}; object-src 'none'; base-uri 'none'` }),
        ).includes("security/csp-unsafe-inline"),
        extra,
      );
  });

  it("evaluates header and meta together: hashes in the meta neutralise the header's 'unsafe-inline' (G130)", () => {
    const findings = cspFindings({
      header: "script-src 'self' 'unsafe-inline'; object-src 'none'",
      meta: ["script-src 'self' 'sha256-abc='; base-uri 'self'"],
    });
    assert.deepEqual(ids(findings), []);
  });

  it("reports wildcard script sources unless every one is neutralised", () => {
    const [wildcard] = cspFindings({ header: "script-src https:; object-src 'none'" });
    assert.equal(wildcard.rule, "security/csp-wildcard-script");
    assert.match(wildcard.message, /https:/);
    assert.deepEqual(
      ids(cspFindings({ header: "script-src 'strict-dynamic' 'nonce-a' https:; object-src 'none'; base-uri 'none'" })),
      [],
    );
    assert.deepEqual(
      ids(cspFindings({ header: "script-src *; object-src 'none', script-src 'self'" })),
      [],
      "another policy restricts hosts",
    );
  });

  it("keeps hardening notes in one info finding", () => {
    const [hardening] = cspFindings({ header: "script-src 'nonce-a' 'unsafe-eval'" });
    assert.equal(hardening.rule, "security/csp-hardening");
    assert.equal(hardening.severity, "info");
    assert.match(hardening.message, /object-src/);
    assert.match(hardening.message, /base-uri/);
    assert.match(hardening.message, /unsafe-eval/);
    assert.deepEqual(ids(cspFindings({ header: "default-src 'self'" })), [], "default-src 'self' restricts plugins");
  });

  it("never fails the default failOn: the quality rules are info, only the absent restriction is a warning", () => {
    const severities = cspFindings({ header: "script-src * 'unsafe-inline' 'unsafe-eval'" }).map((f) => f.severity);
    assert.ok(
      severities.every((s) => s === "info"),
      severities.join(),
    );
  });
});
