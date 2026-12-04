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
  "a11y/keyboard-trap": {
    severity: "error",
    help: "WCAG 2.1.2: keyboard focus cannot move past a component.",
  },
  "a11y/reduced-motion": {
    severity: "warning",
    help: "WCAG 2.3.3: animations keep running with prefers-reduced-motion: reduce.",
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
