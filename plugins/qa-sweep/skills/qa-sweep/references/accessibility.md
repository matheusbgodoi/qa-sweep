# Accessibility — what `qa-sweep a11y` checks and what it cannot

Automated tools find roughly a third to a half of real accessibility barriers. Treat a
clean run as "no automatically detectable barriers", never as WCAG conformance.

## What runs, per route × profile (default: iPhone SE + 1366 laptop)

| Check | How | WCAG |
|---|---|---|
| axe-core rules (`a11y/axe/<id>`) | `@axe-core/playwright` with tags `wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa` after scrolling the page so lazy content exists | many |
| Target size (`a11y/axe/target-size`) | axe's rule, **disabled by default in axe** — qa-sweep enables it when `wcag22aa` is in the tags | 2.5.8 |
| Text spacing (`a11y/text-spacing`) | injects line-height 1.5, paragraph spacing 2em, letter 0.12em, word 0.16em; reports only clipping/overflow that **appears** with them | 1.4.12 |
| Reflow (`a11y/reflow`) | resizes to 320 CSS px (= 1280 px at 400 % zoom) and checks for horizontal scrolling | 1.4.10 |
| Focus visible (`a11y/focus-not-visible`) | tabs through the page (up to `keyboardMaxTabs`, non-touch profiles plus `keyboardViewports`); each stop must change style **or pixels** vs. unfocused | 2.4.7 |
| Focus not obscured (`a11y/focus-obscured`) | the focused element must not be entirely hidden by author content (sticky header, cookie bar) | 2.4.11 |
| Keyboard trap (`a11y/keyboard-trap`) | focus stuck on the same element after repeated Tab | 2.1.2 |
| Reduced motion (`a11y/reduced-motion`) | with `prefers-reduced-motion: reduce`, infinite or > 5 s animations still running | 2.2.2 / 2.3.3 |
| Dark-mode contrast | axe `color-contrast` with `prefers-color-scheme: dark`; only failures the light theme does not have | 1.4.3 |
| Focus partly obscured (`a11y/focus-partly-obscured`) | 5 or more of 9 sample points of the focused control hidden by author content | 2.4.12 |
| Focus indicator contrast (`a11y/focus-indicator-contrast`, info) | the pixels the focus style changes contrast less than 3:1 with their unfocused colour; the browser's own ring is exempt | 2.4.13 (AAA) |
| Change on focus (`a11y/change-on-focus`) | moving focus onto a control navigated, opened a window or a dialog | 3.2.1 |
| Text resize (`a11y/text-resize`) | default font size at 32 px (200 %): clipped or overflowing text (Chromium only) | 1.4.4 |
| Labels (`a11y/label-hidden-twin`, `a11y/duplicate-id`) | a label pointing at a hidden element while a rendered one shares its id; interactive elements sharing an id | 1.3.1 / 4.1.2 |
| Non-semantic controls (`a11y/non-semantic-control`) | a visible element with a pointer cursor and a click handler that the keyboard cannot reach or operate | 2.1.1 / 4.1.2 |
| Autoplay (`a11y/autoplay-media`, `a11y/auto-advancing`) | a video playing on its own without controls or a pause button; a carousel advancing without a pause control | 2.2.2 |
| Inside dialogs | `qa-sweep states` runs axe scoped to the open dialog, and checks focus moves in, returns to the trigger and cannot reach what a full-screen layer hides | many, 2.4.3, 2.4.11 |

The keyboard walk reaches links in WebKit (it presses Alt+Tab there, like Safari), walks into
iframes and open shadow roots, and does not report the internal stops of date/time
inputs, video controls or closed shadow roots as traps. It runs on non-touch profiles and
again at each `a11y.keyboardViewports` size (390 and 640 px wide by default), where a
navigation that collapses into a menu is only reachable that way. A probe that could not run is
`a11y/probe-failed`: that probe was NOT audited on that screen.

`a11y` keeps the page's own CSP: a script the policy forbids is not loaded during the
audit, and the text-spacing styles are applied as a constructed stylesheet so they work
under a strict CSP. A CSP that blocks axe itself inside a dialog gives `a11y/axe-failed`.

## Tuning

```json
{
  "a11y": {
    "routes": ["/", "/checkout"],
    "tags": ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"],
    "disableRules": ["region"],
    "exclude": ["#intercom-container"],
    "reportIncomplete": true,
    "keyboardMaxTabs": 60
  },
  "rules": { "a11y/axe/*": "error", "a11y/reduced-motion": "warning" }
}
```

- `exclude` third-party widgets you cannot fix — and report them to the vendor.
- `reportIncomplete` lists what axe could not decide (e.g. contrast over images): those need eyes.
- Severity of axe findings follows impact: critical/serious → error, moderate → warning, minor → info.

## Known false positives and limits

- **Focus visible**: a focus style that only changes something the probe does not compare
  (e.g. an SVG child's stroke) is confirmed by the pixel comparison; a style applied after a
  delay > 60 ms may still be missed. Verify by tabbing yourself before reporting.
- **Text spacing**: decorative text intentionally in a fixed box (logos) may be flagged; text
  inside an `aria-hidden` decorative mockup is skipped.
- **Reflow**: data tables, maps, diagrams and toolbars are exempt in WCAG; accept them with a note.
- Not checked automatically: meaningful reading/focus **order**, correct names (only presence),
  live-region announcements, captions/transcripts, cognitive load, error recovery. Do a
  screen-reader and keyboard pass on the key flows (VoiceOver, NVDA, TalkBack).
