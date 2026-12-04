/** Responsive layout rules (route × device profile). */
export const LAYOUT_RULES = Object.freeze({
  "layout/horizontal-scroll": {
    severity: "error",
    help: "The document is wider than the viewport, so the page scrolls sideways.",
  },
  "layout/content-cut-off": {
    severity: "warning",
    help: "Visible content is wider than the viewport, and overflow-x hidden on html/body cuts it off on a desktop (it cannot scroll to it).",
  },
  "layout/overflow": {
    severity: "error",
    help: "An element extends past the viewport edge (only the outermost culprit is reported).",
  },
  "layout/clipped-by-parent": {
    severity: "warning",
    help: "Content (text, a control or a picture) is half-cut by a parent with overflow hidden/clip that does not scroll. Marquees, animated tracks, carousels that show part of the next slide, scroll-driven sticky scenes and wide decorative boxes whose content is fully shown are excluded.",
  },
  "layout/tap-target": {
    severity: "warning",
    help: "A control on a touch profile is smaller than 24 px (WCAG 2.5.8, `minTapTargetAA`) and too close to another target for the spacing exception.",
  },
  "layout/tap-target-advisory": {
    severity: "info",
    help: "A control on a touch profile passes WCAG 2.5.8 but is smaller than the advisory size (`minTapTarget`, 44 px: Apple HIG / WCAG 2.5.5 AAA).",
  },
  "layout/ios-input-zoom": {
    severity: "warning",
    help: "A text field uses a font smaller than 16 px; iOS Safari zooms in on focus and stays zoomed.",
  },
  "layout/tiny-text": {
    severity: "info",
    help: "Visible text on a touch profile is smaller than `minTextFontPx` (12 px): hard to read on a phone without zooming. Judged over the whole page, not only at the scroll stops. Decorative `aria-hidden` mockups and SVG text are not judged.",
  },
  "layout/covered-by-fixed-bar": {
    severity: "error",
    help: "A control is still under a fixed/sticky bottom bar with the page scrolled to the end — unreachable.",
  },
  "layout/obscured-control": {
    severity: "error",
    help: "A hit-test at the centre of a control lands on a fixed, sticky or positioned layer (banner, floating button, badge) that scrolling cannot move away.",
  },
  "layout/invisible-cover": {
    severity: "info",
    help: "The hit-test at the centre of a control lands on an element nobody sees (opacity 0 on it or an ancestor, e.g. a faded-out menu or language select). It does not hide the control, but a tap there reaches the invisible element: check that it has pointer-events: none or is removed when hidden.",
  },
  "layout/overlapping-targets": {
    severity: "warning",
    help: "On a touch profile, tapping the centre of one control hits a different control (overlapping tap targets).",
  },
  "layout/fixed-bar-detached": {
    severity: "warning",
    help: "A bottom sticky bar that stuck to its edge at one scroll position drifts away from it at another, or a fixed bar changes its gap to the edge.",
  },
  "layout/fixed-layers-too-tall": {
    severity: "warning",
    help: "On a touch profile, fixed/sticky layers cover more than `layout.fixedLayerMaxRatio` of the viewport, or one layer covers more than 25 % of it.",
  },
  "layout/clipped-text": {
    severity: "warning",
    help: "Text is cut by overflow hidden without an ellipsis, so the reader cannot tell it is truncated.",
  },
  "layout/truncated-value": {
    severity: "warning",
    help: "An amount, number or date is truncated with an ellipsis or line clamp: the reader cannot see the value.",
  },
  "layout/split-number": {
    severity: "error",
    help: "An amount, number or date is rendered across two lines (digits broken, or the currency parted from its amount outside running text).",
  },
  "layout/squeezed": {
    severity: "warning",
    help: "A text box is narrower than its words (a word broken across lines, or about one character per line), or a checkbox/radio/switch is squeezed.",
  },
  "layout/label-wraps": {
    severity: "info",
    help: "A short label (≤ 24 characters and ≤ 3 words) on a button, link, label, tab or header cell wraps onto more than one line.",
  },
  "layout/distorted-image": {
    severity: "warning",
    help: "An image or video with object-fit fill is rendered with an aspect ratio more than 5 % off its natural one (stretched).",
  },
  "layout/broken-image": {
    severity: "warning",
    help: "A visible image failed to load or decode, so the user sees the broken-image icon or the alt text.",
  },
  "layout/not-expanded": {
    severity: "warning",
    help: "With `layout.expand`, a disclosure control did not open: what it hides was NOT audited.",
  },
});
