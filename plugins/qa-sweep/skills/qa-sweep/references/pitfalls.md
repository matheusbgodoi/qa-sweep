# What the sweeps measure — and the traps behind each rule

Each rule exists because a naive version of it produced noise that buried real
defects, or silently passed a broken page.

## `layout` — per route × profile × engine

| Finding                                | Rule                                                                               | Why                                                                                                                                                                                                 |
| -------------------------------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Horizontal scroll                      | `scrollWidth > clientWidth` of the document                                        | The page wobbles sideways on a phone.                                                                                                                                                               |
| Overflows the viewport                 | Element extends past the left/right edge; **only the outermost culprit** is listed | A child that overflows usually does so with its parent; listing both is noise.                                                                                                                      |
| Half-clipped by a non-scrolling parent | Content partially cut by an `overflow: hidden/clip` ancestor                       | Fully hidden (parked slide, closed drawer) is staging, not a defect. Inside a parent that **scrolls** horizontally (carousel, tab strip) a cut item is the affordance that there is more.           |
| Tap target too small | Control < 24 px (`minTapTargetAA`, WCAG 2.5.8) **and** too close to a neighbour for the spacing exception, **touch profiles only**; 24–44 px is `layout/tap-target-advisory` (info) | WCAG 2.5.8 AA is the defect line; 44 px (Apple HIG) is advice. Inline links inside prose are words, not targets. A checkbox inside a tall clickable `<label>` has the label's area. Triage: [triage.md](triage.md). |
| iOS zooms on focus                     | `input/select/textarea` with `font-size` < 16px, touch only                        | iOS Safari zooms into the field and leaves the page zoomed.                                                                                                                                         |
| Still covered by a fixed bar           | Control under a bottom fixed/sticky bar **with the page scrolled to the end**      | Every control passes under a tab bar while scrolling — that is how tab bars work. Only at the end of scroll is there no gesture to rescue it. Measuring at the top produced dozens of false alarms. |
| Text clipped without ellipsis          | Leaf with `overflow: hidden`, no `text-overflow: ellipsis`, content wider than box | The user cannot tell text is missing.                                                                                                                                                               |
| Console / page errors                  | `console.error` and uncaught exceptions                                            | Includes failed asset loads.                                                                                                                                                                        |
| Not audited | Final URL is another path, HTTP ≥ 400, blocking text, no `screen.ready`, empty page (`run/not-audited`) | Usually a missing session — the screen was **not** audited and never counts as clean. |

Always ignored: `.sr-only`, `[data-sr-only]`, `.visually-hidden` (1px + clip — they
_always_ "overflow" and are _always_ "clipped"), 1–2px elements, honeypots and
elements parked fully off-screen with absolute/fixed positioning.

## `states` — after interaction

Measures the topmost `[role=dialog]`, `[role=alertdialog]` or `dialog[open]`
(else `<main>`):

- Taller than the viewport **and** does not scroll internally → defect.
- Controls outside the viewport in a dialog that does not scroll → unreachable.
  (On a normal page below-the-fold content is fine: the page scrolls.)
- **Virtual keyboard** (touch profiles): by default (`keyboard: "auto"`) qa-sweep simulates
  iOS, which shrinks the _visual_ viewport and leaves the layout alone: is the layer's
  primary action (`primaryAction`, else the last button) still above the keyboard or
  scrollable into view (`states/keyboard-covers-action`)? `keyboard: "layout-viewport"`
  simulates Android's resize instead (45 % of the height left, `states/keyboard-hides-action`).
- **Focus**: focus must move into a modal dialog, return to its trigger after Escape, never
  fall to `<body>`, and, with a full-screen layer open, Tab must not reach what the layer
  hides (`states/focus-escapes-overlay`: make the page behind it `inert`). Opt out per
  state with `"expectFocus": false`.
- Escape closes the dialog (opt out per state with `"escapeCloses": false`).
- If a trigger is not found the state is reported as **NOT audited** — never clean.

## `a11y`, `perf`, `seo`, `security`, `links`, `visual` — short version

- **a11y**: axe-core reports only what it can decide; "incomplete" items need a human
  (`a11y.reportIncomplete` lists them). A clean run is not WCAG conformance. The keyboard
  walk runs on non-touch profiles only. Details: [accessibility.md](accessibility.md).
- **perf**: lab numbers from one machine. Run against the production build, never the dev
  server; compare runs on the same machine; trust the median, not one load. Details:
  [performance.md](performance.md).
- **seo**: checks the rendered `<head>` (client-rendered tags count). `seo/noindex` on a
  staging server that is *supposed* to be noindex is expected: set `seo.expectIndexable: false`.
- **security**: dev servers rarely send security headers, so run it against the production
  build or a preview deploy. HSTS is only expected over HTTPS. It is hygiene, not a pentest.
- **links**: crawls same-origin pages up to `links.maxPages`; external links are only checked
  with `links.external: true` (they are slow and flaky — rate limits, bot walls). Add
  logout/delete URLs to `links.ignore` so the crawler never visits them.
- **visual**: baselines are per engine **and OS** (fonts render differently on macOS and
  Linux). Generate CI baselines on CI. Mask clocks, ads, avatars and anything random with
  `visual.mask`; animations are disabled and the caret is hidden automatically.
- **pseudo-locale**: `accented` pads every string by ~40% and brackets it, so truncation
  and concatenated strings show up as `layout/clipped-text` and overflow. It rewrites the
  DOM in the test browser only; nothing in the app changes.

