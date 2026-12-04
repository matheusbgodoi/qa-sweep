/** Accessibility probes axe-core cannot decide (axe rules are dynamic: a11y/axe/<id>). */
export const A11Y_RULES = Object.freeze({
  "a11y/text-spacing": {
    severity: "error",
    help: "WCAG 1.4.12: with increased line, paragraph, letter and word spacing, text is clipped or overlaps.",
  },
  "a11y/reflow": {
    severity: "error",
    help: "WCAG 1.4.10: content needs two-dimensional scrolling at 320 CSS px (400 % zoom).",
  },
  "a11y/focus-not-visible": {
    severity: "error",
    help: "WCAG 2.4.7: a control receives keyboard focus without any visible change.",
  },
  "a11y/focus-obscured": {
    severity: "error",
    help: "WCAG 2.4.11: the focused control is entirely hidden by author content such as a sticky bar.",
  },
  "a11y/focus-partly-obscured": {
    severity: "warning",
    help: "WCAG 2.4.12: most of the focused control (5 or more of 9 sample points) is hidden by author content.",
  },
  "a11y/focus-indicator-contrast": {
    severity: "info",
    help: "WCAG 2.4.13 (AAA): the pixels the focus indicator changes contrast less than 3:1 with their unfocused colour.",
  },
  "a11y/change-on-focus": {
    severity: "error",
    help: "WCAG 3.2.1: moving keyboard focus onto a control navigated, opened a window or opened a dialog.",
  },
  "a11y/keyboard-trap": {
    severity: "error",
    help: "WCAG 2.1.2: keyboard focus cannot move past a component.",
  },
  "a11y/text-resize": {
    severity: "error",
    help: "WCAG 1.4.4: with the browser's default font size at 32 px (200 %), text is clipped or overflows (Chromium only).",
  },
  "a11y/label-hidden-twin": {
    severity: "error",
    help: "A label points to an id whose first element is not rendered while a rendered element shares that id: clicking the label focuses the hidden twin.",
  },
  "a11y/duplicate-id": {
    severity: "warning",
    help: "WCAG 4.1.2: two or more interactive elements share an id, so labels, aria references and #fragments reach only the first.",
  },
  "a11y/non-semantic-control": {
    severity: "error",
    help: "WCAG 2.1.1 / 4.1.2: a visible element with a pointer cursor and a click handler cannot be reached or operated with the keyboard.",
  },
  "a11y/reduced-motion": {
    severity: "warning",
    help: "WCAG 2.3.3: animations keep running with prefers-reduced-motion: reduce.",
  },
  "a11y/autoplay-media": {
    severity: "warning",
    help: "WCAG 2.2.2: a video plays on its own (looping or longer than 5 s) without controls or a visible pause button.",
  },
  "a11y/auto-advancing": {
    severity: "warning",
    help: "WCAG 2.2.2: a carousel advances on its own without a pause control.",
  },
  "a11y/probe-failed": {
    severity: "warning",
    help: "An accessibility probe could not run on this screen; what it checks was NOT audited (the message names the probe and the error).",
  },
  "a11y/axe-failed": {
    severity: "warning",
    help: "axe-core could not run on this state (often a CSP that blocks injected scripts); it was not checked for accessibility.",
  },
  "a11y/axe-incomplete": {
    severity: "info",
    help: "axe-core could not decide these checks automatically; they need a manual look.",
  },
});
