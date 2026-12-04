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
| `layout/content-cut-off` | warning | Visible content is wider than the viewport, and overflow-x hidden on html/body cuts it off on a desktop (it cannot scroll to it). |
| `layout/overflow` | error | An element extends past the viewport edge (only the outermost culprit is reported). |
| `layout/clipped-by-parent` | warning | Content (text, a control or a picture) is half-cut by a parent with overflow hidden/clip that does not scroll. Marquees, animated tracks, carousels that show part of the next slide, scroll-driven sticky scenes and wide decorative boxes whose content is fully shown are excluded. |
| `layout/tap-target` | warning | A control on a touch profile is smaller than 24 px (WCAG 2.5.8, `minTapTargetAA`) and too close to another target for the spacing exception. |
| `layout/tap-target-advisory` | info | A control on a touch profile passes WCAG 2.5.8 but is smaller than the advisory size (`minTapTarget`, 44 px: Apple HIG / WCAG 2.5.5 AAA). |
| `layout/ios-input-zoom` | warning | A text field uses a font smaller than 16 px; iOS Safari zooms in on focus and stays zoomed. |
| `layout/tiny-text` | info | Visible text on a touch profile is smaller than `minTextFontPx` (12 px): hard to read on a phone without zooming. Judged over the whole page, not only at the scroll stops. Decorative `aria-hidden` mockups and SVG text are not judged. |
| `layout/covered-by-fixed-bar` | error | A control is still under a fixed/sticky bottom bar with the page scrolled to the end — unreachable. |
| `layout/obscured-control` | error | A hit-test at the centre of a control lands on a fixed, sticky or positioned layer (banner, floating button, badge) that scrolling cannot move away. |
| `layout/invisible-cover` | info | The hit-test at the centre of a control lands on an element nobody sees (opacity 0 on it or an ancestor, e.g. a faded-out menu or language select). It does not hide the control, but a tap there reaches the invisible element: check that it has pointer-events: none or is removed when hidden. |
| `layout/overlapping-targets` | warning | On a touch profile, tapping the centre of one control hits a different control (overlapping tap targets). |
| `layout/fixed-bar-detached` | warning | A bottom sticky bar that stuck to its edge at one scroll position drifts away from it at another, or a fixed bar changes its gap to the edge. |
| `layout/fixed-layers-too-tall` | warning | On a touch profile, fixed/sticky layers cover more than `layout.fixedLayerMaxRatio` of the viewport, or one layer covers more than 25 % of it. |
| `layout/clipped-text` | warning | Text is cut by overflow hidden without an ellipsis, so the reader cannot tell it is truncated. |
| `layout/truncated-value` | warning | An amount, number or date is truncated with an ellipsis or line clamp: the reader cannot see the value. |
| `layout/split-number` | error | An amount, number or date is rendered across two lines (digits broken, or the currency parted from its amount outside running text). |
| `layout/squeezed` | warning | A text box is narrower than its words (a word broken across lines, or about one character per line), or a checkbox/radio/switch is squeezed. |
| `layout/label-wraps` | info | A short label (≤ 24 characters and ≤ 3 words) on a button, link, label, tab or header cell wraps onto more than one line. |
| `layout/distorted-image` | warning | An image or video with object-fit fill is rendered with an aspect ratio more than 5 % off its natural one (stretched). |
| `layout/broken-image` | warning | A visible image failed to load or decode, so the user sees the broken-image icon or the alt text. |
| `layout/not-expanded` | warning | With `layout.expand`, a disclosure control did not open: what it hides was NOT audited. |

## states

