# What the sweeps measure — and the traps behind each rule

Each rule exists because a naive version of it produced noise that buried real
defects, or silently passed a broken page.

## `layout` — per route × profile × engine

| Finding                                | Rule                                                                               | Why                                                                                                                                                                                                 |
| -------------------------------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Horizontal scroll                      | `scrollWidth > clientWidth` of the document                                        | The page wobbles sideways on a phone.                                                                                                                                                               |
| Overflows the viewport                 | Element extends past the left/right edge; **only the outermost culprit** is listed | A child that overflows usually does so with its parent; listing both is noise.                                                                                                                      |
| Half-clipped by a non-scrolling parent | Content partially cut by an `overflow: hidden/clip` ancestor                       | Fully hidden (parked slide, closed drawer) is staging, not a defect. Inside a parent that **scrolls** horizontally (carousel, tab strip) a cut item is the affordance that there is more.           |
| Tap target too small                   | Control < 44px tall or < 24px wide, **touch profiles only**                        | Apple's minimum. Inline links inside prose are words, not targets. A checkbox inside a tall clickable `<label>` has the label's area.                                                               |
| iOS zooms on focus                     | `input/select/textarea` with `font-size` < 16px, touch only                        | iOS Safari zooms into the field and leaves the page zoomed.                                                                                                                                         |
| Still covered by a fixed bar           | Control under a bottom fixed/sticky bar **with the page scrolled to the end**      | Every control passes under a tab bar while scrolling — that is how tab bars work. Only at the end of scroll is there no gesture to rescue it. Measuring at the top produced dozens of false alarms. |
| Text clipped without ellipsis          | Leaf with `overflow: hidden`, no `text-overflow: ellipsis`, content wider than box | The user cannot tell text is missing.                                                                                                                                                               |
| Console / page errors                  | `console.error` and uncaught exceptions                                            | Includes failed asset loads.                                                                                                                                                                        |
| Redirected                             | Final URL differs from the route                                                   | Usually a missing session — the screen was **not** audited.                                                                                                                                         |

Always ignored: `.sr-only`, `[data-sr-only]`, `.visually-hidden` (1px + clip — they
_always_ "overflow" and are _always_ "clipped"), 1–2px elements, honeypots and
elements parked fully off-screen with absolute/fixed positioning.

## `states` — after interaction

Measures the topmost `[role=dialog]`, `[role=alertdialog]` or `dialog[open]`
(else `<main>`):

- Taller than the viewport **and** does not scroll internally → defect.
- Controls outside the viewport in a dialog that does not scroll → unreachable.
  (On a normal page below-the-fold content is fine: the page scrolls.)
- **Virtual keyboard**: iOS shrinks the _visual_ viewport, not the CSS one. The
  sweep shrinks height to 45% and re-measures: is the primary action reachable?
- Escape closes the dialog (opt out per state with `"escapeCloses": false`).
- If a trigger is not found the state is reported as **NOT audited** — never clean.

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

**Parallel sweeps are slower.** Two at once saturate the browser and trigger
relaunch loops. Run one at a time.

**Agent harnesses that suspend background work.** A sweep only advances while a
tool call is running. Slice: ~3 routes (~27 combinations, ~90s) per call.

**Pages that poll never reach network idle.** The CLI waits for
`domcontentloaded`, then caps network-idle at `networkIdleTimeoutMs`, then
scrolls — scrolling is what guarantees a finished layout.
