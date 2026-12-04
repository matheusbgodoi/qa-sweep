/** Pure functions that turn interaction-state measurements into findings. */
import { ERROR_MS, WARNING_MS } from "../../probes/interaction-latency.js";
import { finding } from "../rules.js";
import { consoleFinding } from "./page.js";

const list = (items, format) => items.map(format).join(" | ");
const SKELETON_TOLERANCE_PX = 4;

/** What a finding calls the opened layer: a full-screen layer without dialog semantics is an overlay, not a dialog. */
export const layerNoun = (layerKind) => (layerKind === "overlay" ? "overlay" : "dialog");

/**
 * @typedef {{ target: string, top: number, reachable?: boolean }} OffscreenControl
 * @typedef {{
 *   touch: boolean, triggered: boolean, notTriggered?: { step: number, reason: string } | null,
 *   expectation?: { step: number, message: string } | null, measurement: any, layerKind?: "dialog"|"overlay"|null,
 *   nothingChanged?: boolean, withKeyboard?: any, keyboardReach?: { action: string, bottom: number, visibleBottom: number,
 *   reachable: boolean } | null, escapeCloses: boolean | null, escapeClosedCount?: number,
 *   focus?: { inLayer?: boolean | null, restored?: boolean | null, lost?: boolean, trigger?: string } | null,
 *   focusEscape?: { target: string } | null,
 *   skeleton?: { region: string, heldHeight: number, loadedHeight: number } | null,
 *   scrollLockShift?: { target: string, before: number, after: number } | null,
 *   interactions?: Array<{ step: number, action: string, durationMs: number, processingMs: number }>,
 *   reportLatency?: boolean, errors?: string[], failure: string | null }} StateResult
 */

/**
 * Findings for one interaction-state scenario × profile.
 *
 * @param {StateResult} result
 */
export function stateFindings(result) {
  const out = [];
  if (result.failure) out.push(finding("run/failed", result.failure));
  if (!result.triggered) out.push(notTriggeredFinding(result.notTriggered));
  if (result.expectation)
    out.push(
      finding(
        "states/expectation-failed",
        `stopped at step ${result.expectation.step}: ${result.expectation.message} — the remaining steps and the layer measurement were not run`,
        { target: `step-${result.expectation.step}` },
      ),
    );
  if (result.nothingChanged)
    out.push(
      finding(
        "states/dialog-not-detected",
        "the last click opened no visible layer and changed nothing visible — the intended state was NOT audited",
      ),
    );
  if (result.layerKind === "overlay" && result.measurement)
    out.push(
      finding(
        "states/overlay-without-dialog-role",
        `${result.measurement.target} covers most of the screen but has no role="dialog", <dialog> or aria-modal`,
        { target: result.measurement.target },
      ),
    );
  out.push(...measurementFindings(result));
  out.push(...keyboardFindings(result));
  out.push(...escapeAndFocusFindings(result));
  if (result.skeleton) out.push(...skeletonFindings(result.skeleton));
  if (result.scrollLockShift) {
    const { target, before, after } = result.scrollLockShift;
    out.push(
      finding(
        "states/scroll-lock-shift",
        `opening the layer moved ${target} sideways by ${Math.abs(after - before)}px (left ${before}px → ${after}px): the scroll lock removed the scrollbar without reserving its space`,
        { target },
      ),
    );
  }
  if (result.reportLatency) out.push(...latencyFindings(result.interactions ?? []));
  if (result.errors?.length) out.push(consoleFinding(result.errors));
  return out;
}

function notTriggeredFinding(detail) {
  const where = detail ? ` (step ${detail.step}: ${detail.reason})` : "";
  return finding("states/not-triggered", `trigger not found on screen${where} — this state was NOT audited`, {
    ...(detail ? { target: `step-${detail.step}` } : {}),
  });
}

