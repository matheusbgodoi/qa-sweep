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
| `layout/clipped-by-parent` | warning | Content is half-cut by a parent with overflow hidden/clip that does not scroll (marquees and animated tracks excluded). |
| `layout/tap-target` | warning | A control on a touch profile is smaller than 24 px (WCAG 2.5.8, `minTapTargetAA`) and too close to another target for the spacing exception. |
| `layout/tap-target-advisory` | info | A control on a touch profile passes WCAG 2.5.8 but is smaller than the advisory size (`minTapTarget`, 44 px: Apple HIG / WCAG 2.5.5 AAA). |
| `layout/ios-input-zoom` | warning | A text field uses a font smaller than 16 px; iOS Safari zooms in on focus and stays zoomed. |
| `layout/covered-by-fixed-bar` | error | A control is still under a fixed/sticky bottom bar with the page scrolled to the end — unreachable. |
| `layout/obscured-control` | error | A hit-test at the centre of a control lands on a fixed, sticky or positioned layer (banner, floating button, badge) that scrolling cannot move away. |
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
| `security/hsts` | warning | HTTPS response without Strict-Transport-Security. |
| `security/csp` | warning | No Content-Security-Policy header. |
| `security/content-type-options` | warning | X-Content-Type-Options is not 'nosniff'. |
| `security/frame-options` | warning | Neither CSP frame-ancestors nor X-Frame-Options protects against clickjacking. |
| `security/referrer-policy` | info | No Referrer-Policy header. |
| `security/cookie-flags` | warning | A cookie set over HTTPS lacks Secure, or a session-like cookie lacks HttpOnly/SameSite. |
| `security/source-map` | info | Production JavaScript source maps are publicly reachable. |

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
