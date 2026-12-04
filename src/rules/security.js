/** Security headers, cookies and public source maps. */
export const SECURITY_RULES = Object.freeze({
  "security/hsts": {
    severity: "warning",
    help: "HTTPS response without Strict-Transport-Security.",
  },
  "security/csp": {
    severity: "warning",
    help: "No Content-Security-Policy header.",
  },
  "security/content-type-options": {
    severity: "warning",
    help: "X-Content-Type-Options is not 'nosniff'.",
  },
  "security/frame-options": {
    severity: "warning",
    help: "Neither CSP frame-ancestors nor X-Frame-Options protects against clickjacking.",
  },
  "security/referrer-policy": {
    severity: "info",
    help: "No Referrer-Policy header.",
  },
  "security/cookie-flags": {
    severity: "warning",
    help: "A cookie set over HTTPS lacks Secure, or a session-like cookie lacks HttpOnly/SameSite.",
  },
  "security/source-map": {
    severity: "info",
    help: "Production JavaScript source maps are publicly reachable.",
  },
});
