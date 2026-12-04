/** Interaction-state rules (dialogs, sheets, menus opened by steps). */
export const STATES_RULES = Object.freeze({
  "states/not-triggered": {
    severity: "error",
    help: "The scenario's trigger was not found, not visible or not clickable — the state was NOT audited.",
  },
  "states/expectation-failed": {
    severity: "error",
    help: "An `expect` step did not hold; the scenario stopped there and the remaining steps were not run.",
  },
  "states/dialog-not-detected": {
    severity: "warning",
    help: "The last click opened no visible layer and changed nothing visible on the page; the intended state was NOT audited.",
  },
  "states/overlay-without-dialog-role": {
    severity: "warning",
    help: "A fixed element covering most of the viewport appeared without role=dialog/alertdialog, <dialog> or aria-modal, so assistive tech does not know a layer opened.",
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
    help: "The dialog is taller than the viewport and its own shell does not scroll (an inner scroller such as a textarea does not count).",
  },
  "states/unreachable-control": {
    severity: "error",
    help: "A control inside the dialog is outside the viewport and no scroller inside the dialog can bring it into view.",
  },
  "states/tap-target": {
    severity: "warning",
    help: "A control inside the layer on a touch profile is smaller than the WCAG 2.5.8 (AA) minimum (`minTapTargetAA`, default 24 px).",
  },
  "states/tap-target-advisory": {
    severity: "info",
    help: "A control inside the layer on a touch profile is smaller than the advisory tap size (`minTapTarget`, default 44 px; Apple HIG / WCAG 2.5.5 AAA).",
  },
  "states/keyboard-covers-action": {
    severity: "error",
    help: "iOS-style keyboard (the visual viewport shrinks, the layout does not): with a text field focused, the layer's primary action is behind the keyboard and nothing inside the layer can scroll it into view.",
  },
  "states/keyboard-hides-action": {
    severity: "error",
    help: "Android-style keyboard (`keyboard: layout-viewport`, 45 % of the height left): with a text field focused, the dialog hides controls that nothing inside it can scroll into view.",
  },
  "states/escape-does-not-close": {
    severity: "warning",
    help: "Pressing Escape does not close the layer the steps opened.",
  },
  "states/escape-closed-too-much": {
    severity: "error",
    help: "A single Escape closed more than one of the layers the steps opened; only the topmost should close.",
  },
  "states/focus-not-in-dialog": {
    severity: "error",
    help: "A modal dialog opened but keyboard focus stayed outside it (WAI-ARIA dialog pattern).",
  },
  "states/focus-escapes-overlay": {
    severity: "warning",
    help: "With a layer covering most of the screen open (a menu, a dialog), Tab moved focus to an element outside it that the layer hides (WCAG 2.4.11 focus not obscured, 2.4.3 focus order). Make the page behind it `inert`, or keep focus in the layer.",
  },
  "states/focus-not-restored": {
    severity: "warning",
    help: "After Escape closed the modal dialog, focus did not return to the control that opened it.",
  },
  "states/focus-lost": {
    severity: "warning",
    help: "The control that held focus was activated and focus fell to <body>: keyboard and screen-reader users lose their place.",
  },
  "states/skeleton-mismatch": {
    severity: "warning",
    help: "While a `delayMs` mock held the response, the loading layout had a different height than the loaded one (> 4 px): the content shifts when data arrives.",
  },
  "states/scroll-lock-shift": {
    severity: "warning",
    help: "With classic scrollbars (Windows/Linux desktops), opening the layer moved the page content sideways: the scroll lock removed the scrollbar without reserving its space (scrollbar-gutter: stable).",
  },
  "states/interaction-latency": {
    severity: "warning",
    help: "A scripted click or key press took more than 200 ms to paint (error above 500 ms). Lab measurement in Chromium with workers=1, not field INP.",
  },
});