| Rule | Default | What it means |
|---|---|---|
| `states/not-triggered` | error | The scenario's trigger was not found, not visible or not clickable — the state was NOT audited. |
| `states/expectation-failed` | error | An `expect` step did not hold; the scenario stopped there and the remaining steps were not run. |
| `states/dialog-not-detected` | warning | The last click opened no visible layer and changed nothing visible on the page; the intended state was NOT audited. |
| `states/overlay-without-dialog-role` | warning | A fixed element covering most of the viewport appeared without role=dialog/alertdialog, <dialog> or aria-modal, so assistive tech does not know a layer opened. |
| `states/page-horizontal-scroll` | error | Opening the layer gave the page horizontal scroll. |
| `states/overflow-x` | error | The dialog (or main content) overflows horizontally. |
| `states/dialog-no-scroll` | error | The dialog is taller than the viewport and its own shell does not scroll (an inner scroller such as a textarea does not count). |
| `states/unreachable-control` | error | A control inside the dialog is outside the viewport and no scroller inside the dialog can bring it into view. |
| `states/tap-target` | warning | A control inside the layer on a touch profile is smaller than the WCAG 2.5.8 (AA) minimum (`minTapTargetAA`, default 24 px). |
| `states/tap-target-advisory` | info | A control inside the layer on a touch profile is smaller than the advisory tap size (`minTapTarget`, default 44 px; Apple HIG / WCAG 2.5.5 AAA). |
| `states/keyboard-covers-action` | error | iOS-style keyboard (the visual viewport shrinks, the layout does not): with a text field focused, the layer's primary action is behind the keyboard and nothing inside the layer can scroll it into view. |
| `states/keyboard-hides-action` | error | Android-style keyboard (`keyboard: layout-viewport`, 45 % of the height left): with a text field focused, the dialog hides controls that nothing inside it can scroll into view. |
| `states/escape-does-not-close` | warning | Pressing Escape does not close the layer the steps opened. |
| `states/escape-closed-too-much` | error | A single Escape closed more than one of the layers the steps opened; only the topmost should close. |
| `states/focus-not-in-dialog` | error | A modal dialog opened but keyboard focus stayed outside it (WAI-ARIA dialog pattern). |
| `states/focus-escapes-overlay` | warning | With a layer covering most of the screen open (a menu, a dialog), Tab moved focus to an element outside it that the layer hides (WCAG 2.4.11 focus not obscured, 2.4.3 focus order). Make the page behind it `inert`, or keep focus in the layer. |
| `states/focus-not-restored` | warning | After Escape closed the modal dialog, focus did not return to the control that opened it. |
| `states/focus-lost` | warning | The control that held focus was activated and focus fell to <body>: keyboard and screen-reader users lose their place. |
| `states/skeleton-mismatch` | warning | While a `delayMs` mock held the response, the loading layout had a different height than the loaded one (> 4 px): the content shifts when data arrives. |
| `states/scroll-lock-shift` | warning | With classic scrollbars (Windows/Linux desktops), opening the layer moved the page content sideways: the scroll lock removed the scrollbar without reserving its space (scrollbar-gutter: stable). |
| `states/interaction-latency` | warning | A scripted click or key press took more than 200 ms to paint (error above 500 ms). Lab measurement in Chromium with workers=1, not field INP. |

## redirects

| Rule | Default | What it means |
|---|---|---|
| `redirects/status` | error | The HTTP status differs from the expected one. |
| `redirects/location` | error | The Location header differs from the expected target. |
| `redirects/query-dropped` | error | With preserveQuery, the redirect lost the query string (a qa_sweep_marker=1 parameter is sent and must survive in Location): campaign and tracking parameters would be lost. |
| `redirects/not-https` | error | With expectHttps, the redirect's Location is not an https:// URL. |

## content

| Rule | Default | What it means |
|---|---|---|
| `content/removed` | error | Visible text present on the baseline is missing on the candidate. |
| `content/added` | warning | Visible text appears on the candidate that the baseline does not have. |
| `content/scroll-capped` | info | Infinite or very long page: content-diff stopped scrolling after `maxScrollSteps` viewports or 15 s, so content that only mounts further down was not compared. |
| `content/raw-value` | warning | Visible text shows a raw or broken value: `undefined`, `NaN`, `[object Object]`, `Invalid Date`, Mustache or JS template leftovers (`{{x}}`, `%s`), float noise (0.30000000000000004), double-escaped entities (`&amp;`), raw markdown (`**x**`), U+FFFD, mojibake (`Ã©`, `â€™`) or an untranslated i18n key (`checkout.button.label`). Code, pre, kbd, samp, editable fields and SVG are not scanned; turn the rule off for documentation sites. |

## a11y

