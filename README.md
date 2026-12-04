# qa-sweep

**Evidence-first QA for web apps, in real browsers — plus a portable QA skill for AI coding agents.**

[![npm](https://img.shields.io/npm/v/qa-sweep.svg)](https://www.npmjs.com/package/qa-sweep)
[![CI](https://github.com/matheusbgodoi/qa-sweep/actions/workflows/ci.yml/badge.svg)](https://github.com/matheusbgodoi/qa-sweep/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/node/v/qa-sweep.svg)](package.json)

`qa-sweep` opens your app in **Chromium and WebKit (the Safari engine)** across real phone,
tablet and desktop profiles, and **measures** what is wrong: content that overflows the
screen, controls a tab bar hides, dialogs that cannot be scrolled, inputs that make iOS zoom,
accessibility barriers, slow pages, missing metadata and security headers, broken links,
visual regressions. Every finding is a measurement with a rule id, a severity and a
screenshot — never an opinion — and every command works the same on a laptop, in CI and
inside an AI agent.

```bash
npx qa-sweep browsers                    # once per machine
npx qa-sweep all http://localhost:3000   # every check, one HTML report
```

```text
✗ /pricing @ iphone-se (375px, chromium)
   ✗ horizontal scroll (document 412px > viewport 375px)  (layout/horizontal-scroll)
   ✗ overflows the viewport: table.plans +37px  (layout/overflow)
   ! tap target too small: button.close 20x20  (layout/tap-target)

✗ /signup @ laptop-1366 (chromium)
   ✗ Form elements must have labels — input#email [critical]  (a11y/axe/label)
   ! no visible focus indicator on button.submit «Create account»  (a11y/focus-not-visible)

✗ qa-sweep: 3 error(s), 2 warning(s), 0 info · fail on: warning · open qa-results/index.html · data: qa-results/results.json
```

It ships with a **QA skill** — a step-by-step procedure for agents (Claude Code, Codex,
Gemini CLI, Antigravity, Cursor, Copilot, OpenCode, Windsurf, Goose, Kiro, Amp…) that turns
"QA this project" into: isolate the code, serve it like production, sign in, sweep,
triage, fix, re-measure, report, clean up.

Guia rápido em português: [docs/guia-rapido-pt-BR.md](docs/guia-rapido-pt-BR.md).

---

## Contents

- [Why qa-sweep](#why-qa-sweep)
- [Install](#install)
- [Quick start](#quick-start)
- [What it checks](#what-it-checks)
  - [layout](#layout--responsive-layout) · [states](#states--dialogs-sheets-and-menus) · [a11y](#a11y--accessibility) · [perf](#perf--core-web-vitals) · [seo](#seo--search-and-sharing-metadata) · [security](#security--headers-and-cookies) · [links](#links--broken-links-and-assets) · [visual](#visual--screenshot-regression) · [redirects](#redirects) · [content-diff](#content-diff--prove-a-redesign-changed-no-copy)
- [Commands](#commands)
- [Configuration](#configuration)
- [Device profiles](#device-profiles)
- [Signed-in pages](#signed-in-pages)
- [Reports and exit codes](#reports-and-exit-codes)
- [Severities, rules and baselines](#severities-rules-and-baselines)
- [Noise controls](#noise-controls)
- [CI and the GitHub Action](#ci-and-the-github-action)
- [The agent skill](#the-agent-skill)
- [Programmatic API](#programmatic-api)
- [Performance and scale](#performance-and-scale)
- [Troubleshooting](#troubleshooting)
- [Limitations](#limitations)
- [How it compares](#how-it-compares)
- [FAQ](#faq)
- [Contributing, security, license](#contributing)

---

## Why qa-sweep

Most QA tools check one dimension: Lighthouse scores one page, axe checks accessibility,
visual tools diff screenshots, link checkers crawl. The defects that reach users are often
in between — a modal that cannot be scrolled on an iPhone SE, a bottom tab bar covering the
last button, a label that fits in English but not in German, a production CSP that breaks
Safari on localhost. qa-sweep measures all of these in one run, with the same config, and is
built around three rules:

1. **Measured in a real browser.** Findings come from `getBoundingClientRect`, computed
   styles, axe-core, PerformanceObserver and real network responses — in Chromium *and*
   WebKit — not from reading code.
2. **No false confidence.** A screen that could not be audited (route redirected to a
   login, dialog trigger not found, page failed to load) is reported as **not audited**,
   never as clean.
3. **Low noise by design.** Every rule exists because a naive version buried real defects:
   only the outermost overflowing element is listed, controls under a tab bar only count at
   the end of scroll, screen-reader-only text is ignored, tap-target rules apply only to
   touch profiles, inline links in prose are words, not targets.

## Install

Requirements: **Node.js 22.12 or newer**. macOS, Linux and Windows.

```bash
# run without installing
npx qa-sweep --help

# or add to a project (recommended for CI: pins the version)
npm install --save-dev qa-sweep

# download the browsers that match qa-sweep's Playwright (once per machine / CI image)
npx qa-sweep browsers                 # Chromium + WebKit
npx qa-sweep browsers chromium        # just one
npx qa-sweep browsers --with-deps     # Linux: also install system libraries (needs sudo)
```

Install the agent skill (optional — see [The agent skill](#the-agent-skill)):

```bash
npx qa-sweep install
```

## Quick start

```bash
# 1. serve your app like production, on any free port
npm run build && npm run start -- --port 3000

# 2. check the environment: Node, Playwright, browsers, server
npx qa-sweep doctor http://127.0.0.1:3000

# 3. write a config (optional — flags work too) and list your routes
npx qa-sweep init
npx qa-sweep discover --write routes.json

# 4. run everything and open the report
npx qa-sweep all
open qa-results/index.html            # macOS; xdg-open on Linux, start on Windows
```

Without a config file, everything is a flag:

```bash
npx qa-sweep layout http://127.0.0.1:3000 --routes /,/pricing,/login --engine both
npx qa-sweep a11y   http://127.0.0.1:3000 --routes routes.json
```

## What it checks

Each check is a command, and `all` runs the ones listed in `checks` (default: everything
except `visual`, which needs baselines). Every finding has a [rule id](docs/rules.md) and a
default severity you can change.

### Every screen first: the wrong-screen guard

Before any check measures a screen, qa-sweep asks whether the screen in the browser is the
one that was requested. A login wall, an HTTP error, a plan-limit page, a missing app shell
or an empty page is **not** the route: auditing it would report a clean (or broken) screen
nobody asked about. Such a row becomes one finding instead:

| Rule | What it means |
|---|---|
| `run/not-audited` | The screen is not the one requested (redirected elsewhere, answered ≥ 400, matched `screen.blockedText`, `screen.ready` never appeared, or the page is empty). Nothing about the route was audited. |
| `run/failed` | The page could not be loaded or measured (timeout, crash). |
| `run/dev-build` | The server is a development build (HMR client, dev React): performance, security and SEO numbers do not represent production. |
| `run/waiver-expired` | A waiver passed its `until` date. |

`run/*` findings can never be turned off or downgraded. When more than half of the screens
(`screen.maxNotAuditedRatio`) were not audited, the run exits **2**: usually the session is
missing or expired. A page that adds query parameters to its own URL on load (an SPA writing
`?page=1&sort=popular`) is the same screen; a different path is not. Routes that are meant to
redirect go in `screen.allowRedirects` (or `redirects`). Text inside web components (open
shadow roots) counts as content.

Tell the guard what a real screen looks like, so a half-rendered shell or a blocking page
is never measured:

```json
{
  "screen": {
    "ready": "[data-app-shell]",
    "readyByRoute": { "/checkout": "form#checkout" },
    "blockedText": [{ "name": "login wall", "pattern": "Sign in to continue", "except": ["/login"] }],
    "expectStatus": { "/404": 404 },
    "retry": { "pattern": "Too many requests", "waitMs": 65000 }
  }
}
```

Every not-audited screen is listed in the console (also with `--summary`), the HTML report
and `results.json`, and the run's [coverage](#coverage-and-provenance) says how much of the
configured scope was really audited.

### `layout` — responsive layout

Every route × every device profile × every engine. The page is loaded, scrolled in
viewport-sized steps (so lazy sections and scroll reveals actually mount), then measured at
every `layout.scrollStops` stop (default top, middle and end; `--scroll-stops 0,0.25,0.5,0.75,1`)
after animations and transitions settle. A finding first seen below the top says where
(`@ 50%`). `--expand` also opens closed `<details>` (and, with `layout.expand.overlays`,
`[aria-expanded="false"]` controls) and audits that state in an extra `[expanded]` row;
`--widths 320-1600:20` sweeps every width and reports the ranges where each finding appears.

In the config, `layout.expand` is `false` (default), `true`, or an object with these keys
(`true` and `{}` mean every default):

| Key | Default | Meaning |
|---|---|---|
| `inFlow` | `true` | Open closed `<details>` (FAQ answers, native accordions). |
| `overlays` | `false` | Also click `[aria-expanded="false"]` controls (custom accordions, menus, popovers). |
| `max` | `20` | At most this many disclosures per screen (1–100). |

| Rule | What it means |
|---|---|
| `layout/horizontal-scroll` | The document is wider than the viewport: the page wobbles sideways on a phone. |
| `layout/overflow` | An element extends past the viewport edge. Only the **outermost** culprit is listed. |
| `layout/clipped-by-parent` | Content (text, a control or a picture) half-cut by an `overflow: hidden/clip` parent that does not scroll. Fully hidden items (parked slides), scrollable carousels, carousels showing part of the next slide, scroll-driven sticky scenes and wide decorative boxes whose content is fully shown are ignored. |
| `layout/content-cut-off` | On a desktop, visible content wider than the viewport is cut off by `overflow-x: hidden` on html/body (instead of `horizontal-scroll`, which it cannot do there). |
| `layout/tap-target` | A control under 24 px (`minTapTargetAA`, WCAG 2.5.8) on a **touch** profile that is also too close to another target for the spacing exception. Links in running text are ignored; a checkbox inside a big label gets the label's area. |
| `layout/tap-target-advisory` | *(info)* Passes WCAG 2.5.8 but is under `minTapTarget` (44 px, Apple HIG / WCAG 2.5.5 AAA). |
| `layout/obscured-control` | A hit-test at the centre of a control lands on a banner, floating button or badge that scrolling cannot move away. |
| `layout/invisible-cover` | The centre of a control hits an element nobody sees (opacity 0): not hidden, but a tap reaches the invisible element (info). |
| `layout/overlapping-targets` | On touch profiles, tapping the centre of one control hits another. |
| `layout/fixed-bar-detached` / `layout/fixed-layers-too-tall` | A bottom sticky bar that comes loose between scroll stops; fixed layers eating more than 35 % of a phone screen (or one layer over 25 %: pre-dismiss consent banners). |
| `layout/split-number` / `layout/truncated-value` | An amount, number or date split over two lines, or cut by an ellipsis. |
| `layout/squeezed` / `layout/label-wraps` | A column narrower than its words (one letter per line), a squeezed checkbox; *(info)* a short label that wraps. |
| `layout/distorted-image` / `layout/broken-image` | A stretched image (`object-fit: fill`, ratio off by > 5 %); a visible image that failed to load. |
| `layout/not-expanded` | With `--expand`, a disclosure that did not open: what it hides was **not** audited. |
| `layout/ios-input-zoom` | A text field with a font under 16 px on touch profiles: iOS Safari zooms in on focus and stays zoomed. |
| `layout/tiny-text` | *(info)* Visible text under `minTextFontPx` (12 px) on a touch profile, anywhere on the page; `aria-hidden` mockups and SVG text are skipped. |
| `layout/covered-by-fixed-bar` | A control still under a fixed/sticky bottom bar **with the page scrolled to the end** — no gesture can reach it. |
| `layout/clipped-text` | Text cut by `overflow: hidden` without an ellipsis, so the reader cannot tell it is truncated. |
| `page/console-error` | `console.error` output and uncaught exceptions, including failed asset loads. |

Layout rows also carry the page-level signals: `page/failed-request` (a first-party
fetch/XHR answered ≥ 400), `page/third-party-console-error` (info), `content/raw-value`
(`undefined`, `NaN`, `[object Object]`, template leftovers, mojibake, untranslated i18n keys
in visible text), `security/csp-blocked` / `security/csp-report-only` (a CSP violation while
the screen was measured; violations inside a third-party embed are the vendor's, not the
app's) and, in Chromium, `perf/scroll-shift`. The full list is in
[docs/rules.md](docs/rules.md). `layout/redirected` from 1.0 is now `run/not-audited`.

Options: `--orientation landscape|both` turns phones and tablets sideways;
`--pseudo-locale accented` rewrites every string as `[Šéţţîñĝš ·····]` (~40 % longer,
accented, bracketed) to expose labels that only fit in English and strings built by
concatenation; `--pseudo-locale rtl` flips the page to `dir="rtl"` to expose physical
`left/right` CSS; `--pseudo-locale worst` swaps in worst-case data (very long names, big
numbers, long words) — see [worst-case data](skills/qa-sweep/references/worst-case-data.md).
Screenshots are taken per scroll step (`screenshotsPerRoute`, default 3).

### `states` — dialogs, sheets and menus

Some of the worst mobile bugs only exist after a click. A **state** is a route plus steps;
qa-sweep runs the steps, then measures the topmost `[role=dialog]`, `[role=alertdialog]` or
`dialog[open]` (or `<main>` when there is none):

```json
{
  "states": [
    { "name": "mobile-menu", "route": "/", "only": ["iphone-se"], "steps": [{ "click": { "role": "button", "name": "Menu" } }] },
    { "name": "delete-account", "route": "/settings", "steps": [{ "click": { "text": "Delete account" } }] },
    {
      "name": "signup-errors",
      "route": "/signup",
      "escapeCloses": false,
      "steps": [
        { "fill": { "css": "input[type=email]" }, "value": "not-an-email" },
        { "press": "Enter" },
        { "wait": 300 }
      ]
    }
  ]
}
```

Steps: `click` / `fill` (with `value`) a target found by `css`, `text`, or `role` + `name`;
`press` a key; `wait` milliseconds; `goto` another route; `offline: true|false`; and
`expect` (`visible`, `hidden`, `text` or a `url` glob), which stops the scenario with
`states/expectation-failed` when it does not hold. A `fill` value of `@worst:<kind>`
(`email`, `name-long`, `name-short`, `emoji`, `rtl`, `long-2000`, `number-big`, `url-long`)
types a worst-case value.

| Scenario key | Default | Meaning |
|---|---|---|
| `name`, `route`, `steps` | — | Required name and route; the steps run in order. |
| `only` | all | Profile names this scenario runs on. |
| `escapeCloses` | `true` | `false` for layers that intentionally ignore Escape. |
| `expectFocus` | `true` | Focus must move into a modal, return to the trigger after Escape and not escape a full-screen layer. |
| `a11y` | `true` | Run axe inside the opened layer (when the `a11y` check is enabled). |
| `keyboard` | `auto` | On touch profiles, `auto` / `visual-viewport` simulates the iOS keyboard (the visual viewport shrinks), `layout-viewport` the Android resize, `off` skips it. |
| `primaryAction` | last enabled button | The control that must stay reachable with the keyboard open (`css`, `text` or `role` + `name`). |
| `network` | `[]` | Responses mocked in the browser while the scenario runs: see [network-boundary states](#network-boundary-states). |

| Rule | What it means |
|---|---|
| `states/not-triggered` | A step's target was not on screen: the state was **not audited** (error, never "clean"). |
| `states/dialog-no-scroll` | The dialog is taller than the viewport and does not scroll itself. |
| `states/unreachable-control` | A control inside a non-scrolling dialog is outside the viewport. |
| `states/keyboard-hides-action` | With ~45 % of the screen left (virtual keyboard open), the dialog does not scroll and hides controls. |
| `states/overflow-x`, `states/page-horizontal-scroll` | The dialog, or the page behind it, overflows horizontally. |
| `states/tap-target` / `states/tap-target-advisory` | Controls inside the layer under 24 px without the spacing exception (warning) / under 44 px (info), judged like `layout`. |
| `states/keyboard-covers-action` | iOS-style keyboard open on the layer's first text field: the primary action is behind it and nothing in the layer scrolls it into view. |
| `states/escape-does-not-close` | Escape does not close the dialog (opt out per state with `"escapeCloses": false`). |
| `states/focus-not-in-dialog` / `states/focus-not-restored` / `states/focus-lost` | Focus stayed outside an opened modal, did not return to its trigger after Escape, or fell to `<body>`. |
| `states/focus-escapes-overlay` | With a layer covering most of the screen open (a full-screen menu or dialog), Tab moves focus to something hidden under it. Make the page behind it `inert`. |
| `a11y/axe/*` | axe-core runs **inside the open dialog** when the `a11y` check is enabled (opt out per state with `"a11y": false`). |

Also: `states/expectation-failed` and `states/dialog-not-detected` (the state was **not**
audited), `states/overlay-without-dialog-role`, `states/escape-closed-too-much`,
`states/skeleton-mismatch`, `states/scroll-lock-shift`, `states/interaction-latency`, and in
Chromium `perf/late-shift` and `perf/shift-moved-control`: [docs/rules.md](docs/rules.md).

Profiles: `iphone-se`, `iphone-pro`, `ipad-portrait`, `laptop-1366` (override with
`profiles.states`); `only` limits a state to some of them. `--only a,b` runs a subset of
states.

#### Network-boundary states

A happy-path backend never shows the empty list, the error, the slow answer or the
5,000-row table. `network` mocks change what the **browser** receives for one scenario,
while the rest of the app stays real:

```json
{
  "states": [
    { "name": "orders-empty", "route": "/orders", "network": [{ "url": "**/api/orders*", "transform": "empty" }] },
    { "name": "orders-huge", "route": "/orders", "network": [{ "url": "**/api/orders*", "transform": "many:5000" }] },
    { "name": "orders-worst", "route": "/orders", "network": [{ "url": "**/api/orders*", "transform": "worst" }] },
    { "name": "orders-error", "route": "/orders", "network": [{ "url": "**/api/orders*", "status": 500, "json": { "error": "synthetic" } }] },
    { "name": "orders-slow", "route": "/orders", "network": [{ "url": "**/api/orders*", "delayMs": 3000 }] },
    { "name": "orders-failed", "route": "/orders", "network": [{ "url": "**/api/orders*", "abort": true }] }
  ]
}
```

| Mock key | Meaning |
|---|---|
| `url` | Glob matched against request URLs (required). The first matching mock wins. |
| `method` | Only requests with this method are matched (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`). |
| `status`, `json`, `jsonFile`, `body`, `contentType` | A canned answer: the request **never reaches the server**. `jsonFile` resolves from the config's directory. |
| `transform` | Rewrites the JSON of the real (or canned) answer: `empty`, `one`, `many:<1..5000>` (unique ids) or `worst` (worst-case names, e-mails, URLs, titles, counters). For a real answer only the page's own GET/HEAD is fetched; a write is never sent on the mock's behalf. |
| `delayMs` | Holds the answer: the loading state is measured, and `states/skeleton-mismatch` reports a skeleton whose height differs from the loaded screen. |
| `abort` | The request fails as a network error. |

Failures the mocks caused are expected and never reported as the app's failed requests.
Mocks act in the browser only: server-rendered data is not affected. Combine them with an
`{ "offline": true }` step for offline handling. See
[worst-case data](skills/qa-sweep/references/worst-case-data.md).

### `a11y` — accessibility

[axe-core](https://github.com/dequelabs/axe-core) with WCAG 2.0, 2.1 and 2.2 A/AA rules —
including **target size (2.5.8)**, which axe ships disabled and qa-sweep enables — plus
probes for criteria axe cannot decide automatically:

| Rule | WCAG | How it is measured |
|---|---|---|
| `a11y/axe/<rule-id>` | many | Every failing axe rule; critical/serious → error, moderate → warning, minor → info. Runs after scrolling so lazy content exists. |
| `a11y/text-spacing` | 1.4.12 | Applies line-height 1.5, paragraph spacing 2em, letter 0.12em, word 0.16em, and reports clipping or overflow that **appears** with them. |
| `a11y/reflow` | 1.4.10 | At 320 CSS px wide (1280 px at 400 % zoom) the page must not scroll horizontally. |
| `a11y/focus-not-visible` | 2.4.7 | Tabs through the page on desktop profiles; every focused element must change style or pixels vs. unfocused. |
| `a11y/focus-obscured` | 2.4.11 | The focused element must not be entirely hidden by sticky headers, footers or banners. |
| `a11y/keyboard-trap` | 2.1.2 | Focus must keep moving with Tab. |
| `a11y/focus-partly-obscured` | 2.4.12 | Most of the focused element (5 of 9 sample points) is hidden by author content. |
| `a11y/focus-indicator-contrast` | 2.4.13 | *(info)* The pixels the focus style changes contrast less than 3:1 with their unfocused colour; the browser's own ring is exempt. |
| `a11y/change-on-focus` | 3.2.1 | Moving focus onto a control navigated, opened a window or a dialog. |
| `a11y/text-resize` | 1.4.4 | With the default font size at 200 %, text is clipped or overflows (Chromium). |
| `a11y/label-hidden-twin` / `a11y/duplicate-id` | 1.3.1, 4.1.2 | A label pointing at a hidden element whose id a rendered one shares; interactive elements sharing an id. |
| `a11y/non-semantic-control` | 2.1.1, 4.1.2 | A visible element with a pointer cursor and a click handler that the keyboard cannot reach or operate. |
| `a11y/reduced-motion` | 2.2.2, 2.3.3 | With `prefers-reduced-motion: reduce`, infinite or > 5 s animations must stop. |
| `a11y/autoplay-media` / `a11y/auto-advancing` | 2.2.2 | A video that plays on its own without controls or a pause button; a carousel that advances without a pause control. |
| dark-mode `a11y/axe/color-contrast` | 1.4.3 | Contrast again with `prefers-color-scheme: dark`, reporting only failures the light theme does not have. |
| `a11y/axe-incomplete` | — | With `a11y.reportIncomplete`, what axe could not decide (needs a human). |
| `a11y/probe-failed` / `a11y/axe-failed` | — | A probe (or axe) could not run on this screen: what it checks was **not** audited. |

Profiles: `iphone-se` and `laptop-1366`. The keyboard walk runs on non-touch profiles and
again at each `a11y.keyboardViewports` size (390 and 640 px wide), where a navigation that
collapses into a menu is only reachable that way; it reaches links in WebKit (Alt+Tab, as in
Safari), iframes and open shadow roots. Route-level probes (reflow, reduced motion, dark
mode) run once per route. Every probe can be turned off in `a11y` (see the defaults below).
The page's own CSP stays in force during the audit. **Automated checks find a subset of barriers** (roughly a third to
a half); a clean run is not a conformance claim — test key flows with a keyboard and a
screen reader. See [the accessibility reference](skills/qa-sweep/references/accessibility.md).

### `perf` — Core Web Vitals

Lab performance in Chromium, each load in a fresh context (cold cache), **median of
`perf.runs`** (default 3):

| Rule | Default budget | Error above | Notes |
|---|---|---|---|
| `perf/lcp` | 2500 ms | 4000 ms | Largest Contentful Paint |
| `perf/cls` | 0.1 | 0.25 | Cumulative Layout Shift, session windows like `web-vitals` |
| `perf/tbt` | 200 ms | 600 ms | Total Blocking Time — the lab proxy for INP |
| `perf/fcp` | 1800 ms | — | First Contentful Paint |
| `perf/page-weight` | 3000 KB mobile / 5000 KB desktop (info) | — | Transferred bytes; `budgets.pageWeightKb` sets your own budget |
| `perf/server-response` | 600 ms | — | Time to first byte, unthrottled profiles only (`budgets.serverResponseMs`) |
| `perf/js-weight` | off | — | Script bytes transferred (set `budgets.jsKb`) |
| `perf/oversized-image` | — | — | Image ≥ 1.5× larger than displayed × DPR |
| `perf/image-without-dimensions` | — | — | No `width`/`height` or `aspect-ratio`: a layout-shift risk |

`perf/lcp` names the LCP element and its breakdown (TTFB, load delay, load duration,
render delay); `perf/cls` names what moved. With `perf.diagnostics` (default on) the network
ledger adds `perf/lcp-lazy-loaded`, `perf/lcp-not-discoverable`, `perf/lcp-no-priority`,
`perf/cache-policy`, `perf/html-long-cache`, `perf/uncompressed`, `perf/render-blocking`,
`perf/unused-preconnect` and `perf/legacy-image-format`; `perf/shift-moved-control` reports a
layout shift that moved a link, button or field under the user's finger.

Profiles: `mobile` (412×823, touch) and `desktop` (1350×940). With `throttling: "mobile"`
(default), touch profiles run with DevTools **Slow 4G** (562.5 ms RTT, 1.47 Mbps down,
675 Kbps up) and **4× CPU slowdown**. Measure the production build; lab numbers are for
budgets and regressions, not a replacement for field data. See
[the performance reference](skills/qa-sweep/references/performance.md).

### `seo` — search and sharing metadata

Reads the **rendered** `<head>` (client-rendered tags count) of each route, plus the site's
`robots.txt` and `sitemap.xml`:

| Rule | Checks |
|---|---|
| `seo/title` | Present, 10–60 characters, not duplicated across routes |
| `seo/meta-description` | Present, 50–160 characters |
| `seo/canonical` | Exactly one, absolute URL |
| `seo/noindex` | `noindex` in meta robots or `X-Robots-Tag` while `seo.expectIndexable` is true |
| `seo/lang` | `<html lang>` |
| `seo/viewport` | Present, and does not block zoom (`user-scalable=no`, `maximum-scale` < 2) |
| `seo/h1` | Exactly one `<h1>` |
| `seo/open-graph` | `og:title`, `og:description`, `og:image` |
| `seo/structured-data` | Every JSON-LD block parses |
| `seo/robots-txt` | Served, and does not disallow the whole site |
| `seo/sitemap` | A sitemap resolves (robots.txt `Sitemap:` lines, `/sitemap.xml`, `/sitemap-index.xml`, `/sitemap_index.xml`) |
| `seo/hreflang` | Absolute, valid language codes, self-reference, alternates link back (`seo.hreflang`) |
| `seo/soft-404` | A random missing path (`/qa-sweep-404-<random>`) must answer 404/410 (`seo.soft404`) |
| `seo/sitemap-url-status` / `seo/orphan-page` / `seo/missing-from-sitemap` / `seo/duplicate-url` | Cross-page checks from the `links` crawl: sitemap URLs that fail, redirect or are noindex; sitemap pages nothing links to; indexable pages missing from the sitemap; two URL forms both answering 200 |

### `security` — headers and cookies

External hygiene, not a penetration test. Run it against the production build or a preview
deploy — dev servers rarely send these headers.

| Rule | Checks |
|---|---|
| `security/hsts` | `Strict-Transport-Security` (HTTPS only) |
| `security/csp` | `Content-Security-Policy` present |
| `security/content-type-options` | `X-Content-Type-Options: nosniff` |
| `security/frame-options` | `frame-ancestors` in CSP or `X-Frame-Options` (clickjacking) |
| `security/referrer-policy` | `Referrer-Policy` present |
| `security/cookie-flags` | `Secure` over HTTPS, `HttpOnly` on session-like cookies, `SameSite=None` only with `Secure` |
| `security/source-map` | Same-origin scripts whose `.map` is publicly downloadable |
| `security/secret-in-bundle` | A provider-prefixed credential (Stripe, AWS, GitHub, Slack, OpenAI, Anthropic, SendGrid, npm, private key, Supabase `service_role`) in a first-party script or hydration data — reported **redacted** |
| `security/csp-blocked` / `security/csp-report-only` | The CSP blocked (or would block) something the page asked for while `layout`/`states` measured it |
| `security/csp-static-nonce` | The CSP nonce is identical in two loads of the page (usually cached HTML) |
| `security/http-not-redirected` | `http://<host>/` serves the site instead of redirecting to https |
| `security/error-disclosure` | A 4xx/5xx page shows a debugger or a stack trace (the report names the signature, never the content) |
| `security/exposed-file` / `security/cors-reflection` | Opt-in probes, see below |

Plus CSP quality notes, supply-chain rules (`compromised-script-host`, `unpinned-cdn-script`,
`sri-missing`), `insecure-form-action` and `version-disclosure`: [docs/rules.md](docs/rules.md).
On a local or private host the header rules are downgraded to info (`security/local-headers`)
because a hosting platform usually adds them in production; `security.expectHeadersLocally:
true` keeps them.

**Rules of engagement.** The security check is black-box and non-destructive: GET and HEAD
only, to the app's own origin, with no payloads, no fuzzing, no crafted `Host` or
`X-Forwarded-*` headers and no parameter tampering. Response bodies are matched against
signatures and dropped. What each probe sends:

| Probe (`security.probes.*`) | Default | Requests |
|---|---|---|
| `staticNonce` | on | When the page's CSP uses a nonce: the document fetched twice more, to compare the nonces. |
| `httpsRedirect` | on | For an https `baseUrl` on a public host: one `GET http://<host>/` (port 80, without credentials: another origin). |
| (error pages) | on | One `GET /qa-sweep-404-<random>`: the soft-404 baseline and the error-page scan. |
| `exposedFiles` | **off** | Sequential GETs with `Range: bytes=0-4095` to `/.git/HEAD`, `/.git/config`, `/.env`, `/.env.local`, `/.env.production`. |
| `cors` | **off** | Two GETs of the page with an `Origin` header on an unregistrable `.invalid` host. |

Turn the opt-in probes on for a **production** host only after warning whoever owns its WAF
and alerting: they look like reconnaissance, and a WAF may block the CI runner. Never point
any probe at a host you are not authorised to test.

**Secrets found during QA.** A credential is printed only redacted (first and last four
characters and its length) in every output, including other findings that copied it (a
console error that logged the key). Rotate it first, then remove it from client code; never
paste the value into a ticket, chat or commit, and refer to it by its redacted fingerprint.

### `links` — broken links and assets

Crawls the site **in a real browser** (client-rendered links count), starting from `routes`
and `sitemap.xml`, staying on the same origin, up to `links.maxPages` (default 50):

| Rule | What it means |
|---|---|
| `links/broken` | A link answers ≥ 400 or does not answer. HEAD first, GET when HEAD is refused, one retry honouring `Retry-After` on 429. |
| `links/failed-request` | An image, script, stylesheet, font or XHR failed or answered ≥ 400 while loading the page. |
| `links/mixed-content` | An HTTPS page requested an `http:` resource. |
| `links/unverifiable` / `links/redirected` / `links/redirect-chain` | *(info)* Another site's bot wall; a same-site link to a permanent redirect or a chain. |
| `links/crawl-truncated` | The crawl stopped at `links.maxPages` with URLs still queued. |

External links are checked only with `links.external: true`. Put logout, delete and download
URLs in `links.ignore` (regular expressions) so the crawler never visits them. Tracking
parameters in `links.stripParams` are dropped, at most `links.maxQueryVariants` query
variants of one path are crawled, and `links.originAliases: "auto"` treats the hosts
named by the pages' canonicals and the sitemap (e.g. production) as the same site.
`qa-sweep discover` runs the same crawl and prints the routes it found.

### `visual` — screenshot regression

Full-page screenshots (lazy content woken first, animations disabled, caret hidden, fonts
loaded, `visual.mask` selectors painted over) compared with committed baselines using
[pixelmatch](https://github.com/mapbox/pixelmatch):

| Rule | What it means |
|---|---|
| `visual/new-baseline` | No baseline existed; the screenshot was saved as one (info). |
| `visual/diff` | More than `maxDiffPixelRatio` (0.1 %) of pixels differ beyond `threshold` (0.1). Writes `-actual.png` and `-diff.png`. |
| `visual/size-changed` | The page size changed (with `visual.stepped`: the number of scroll steps changed). |
| `visual/blank-capture` | Most of a full-page capture came out blank (scroll-driven scenes): use `visual.stepped`. |
| `visual/steps-truncated` | With `visual.stepped`, the page needs more steps than `visual.maxSteps` (40): the rest was NOT compared. |

`visual.stepped: true` captures one baseline per viewport-sized scroll step instead of one
full-page image; each step is captured until two consecutive shots are identical, and a diff
names the step and its scroll offset. At most `visual.maxSteps` (40) steps are compared; a
longer page gets `visual/steps-truncated` instead of a silent pass. Looping demos and
carousels never settle: hide them with `visual.mask`.

```bash
npx qa-sweep visual              # first run creates qa-baselines/*.png — commit them
npx qa-sweep visual              # later runs compare
npx qa-sweep visual --update     # accept the current screenshots as the new baselines
```

Baseline names include route, engine, profile **and OS** (`pricing-chromium-laptop-1366-linux.png`)
because fonts render differently on macOS and Linux: generate CI baselines on CI.
`visual` is not in the default `checks`; add it when you have baselines.

### `redirects`

Requests each configured path **without following redirects** and checks the status and
`Location` (relative and absolute same-origin locations are equivalent):

```json
{
  "redirects": [
    { "path": "/old-pricing", "status": 308, "location": "/pricing", "preserveQuery": true },
    { "path": "/nope", "status": 404 },
    { "url": "http://www.example.com/", "status": 301, "expectHttps": true }
  ]
}
```

Each entry has a `path` (on `baseUrl`) or an absolute `url` (host-level checks such as
www → apex or http → https; credentials go only to the `baseUrl` origin), the expected
`status`, and optionally `location`, `method` (`GET` or `HEAD`, never anything else),
`preserveQuery` (a `qa_sweep_marker=1` parameter must survive in `Location`:
`redirects/query-dropped`) and `expectHttps` (`redirects/not-https`).

### `content-diff` — prove a redesign changed no copy

```bash
npx qa-sweep content-diff https://production.example.com http://127.0.0.1:3000
```

Renders each route on both servers and compares the **visible text** (including
screen-reader-only text), ignoring order, classes and markup. Reports `content/removed` and
`content/added` fragments, and `content/scroll-capped` when an infinite page was not compared
to the end. `contentDiff.profiles` compares at several sizes. Ideal for "visual refresh
only" pull requests. It is not part of `all`.

## Commands

| Command | What it does |
|---|---|
| `qa-sweep all [url]` | Runs every check in `checks` into **one** run and one HTML report. `--checks a,b` overrides the list. |
| `qa-sweep layout [url]` | Responsive layout sweep. |
| `qa-sweep states [url] [--only a,b]` | Interaction states. |
| `qa-sweep a11y [url]` | Accessibility: axe-core plus keyboard, focus, reflow, text and motion probes. |
| `qa-sweep perf [url]` | Core Web Vitals, budgets and network diagnostics. |
| `qa-sweep seo [url]` | Metadata, robots.txt, sitemap, hreflang, soft 404. |
| `qa-sweep security [url]` | Headers and CSP, cookies, source maps, secrets in bundles, supply chain, error pages (GET/HEAD to the app's own origin only). |
| `qa-sweep links [url]` | Crawl for broken links and failed requests. |
| `qa-sweep visual [url] [--update]` | Visual regression. |
| `qa-sweep redirects [url]` | Status codes and `Location` headers. |
| `qa-sweep content-diff <baseline> <candidate>` | Visible-text diff between two servers. |
| `qa-sweep discover [url] [--write routes.json]` | Routes from `sitemap.xml` + crawl. |
| `qa-sweep login [url] [--route /login] [--storage-state file]` | Sign in by hand once; saves the session. `--until-url <regex>` / `--until-cookie <name>` finish without pressing Enter, `--timeout <ms>` caps the wait, `--scripted` signs in with the `auth.login` steps instead of a person. |
| `qa-sweep merge <dir…> --out <dir>` | Combines sliced runs (each with its own `--out`) into one report: rows dedupe per screen (the later input wins, with a warning; runs with different `--label`s stay apart) and coverage is recomputed. |
| `qa-sweep doctor [url]` | Checks Node, Playwright, both browsers and the server, and prints the fix for each problem. |
| `qa-sweep browsers [chromium] [webkit] [--with-deps]` | Downloads the browser builds matching qa-sweep's Playwright. |
| `qa-sweep init [--force]` | Writes a starter `qa-sweep.config.json`. |
| `qa-sweep rules` | Lists every rule id with its default severity. |
| `qa-sweep install` / `uninstall` | Installs or removes the agent skill (`--agents a,b`, `--all-agents`, `--dir <path>`, `--project`, `--force`, `--dry-run`: see [Installing the skill](#installing-the-skill)). |

Flags (they override the config file):

| Flag | Meaning |
|---|---|
| `-c, --config <file>` | Config file (default: `qa-sweep.config.json`, `.mjs` or `.js` in the current directory). |
| `-r, --routes <list\|file>` | `/,/pricing` or a JSON array file. |
| `-e, --engine <name>` | `chromium`, `webkit` or `both`. |
| `-o, --out <dir>` | Output directory (default `qa-results`). |
| `--checks <list>` | Checks run by `all`. |
| `--fail-on <level>` | `error`, `warning`, `info` or `never` (default `warning`). |
| `--reporter <list>` | `html,junit,sarif,github` (default `html,github`). |
| `--baseline <file>` | An earlier `results.json`; findings not in it are marked **new**. |
| `--only-new` | With `--baseline`: only new findings affect the exit code. |
| `--workers <n>` | Pages in parallel per engine, 1–8 (default 1). |
| `--orientation <mode>` | `portrait`, `landscape` or `both` for touch profiles. |
| `--pseudo-locale <mode>` | `layout`: `accented`, `rtl` or `worst` (worst-case data). |
| `--storage-state <file>` | Session file from `qa-sweep login`. |
| `--no-screenshots` | Measure only — much faster on re-checks. |
| `--screenshot-format <f>` | `png` or `jpeg` for layout and states screenshots. |
| `--update` | `visual`: accept current screenshots as baselines. |
| `--summary` / `--full` | Compact console (totals per rule, worst findings, every NOT audited screen, report paths) or every finding. Summary is the default when stdout is not a terminal (agents, CI); `QA_SWEEP_SUMMARY=1`/`0` forces either. |
| `--expand` | `layout`: open closed disclosures and audit them in an extra `[expanded]` row. |
| `--widths <from-to:step>` | `layout`: measure every width in the range, e.g. `320-1600:20`. |
| `--scroll-stops <list>` | `layout`: scroll positions measured, e.g. `0,0.5,1`. |
| `--extended-profiles` | Adds Windows scaling, short laptop, tablet and ultrawide profiles (`profileSet: "extended"`). |
| `--clock <iso>` | Freeze `Date` at this instant in every page (timers keep running). |
| `--block-third-party` | Abort requests to origins that are not first-party (`network.blockThirdParty`). |
| `--page-delay <ms>` | Wait before every navigation (rate-limited servers). |
| `--label <name>` | Name the run (e.g. the role it signed in as): every row is prefixed `[name]` and `merge` keeps runs with different labels apart (`label`). |
| `-h, --help` / `-v, --version` | Help and version. |

## Configuration

`qa-sweep.config.json` (or `.mjs`/`.js` exporting the object — `defineConfig` from
`qa-sweep` gives editor types). The config is **validated strictly** against a
[JSON Schema](schema/qa-sweep.schema.json): unknown keys and wrong types are errors with the
exact path (`states.0.steps.1: a step needs exactly one of …`), never silently ignored. Add
`"$schema"` for autocomplete in VS Code and JetBrains:

```json
{
  "$schema": "https://unpkg.com/qa-sweep@1/schema/qa-sweep.schema.json",
  "baseUrl": "http://127.0.0.1:3000",
  "routes": ["/", "/pricing", "/login"]
}
```

Strings may use **environment variables**: `${NAME}` or `${NAME:-fallback}`. A missing
variable without a fallback is an error. Keep secrets there, not in the file.

A complete, commented-by-example config: [examples/qa-sweep.config.json](examples/qa-sweep.config.json).

### General

| Key | Default | Meaning |
|---|---|---|
| `baseUrl` | `http://127.0.0.1:3000` | The server under test (http/https). |
| `routes` | `["/"]` | Paths starting with `/`, query strings allowed. |
| `engines` | `["chromium"]` | `chromium` and/or `webkit`. |
| `outDir` | `qa-results` | Where reports and screenshots go. |
| `label` | `null` | A name for this run (`--label`), e.g. the role it signed in as; `merge` keeps rows of runs with different labels apart. |
| `checks` | all but `visual` | What `all` runs: `redirects`, `seo`, `security`, `layout`, `states`, `a11y`, `links`, `perf`, `visual`. |
| `failOn` | `warning` | Lowest severity that makes the exit code 1; `never` always exits 0. |
| `reporters` | `["html","github"]` | Extra outputs: `html`, `junit`, `sarif`, `github`. JSON and Markdown are always written. |
| `rules` | `{}` | Per-rule severity overrides or `"off"`; `prefix/*` wildcards. An override can carry its reason and expiry: `{ "severity": "off", "reason": "…", "until": "2027-01-31" }`. |
| `baseline` | `null` | Earlier `results.json` to mark new findings. |
| `onlyNew` | `false` | Exit code considers only new findings. |
| `workers` | `1` | Parallel pages per engine (1–8). |
| `orientation` | `portrait` | `portrait`, `landscape` or `both` (touch profiles). |
| `pseudoLocale` | `null` | `accented`, `rtl` or `worst` for the layout sweep. |
| `waivers` | `[]` | Accepted findings `{ rule, reason, until?, route?, state?, profile?, engine?, target? }`: they stay in the report but do not fail the run until `until`, then `run/waiver-expired`. Prefer them to `rules: { id: "off" }`. |
| `consoleOutput` | `full` | `summary` prints the compact console (see `--summary`). |
| `profileSet` | `default` | `extended` adds Windows scaling, short laptop, tablet, iPad Pro, ultrawide and phone-landscape Chromium profiles. |
| `expectRevision` | `null` | `{ url, json, equals }`: exit 2 unless the server reports this build (e.g. the commit you meant to test). |
| `screen` | see below | The wrong-screen guard: `ready` / `readyByRoute` (app-shell selector), `readyTimeoutMs` (5000), `blockedText` (`[{ name, pattern, except? }]`), `minTextChars` (1), `expectStatus`, `allowRedirects`, `maxNotAuditedRatio` (0.5), `pageDelayMs`, `retry: { pattern, waitMs }` (reload once on a rate-limit page; still rate-limited after it → `run/not-audited`). |
| `console` | `{ ignore: [], thirdParty: "info" }` | Regexes of console errors to ignore; severity of errors from third-party scripts (`off` drops them). |
| `network` | `{ blockThirdParty: false, allowOrigins: [], block: [] }` | Abort third-party requests, extra first-party origins, URL regexes to abort. Blocked requests are never reported as failed. |

### Measurement

| Key | Default | Meaning |
|---|---|---|
| `screenshots` | `true` | Take screenshots during the layout sweep. |
| `screenshotsPerRoute` | `3` | Scroll steps captured per route × profile. |
| `maxScrollSteps` | `10` | Viewport-height steps scrolled to wake lazy content. |
| `minTapTarget` | `44` | Advisory tap target in CSS px on touch profiles (reported as info). |
| `minTapTargetAA` | `24` | WCAG 2.5.8 minimum in CSS px on touch profiles (warning, with the spacing exception). |
| `minInputFontPx` | `16` | Below this, iOS zooms into a focused field. |
| `minTextFontPx` | `12` | Visible text below this on touch profiles is `layout/tiny-text` (info); `aria-hidden` mockups and SVG text are skipped. |
| `ignoreSelectors` | `.sr-only`, `[data-sr-only]`, `.visually-hidden` | Never measured. |
| `proseSelectors` | `p`, `li`, `blockquote`, `td` | Containers whose text decides whether an inline link is in running text (a word, not a tap target): the container must hold ≥ 2.5× the link's text, so a lone `li > a` in a nav is still checked. |
| `localStorage` | `{}` | Keys set before every page load (dismiss cookie banners, onboarding). |
| `cookies` | `[]` | `{ name, value, path? }` set on the `baseUrl` origin only (never a domain wildcard). |
| `clock` | `null` | Fixed `Date` (ISO 8601) in every page; only `Date` is frozen. |
| `seedRandom` | `null` | Seed for a deterministic `Math.random` in every page. |
| `classicScrollbars` | `true` | Chromium `layout`, `states` and `a11y` use classic, space-taking scrollbars (Windows/Linux desktops) on **every** non-touch Chromium profile, including `macbook-*` ones; `false` gives overlay scrollbars (macOS). A `100vw` overflow reported on a Mac profile is the Windows experience. |
| `screenshotFormat` | `png` | `png` or `jpeg` for layout and states screenshots. |
| `stripUpgradeInsecureRequests` | `true` | Remove only that CSP directive from documents served over `http` on a loopback or private host, so WebKit can load their assets. To do it qa-sweep fetches such documents itself, and WebKit cannot take a fetched redirect: a redirecting local document reaches the server twice in WebKit. Set `false` when a local WebKit run must follow one-time links (magic links, token callbacks). |
| `navigationTimeoutMs` | `45000` | Page load timeout. |
| `networkIdleTimeoutMs` | `5000` | Cap on waiting for network idle (pages that poll never get there). |
| `settleMs` | `700` | Pause after load before measuring. |

### Per-check sections

| Key | Defaults |
|---|---|
| `auth` | `{ storageState: null, httpCredentials: null, headers: {}, login: null }` — see [Signed-in pages](#signed-in-pages) and [Scripted login](#scripted-login-authlogin). |
| `profiles` | `{ chromium, webkit, states, a11y, perf, visual }` — each `null` (built-in) or a list. See [Device profiles](#device-profiles). |
| `states` | `[]` — `{ name, route, steps, only?, escapeCloses?, a11y? }`. |
| `redirects` | `[]` — `{ path, status, location? }`. |
<!-- config-defaults:start (generated by npm run docs) -->
| `contentDiff` | `{ routes: null, width: 1440, height: 900, profiles: null }` |
| `a11y` | `{ routes: null, tags: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"], disableRules: [], exclude: [], reportIncomplete: false, textSpacing: true, reflow: true, keyboard: true, keyboardMaxTabs: 40, reducedMotion: true, darkMode: true, keyboardViewports: [{ width: 390, height: 844 }, { width: 640, height: 800 }], textResize: true, labels: true, nonSemanticControls: true, changeOnFocus: true, autoplay: true, focusIndicatorContrast: true }` |
| `perf` | `{ routes: null, runs: 3, throttling: "mobile", budgets: { lcpMs: 2500, cls: 0.1, tbtMs: 200, fcpMs: 1800, pageWeightKb: null, jsKb: null, serverResponseMs: 600 }, diagnostics: true }` |
| `links` | `{ crawl: true, sitemap: true, maxPages: 50, external: false, ignore: [], concurrency: 4, timeoutMs: 10000, originAliases: "auto", stripParams: ["utm_*", "fbclid", "gclid", "mc_eid"], maxQueryVariants: 3, reportRedirects: true }` |
| `seo` | `{ routes: null, expectIndexable: true, canonicalOrigin: null, hreflang: true, soft404: true }` |
| `security` | `{ routes: null, expectHeadersLocally: false, cspViolations: true, secrets: true, maxScriptBytes: 10485760, firstPartyOrigins: [], probes: { httpsRedirect: true, exposedFiles: false, cors: false, staticNonce: true } }` |
| `visual` | `{ routes: null, baselineDir: "qa-baselines", threshold: 0.1, maxDiffPixelRatio: 0.001, mask: [], fullPage: true, stepped: false, maxSteps: 40, blankBandRatio: 0.25 }` |
| `layout` | `{ scrollStops: [0, 0.5, 1], expand: false, widthSweep: null, fixedLayerMaxRatio: 0.35 }` |
<!-- config-defaults:end -->

`routes: null` inside a section means "use the top-level `routes`" — useful to run `perf` or
`visual` on a few key pages only.

## Device profiles

**Chromium** (`layout`), touch profiles in bold:

| Name | Viewport | DPR |
|---|---|---|
| **phone-320** | 320 × 568 | 2 |
| **android-360** | 360 × 800 | 3 |
| **iphone-se** | 375 × 667 | 2 |
| **iphone-pro** | 393 × 852 | 3 |
| **iphone-pro-max** | 440 × 956 | 3 |
| **ipad-portrait** | 834 × 1194 | 2 |
| windows-1366 | 1366 × 768 | 1 |
| macbook-air-13 | 1440 × 900 | 2 |
| macbook-pro-14 | 1512 × 982 | 2 |
| desktop-1080p | 1920 × 1080 | 1 |

`profileSet: "extended"` (`--extended-profiles`) adds `windows-125` (1536 × 730 @ 1.25),
`windows-150` (1280 × 580 @ 1.5), `laptop-short` (1093 × 520), **tablet-1024**,
**ipad-pro-12.9-landscape** (1366 × 1024), `ultrawide` (3440 × 1300) and
**phone-landscape-844** (844 × 390).

**WebKit** (`layout`) uses Playwright's real device descriptors — user agent, viewport,
DPR, touch: `iPhone SE`, `iPhone 15`, `iPhone 15 Pro Max`, `iPad Mini`, `iPad Pro 11` — plus
`desktop-safari-1440` (1440 × 900, the Desktop Safari user agent). Any
[Playwright device name](https://github.com/microsoft/playwright/blob/main/packages/playwright-core/src/server/deviceDescriptorsSource.json)
works; unknown names are skipped with a warning.

Other checks use their own short lists: `states` (`iphone-se`, `iphone-pro`,
`ipad-portrait`, `laptop-1366`), `a11y` (`iphone-se`, `laptop-1366`), `perf` (`mobile`,
`desktop`) and `visual` (`iphone-pro`, `laptop-1366`).

Override per check:

```json
{
  "profiles": {
    "chromium": [{ "name": "galaxy-fold", "width": 280, "height": 653, "dpr": 3, "touch": true }],
    "webkit": ["iPhone 15", "iPad Pro 11"],
    "perf": [{ "name": "mobile", "width": 412, "height": 823, "dpr": 1.75, "touch": true }]
  }
}
```

With `orientation: "landscape"` touch profiles swap width and height (and get a
`-landscape` suffix); `both` runs each twice.

## Signed-in pages

Watch for `run/not-audited` (`redirected to /login`): the route bounced and the screen was
**not** audited. When most screens bounce, the run exits 2.

**1. Save a real session once** (SSO, 2FA and captchas work — you sign in by hand; for CI see
[Scripted login](#scripted-login-authlogin)):

```bash
npx qa-sweep login https://staging.example.com --route /login
# sign in with a TEST account in the window, press Enter → .auth/qa-sweep.json
npx qa-sweep all --storage-state .auth/qa-sweep.json
```

The file contains live cookies: **git-ignore `.auth/`**. It covers cookies and localStorage
(not sessionStorage).

**Roles**: one session file and one labelled run per role, merged into one report (labelled
rows never replace each other; a route a role is not meant to see goes in that run's
`screen.allowRedirects` or out of its routes):

```bash
npx qa-sweep all --storage-state .auth/admin.json --label admin --out qa-results/admin
npx qa-sweep all --storage-state .auth/customer.json --label customer --out qa-results/customer
npx qa-sweep merge qa-results/admin qa-results/customer --out qa-results/roles
```

**2. Headers or basic auth** for protected previews — sent **only to the app's own origin**,
never to third parties, and re-checked on every redirect hop (a same-origin image that
redirects to a bucket or CDN reaches it without them). In Chromium each hop is decided as
it happens, so nothing is requested twice. In WebKit qa-sweep has to request a redirecting
same-origin URL itself first to see where the chain ends, so every document of the chain,
its final page included, reaches the server twice (avoid one-time links there), and a form
post is sent without `auth.headers`.
A `fetch`/XHR POST is sent once: when it is redirected, qa-sweep follows the chain the way
the browser would (a 303 becomes a GET, a 307/308 resends the body) and hands the final
answer to the page. Cookies are never copied into a request: the browser attaches them, per
origin, on every hop. A request the page sends to another origin keeps its own headers
(its own `Authorization` to its API stays):

```json
{
  "auth": {
    "headers": { "x-vercel-protection-bypass": "${VERCEL_BYPASS}" },
    "httpCredentials": { "username": "qa", "password": "${PREVIEW_PASSWORD}" }
  }
}
```

**3. A mock backend** for apps whose backend is impractical to run — see
[the mock-backend recipe](skills/qa-sweep/references/mock-backend.md).

### Scripted login (`auth.login`)

For CI, where no one can sign in by hand, describe the sign-in in the config and let
`qa-sweep login --scripted` run it headless (it is also used when `auth.login` is set and
there is no TTY). It saves the session to `auth.login.stateFile`
(default `.auth/qa-sweep-login.json`); pass that file to the audits:

```json
{
  "auth": {
    "login": {
      "route": "/login",
      "steps": [
        { "fill": { "css": "form#sign-in input[type=email]" }, "value": "${QA_EMAIL}" },
        { "fill": { "css": "form#sign-in input[type=password]" }, "value": "${QA_PASSWORD}" },
        { "click": { "role": "button", "name": "Sign in" } }
      ],
      "success": { "notPath": "/login", "selector": "[data-testid=account-menu]" },
      "timeoutMs": 30000
    }
  }
}
```

```bash
QA_EMAIL=qa@example.test QA_PASSWORD=… npx qa-sweep login --scripted
npx qa-sweep all --storage-state .auth/qa-sweep-login.json
```

- Steps: `click`, `fill` (+ `value`), `press`, `wait`, `goto` and `expect`
  (`visible`, `hidden`, `text`, `url`). Targets are `css`, `role` (+ `name`) or `text`.
- A password field only accepts a `${ENV}` placeholder: a literal password in the config is
  a config error, so it never lands in git.
- `success` needs `notPath` (the page left that route) and/or `selector` (visible after
  sign-in). Neither within `timeoutMs`, or a failing step, is a setup error (exit 2): the
  audits never run against a login page.
- Use a TEST account. SSO, 2FA and captchas need the interactive `qa-sweep login`.

## Reports and exit codes

Every run writes to `outDir` (default `qa-results/`):

| File | Contents |
|---|---|
| `index.html` | Self-contained report: totals, filters by severity / check / text / new, every finding with its rule's explanation, screenshot thumbnails, light and dark themes. Works from `file://` and as a CI artifact. |
| `results.json` | Everything machine-readable: version, timestamps, totals, sections, rows, findings. Also the input for `--baseline`. |
| `<check>-<engine>.md` / `.json` | Per-section report, e.g. `layout-webkit.md`. |
| `junit.xml` | With `reporters: ["junit"]`: one test case per row; findings at or above `failOn` are failures. |
| `qa-sweep.sarif` | With `reporters: ["sarif"]`: SARIF 2.1.0 with rule metadata and stable fingerprints. |
| `screenshots/`, `states/`, `visual/` | Evidence images. |

On GitHub Actions (`reporters` includes `github`, the default), findings also become
**annotations** (worst first) and a **job summary** table.

### Coverage and provenance

`results.json` says what was really audited and with what, so a report can be honest about
its scope:

- `coverage`: checks configured and run, engines, routes configured and run, `partial` and
  its `reasons` (routes sliced with `--routes`, a subset of `--checks`, screens not audited).
  The console's last line and the HTML report say "partial" with the same reasons.
- `provenance`: qa-sweep, Node, Playwright and browser versions, OS, the git revision of
  the working directory (and whether it was dirty), the auth modes used (never their
  values), the profile set and a hash of the config with every secret-bearing value
  redacted.

`qa-sweep merge` recomputes coverage over the merged slices.

**Exit codes**: `0` — nothing at or above `failOn`; `1` — findings at or above `failOn`;
`2` — usage, config or setup problem (invalid config, a `.mjs` config that does not load,
server not answering, browser missing, session file missing, the app's styles did not load,
`expectRevision` mismatch, or more than `screen.maxNotAuditedRatio` of the screens not
audited). A `2` never means "your app is broken"; it means "nothing (or too little) was
audited". `3` — internal error: a qa-sweep bug; rerun with `QA_SWEEP_DEBUG=1` and report it.
`130` / `143` — the run was interrupted (Ctrl-C / SIGINT, or SIGTERM from `timeout`, CI or an
agent cancel): the browsers are closed, nothing is relaunched and no report is written; the
check in progress writes nothing, and only the per-check files of checks that finished before
the signal remain in `outDir`.

## Severities, rules and baselines

Each finding has a rule id and one of three severities: **error** (users are blocked or the
page is broken), **warning** (a real defect with a workaround), **info** (worth knowing).
`npx qa-sweep rules` and [docs/rules.md](docs/rules.md) list all of them.

```json
{
  "failOn": "error",
  "rules": {
    "layout/clipped-text": "info",
    "seo/open-graph": "off",
    "a11y/axe/*": "error",
    "a11y/axe/region": "warning"
  }
}
```

The most specific key wins (`a11y/axe/region` > `a11y/axe/*` > `a11y/*`).

**Baselines** let an existing app adopt qa-sweep without fixing everything first:

```bash
npx qa-sweep all --out qa-baseline        # record today's state (commit qa-baseline/results.json)
npx qa-sweep all --baseline qa-baseline/results.json --only-new   # fail only on new findings
```

A finding is the same across runs when the check, route, profile, engine, rule and target
match — a changing pixel count does not make it new. The HTML report marks new findings and
can filter to them, and resolved findings are listed for screens audited in both runs.
Baselines recorded with 1.0 mark every finding as new once: record them again with 1.1.

## Noise controls

Every rule exists because a naive version buried real defects, and qa-sweep already ignores
screen-reader-only text, links in running text, parked slides, invisible layers and
requests it blocked itself. What is left that you may not care about is tuned in the config,
never by deleting findings:

| Control | Use it for |
|---|---|
| `waivers` | An accepted finding, with a `reason` and an `until` date: it stays in the report, stops failing the run, and comes back as `run/waiver-expired`. Prefer it to turning a rule off. |
| `rules` | A severity change or `"off"` for a whole rule or `prefix/*` (with an optional reason and expiry). |
| `console.ignore`, `console.thirdParty` | Benign console messages (router prefetch cancellations); the severity of errors from third-party scripts (`info` by default, `off` drops them). |
| `network.blockThirdParty` / `--block-third-party`, `network.block` | Measure your own code without analytics and widgets; abort URLs you do not want hit. Blocked requests are never reported as failed. |
| `ignoreSelectors`, `proseSelectors` | Elements never measured; containers whose text makes an inline link a word, not a tap target. |
| `security.expectHeadersLocally` | Header findings on a local server are info by default (`security/local-headers`); `true` keeps them. |
| `a11y.exclude`, `a11y.disableRules` | Third-party widgets you cannot fix (tell their vendor) and axe rules that do not apply. |
| `visual.mask` | Clocks, avatars, ads and looping demos in screenshots. |
| `localStorage`, `cookies`, `clock`, `seedRandom` | Pre-dismiss banners, freeze dates and randomness so runs compare. |

`info` findings never fail a run under the default `failOn: warning`. The tap-target pair
is the commonest source of volume: `layout/tap-target` (under 24 px without the spacing
exception) is the WCAG 2.5.8 AA defect, `layout/tap-target-advisory` (under 44 px) is
advice. Triage guidance: [references/triage.md](skills/qa-sweep/references/triage.md).

## CI and the GitHub Action

```yaml
# .github/workflows/qa.yml
name: QA
on: [pull_request]
jobs:
  qa:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: npm }
      - run: npm ci && npm run build
      - run: npm run start -- --port 3000 &
      - run: npx wait-on http://127.0.0.1:3000
      - uses: matheusbgodoi/qa-sweep@v1
        with:
          url: http://127.0.0.1:3000
          command: all              # or layout, a11y, perf, …
          fail-on: error
          # config: qa-sweep.config.json
          # checks: layout,a11y,seo
          # baseline: qa-baseline/results.json
          # only-new: true
          # browsers: chromium        # faster if you only need Chromium
```

| Input | Default | Meaning |
|---|---|---|
| `url` | — | Base URL of the running app (overrides `baseUrl`). |
| `command` | `all` | `all`, `layout`, `states`, `a11y`, `perf`, `links`, `seo`, `security`, `visual` or `redirects`. |
| `config` | — | Path to the config file. |
| `checks` | — | Comma-separated checks for `all`. |
| `fail-on` | config (`warning`) | `error`, `warning`, `info` or `never`. |
| `reporters` | `html,junit,sarif,github` | Comma-separated reporters. |
| `baseline` | — | Earlier `results.json`; findings not in it are marked new. |
| `only-new` | `false` | Fail only on findings that are not in the baseline. |
| `browsers` | `chromium webkit` | Browsers to install: `chromium`, `webkit` or both. |
| `version` | the action's release (`1.1.0`) | Exact qa-sweep version from npm (never a range). |
| `node-version` | `22` | Node.js set up only when the runner's is older than 22.12. |
| `out` | `qa-results` | Output directory (relative to `working-directory`, or absolute). |
| `upload-artifact` | `true` | Upload the output directory as an artifact. |
| `artifact-name` | `qa-sweep-report-<job>-<matrix index>-<attempt>` | Artifact name, unique per matrix job and re-run. |
| `working-directory` | `.` | Where the config lives. |

Outputs: `exit-code` and `report` (absolute path to the HTML report). The action passes
every input to the shell through environment variables (never interpolated into scripts),
pins its own dependencies by commit, and installs qa-sweep in an isolated prefix under
`$RUNNER_TEMP`, not in your project: a `.mjs`/`.js` config that imports `defineConfig` from
`"qa-sweep"` needs qa-sweep in the project's `devDependencies` (or use
`qa-sweep.config.json` with its `$schema`, which needs nothing).

For signed-in screens in CI, create the session in a step with `qa-sweep login --scripted`
(credentials from secrets) and pass `--storage-state`. To be sure the run tests the build
you meant, set `expectRevision` (e.g. `{ "url": "/version.json", "json": "commit", "equals":
"${GITHUB_SHA}" }`): a mismatch exits 2.

Any other CI:

```bash
npx qa-sweep browsers --with-deps
npx qa-sweep all http://127.0.0.1:3000 --reporter html,junit,sarif --fail-on error
```

`junit.xml` plugs into GitLab (`artifacts:reports:junit`), Jenkins, CircleCI and Azure
DevOps. Details, including visual baselines on CI: [references/ci.md](skills/qa-sweep/references/ci.md).

## The agent skill

`skills/qa-sweep/` is a portable [Agent Skill](https://agentskills.io) (`SKILL.md` +
references) that teaches an AI coding agent the whole QA procedure, not just the CLI:

0. **Scope** — target, surfaces, baseline, platforms, limits (production is read-only).
1. **Isolate** — fresh clone or `git worktree`, lockfile install, record the SHA.
2. **Serve like production** — production build on a free port; `doctor`; verify styles load.
3. **Sign in** — `qa-sweep login`, header/basic auth, or a mock backend with extreme fixtures.
4. **Configure** — `init`, `discover`, states, redirects, budgets.
5. **Sweep** — `all`, or one check at a time; slicing for agent harnesses.
6. **Triage** — reproduce, classify, never drop a "not audited" row.
7. **Static review in parallel** — code suspicions are leads until the browser confirms them.
8. **Beyond the CLI** — screen reader and keyboard passes, error paths, real devices, field data.
9. **Fix → re-measure** — both engines, before/after numbers, `--baseline`.
10. **Report** — template with severity by user impact.
11. **CI** — when asked.
12. **Clean up** — only your own servers, worktrees and session files.

Then just ask your agent: *"run a full QA pass on this project"*, *"check this PR on mobile
and Safari"*, *"audit accessibility of the signup flow"*.

### Installing the skill

```bash
npx qa-sweep install              # detected agents, without duplicates
npx qa-sweep install --dry-run    # show where it would go
npx qa-sweep install --project    # into ./.claude/skills and ./.agents/skills of this repo
npx qa-sweep install --agents claude,codex
npx qa-sweep install --dir ~/my/skills
npx qa-sweep uninstall            # removes every copy qa-sweep installed
```

| Agent | Folder | Installed by default |
|---|---|---|
| Codex, Gemini CLI, Cursor, Copilot, OpenCode, Cline, Warp… | `~/.agents/skills` (shared) | yes, when any of them is present |
| Claude Code | `~/.claude/skills` (+ `$CLAUDE_CONFIG_DIR/skills`) | yes, when present |
| Antigravity | `~/.gemini/config/skills` | yes, when present |
| Windsurf | `~/.codeium/windsurf/skills` | yes, when present |
| Goose | `~/.config/goose/skills` | yes, when present |
| Kiro | `~/.kiro/skills` | yes, when present |
| Amp | `~/.config/agents/skills` | yes, when present |
| `codex`, `gemini`, `cursor`, `copilot`, `opencode` own folders | `~/.codex/skills`, `~/.gemini/skills`, … | only with `--agents` or `--all-agents` |
| `antigravity-legacy`, `antigravity-cli` | `~/.gemini/antigravity/skills`, `~/.gemini/antigravity-cli/skills` | only with `--agents` or `--all-agents` |

Agents that read the shared `~/.agents/skills` would show the skill twice if it were also in
their own folder, so by default they get one copy. `install` warns about leftover copies
from older versions; `uninstall` removes every copy that carries qa-sweep's marker and never
touches a folder it did not create (use `--force` on install to replace one).

### Plugins and marketplaces

The same skill ships as a plugin for the agents that have a plugin system. Every plugin is
`plugins/qa-sweep/`: the skill, its references, a logo and nothing that runs on its own (no
hooks, no MCP servers, no executables). The skill calls `npx qa-sweep`, which downloads the
CLI, so nothing else is needed.

| Agent | Install |
|---|---|
| Claude Code | `/plugin marketplace add matheusbgodoi/qa-sweep` then `/plugin install qa-sweep@qa-sweep` |
| Codex | `codex plugin marketplace add matheusbgodoi/qa-sweep` then `codex plugin add qa-sweep@qa-sweep` |
| Gemini CLI | `gemini extensions install https://github.com/matheusbgodoi/qa-sweep` |
| Cursor | Cursor Marketplace (once listed), or copy `plugins/qa-sweep` into `~/.cursor/plugins/local` |
| Any agent that reads `SKILL.md` | `npx skills add matheusbgodoi/qa-sweep`, `npx qa-sweep install`, or copy `skills/qa-sweep` |

The marketplace files are `.claude-plugin/marketplace.json` (Claude Code),
`.agents/plugins/marketplace.json` (Codex), `.cursor-plugin/marketplace.json` (Cursor) and
`gemini-extension.json` (Gemini CLI). `plugins/qa-sweep/skills` is a copy of `skills/qa-sweep`
that `npm run docs` keeps in step (plugin folders may not hold symlinks); edit the skill in
`skills/qa-sweep`. Privacy: [PRIVACY.md](PRIVACY.md) — no servers, no telemetry.

## Programmatic API

```js
import { createRun, finalizeRun, loadConfig, runA11y, runLayout } from "qa-sweep";

const { config } = await loadConfig({ cwd: process.cwd() });
config.routes = ["/", "/pricing"];

// one check, its own report and exit code
const code = await runLayout(config, { log: console.log });

// several checks into one report
const run = createRun(config);
await runLayout(config, { run });
await runA11y(config, { run });
const exitCode = finalizeRun(run);
```

Also exported: every `run*` command, `mergeConfig`, `validateConfig`, `defineConfig`,
`RULES`, `finding`, `applyRuleOverrides`, the profile lists, and the JSON Schema at
`qa-sweep/schema.json`.

## Performance and scale

- Cost grows with routes × profiles × engines: a layout sweep of 10 routes × 15 profiles is
  150 page loads. Screenshots dominate wall time; `--no-screenshots` is much faster on re-checks.
- `--workers 2–4` parallelises pages inside one engine; run **one qa-sweep process at a
  time** — two processes fight over the CPU and get slower.
- Slice large runs (`--routes`, `--only`, one check at a time) in environments that suspend
  background processes between commands, such as some AI agent harnesses.
- The browser is relaunched automatically if it dies during a long sweep.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `Executable doesn't exist … Run: npx qa-sweep browsers` | Browsers missing or for another Playwright version: run `npx qa-sweep browsers`. |
| `Nothing is answering at http://…` (exit 2) | The server is not up, or the port is wrong: start it, then `npx qa-sweep doctor <url>`. |
| Every route says `run/not-audited: redirected to /login` (exit 2) | No session, or it expired: see [Signed-in pages](#signed-in-pages). |
| Pages look unstyled in screenshots | Static assets not served by the production server, or a CSP `upgrade-insecure-requests` on http (WebKit; stripped by default). Open one page and check. |
| Every route reports `covered-by-fixed-bar` | A cookie/onboarding banner: pre-dismiss it with `localStorage`, audit it once as a state. |
| `states/not-triggered` | The trigger's text/role/selector does not match on that profile (often: a desktop-only button). Use `only`, or a `role` + `name` target. |
| Very slow runs | `--no-screenshots`, fewer profiles, `--workers 2`, check `networkIdleTimeoutMs` for pages that poll. |
| Linux: browser fails to launch | `npx qa-sweep browsers --with-deps` installs system libraries. |
| Visual diffs on CI but not locally | Different OS fonts: create baselines on CI. |
| `perf` numbers vary a lot | Use the production build, close heavy apps, `perf.runs: 5`, compare on the same machine. |

## Limitations

- **Emulation is not a device.** Chromium with a phone viewport is not Chrome on Android, and
  Playwright WebKit is the Safari *engine*, not iOS Safari (no real virtual keyboard, no
  safe-area insets, no iOS scrolling physics). Check touch-critical flows on real devices.
- **Firefox is not supported** for sweeps: it has no mobile emulation in Playwright.
- **Automated accessibility checks find a subset of barriers.** No tool replaces a keyboard
  and screen-reader pass.
- **Lab performance is not field performance**; INP needs real users.
- **`security` is hygiene, not a pentest.** It cannot find injection, authorization or logic flaws.
- It audits what it is pointed at: routes, states and profiles you configure. `discover`
  helps find routes; states need you to describe the interactions.
- **WebKit pays for request interception.** With `auth.headers` every document of a
  same-origin redirect chain, its final page included, reaches the server twice in WebKit;
  on a local `http` server while `stripUpgradeInsecureRequests` is on, the redirecting GET
  does (one-time links fail there), and a WebKit form post is sent
  without `auth.headers`. Chromium has neither cost. Details and the remaining known
  limitations: [CHANGELOG.md](CHANGELOG.md#known-limitations).

## How it compares

| | qa-sweep | Lighthouse / LHCI | axe / pa11y | BackstopJS / Playwright snapshots | linkinator |
|---|---|---|---|---|---|
| Responsive layout defects across many devices | ✅ measured | — | — | screenshots only | — |
| WebKit (Safari engine) | ✅ | — | partial | ✅ | — |
| States after interaction (dialogs, menus) | ✅ | — | scripted | scripted | — |
| Accessibility | axe (WCAG 2.2 AA, target size on) + probes: keyboard walk, focus visible / obscured / contrast / in dialogs, traps, change on focus, reflow, text spacing and resize, labels, duplicate ids, non-semantic controls, autoplay, motion, dark-mode contrast | subset of axe | ✅ | — | — |
| Core Web Vitals | lab | ✅ (more audits) | — | — | — |
| SEO / security headers | ✅ | partial | — | — | — |
| Links and failed assets | ✅ | — | — | — | ✅ |
| Visual regression | ✅ | — | — | ✅ | — |
| Baselines, JUnit, SARIF, annotations | ✅ | partial | partial | partial | partial |
| Procedure for AI agents | ✅ skill | — | — | — | — |

qa-sweep is not a replacement for a test suite you write (Playwright Test, Cypress) — it is
the broad, zero-test-code sweep you run on every app, every release.

## FAQ

**Does it need my source code?** No. Anything with a URL works; the code is only needed to
serve it locally. The agent skill uses the code for static review.

**Can I run it against production?** Yes: every probe is a GET or HEAD to the app's own
origin (see the [rules of engagement](#security--headers-and-cookies)), but the crawler
follows links: put logout/delete URLs in `links.ignore`, and never configure states that
submit real forms. The opt-in `exposedFiles` and `cors` probes look like reconnaissance to a
WAF: warn its owner first.

**Why Node 22.12+?** `@axe-core/playwright` 4.14, used for the accessibility checks, requires it.

**Where do the browsers go?** Playwright's cache (`~/Library/Caches/ms-playwright`,
`~/.cache/ms-playwright`, `%USERPROFILE%\AppData\Local\ms-playwright`). Set
`PLAYWRIGHT_BROWSERS_PATH` to change it.

**Does it send data anywhere?** No telemetry. It talks only to the URLs you give it (and
external links when `links.external` is on).

**Monorepos / several apps?** One config per app (`--config apps/web/qa-sweep.config.json`).

## Contributing

Bug reports with a minimal HTML reproduction are the most valuable contribution: a false
positive or a missed defect becomes a fixture and a test. See [CONTRIBUTING.md](CONTRIBUTING.md).

```bash
git clone https://github.com/matheusbgodoi/qa-sweep && cd qa-sweep
npm ci && npx playwright install chromium webkit
npm run test:all      # lint + docs + unit + integration (real browsers)
```

## Security

Please report vulnerabilities privately: see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) © Matheus Godoi