function measurementFindings({ measurement: m, touch, layerKind }) {
  if (!m) return [];
  const out = [];
  const layer = `the ${layerNoun(layerKind)}`;
  if (m.pageHorizontalScroll) out.push(finding("states/page-horizontal-scroll", "the page gained horizontal scroll"));
  if (m.overflowsX)
    out.push(finding("states/overflow-x", `${m.isDialog ? layer : "the content"} overflows horizontally`));
  // "Taller than the screen" and "unreachable control" only mean something
  // inside a layer. On a regular page, the page scrolls — that is how pages work.
  if (m.isDialog) {
    if (m.tallerThanViewport && !m.scrollsItself)
      out.push(
        finding(
          "states/dialog-no-scroll",
          `${layer} is taller than the viewport (${m.box.h}px > ${m.vh}px) and does NOT scroll`,
          { target: "dialog" },
        ),
      );
    const unreachable = m.offscreen.filter((c) => !c.reachable);
    if (unreachable.length)
      out.push(
        finding(
          "states/unreachable-control",
          `unreachable control in ${layer}: ${list(unreachable, (c) => `${c.target}@${c.top}px`)}`,
          { target: unreachable[0].target },
        ),
      );
  }
  // Tap-target rules are coarse-pointer rules: they only apply to touch profiles.
  if (touch && m.smallTargets.length)
    out.push(
      finding(
        "states/tap-target",
        `tap target below the AA minimum: ${list(m.smallTargets, (c) => `${c.target} ${c.w}x${c.h}`)}`,
        { target: m.smallTargets[0].target },
      ),
    );
  if (touch && m.advisoryTargets?.length)
    out.push(
      finding(
        "states/tap-target-advisory",
        `tap target below the advisory size: ${list(m.advisoryTargets, (c) => `${c.target} ${c.w}x${c.h}`)}`,
        { target: m.advisoryTargets[0].target },
      ),
    );
  return out;
}

function keyboardFindings({ keyboardReach: reach, withKeyboard: k }) {
  const out = [];
  if (reach && !reach.reachable)
    out.push(
      finding(
        "states/keyboard-covers-action",
        `with the keyboard open (visual viewport ends at ${reach.visibleBottom}px) ${reach.action} ends at ${reach.bottom}px and nothing in the layer scrolls it into view`,
        { target: reach.action },
      ),
    );
  const hidden = k?.isDialog ? k.offscreen.filter((c) => !c.reachable) : [];
  if (hidden.length)
    out.push(
      finding(
        "states/keyboard-hides-action",
        `with the virtual keyboard open the dialog does not scroll and hides: ${list(hidden, (c) => c.target)}`,
        { target: hidden[0].target },
      ),
    );
  return out;
}

function escapeAndFocusFindings({ escapeCloses, escapeClosedCount = 0, focus, focusEscape, layerKind }) {
  const out = [];
  if (focus?.inLayer === false)
    out.push(finding("states/focus-not-in-dialog", "the modal dialog opened but focus stayed outside it"));
  if (focusEscape)
    out.push(
      finding(
        "states/focus-escapes-overlay",
        `Tab moved focus out of the ${layerNoun(layerKind)} to ${focusEscape.target}, hidden under it`,
        { target: focusEscape.target },
      ),
    );
  if (focus?.lost)
    out.push(
      finding(
        "states/focus-lost",
        `${focus.trigger ?? "the focused control"} was activated and focus fell to <body>`,
        focus.trigger ? { target: focus.trigger } : {},
      ),
    );
  if (escapeCloses === false)
    out.push(
      finding(
        "states/escape-does-not-close",
        // A full-screen layer without dialog semantics is not called a dialog (it was just reported as lacking the role).
        layerKind === "overlay"
          ? "Escape does not close the overlay the steps opened"
          : "Escape does not close the dialog",
      ),
    );
  if (escapeClosedCount > 1)
    out.push(
      finding(
        "states/escape-closed-too-much",
        `one Escape closed ${escapeClosedCount} layers the steps opened; only the topmost should close`,
      ),
    );
  if (focus?.restored === false)
    out.push(
      finding(
        "states/focus-not-restored",
        `after Escape closed the dialog, focus did not return to ${focus.trigger ?? "the trigger"}`,
        focus.trigger ? { target: focus.trigger } : {},
      ),
    );
  return out;
}

function skeletonFindings({ region, heldHeight, loadedHeight }) {
  if (Math.abs(loadedHeight - heldHeight) <= SKELETON_TOLERANCE_PX) return [];
  return [
    finding(
      "states/skeleton-mismatch",
      `${region} was ${heldHeight}px tall while loading and ${loadedHeight}px once the data arrived (client-side mocks only; server-rendered data is not affected)`,
      { target: region },
    ),
  ];
}

function latencyFindings(interactions) {
  return interactions
    .filter((i) => i.durationMs > WARNING_MS)
    .map((i) =>
      finding(
        "states/interaction-latency",
        `step ${i.step} ${i.action} took ${i.durationMs} ms to paint (processing ${i.processingMs} ms) — lab measurement, not field INP`,
        { target: `step-${i.step}`, ...(i.durationMs > ERROR_MS ? { severity: "error" } : {}) },
      ),
    );
}