| Rule | Default | What it means |
|---|---|---|
| `a11y/text-spacing` | error | WCAG 1.4.12: with increased line, paragraph, letter and word spacing, text is clipped or overlaps. |
| `a11y/reflow` | error | WCAG 1.4.10: content needs two-dimensional scrolling at 320 CSS px (400 % zoom). |
| `a11y/focus-not-visible` | error | WCAG 2.4.7: a control receives keyboard focus without any visible change. |
| `a11y/focus-obscured` | error | WCAG 2.4.11: the focused control is entirely hidden by author content such as a sticky bar. |
| `a11y/focus-partly-obscured` | warning | WCAG 2.4.12: most of the focused control (5 or more of 9 sample points) is hidden by author content. |
| `a11y/focus-indicator-contrast` | info | WCAG 2.4.13 (AAA): the pixels the focus indicator changes contrast less than 3:1 with their unfocused colour. |
| `a11y/change-on-focus` | error | WCAG 3.2.1: moving keyboard focus onto a control navigated, opened a window or opened a dialog. |
| `a11y/keyboard-trap` | error | WCAG 2.1.2: keyboard focus cannot move past a component. |
| `a11y/text-resize` | error | WCAG 1.4.4: with the browser's default font size at 32 px (200 %), text is clipped or overflows (Chromium only). |
| `a11y/label-hidden-twin` | error | A label points to an id whose first element is not rendered while a rendered element shares that id: clicking the label focuses the hidden twin. |
| `a11y/duplicate-id` | warning | WCAG 4.1.2: two or more interactive elements share an id, so labels, aria references and #fragments reach only the first. |
| `a11y/non-semantic-control` | error | WCAG 2.1.1 / 4.1.2: a visible element with a pointer cursor and a click handler cannot be reached or operated with the keyboard. |
| `a11y/reduced-motion` | warning | WCAG 2.3.3: animations keep running with prefers-reduced-motion: reduce. |
| `a11y/autoplay-media` | warning | WCAG 2.2.2: a video plays on its own (looping or longer than 5 s) without controls or a visible pause button. |
| `a11y/auto-advancing` | warning | WCAG 2.2.2: a carousel advances on its own without a pause control. |
| `a11y/probe-failed` | warning | An accessibility probe could not run on this screen; what it checks was NOT audited (the message names the probe and the error). |
| `a11y/axe-failed` | warning | axe-core could not run on this state (often a CSP that blocks injected scripts); it was not checked for accessibility. |
| `a11y/axe-incomplete` | info | axe-core could not decide these checks automatically; they need a manual look. |

## perf

| Rule | Default | What it means |
|---|---|---|
| `perf/lcp` | warning | Largest Contentful Paint is above the 'good' threshold (2.5 s). The message names the LCP element and its time breakdown (TTFB, load delay, load duration, render delay). |
| `perf/cls` | warning | Cumulative Layout Shift is above the 'good' threshold (0.1). The message names what moved in the worst session window (selector path, never page text). |
| `perf/tbt` | warning | Total Blocking Time (lab proxy for INP) is above 200 ms. Long tasks are clipped at First Contentful Paint, as Lighthouse does. |
| `perf/fcp` | info | First Contentful Paint is above the 'good' threshold (1.8 s). |
| `perf/oversized-image` | warning | A raster image is downloaded much larger than it is displayed (wasted bytes). SVGs are never reported; object-fit: cover/none is taken into account. |
| `perf/image-without-dimensions` | warning | An image has neither width/height attributes, a CSS width and height, nor an aspect-ratio, which causes layout shift while loading. |
| `perf/page-weight` | info | Total transferred bytes exceed the configured budget, or (no budget set) an advisory 3000 KB on mobile / 5000 KB on desktop. |
| `perf/shift-moved-control` | warning | A layout shift without user input moved a link, button or form control: a tap aimed at it lands on something else. Emitted on perf rows (during load) and on states rows (after the steps, Chromium). |
| `perf/scroll-shift` | warning | Content shifted while the page was scrolled (lazy block or image inserted above the reader). Emitted on layout rows in Chromium; WebKit has no layout-shift entries. |
| `perf/late-shift` | warning | Content shifted after a states scenario ran its steps, without recent input (a result inserted late, a validation message pushing the form). Emitted on states rows in Chromium. |
| `perf/server-response` | warning | The server took longer than budgets.serverResponseMs (default 600 ms) from request to first byte. Measured on unthrottled profiles only. |
| `perf/lcp-lazy-loaded` | warning | The LCP image has loading=lazy, so the browser waits for layout before fetching the most important image. |
| `perf/lcp-not-discoverable` | info | The LCP image is a CSS background or is absent from the initial HTML, so the preload scanner cannot find it. Reported when LCP is over budget. |
| `perf/lcp-no-priority` | info | The LCP image has no fetchpriority=high and no preload. Reported when LCP is over budget. |
| `perf/cache-policy` | warning | A content-hashed first-party asset is cached for less than 7 days (or no-store/no-cache): it never changes, so it can be max-age=31536000, immutable. |
| `perf/html-long-cache` | warning | An HTML document is cached by the browser for an hour or more (or immutable): after a deploy, users keep stale HTML that references deleted chunks. |
| `perf/uncompressed` | warning | A first-party text response (HTML, CSS, JS, JSON, SVG, XML) over 1.5 KB was sent without Content-Encoding (br, gzip, zstd). |
| `perf/js-weight` | warning | Script bytes transferred by the page exceed budgets.jsKb. |
| `perf/render-blocking` | info | A resource blocked the first render (Chromium renderBlockingStatus). Reported only when perf/fcp or perf/lcp fired, ignoring one small first-party stylesheet. |
| `perf/unused-preconnect` | info | A <link rel=preconnect> origin received no request during load, or a font-origin preconnect lacks crossorigin (fonts use a CORS connection, so it goes unused). |
| `perf/legacy-image-format` | info | A JPEG or PNG over 100 KB was transferred; AVIF or WebP is usually much smaller. |

