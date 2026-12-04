/** Visible-content rules: content-diff and the raw-value probe. */
export const CONTENT_RULES = Object.freeze({
  "content/removed": {
    severity: "error",
    help: "Visible text present on the baseline is missing on the candidate.",
  },
  "content/added": {
    severity: "warning",
    help: "Visible text appears on the candidate that the baseline does not have.",
  },
  "content/scroll-capped": {
    severity: "info",
    help:
      "Infinite or very long page: content-diff stopped scrolling after `maxScrollSteps` viewports or 15 s, so " +
      "content that only mounts further down was not compared.",
  },
  "content/raw-value": {
    severity: "warning",
    help:
      "Visible text shows a raw or broken value: `undefined`, `NaN`, `[object Object]`, `Invalid Date`, Mustache or JS " +
      "template leftovers (`{{x}}`, `%s`), float noise (0.30000000000000004), double-escaped entities (`&amp;`), " +
      "raw markdown (`**x**`), U+FFFD, mojibake (`Ã©`, `â€™`) or an untranslated i18n key (`checkout.button.label`). " +
      "Code, pre, kbd, samp, editable fields and SVG are not scanned; turn the rule off for documentation sites.",
  },
});
