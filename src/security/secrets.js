/**
 * Credentials shipped to the browser (G38, G123): provider-prefixed,
 * word-bounded patterns only, so minified code does not match by chance.
 *
 * SAFETY: a secret value never leaves this module. `scanForSecrets` returns
 * redacted hits (first 4 + last 4 characters, length, file, offset); findings
 * are built from those. Other findings and raw evidence that copied the value
 * (a console error printing the key) go through `redactSecretsDeep` in
 * recordSection, so no reporter (results.json, HTML, SARIF, annotations, the
 * console) prints it either.
 *
 * Not implemented on purpose: the "markup echo" probe of G123 (typing an XSS
 * payload into forms) — it is an active attack payload and qa-sweep stays
 * non-destructive.
 */
import { finding } from "../lib/rules.js";

/**
 * @typedef {{ provider: string, severity: "error"|"warning"|"info", redacted: string, length: number,
 *   file: string, offset: number, note: string | null }} SecretHit
 * @typedef {{ provider: string, pattern: RegExp, severity?: "error"|"warning"|"info", note?: string,
 *   judge?: (value: string, text: string, index: number) => "error"|"warning"|"info"|null }} SecretPattern
 */

/** Values that are obviously documentation or templates, not credentials. */
const PLACEHOLDER = /x{4,}|your[_-]|example|placeholder|dummy|changeme|redacted|(.)\1{5,}/i;
/** An AWS secret access key: 40 base64 characters standing alone. */
const AWS_SECRET = /(?<![A-Za-z0-9/+])[A-Za-z0-9/+]{40}(?![A-Za-z0-9/+=])/;
const AWS_SECRET_DISTANCE = 100;

/** @type {SecretPattern[]} */
const SECRET_PATTERNS = [
  { provider: "Stripe live secret key", pattern: /\b(?:sk|rk)_live_[0-9A-Za-z]{24,}\b/g },
  { provider: "Stripe test secret key", pattern: /\bsk_test_[0-9A-Za-z]{24,}\b/g, severity: "info", note: "test key" },
  { provider: "GitHub token", pattern: /\b(?:ghp|ghs|ghr)_[A-Za-z0-9]{36}\b/g },
  { provider: "GitHub token", pattern: /\b(?:gho|ghu)_[A-Za-z0-9]{36}\b/g, note: "user-scoped token" },
  { provider: "GitHub token", pattern: /\bgithub_pat_[A-Za-z0-9]{22}_[A-Za-z0-9]{59}\b/g },
  { provider: "Slack token", pattern: /\bxox[baprs]-[0-9A-Za-z]{6,}(?:-[0-9A-Za-z]+)+/g },
  {
    provider: "Slack webhook",
    pattern: /\bhttps:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]{6,}\/B[A-Z0-9]{6,}\/[A-Za-z0-9]{20,}/g,
  },
  {
    provider: "private key",
    pattern: /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----(?:\\[rn]|\s)+[A-Za-z0-9+/=]{64,}/g,
  },
  { provider: "Anthropic API key", pattern: /\bsk-ant-api03-[A-Za-z0-9_-]{80,}/g },
  { provider: "OpenAI API key", pattern: /\bsk-proj-[A-Za-z0-9_-]{40,}/g },
  { provider: "OpenAI API key", pattern: /\bsk-[A-Za-z0-9]{20}T3BlbkFJ[A-Za-z0-9]{20}\b/g },
  { provider: "SendGrid API key", pattern: /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/g },
  { provider: "npm token", pattern: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { provider: "AWS access key", pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, judge: judgeAwsKey },
  {
    provider: "Supabase service_role JWT",
    pattern: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{16,}/g,
    judge: judgeJwt,
  },
];

/**
 * Redacted credential hits in one text. Pure.
 *
 * @param {string} text script body, inline script or hydration data
 * @param {string} file where the text came from (URL or "inline script #n on <url>")
 * @returns {SecretHit[]}
 */
export function scanForSecrets(text, file) {
  const hits = [];
  for (const rule of SECRET_PATTERNS) {
    for (const match of String(text).matchAll(rule.pattern)) {
      const value = match[0];
      if (PLACEHOLDER.test(value)) continue;
      const severity = rule.judge ? rule.judge(value, text, match.index) : (rule.severity ?? "error");
      if (!severity) continue;
      hits.push({
        provider: rule.provider,
        severity,
        redacted: redact(value),
        length: value.length,
        file,
        offset: match.index,
        note: rule.note ?? null,
      });
    }
  }
  hits.push(...namedAwsSecretHits(text, file));
  return hits.sort((a, b) => a.offset - b.offset);
}

/** A random 40-character secret mixes upper and lower case and digits; a word or a template does not. */
const looksRandom = (value) => /[A-Z]/.test(value) && /[a-z]/.test(value) && /[0-9]/.test(value);

/** AWS secret access keys named as one (AWS_SECRET_ACCESS_KEY=…, secretAccessKey:"…"), id or not. */
function namedAwsSecretHits(text, file) {
  return namedAwsSecretSpans(text)
    .map((span) => ({ ...span, value: String(text).slice(span.offset, span.offset + span.length) }))
    .filter(({ value }) => looksRandom(value) && !PLACEHOLDER.test(value))
    .map(({ offset, length, value }) => ({
      provider: "AWS secret access key",
      severity: /** @type {const} */ ("error"),
      redacted: redact(value),
      length,
      file,
      offset,
      note: null,
    }));
}

