/** Pure functions that turn interaction-state measurements into findings. */
import { finding } from "../rules.js";
import { consoleFinding } from "./page.js";

const list = (items, format) => items.map(format).join(" | ");

/**
 * @param {{ touch: boolean, triggered: boolean, measurement: any, withKeyboard: any, escapeCloses: boolean | null, errors: string[], failure: string | null }} result
 */
/** Findings for one interaction-state scenario × profile. */
export function stateFindings(result) {
  const out = [];
  if (result.failure) out.push(finding("run/failed", result.failure));
  if (!result.triggered)
    out.push(finding("states/not-triggered", "trigger not found on screen — this state was NOT audited"));
  const m = result.measurement;
  if (m) {
    if (m.pageHorizontalScroll) out.push(finding("states/page-horizontal-scroll", "the page gained horizontal scroll"));
    if (m.overflowsX)
      out.push(finding("states/overflow-x", `${m.isDialog ? "the dialog" : "the content"} overflows horizontally`));
    // "Taller than the screen" and "unreachable control" only mean something
    // inside a dialog. On a regular page, the page scrolls — that is how pages work.
    if (m.isDialog) {
      if (m.tallerThanViewport && !m.scrollsItself)
        out.push(
          finding(
            "states/dialog-no-scroll",
            `the dialog is taller than the viewport (${m.box.h}px > ${m.vh}px) and does NOT scroll`,
            { target: "dialog" },
          ),
        );
      if (!m.scrollsItself && m.offscreen.length)
        out.push(
          finding(
            "states/unreachable-control",
            `unreachable control in the dialog: ${list(m.offscreen, (c) => `${c.target}@${c.top}px`)}`,
            { target: m.offscreen[0].target },
          ),
        );
    }
    if (result.touch && m.smallTargets.length)
      out.push(
        finding(
          "states/tap-target",
          `tap target too small: ${list(m.smallTargets, (c) => `${c.target} ${c.w}x${c.h}`)}`,
          {
            target: m.smallTargets[0].target,
          },
        ),
      );
  }
  const k = result.withKeyboard;
  if (k?.isDialog && !k.scrollsItself && k.offscreen?.length)
    out.push(
      finding(
        "states/keyboard-hides-action",
        `with the virtual keyboard open the dialog does not scroll and hides: ${list(k.offscreen, (c) => c.target)}`,
        { target: k.offscreen[0].target },
      ),
    );
  if (result.escapeCloses === false)
    out.push(finding("states/escape-does-not-close", "Escape does not close the dialog"));
  if (result.errors?.length) out.push(consoleFinding(result.errors));
  return out;
}
