/** Pure functions that turn layout measurements into findings (unit-tested without Playwright). */
import { finding } from "../rules.js";
import { consoleFinding } from "./page.js";

/**
 * @param {{ route: string, touch: boolean, measurement: any, errors?: string[], failure: string | null }} result
 * @returns {import("./rules.js").Finding[]}
 */
/** Layout findings for one route × profile. The wrong-screen verdict is handled by the command. */
export function layoutFindings(result) {
  const out = [];
  const m = result.measurement;
  if (result.failure) out.push(finding("run/failed", result.failure));
  if (m?.horizontalScroll)
    out.push(
      finding("layout/horizontal-scroll", `horizontal scroll (document ${m.documentWidth}px > viewport ${m.vw}px)`, {
        target: "document",
      }),
    );
  for (const o of m?.overflow ?? [])
    out.push(finding("layout/overflow", `overflows the viewport: ${o.target} +${o.excess}px`, { target: o.target }));
  for (const o of m?.clippedByParent ?? [])
    out.push(
      finding("layout/clipped-by-parent", `half-clipped: ${o.target} −${o.excess}px (inside ${o.parent})`, {
        target: o.target,
      }),
    );
  // Tap-target and iOS-zoom rules are coarse-pointer rules: they only apply to touch profiles.
  if (result.touch) {
    for (const t of m?.smallTargets ?? [])
      out.push(finding("layout/tap-target", `tap target too small: ${t.target} ${t.w}x${t.h}`, { target: t.target }));
    for (const t of m?.iosZoomInputs ?? [])
      out.push(
        finding("layout/ios-input-zoom", `iOS zooms on focus (font < 16px): ${t.target} ${t.px}px`, {
          target: t.target,
        }),
      );
  }
  for (const t of m?.coveredByBar ?? [])
    out.push(
      finding(
        "layout/covered-by-fixed-bar",
        `still covered by ${m.bottomBar ?? "a fixed bar"} at the end of scroll: ${t.target} (+${t.overlap}px)`,
        { target: t.target },
      ),
    );
  for (const t of m?.clippedText ?? [])
    out.push(
      finding("layout/clipped-text", `text clipped without ellipsis: ${t.target} -${t.cut}px`, { target: t.target }),
    );
  if (result.errors?.length) out.push(consoleFinding(result.errors));
  return out;
}