## Environment traps

**`fullPage: true` screenshots lie.** They do not fire IntersectionObserver
reveals; the middle of the page comes out blank. The sweep scrolls in
viewport-sized steps with a pause and captures per step.

**The iOS Simulator forces HTTPS** for `http://` URLs opened via
`xcrun simctl openurl`, and never falls back. Use Playwright WebKit (same engine
as iOS Safari) for local builds; use the simulator for HTTPS deployments.

**WebKit obeys `upgrade-insecure-requests` on localhost.** A production CSP with
that directive makes WebKit request CSS/JS/fonts over HTTPS from
`http://localhost`; all fail with a TLS error and the page renders unstyled.
Chromium exempts localhost, so Chromium passes and WebKit "fails" — which looks
like a Safari bug. The CLI strips **only that directive, only from documents**
(`stripUpgradeInsecureRequests`, default on).

**First-visit banners** (cookies, onboarding) cover the bottom of every page and
make every route report "covered by a fixed bar". Pre-seed their storage key via
`localStorage` in the config and audit the banner once, as its own state.

**The browser dies on long sweeps.** Dozens of contexts and hundreds of
screenshots eventually kill it. The CLI relaunches automatically; any custom
script must do the same, or a 40-minute run dies at minute 30 with nothing.

**Parallel sweeps are slower.** Two `qa-sweep` processes at once saturate the
browser and trigger relaunch loops. Run one at a time; inside one sweep,
`--workers 2–4` is the supported way to parallelise on a machine with spare cores.

**Agent harnesses that suspend background work.** A sweep only advances while a
tool call is running. Slice: ~3 routes (~27 combinations, ~90s) per call.

**Pages that poll never reach network idle.** The CLI waits for
`domcontentloaded`, then caps network-idle at `networkIdleTimeoutMs`, then
scrolls — scrolling is what guarantees a finished layout.

**Mac profile names with Windows scrollbars.** `classicScrollbars` (default on)
gives every non-touch Chromium profile — `macbook-*` included — a classic,
15 px scrollbar, like Windows and Linux. A `100vw` overflow reported on a Mac
profile is what Windows users see, not what macOS (overlay scrollbars) shows.
Set `classicScrollbars: false` to measure the macOS experience.

**WebKit and redirects.** WebKit cannot be handed a redirect response from an
interception. Where qa-sweep intercepts requests in WebKit (`auth.headers`, and local
`http` documents while `stripUpgradeInsecureRequests` is on), it fetches a redirecting GET
itself to see where the chain ends, then lets the browser request it again: **the redirecting GET
reaches the server twice**, and with `auth.headers` every document of the chain, its final
page included, does, so one-time links (magic links, `?token=` callbacks) fail there.
Use Chromium for those routes, or set `stripUpgradeInsecureRequests: false` for a local
WebKit run without `auth.headers`. The headers ride along only when the whole chain stays on
the app's origin. A WebKit form post goes without `auth.headers`; a `fetch`/XHR POST is sent
once and its redirect chain is followed by qa-sweep (the page sees the final answer under the
original URL, `response.redirected` is false). Chromium has none of these costs: each hop is
decided as it happens.

**Waiting for network idle instead of the app.** Single-page apps and pages that poll never
go idle, and an app shell can be "loaded" with an empty skeleton. Tell qa-sweep what a
ready screen looks like: `screen.ready` (one selector for every route) or
`screen.readyByRoute` (per route). Until it appears the screen is NOT audited rather than
measured half-rendered.

**Benign prefetch cancellations.** Next.js (RSC) and other routers prefetch links and
cancel the prefetch when the user (or the sweep) moves on: the console shows
`Failed to load resource … net::ERR_ABORTED` or "Load request cancelled". These are not
defects. Silence them with `console.ignore` (a regex for that message), not by turning the
console check off.

**Environment-caused findings.** A local production build is not production: it usually
has no CDN, no compression, no cache headers, no security headers and no third-party
scripts (or different ones). Before reporting:
- header findings on a local server are `info` (`security.expectHeadersLocally: false`);
  rerun `security` on the deployed URL before calling a header missing;
- third-party console noise: `console.thirdParty` (severity or `off`) or
  `network.blockThirdParty: true` to measure your own code alone;
- compression and cache findings (`perf/*`): confirm them on the deployed URL.

**Slices that disagree with the full run.** Slices (`--routes`, `--only`, one check at a
time) each with their own `--out`, merged with `qa-sweep merge`, give the same report as one
run. Without a separate `--out` per slice, each slice overwrites the previous report.

## Traps in hand-written measurement scripts

When you script a measurement qa-sweep does not cover, these cost hours:

- **A guard that is too strict throws away good measurements.** A "wrong screen" check
  that requires every optional element discards real screens; check one stable marker of
  the screen, and log what was rejected and why.
- **`locator.all()` re-resolves by index.** If the DOM changes between iterations
  (a list re-renders), item 3 is now a different element. Take `elementHandles()` once, or
  re-locate each item by a stable key.
- **Click only in the light DOM.** Clicks routed into closed shadow roots or iframes by
  coordinates hit whatever is on top; target the element itself.

## Rules of engagement (security and data)

GET/HEAD only against the audited origin, no payloads, no load tests or brute force, stop
at the minimum evidence, opt-in active probes only after warning the WAF owner, and
credentials found during QA referred to by their redacted fingerprint and rotated first:
[security.md](security.md).
