# Rule reference

<!-- Generated from src/rules/*.js by `npm run docs`. Do not edit by hand. -->

Every finding carries a rule id. Change a rule's severity, or turn it off, with `rules` in the config:

```json
{ "rules": { "layout/clipped-text": "info", "seo/open-graph": "off", "a11y/axe/*": "error" } }
```

`prefix/*` matches every rule under that prefix; the most specific key wins. `run/*` rules can be raised but never lowered or turned off: a screen that was not audited always counts.

## run

| Rule | Default | What it means |
|---|---|---|
| `run/failed` | error | The page could not be loaded or measured; nothing about it was audited. |
| `run/not-audited` | error | The screen measured is not the one requested (redirect, HTTP error, blocking screen, missing app shell or empty page); nothing about the route was audited. |
| `run/dev-build` | warning | Results come from a development build (HMR client, dev React); performance, security and SEO numbers do not represent production. |
| `run/waiver-expired` | warning | A waiver passed its `until` date; the finding counts again. |

## page

| Rule | Default | What it means |
|---|---|---|
| `page/console-error` | warning | The page logged console errors or threw uncaught exceptions. |
| `page/third-party-console-error` | info | A script from another origin logged an error; usually outside the team's control. |
| `page/failed-request` | warning | A first-party fetch/XHR answered 4xx/5xx or failed while the screen was measured. |

## layout

| Rule | Default | What it means |
|---|---|---|
| `layout/horizontal-scroll` | error | The document is wider than the viewport, so the page scrolls sideways. |
| `layout/overflow` | error | An element extends past the viewport edge (only the outermost culprit is reported). |
| `layout/clipped-by-parent` | warning | Content is half-cut by a parent with overflow hidden/clip that does not scroll. |
| `layout/tap-target` | warning | A control on a touch profile is smaller than the minimum tap target (default 44 px). |
| `layout/ios-input-zoom` | warning | A text field uses a font smaller than 16 px; iOS Safari zooms in on focus and stays zoomed. |
| `layout/covered-by-fixed-bar` | error | A control is still under a fixed/sticky bottom bar with the page scrolled to the end — unreachable. |
| `layout/clipped-text` | warning | Text is cut by overflow hidden without an ellipsis, so the reader cannot tell it is truncated. |

## states

| Rule | Default | What it means |
|---|---|---|
| `states/not-triggered` | error | The scenario's trigger was not found or not clickable — the state was NOT audited. |
| `states/page-horizontal-scroll` | error | Opening the layer gave the page horizontal scroll. |
| `states/overflow-x` | error | The dialog (or main content) overflows horizontally. |
| `states/dialog-no-scroll` | error | The dialog is taller than the viewport and does not scroll internally. |
| `states/unreachable-control` | error | A control inside a non-scrolling dialog is outside the viewport. |
| `states/tap-target` | warning | A control inside the layer is smaller than the tap minimum. |
| `states/keyboard-hides-action` | error | With the virtual keyboard open (45 % of the height left) the dialog does not scroll and hides controls. |
| `states/escape-does-not-close` | warning | Pressing Escape does not close the dialog. |

## redirects

| Rule | Default | What it means |
|---|---|---|
| `redirects/status` | error | The HTTP status differs from the expected one. |
| `redirects/location` | error | The Location header differs from the expected target. |

## content

| Rule | Default | What it means |
|---|---|---|
| `content/removed` | error | Visible text present on the baseline is missing on the candidate. |
| `content/added` | warning | Visible text appears on the candidate that the baseline does not have. |

## a11y

| Rule | Default | What it means |
|---|---|---|
| `a11y/text-spacing` | error | WCAG 1.4.12: with increased line, paragraph, letter and word spacing, text is clipped or overlaps. |
| `a11y/reflow` | error | WCAG 1.4.10: content needs two-dimensional scrolling at 320 CSS px (400 % zoom). |
| `a11y/focus-not-visible` | error | WCAG 2.4.7: a control receives keyboard focus without any visible change. |
| `a11y/focus-obscured` | error | WCAG 2.4.11: the focused control is entirely hidden by author content such as a sticky bar. |
| `a11y/keyboard-trap` | error | WCAG 2.1.2: keyboard focus cannot move past a component. |
| `a11y/reduced-motion` | warning | WCAG 2.3.3: animations keep running with prefers-reduced-motion: reduce. |
| `a11y/axe-failed` | warning | axe-core could not run on this state (often a CSP that blocks injected scripts); it was not checked for accessibility. |
| `a11y/axe-incomplete` | info | axe-core could not decide these checks automatically; they need a manual look. |

## perf

| Rule | Default | What it means |
|---|---|---|
| `perf/lcp` | warning | Largest Contentful Paint is above the 'good' threshold (2.5 s). |
| `perf/cls` | warning | Cumulative Layout Shift is above the 'good' threshold (0.1). |
| `perf/tbt` | warning | Total Blocking Time (lab proxy for INP) is above 200 ms. |
| `perf/fcp` | info | First Contentful Paint is above the 'good' threshold (1.8 s). |
| `perf/oversized-image` | warning | An image is downloaded much larger than it is displayed (wasted bytes). |
| `perf/image-without-dimensions` | warning | An image has no width/height (or aspect-ratio), which causes layout shift while loading. |
| `perf/page-weight` | info | Total transferred bytes exceed the configured budget. |

## links

| Rule | Default | What it means |
|---|---|---|
| `links/broken` | error | A link points to a URL that answers 4xx/5xx or does not answer. |
| `links/failed-request` | error | A subresource (script, style, image, font, XHR) failed or returned 4xx/5xx. |
| `links/mixed-content` | error | An HTTPS page loads an http:// resource, which browsers block or warn about. |

## seo

| Rule | Default | What it means |
|---|---|---|
| `seo/title` | warning | The <title> is missing, duplicated or outside 10–60 characters. |
| `seo/meta-description` | warning | The meta description is missing or outside 50–160 characters. |
| `seo/canonical` | warning | The canonical link is missing, relative, multiple or cross-origin. |
| `seo/noindex` | error | The page is excluded from search (noindex in meta robots or X-Robots-Tag). |
| `seo/lang` | warning | The <html> element has no lang attribute. |
| `seo/viewport` | error | The viewport meta tag is missing or disables zoom. |
| `seo/h1` | info | The page should have exactly one <h1>. |
| `seo/open-graph` | info | Open Graph tags (og:title, og:description, og:image) are missing. |
| `seo/structured-data` | warning | A JSON-LD block is not valid JSON. |
| `seo/robots-txt` | warning | robots.txt is missing, unreachable or blocks the whole site. |
| `seo/sitemap` | info | sitemap.xml is missing or invalid. |

## security

| Rule | Default | What it means |
|---|---|---|
| `security/hsts` | warning | HTTPS response without a working Strict-Transport-Security: missing, without max-age, or max-age=0 (HSTS disabled). A max-age under 180 days is reported as info. |
| `security/csp` | warning | No enforced Content-Security-Policy (neither header nor <meta>; a Report-Only policy enforces nothing). |
| `security/csp-meta-only` | info | The CSP is only in <meta http-equiv>: browsers ignore frame-ancestors, report-uri/report-to and sandbox there. |
| `security/csp-no-script-restriction` | warning | No enforced CSP restricts scripts (no script-src-elem, script-src or default-src): any script runs. |
| `security/csp-unsafe-inline` | info | Every enforced CSP allows 'unsafe-inline' scripts without a nonce, hash or 'strict-dynamic' (which would make browsers ignore it): injected inline scripts run. |
| `security/csp-wildcard-script` | info | Every enforced CSP lets scripts load from any host (*, http:, https:, data: or blob:). |
| `security/csp-hardening` | info | CSP hardening notes: plugins not restricted (object-src), a nonce/hash policy without base-uri, or 'unsafe-eval'. |
| `security/csp-static-nonce` | error | The CSP nonce is the same in two loads of the page (usually CDN-cached HTML): a known nonce protects nothing. Warning when another policy still restricts inline scripts. |
| `security/csp-blocked` | error | The enforced CSP blocked something the page asked for while it was measured: a feature is broken. |
| `security/csp-report-only` | warning | A Report-Only CSP reported a violation: it will break the page when the policy is enforced. |
| `security/content-type-options` | warning | X-Content-Type-Options is not 'nosniff'. |
| `security/frame-options` | warning | No working clickjacking protection: no CSP frame-ancestors that restricts framing and no valid X-Frame-Options (only DENY/SAMEORIGIN; ALLOW-FROM is ignored). Warning on pages with a form, password field or submit button; info elsewhere. |
| `security/referrer-policy` | info | No Referrer-Policy header, or no-referrer-when-downgrade (info); unsafe-url is a warning. |
| `security/local-headers` | info | The run is against a local or private host, where the headers a hosting platform adds in production are absent: header findings were downgraded to info (security.expectHeadersLocally keeps them). |
| `security/version-disclosure` | info | Server, X-Powered-By or a similar header names a software version (one finding per origin). |
| `security/cookie-flags` | warning | A cookie the app's server set (first-party Set-Cookie) lacks Secure over HTTPS, a session-like cookie lacks HttpOnly (CSRF cookies exempt), or SameSite=None comes without Secure. JS-set and third-party cookies are not judged. |
| `security/source-map` | info | A first-party script or stylesheet has a publicly reachable source map (sourcesContent exposes the source). |
| `security/secret-in-bundle` | error | A credential with a provider prefix (Stripe, AWS, GitHub, Slack, OpenAI, Anthropic, SendGrid, npm, a private key, a Supabase service_role JWT) is in a first-party script, inline script or hydration data. Reported redacted; test keys are info. |
| `security/compromised-script-host` | error | A script or stylesheet comes from a host that served malware (polyfill.io incident, June 2024). |
| `security/unpinned-cdn-script` | warning | A unpkg/jsDelivr URL without an exact version (no @version, @latest, a range or a branch): it can change. |
| `security/sri-missing` | info | A versioned file from a static library CDN has no integrity attribute; integrity without crossorigin is a warning (the browser blocks the file). |
| `security/error-disclosure` | error | An error response shows a debug page (Werkzeug, Django DEBUG, Laravel: error) or a stack trace (warning). Only 4xx/5xx bodies are scanned; the report names the signature, never the content. |
| `security/http-not-redirected` | error | http://<host>/ serves the site or redirects to a non-https URL. A first redirect to another host is info. |
| `security/exposed-file` | error | Opt-in probe (security.probes.exposedFiles): /.git or /.env is publicly readable (format-verified; content never stored). |
| `security/cors-reflection` | error | Opt-in probe (security.probes.cors): the page reflects any Origin with Access-Control-Allow-Credentials. Warning when no session cookie is SameSite=None. |
| `security/insecure-form-action` | error | A form on an https page submits to http:, or a password field is on a non-local http page. |

## visual

| Rule | Default | What it means |
|---|---|---|
| `visual/diff` | error | The screenshot differs from the approved baseline beyond the threshold. |
| `visual/size-changed` | error | The screenshot dimensions differ from the baseline (page height changed). |
| `visual/new-baseline` | info | No baseline existed; the current screenshot was saved as one. |

## Deprecated ids

Still accepted in `rules` and `waivers` (with a warning).

| Removed | Replaced by |
|---|---|
| `layout/redirected` | `run/not-audited` |

## a11y/axe/*

Every [axe-core rule](https://dequeuniversity.com/rules/axe/) that fails is reported as `a11y/axe/<rule-id>` (for example `a11y/axe/color-contrast`). Severity follows axe's impact: critical and serious → error, moderate → warning, minor → info.
