/** Visual regression rules. */
export const VISUAL_RULES = Object.freeze({
  "visual/diff": {
    severity: "error",
    help: "The screenshot differs from the approved baseline beyond the threshold.",
  },
  "visual/size-changed": {
    severity: "error",
    help:
      "The screenshot dimensions differ from the baseline (page height changed), or, with `visual.stepped`, the " +
      "page now takes a different number of scroll steps.",
  },
  "visual/new-baseline": {
    severity: "info",
    help: "No baseline existed; the current screenshot was saved as one.",
  },
  "visual/blank-capture": {
    severity: "warning",
    help:
      "A large share of the full-page capture is long uniform-colour bands where the page has text or media laid " +
      "out: scroll-driven scenes (sticky sections, scroll-linked reveals) render blank in a full-page screenshot, " +
      "so the comparison approves nothing there. Use `visual.stepped: true` (one screenshot per scroll step); tune " +
      "`visual.blankBandRatio`.",
  },
});