## links

| Rule | Default | What it means |
|---|---|---|
| `links/broken` | error | A link points to a URL that answers 4xx/5xx or does not answer. A crawled page that answers 4xx/5xx is reported here, on the pages linking to it, and is not crawled further. |
| `links/failed-request` | error | A subresource (script, style, image, font, XHR) failed or returned 4xx/5xx. |
| `links/mixed-content` | error | An HTTPS page loads an http:// resource, which browsers block or warn about. |
| `links/unverifiable` | info | A link to another site answered 401, 403, 429 or 999 (bot protection or rate limiting): it may work in a browser, check it by hand. |
| `links/redirected` | info | A same-site link points to a permanent redirect (301/308); link the final URL instead. Temporary redirects (302/307, e.g. login bounces) are not reported. |
| `links/redirect-chain` | info | A same-site link goes through two or more redirects before reaching a page; each hop costs a round trip. |
| `links/crawl-truncated` | warning | The crawl stopped at links.maxPages with URLs still queued, so part of the site was not checked; raise links.maxPages. |

## seo

| Rule | Default | What it means |
|---|---|---|
| `seo/title` | warning | The <title> is missing, duplicated or outside 10–60 characters. |
| `seo/meta-description` | warning | The meta description is missing, outside 50–160 characters, or the same as another route's. |
| `seo/canonical` | warning | The canonical link is missing, relative or multiple; does not name the route (compared with seo.canonicalOrigin + the route when set, else by path); is shared by different routes or points every page to the home page; or its target, when it is on the site under test, does not answer 200 directly, is noindex or declares another canonical. |
| `seo/noindex` | error | The page is excluded from search (noindex in meta robots or X-Robots-Tag). |
| `seo/lang` | warning | The <html> element has no lang attribute. |
| `seo/viewport` | error | The viewport meta tag is missing or disables zoom. |
| `seo/h1` | info | The page should have exactly one <h1>. |
| `seo/open-graph` | info | Open Graph tags (og:title, og:description, og:image) are missing. |
| `seo/structured-data` | warning | A JSON-LD block is not valid JSON. |
| `seo/robots-txt` | warning | robots.txt is missing, unreachable or blocks the whole site; or (info) declares no Sitemap: line. |
| `seo/sitemap` | info | No sitemap resolves: neither the robots.txt Sitemap: lines nor /sitemap.xml, /sitemap-index.xml or /sitemap_index.xml answer a valid <urlset> or <sitemapindex>. |
| `seo/hreflang` | warning | An hreflang annotation is relative or has an invalid language code, the page has no self-referencing annotation, or an alternate on the site under test does not link back. |
| `seo/soft-404` | error | A random missing path (/qa-sweep-404-<random>) answers 2xx instead of 404/410: every typo and dead link looks like a real page to search engines. Only when seo.soft404 and seo.expectIndexable. |
| `seo/sitemap-url-status` | warning | A crawled sitemap URL does not answer 200 directly: it fails, redirects, is noindex or declares another canonical. Sitemaps should list final, indexable URLs only. |
| `seo/orphan-page` | info | A sitemap URL that no crawled page links to. Only reported when the crawl visited every queued URL. |
| `seo/missing-from-sitemap` | info | A crawled, indexable, self-canonical page (without a query string) is not listed in the sitemap. |
| `seo/duplicate-url` | info | Two forms of one URL (trailing slash or letter case) both answer 200 without a redirect or a shared canonical. |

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
| `visual/size-changed` | error | The screenshot dimensions differ from the baseline (page height changed), or, with `visual.stepped`, the page now takes a different number of scroll steps. |
| `visual/new-baseline` | info | No baseline existed; the current screenshot was saved as one. |
| `visual/steps-truncated` | warning | With `visual.stepped`, the page takes more scroll steps than `visual.maxSteps`: the steps past the limit were neither captured nor compared, so that part of the page was NOT audited. Raise `visual.maxSteps`. |
| `visual/blank-capture` | warning | A large share of the full-page capture is long uniform-colour bands where the page has text or media laid out: scroll-driven scenes (sticky sections, scroll-linked reveals) render blank in a full-page screenshot, so the comparison approves nothing there. Use `visual.stepped: true` (one screenshot per scroll step); tune `visual.blankBandRatio`. |

## Deprecated ids

Still accepted in `rules` and `waivers` (with a warning).

| Removed | Replaced by |
|---|---|
| `layout/redirected` | `run/not-audited` |

## a11y/axe/*

Every [axe-core rule](https://dequeuniversity.com/rules/axe/) that fails is reported as `a11y/axe/<rule-id>` (for example `a11y/axe/color-contrast`). Severity follows axe's impact: critical and serious → error, moderate → warning, minor → info.