/**
 * The start of a provider-prefixed key with fewer characters than the full
 * pattern needs: what is left after page text was cut (a 200-character
 * console line, a 32-character label). A digit must follow soon, so words such
 * as npm_package_version stay. Used for redaction only, never reported.
 */
const CUT_KEY =
  /\b(?:(?:ghp|gho|ghu|ghs|ghr)_|github_pat_|npm_|(?:sk|rk)_live_|sk_test_|sk-ant-api03-|sk-proj-|xox[baprs]-|SG\.)(?=[A-Za-z]{0,11}[0-9])[A-Za-z0-9]{6,}[A-Za-z0-9_-]*|\b(?:AKIA|ASIA)(?=[A-Z]{0,7}[0-9])[0-9A-Z]{8,}/g;
const AWS_KEY_ID = /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g;

/**
 * `text` with every credential the scanner recognises replaced by its
 * redacted form, plus the AWS secret access key next to a key id and the
 * remains of a key cut by a truncation. Other findings copy page text (a
 * console error that prints the key an SDK failed with): this keeps them from
 * printing the value. Pure.
 *
 * @param {string} text
 */
export function redactSecrets(text) {
  const spans = [
    ...scanForSecrets(text, "").map((hit) => ({ offset: hit.offset, length: hit.length })),
    ...awsSecretSpans(text),
    ...namedAwsSecretSpans(text),
  ].sort((a, b) => a.offset - b.offset);
  let out = text;
  let end = Number.POSITIVE_INFINITY;
  for (const span of spans.reverse()) {
    if (span.offset + span.length > end) continue; // overlaps a span already replaced
    out = `${out.slice(0, span.offset)}${redact(out.slice(span.offset, span.offset + span.length))}${out.slice(span.offset + span.length)}`;
    end = span.offset;
  }
  return out.replace(CUT_KEY, (value) => redact(value));
}

/** 40-character AWS secret access keys within AWS_SECRET_DISTANCE of an AKIA/ASIA key id. */
function awsSecretSpans(text) {
  const spans = [];
  const secret = new RegExp(AWS_SECRET.source, "g");
  for (const id of String(text).matchAll(AWS_KEY_ID)) {
    const start = Math.max(0, id.index - AWS_SECRET_DISTANCE);
    const nearby = text.slice(start, id.index + id[0].length + AWS_SECRET_DISTANCE);
    for (const match of nearby.matchAll(secret)) spans.push({ offset: start + match.index, length: match[0].length });
  }
  return spans;
}

/**
 * A 40-character value right after a name that says it is an AWS secret access
 * key (AWS_SECRET_ACCESS_KEY=…, "secretAccessKey":"…"), with no key id nearby.
 */
const NAMED_AWS_SECRET = /(?:aws_?)?secret_?access_?key["']?\s*[:=]\s*["']?([A-Za-z0-9/+]{40})(?![A-Za-z0-9/+=])/gi;

function namedAwsSecretSpans(text) {
  return [...String(text).matchAll(NAMED_AWS_SECRET)].map((match) => ({
    offset: match.index + match[0].length - match[1].length,
    length: match[1].length,
  }));
}

/**
 * Every string inside `value` (rows, findings, raw evidence) through
 * redactSecrets. Plain objects and arrays are copied; nothing is mutated.
 *
 * @template T
 * @param {T} value
 * @returns {T}
 */
export function redactSecretsDeep(value) {
  if (typeof value === "string") return /** @type {T} */ (redactSecrets(value));
  if (Array.isArray(value)) return /** @type {T} */ (value.map(redactSecretsDeep));
  if (value === null || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) return value;
  return /** @type {T} */ (Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactSecretsDeep(v)])));
}

/** First 4 and last 4 characters: enough to find and rotate the key, useless to an attacker. */
export function redact(value) {
  return `${value.slice(0, 4)}…${value.slice(-4)}`;
}

/** @param {SecretHit} hit */
export function secretFinding(hit) {
  const what = hit.note ? `${hit.provider} (${hit.note})` : hit.provider;
  const advice = hit.severity === "info" ? "remove it from client code" : "rotate it and remove it from client code";
  return finding(
    "security/secret-in-bundle",
    `${what} in ${hit.file} at offset ${hit.offset}: ${hit.redacted} (${hit.length} chars) — ${advice}`,
    { target: `${hit.provider} ${hit.file}`, severity: hit.severity },
  );
}

/** A key id alone is a warning; with a secret access key next to it, an error. */
function judgeAwsKey(_value, text, index) {
  const nearby = text.slice(Math.max(0, index - AWS_SECRET_DISTANCE), index + 20 + AWS_SECRET_DISTANCE);
  return AWS_SECRET.test(nearby) ? "error" : "warning";
}

/** Only a JWT whose payload says role "service_role" (Supabase): the anon key is public by design. */
function judgeJwt(value) {
  try {
    const payload = JSON.parse(Buffer.from(value.split(".")[1], "base64url").toString("utf8"));
    return payload?.role === "service_role" ? "error" : null;
  } catch {
    return null;
  }
}
