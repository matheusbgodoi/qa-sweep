/** Responsive layout rules (route × device profile). */
export const LAYOUT_RULES = Object.freeze({
  "layout/horizontal-scroll": {
    severity: "error",
    help: "The document is wider than the viewport, so the page scrolls sideways.",
  },
  "layout/overflow": {
    severity: "error",
    help: "An element extends past the viewport edge (only the outermost culprit is reported).",
  },
  "layout/clipped-by-parent": {
    severity: "warning",
    help: "Content is half-cut by a parent with overflow hidden/clip that does not scroll.",
  },
  "layout/tap-target": {
    severity: "warning",
    help: "A control on a touch profile is smaller than the minimum tap target (default 44 px).",
  },
  "layout/ios-input-zoom": {
    severity: "warning",
    help: "A text field uses a font smaller than 16 px; iOS Safari zooms in on focus and stays zoomed.",
  },
  "layout/covered-by-fixed-bar": {
    severity: "error",
    help: "A control is still under a fixed/sticky bottom bar with the page scrolled to the end — unreachable.",
  },
  "layout/clipped-text": {
    severity: "warning",
    help: "Text is cut by overflow hidden without an ellipsis, so the reader cannot tell it is truncated.",
  },
});
