/** Visual regression rules. */
export const VISUAL_RULES = Object.freeze({
  "visual/diff": {
    severity: "error",
    help: "The screenshot differs from the approved baseline beyond the threshold.",
  },
  "visual/size-changed": {
    severity: "error",
    help: "The screenshot dimensions differ from the baseline (page height changed).",
  },
  "visual/new-baseline": {
    severity: "info",
    help: "No baseline existed; the current screenshot was saved as one.",
  },
});
