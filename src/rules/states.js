/** Interaction-state rules (dialogs, sheets, menus opened by steps). */
export const STATES_RULES = Object.freeze({
  "states/not-triggered": {
    severity: "error",
    help: "The scenario's trigger was not found or not clickable — the state was NOT audited.",
  },
  "states/page-horizontal-scroll": {
    severity: "error",
    help: "Opening the layer gave the page horizontal scroll.",
  },
  "states/overflow-x": {
    severity: "error",
    help: "The dialog (or main content) overflows horizontally.",
  },
  "states/dialog-no-scroll": {
    severity: "error",
    help: "The dialog is taller than the viewport and does not scroll internally.",
  },
  "states/unreachable-control": {
    severity: "error",
    help: "A control inside a non-scrolling dialog is outside the viewport.",
  },
  "states/tap-target": {
    severity: "warning",
    help: "A control inside the layer is smaller than the tap minimum.",
  },
  "states/keyboard-hides-action": {
    severity: "error",
    help: "With the virtual keyboard open (45 % of the height left) the dialog does not scroll and hides controls.",
  },
  "states/escape-does-not-close": {
    severity: "warning",
    help: "Pressing Escape does not close the dialog.",
  },
});
