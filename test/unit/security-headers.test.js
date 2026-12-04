/** Header values, not presence (D9), the localhost downgrade (D12) and version disclosure (G49). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  disclosedVersions,
  downgradeLocalHeaderFindings,
  frameOptionsFindings,
  headerFindings,
  hstsFindings,
  localHeadersFinding,
  referrerPolicyFindings,
  versionDisclosureFindings,
} from "../../src/security/headers.js";

const brief = (findings) => findings.map((f) => `${f.rule} ${f.severity}`);

describe("security headers: HSTS", () => {
  const cases = [
    [undefined, ["security/hsts warning"], /missing/],
    ["max-age=0", ["security/hsts warning"], /HSTS disabled/],
    ["max-age=0; includeSubDomains", ["security/hsts warning"], /HSTS disabled/],
    ["includeSubDomains", ["security/hsts warning"], /no max-age/],
    ["max-age=86400", ["security/hsts info"], /under 180 days/],
    ['max-age="31536000"; preload', [], null],
    ["max-age=15552000", [], null],
  ];
  for (const [value, expected, message] of cases)
    it(`Strict-Transport-Security: ${value ?? "(absent)"}`, () => {
      const findings = hstsFindings(value);
      assert.deepEqual(brief(findings), expected);
      if (message) assert.match(findings[0].message, message);
    });

  it("is only judged over https", () => {
    assert.deepEqual(
      brief(
        headerFindings(
          { "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "no-referrer" },
          { https: false, interactive: true },
        ),
      ),
      [],
    );
  });
});

describe("security headers: clickjacking", () => {
  const judge = (headers, interactive = true) => brief(frameOptionsFindings(headers, interactive));

  it("accepts DENY and SAMEORIGIN, in any case", () => {
    assert.deepEqual(judge({ "x-frame-options": "deny" }), []);
    assert.deepEqual(judge({ "x-frame-options": "SAMEORIGIN" }), []);
    assert.deepEqual(judge({ "x-frame-options": "SAMEORIGIN, SAMEORIGIN" }), [], "a repeated identical value");
  });

  it("treats ALLOW-FROM and conflicting values as absent", () => {
    const [allowFrom] = frameOptionsFindings({ "x-frame-options": "ALLOW-FROM https://partner.test" }, true);
    assert.equal(allowFrom.rule, "security/frame-options");
    assert.match(allowFrom.message, /ignored by browsers/);
    assert.deepEqual(judge({ "x-frame-options": "DENY\nSAMEORIGIN" }), ["security/frame-options warning"]);
  });

  it("treats frame-ancestors * or a bare scheme as absent, even with a valid X-Frame-Options", () => {
    for (const csp of [
      "frame-ancestors *",
      "default-src 'self'; frame-ancestors https:",
      "frame-ancestors https://*",
    ]) {
      const findings = frameOptionsFindings({ "content-security-policy": csp, "x-frame-options": "DENY" }, true);
      assert.deepEqual(brief(findings), ["security/frame-options warning"], csp);
      assert.match(findings[0].message, /overrides X-Frame-Options/);
    }
  });

  it("accepts a restrictive frame-ancestors in any of several policies", () => {
    assert.deepEqual(judge({ "content-security-policy": "frame-ancestors 'none'" }), []);
    assert.deepEqual(judge({ "content-security-policy": "frame-ancestors *, frame-ancestors 'self'" }), []);
    assert.deepEqual(judge({ "content-security-policy": "default-src 'self'\nframe-ancestors https://app.test" }), []);
  });

  it("is a warning only where there is something to click into", () => {
    assert.deepEqual(judge({}, true), ["security/frame-options warning"]);
    assert.deepEqual(judge({}, false), ["security/frame-options info"]);
  });
});

describe("security headers: Referrer-Policy and nosniff", () => {
  it("grades the policy browsers actually use (the last known token)", () => {
    assert.deepEqual(brief(referrerPolicyFindings(undefined)), ["security/referrer-policy info"]);
    assert.deepEqual(brief(referrerPolicyFindings("unsafe-url")), ["security/referrer-policy warning"]);
    assert.deepEqual(brief(referrerPolicyFindings("no-referrer-when-downgrade")), ["security/referrer-policy info"]);
    assert.deepEqual(brief(referrerPolicyFindings("unsafe-url, strict-origin-when-cross-origin")), []);
    assert.deepEqual(brief(referrerPolicyFindings("no-referrer, made-up-token")), []);
  });

  it("wants nosniff", () => {
    const base = { "x-frame-options": "DENY", "referrer-policy": "no-referrer" };
    assert.deepEqual(
      brief(headerFindings({ ...base, "x-content-type-options": "NoSniff" }, { https: false, interactive: true })),
      [],
    );
    assert.deepEqual(
      brief(headerFindings({ ...base, "x-content-type-options": "sniff" }, { https: false, interactive: true })),
      ["security/content-type-options warning"],
    );
  });
});

describe("security headers: local hosts (D12)", () => {
  it("downgrades only the platform header rules, and counts them", () => {
    const findings = [
      ...headerFindings({}, { https: true, interactive: true }),
      { rule: "security/cookie-flags", severity: "warning", message: "cookie sid: no HttpOnly" },
      { rule: "security/secret-in-bundle", severity: "error", message: "x" },
    ];
    const { findings: local, downgraded } = downgradeLocalHeaderFindings(findings);
    assert.equal(downgraded, 3, "hsts, content-type-options, frame-options (referrer-policy was already info)");
    assert.deepEqual(
      local.filter((f) => f.severity !== "info").map((f) => f.rule),
      ["security/cookie-flags", "security/secret-in-bundle"],
    );
    const note = localHeadersFinding(downgraded);
    assert.equal(note.rule, "security/local-headers");
    assert.equal(note.severity, "info");
    assert.match(note.message, /verify on the deployed URL/);
  });
});

describe("security headers: version disclosure (G49)", () => {
  it("reports headers with a version number only", () => {
    const disclosed = disclosedVersions({
      server: "Apache/2.4.41 (Ubuntu)",
      "x-powered-by": "Next.js",
      "x-aspnet-version": "4.0.30319",
      "x-generator": "Drupal",
    });
    assert.deepEqual(
      disclosed.map((d) => d.header),
      ["server", "x-aspnet-version"],
    );
    const findings = versionDisclosureFindings(new Map([["https://app.test", disclosed]]));
    assert.deepEqual(brief(findings), ["security/version-disclosure info", "security/version-disclosure info"]);
    assert.match(findings[0].message, /https:\/\/app\.test sends server: Apache\/2\.4\.41/);
  });
});
