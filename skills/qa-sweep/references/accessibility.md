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
| Focus visible (`a11y/focus-not-visible`) | tabs through the page (up to `keyboardMaxTabs`, desktop profiles); each stop must change style **or pixels** vs. unfocused | 2.4.7 |
| Focus not obscured (`a11y/focus-obscured`) | the focused element must not be entirely hidden by author content (sticky header, cookie bar) | 2.4.11 |
| Keyboard trap (`a11y/keyboard-trap`) | focus stuck on the same element after repeated Tab | 2.1.2 |
| Reduced motion (`a11y/reduced-motion`) | with `prefers-reduced-motion: reduce`, infinite or > 5 s animations still running | 2.2.2 / 2.3.3 |
| Dark-mode contrast | axe `color-contrast` with `prefers-color-scheme: dark`; only failures the light theme does not have | 1.4.3 |
| Inside dialogs | `qa-sweep states` runs axe scoped to the open dialog | many |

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
- **Text spacing**: decorative text intentionally in a fixed box (logos) may be flagged.
- **Reflow**: data tables, maps, diagrams and toolbars are exempt in WCAG; accept them with a note.
- Not checked automatically: meaningful reading/focus **order**, correct names (only presence),
  live-region announcements, captions/transcripts, cognitive load, error recovery. Do a
  screen-reader and keyboard pass on the key flows (VoiceOver, NVDA, TalkBack).
