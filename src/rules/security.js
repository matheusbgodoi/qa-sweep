/**
 * Security hygiene visible from the outside: header VALUES, the effective
 * CSP, real CSP violations, first-party cookies, secrets and supply chain of
 * shipped scripts, error pages, and opt-in site probes (GET only).
 */
export const SECURITY_RULES = Object.freeze({
  "security/hsts": {
    severity: "warning",
    help:
      "HTTPS response without a working Strict-Transport-Security: missing, without max-age, or max-age=0 " +
      "(HSTS disabled). A max-age under 180 days is reported as info.",
  },
  "security/csp": {
    severity: "warning",
    help: "No enforced Content-Security-Policy (neither header nor <meta>; a Report-Only policy enforces nothing).",
  },
  "security/csp-meta-only": {
    severity: "info",
    help: "The CSP is only in <meta http-equiv>: browsers ignore frame-ancestors, report-uri/report-to and sandbox there.",
  },
  "security/csp-no-script-restriction": {
    severity: "warning",
    help: "No enforced CSP restricts scripts (no script-src-elem, script-src or default-src): any script runs.",
  },
  "security/csp-unsafe-inline": {
    severity: "info",
    help:
      "Every enforced CSP allows 'unsafe-inline' scripts without a nonce, hash or 'strict-dynamic' (which would " +
      "make browsers ignore it): injected inline scripts run.",
  },
  "security/csp-wildcard-script": {
    severity: "info",
    help: "Every enforced CSP lets scripts load from any host (*, http:, https:, data: or blob:).",
  },
  "security/csp-hardening": {
    severity: "info",
    help:
      "CSP hardening notes: plugins not restricted (object-src), a nonce/hash policy without base-uri, or " +
      "'unsafe-eval'.",
  },
  "security/csp-static-nonce": {
    severity: "error",
    help:
      "The CSP nonce is the same in two loads of the page (usually CDN-cached HTML): a known nonce protects " +
      "nothing. Warning when another policy still restricts inline scripts.",
  },
  "security/csp-blocked": {
    severity: "error",
    help: "The enforced CSP blocked something the page asked for while it was measured: a feature is broken.",
  },
  "security/csp-report-only": {
    severity: "warning",
    help: "A Report-Only CSP reported a violation: it will break the page when the policy is enforced.",
  },
  "security/content-type-options": {
    severity: "warning",
    help: "X-Content-Type-Options is not 'nosniff'.",
  },
  "security/frame-options": {
    severity: "warning",
    help:
      "No working clickjacking protection: no CSP frame-ancestors that restricts framing and no valid " +
      "X-Frame-Options (only DENY/SAMEORIGIN; ALLOW-FROM is ignored). Warning on pages with a form, password " +
      "field or submit button; info elsewhere.",
  },
  "security/referrer-policy": {
    severity: "info",
    help: "No Referrer-Policy header, or no-referrer-when-downgrade (info); unsafe-url is a warning.",
  },
  "security/local-headers": {
    severity: "info",
    help:
      "The run is against a local or private host, where the headers a hosting platform adds in production are " +
      "absent: header findings were downgraded to info (security.expectHeadersLocally keeps them).",
  },
  "security/version-disclosure": {
    severity: "info",
    help: "Server, X-Powered-By or a similar header names a software version (one finding per origin).",
  },
  "security/cookie-flags": {
    severity: "warning",
    help:
      "A cookie the app's server set (first-party Set-Cookie) lacks Secure over HTTPS, a session-like cookie lacks " +
      "HttpOnly (CSRF cookies exempt), or SameSite=None comes without Secure. JS-set and third-party cookies are " +
      "not judged.",
  },
  "security/source-map": {
    severity: "info",
    help: "A first-party script or stylesheet has a publicly reachable source map (sourcesContent exposes the source).",
  },
  "security/secret-in-bundle": {
    severity: "error",
    help:
      "A credential with a provider prefix (Stripe, AWS, GitHub, Slack, OpenAI, Anthropic, SendGrid, npm, a private " +
      "key, a Supabase service_role JWT) is in a first-party script, inline script or hydration data. Reported " +
      "redacted; test keys are info.",
  },
  "security/compromised-script-host": {
    severity: "error",
    help: "A script or stylesheet comes from a host that served malware (polyfill.io incident, June 2024).",
  },
  "security/unpinned-cdn-script": {
    severity: "warning",
    help: "A unpkg/jsDelivr URL without an exact version (no @version, @latest, a range or a branch): it can change.",
  },
  "security/sri-missing": {
    severity: "info",
    help:
      "A versioned file from a static library CDN has no integrity attribute; integrity without crossorigin is a " +
      "warning (the browser blocks the file).",
  },
  "security/error-disclosure": {
    severity: "error",
    help:
      "An error response shows a debug page (Werkzeug, Django DEBUG, Laravel: error) or a stack trace (warning). " +
      "Only 4xx/5xx bodies are scanned; the report names the signature, never the content.",
  },
  "security/http-not-redirected": {
    severity: "error",
    help: "http://<host>/ serves the site or redirects to a non-https URL. A first redirect to another host is info.",
  },
  "security/exposed-file": {
    severity: "error",
    help:
      "Opt-in probe (security.probes.exposedFiles): /.git or /.env is publicly readable (format-verified; content " +
      "never stored).",
  },
  "security/cors-reflection": {
    severity: "error",
    help:
      "Opt-in probe (security.probes.cors): the page reflects any Origin with Access-Control-Allow-Credentials. " +
      "Warning when no session cookie is SameSite=None.",
  },
  "security/insecure-form-action": {
    severity: "error",
    help: "A form on an https page submits to http:, or a password field is on a non-local http page.",
  },
});
