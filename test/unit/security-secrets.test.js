/**
 * Secrets in shipped JavaScript (G38, G123). Every value here is SYNTHETIC
 * and assembled at runtime from fragments, so the repository never contains
 * a string that looks like a real credential.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { redact, redactSecrets, scanForSecrets, secretFinding } from "../../src/security/secrets.js";

const join = (...parts) => parts.join("");
const b64url = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const jwt = (payload) =>
  `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url(payload)}.${join("s1gnatureS1gnature", "Xy_Z-0")}`;

/** provider → a synthetic value that must be found. */
const POSITIVES = {
  "Stripe live secret key": join("sk_", "live_", "0123456789abcdef0123456789abcdef"),
  "Stripe test secret key": join("sk_", "test_", "0123456789abcdef0123456789abcdef"),
  "GitHub token": join("ghp_", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"),
  "Slack token": join("xoxb-", "123456789012-1234567890123-", "AbCdEfGhIjKlMnOpQrStUvWx"),
  "Slack webhook": join("https://hooks.slack.com/services/", "T0123ABCD/B0123ABCD/", "AbCdEfGhIjKlMnOpQrStUvWx"),
  "private key": join(
    "-----BEGIN ",
    "PRIVATE KEY-----\\n",
    "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7",
    "q8vR2mN5tW1xY4bC7dF0gH3jK6lP9sQ2",
  ),
  "Anthropic API key": join(
    "sk-ant-",
    "api03-",
    "Ab1Cd2Ef3Gh4Ij5Kl6Mn7Op8Qr9St0Uv1Wx2Yz3",
    "Ab1Cd2Ef3Gh4Ij5Kl6Mn7Op8Qr9St0Uv1Wx2Yz3",
    "Ab1Cd2Ef3Gh4",
  ),
  "OpenAI API key": join("sk-", "proj-", "Ab1Cd2Ef3Gh4Ij5Kl6Mn7Op8Qr9St0Uv1Wx2Yz3Ab1Cd2Ef"),
  "SendGrid API key": join("SG", ".", "Ab1Cd2Ef3Gh4Ij5Kl6Mn7O", ".", "Ab1Cd2Ef3Gh4Ij5Kl6Mn7Op8Qr9St0Uv1Wx2Yz3Ab1C"),
  "npm token": join("npm_", "Ab1Cd2Ef3Gh4Ij5Kl6Mn7Op8Qr9St0Uv1Wx2"),
  "Supabase service_role JWT": jwt({ iss: "supabase", role: "service_role" }),
};

describe("secret patterns", () => {
  for (const [provider, value] of Object.entries(POSITIVES))
    it(`finds a ${provider} in minified code`, () => {
      const text = `!function(){var e="${value}",t=e+1;window.cfg={k:e}}();`;
      const hits = scanForSecrets(text, "https://app.test/assets/index-abc.js");
      assert.deepEqual(
        hits.map((h) => h.provider),
        [provider],
      );
      assert.equal(hits[0].offset, text.indexOf(value));
      assert.equal(hits[0].length, value.length);
    });

  it("grades by risk: live keys error, test keys info, user-scoped GitHub tokens are named as such", () => {
    const severityOf = (value) => scanForSecrets(`"${value}"`, "f")[0].severity;
    assert.equal(severityOf(POSITIVES["Stripe live secret key"]), "error");
    assert.equal(severityOf(POSITIVES["Stripe test secret key"]), "info");
    const [user] = scanForSecrets(`"${join("gho_", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8")}"`, "f");
    assert.equal(user.note, "user-scoped token");
  });

  it("raises an AWS key id to error only with a secret access key nearby", () => {
    const keyId = join("AKIA", "Q3EGRTVZJ4XNMBWP");
    const secret = join("Zq8vR2mN5t", "W1xY4bC7dF", "0gH3jK6lP9", "sQ2uV5wX8y");
    assert.equal(scanForSecrets(`{id:"${keyId}"}`, "f")[0].severity, "warning");
    assert.equal(scanForSecrets(`{id:"${keyId}",secret:"${secret}"}`, "f")[0].severity, "error");
  });

  it("reports an AWS secret access key named as one, with no key id nearby, as an error", () => {
    const secret = join("Zq8vB3nL5m", "K2pR7tX9wY", "4cH6jF1dG0", "sA3eU8iO2u");
    for (const text of [
      `!function(){var c={AWS_SECRET_ACCESS_KEY:"${secret}"}}();`,
      `AWS_SECRET_ACCESS_KEY="${secret}"`,
      `{secretAccessKey:"${secret}",region:"eu"}`,
    ]) {
      const hits = scanForSecrets(text, "https://app.test/assets/app2.js");
      assert.deepEqual(
        hits.map((h) => [h.provider, h.severity, h.offset, h.length]),
        [["AWS secret access key", "error", text.indexOf(secret), 40]],
        text,
      );
      assert.ok(!JSON.stringify(hits.map(secretFinding)).includes(secret.slice(4, -4)), "redacted in the finding");
    }
    for (const quiet of [
      `checksum ${secret}`,
      `secretAccessKey:"${"abcdefghij".repeat(4)}"`,
      `secretAccessKey:"${join("YOUR_SECRET", "_ACCESS_KEY_", "GOES_HERE_PLEASE_X")}"`,
      `AWS_SECRET_ACCESS_KEY="${"x".repeat(40)}"`,
    ])
      assert.deepEqual(scanForSecrets(quiet, "f"), [], quiet);
  });

  it("ignores placeholders, the public anon JWT and bare PEM markers in crypto libraries", () => {
    const quiet = [
      join("sk_", "live_", "xxxxxxxxxxxxxxxxxxxxxxxx"),
      join("AKIA", "IOSFODNN7", "EXAMPLE"),
      join("ghp_", "a".repeat(36)),
      join("sk_", "live_", "your_key_goes_here_000000000"),
      jwt({ iss: "supabase", role: "anon" }),
      'var PEM="-----BEGIN RSA PRIVATE KEY-----";',
      "npm_install_dependencies_for_the_project_now",
    ];
    for (const text of quiet) assert.deepEqual(scanForSecrets(text, "f"), [], text);
  });
});

describe("redaction", () => {
  it("keeps 4 + 4 characters", () => {
    assert.equal(redact(join("sk_", "live_", "0123456789abcdefWXYZ")), "sk_l…WXYZ");
  });

  it("never lets a secret value reach a finding (serialised, as every reporter sees it)", () => {
    const bundle = Object.values(POSITIVES)
      .map((value, i) => `var k${i}="${value}";`)
      .join("\n");
    const findings = scanForSecrets(bundle, "https://app.test/assets/app.js").map(secretFinding);
    assert.equal(findings.length, Object.keys(POSITIVES).length);
    const serialised = JSON.stringify(findings);
    for (const value of Object.values(POSITIVES)) {
      assert.ok(!serialised.includes(value), `leaked ${redact(value)}`);
      assert.ok(!serialised.includes(value.slice(4, -4)), `leaked the middle of ${redact(value)}`);
    }
    assert.ok(findings.every((f) => f.rule === "security/secret-in-bundle"));
    assert.match(findings[0].message, /rotate it/);
  });
});

describe("redactSecrets", () => {
  it("redacts the AWS secret access key next to a key id, not only the id", () => {
    const keyId = join("AKIA", "Z7QW3RTY5UIO2PAS");
    const secret = join("Zq8vB3nL5m", "K2pR7tX9wY", "4cH6jF1dG0", "sA3eU8iO2u");
    const out = redactSecrets(`auth failed ${keyId} secret=${secret} region=eu`);
    assert.ok(!out.includes(keyId), out);
    assert.ok(!out.includes(secret.slice(4, -4)), out);
    assert.match(out, /region=eu$/);
  });

  it("redacts an AWS secret access key named as one, without a key id nearby", () => {
    const secret = join("Zq8vB3nL5m", "K2pR7tX9wY", "4cH6jF1dG0", "sA3eU8iO2u");
    for (const text of [
      `AWS_SECRET_ACCESS_KEY=${secret}`,
      `aws_secret_access_key = "${secret}"`,
      `{"secretAccessKey":"${secret}","region":"eu"}`,
      `config: SecretAccessKey: '${secret}'`,
    ]) {
      const out = redactSecrets(text);
      assert.ok(!out.includes(secret.slice(4, -4)), out);
    }
    const unnamed = `checksum ${secret}`;
    assert.equal(redactSecrets(unnamed), unnamed, "a lone 40-character value is not assumed to be a key");
  });

  it("redacts a key cut by a truncation (the rest of its length is missing)", () => {
    const token = POSITIVES["GitHub token"];
    for (const cut of [token.slice(0, 24), `«${token.slice(0, 28)}»`, `${token.slice(0, 35)} ‖ next error`]) {
      const out = redactSecrets(`console: request failed with ${cut}`);
      assert.ok(!out.includes(token.slice(4, 20)), out);
    }
    const stripe = POSITIVES["Stripe live secret key"].slice(0, 20);
    assert.ok(!redactSecrets(`key ${stripe}`).includes(stripe.slice(8)), "a cut Stripe key");
  });

  it("leaves ordinary words with a token-like start alone", () => {
    for (const text of ["npm_package_version", "sk-ant", "ghp_", "SG.label"]) assert.equal(redactSecrets(text), text);
  });
});

describe("run-wide redaction", () => {
  it("no output file and no console line carries a secret another finding copied", async () => {
    const { mkdtempSync, readdirSync, readFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const { mergeConfig } = await import("../../src/lib/config.js");
    const { createRun, finalizeRun, recordSection } = await import("../../src/lib/report.js");
    const { finding } = await import("../../src/lib/rules.js");
    const key = POSITIVES["Stripe live secret key"];
    const config = {
      ...mergeConfig({ baseUrl: "https://app.example.com", reporters: ["html", "junit", "sarif", "github"] }),
      outDir: mkdtempSync(path.join(tmpdir(), "qa-sweep-redact-")),
    };
    const run = createRun(config);
    const lines = [];
    const log = (line) => lines.push(String(line));
    const message = `console error: init failed for key ${key}`;
    recordSection(
      run,
      {
        command: "layout",
        name: "layout-chromium",
        title: "Layout (chromium)",
        rows: [
          {
            heading: "/ @ phone (chromium)",
            route: "/",
            profile: "phone",
            engine: "chromium",
            findings: [finding("page/console-error", message, { target: message })],
            raw: { signals: { console: [{ text: message }] } },
          },
        ],
      },
      log,
    );
    finalizeRun(run, {
      log,
      env: { GITHUB_ACTIONS: "true", GITHUB_STEP_SUMMARY: path.join(config.outDir, "summary.md") },
    });
    const files = readdirSync(config.outDir).filter((file) => /\.(json|md|html|xml|sarif)$/.test(file));
    assert.ok(files.length >= 5, files.join(", "));
    for (const file of files)
      assert.ok(!readFileSync(path.join(config.outDir, file), "utf8").includes(key), `${file} carries the key`);
    assert.ok(!lines.join("\n").includes(key), "the console carries the key");
    assert.match(lines.join("\n"), new RegExp(redact(key).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  });
});
