/** Pure functions that turn layout measurements into findings (unit-tested without Playwright). */
import { finding } from "../rules.js";
import { consoleFinding } from "./page.js";

export const DEFAULT_FIXED_LAYER_MAX_RATIO = 0.35;
/** One fixed layer covering more than this share of the viewport is reported on its own (G131). */
export const SINGLE_LAYER_MAX_RATIO = 0.25;
/** A bar is "wide" (tab bar, header, save bar) from this share of the viewport width. */
const WIDE_LAYER_RATIO = 0.6;
/** A pinned bar may move by this much between scroll stops (sub-pixel and rounding noise). */
const DRIFT_PX = 2;
/** Per row, at most this many findings of one rule; the rest is summarised as `… +N more`. */
const CAPS = {
  "layout/overflow": 6,
  "layout/clipped-by-parent": 4,
  "layout/tap-target": 10,
  "layout/tap-target-advisory": 10,
  "layout/ios-input-zoom": 8,
  "layout/tiny-text": 6,
};
const DEFAULT_CAP = 6;

/**
 * @typedef {{ stop?: number } & Record<string, any>} StopMeasurement one scroll stop (fraction 0..1)
 * @typedef {{ route: string, touch: boolean, measurement?: any, measurements?: StopMeasurement[],
 *   errors?: string[], failure: string | null }} LayoutResult
 */

/**
 * Layout findings for one route × profile. The wrong-screen verdict is handled by the command.
 * Findings are measured at every scroll stop, tagged `@ 50%` when not found at the top,
 * de-duplicated by rule+target (first stop wins) and capped per rule.
 *
 * @param {LayoutResult} result
 * @param {{ fixedLayerMaxRatio?: number }} [options]
 * @returns {import("../rules.js").Finding[]}
 */
export function layoutFindings(result, { fixedLayerMaxRatio = DEFAULT_FIXED_LAYER_MAX_RATIO } = {}) {
  const out = [];
  if (result.failure) out.push(finding("run/failed", result.failure));
  const stops = measurementsOf(result);
  const atStops = stops.flatMap((m) =>
    stopFindings(m, { touch: result.touch, fixedLayerMaxRatio }).map((f) => atStop(f, m.stop)),
  );
  // The geometric bar rule already names a control the hit-test also sees under the bar.
  const underBar = new Set(atStops.filter((f) => f.rule === "layout/covered-by-fixed-bar").map((f) => f.target));
  const unique = dedupe(atStops.filter((f) => !(f.rule === "layout/obscured-control" && underBar.has(f.target))));
  out.push(...capPerRule([...unique, ...detachedBarFindings(stops)]));
  if (result.errors?.length) out.push(consoleFinding(result.errors));
  return out;
}

/** `layout/not-expanded` for every disclosure that refused to open (or navigated away). */
export function notExpandedFindings({ refused = [], navigatedBy = null }) {
  const out = refused.map((label) =>
    finding("layout/not-expanded", `did not open — what it hides was NOT audited: ${label}`, { target: label }),
  );
  if (navigatedBy)
    out.push(
      finding(
        "layout/not-expanded",
        `opening it navigated away — the expanded screen was NOT audited: ${navigatedBy}`,
        {
          target: navigatedBy,
        },
      ),
    );
  return out;
}

/** @param {LayoutResult} result */
function measurementsOf(result) {
  if (result.measurements) return result.measurements;
  return result.measurement ? [{ stop: 0, ...result.measurement }] : [];
}

function atStop(f, stop) {
  if (!stop) return f;
  return { ...f, message: `${f.message} @ ${percent(stop)}` };
}

const percent = (fraction) => `${Math.round(fraction * 100)}%`;

function dedupe(findings) {
  const seen = new Set();
  return findings.filter((f) => {
    const key = `${f.rule}\u0000${f.target ?? f.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function capPerRule(findings) {
  const byRule = new Map();
  for (const f of findings) {
    if (!byRule.has(f.rule)) byRule.set(f.rule, []);
    byRule.get(f.rule).push(f);
  }
  return [...byRule].flatMap(([rule, list]) => {
    const cap = CAPS[rule] ?? DEFAULT_CAP;
    if (list.length <= cap) return list;
    return [...list.slice(0, cap), finding(rule, `… +${list.length - cap} more`, { target: "more" })];
  });
}

/** One finding per measured item; the item's label is the stable target. */
const each = (list, rule, message) => (list ?? []).map((t) => finding(rule, message(t), { target: t.target }));

/** Findings of one scroll stop, in report order. */
function stopFindings(m, { touch, fixedLayerMaxRatio }) {
  return [
    ...documentFindings(m, touch),
    ...each(m.overflow, "layout/overflow", (o) => `overflows the viewport: ${o.target} +${o.excess}px`),
    ...each(
      m.clippedByParent,
      "layout/clipped-by-parent",
      (o) => `half-clipped: ${o.target} −${o.excess}px (inside ${o.parent})`,
    ),
    // Tap-target, overlap, iOS-zoom and fixed-layer height are coarse-pointer rules: touch profiles only.
    ...(touch ? touchFindings(m, fixedLayerMaxRatio) : []),
    ...each(
      m.coveredByBar,
      "layout/covered-by-fixed-bar",
      (t) => `still covered by ${m.bottomBar ?? "a fixed bar"} at the end of scroll: ${t.target} (+${t.overlap}px)`,
    ),
    ...each(m.obscured, "layout/obscured-control", (t) => `covered by ${t.by}: ${t.target} (${t.points}/5 hit points)`),
    ...each(
      m.invisibleCovers,
      "layout/invisible-cover",
      (t) => `an invisible ${t.by} sits over ${t.target}: a tap on its centre reaches the invisible element`,
    ),
    ...each(m.clippedText, "layout/clipped-text", (t) => `text clipped without ellipsis: ${t.target} -${t.cut}px`),
    ...each(m.truncatedValues, "layout/truncated-value", (t) => `value truncated: ${t.target} (full: ${t.text})`),
    ...each(m.splitNumbers, "layout/split-number", (t) => `«${t.text}» split across lines: ${t.target}`),
    ...each(m.squeezed, "layout/squeezed", (t) => `squeezed: ${t.target} — ${t.reason}`),
    ...each(m.labelWraps, "layout/label-wraps", (t) => `label wraps onto ${t.lines} lines: ${t.target}`),
    ...each(
      m.distortedImages,
      "layout/distorted-image",
      (t) => `stretched image: ${t.target} ${t.natural} shown at ${t.rendered}`,
    ),
    ...each(m.brokenImages, "layout/broken-image", (t) => `broken image: ${t.target} (${t.element})`),
  ];
}

/**
 * Sideways scroll. On a desktop whose viewport clips overflow-x (html/body
 * hidden), the page cannot scroll sideways: report the cut-off content instead,
 * and only when something visible is cut. Touch viewports still pan.
 */
function documentFindings(m, touch) {
  if (!m.horizontalScroll) return [];
  if (touch || !m.viewportClipsX)
    return [
      finding("layout/horizontal-scroll", `horizontal scroll (document ${m.documentWidth}px > viewport ${m.vw}px)`, {
        target: "document",
      }),
    ];
  if (!m.overflow?.length) return [];
  return [
    finding(
      "layout/content-cut-off",
      `content wider than the viewport is cut off by overflow-x hidden (document ${m.documentWidth}px > viewport ${m.vw}px)`,
      { target: "document" },
    ),
  ];
}

function touchFindings(m, fixedLayerMaxRatio) {
  return [
    ...each(m.smallTargets, "layout/tap-target", (t) => `tap target too small: ${t.target} ${t.w}x${t.h}`),
    ...each(
      m.advisoryTargets,
      "layout/tap-target-advisory",
      (t) => `below the advisory tap size: ${t.target} ${t.w}x${t.h}`,
    ),
    ...each(m.iosZoomInputs, "layout/ios-input-zoom", (t) => `iOS zooms on focus (font < 16px): ${t.target} ${t.px}px`),
    ...each(m.tinyText, "layout/tiny-text", (t) => `text below ${t.min}px: ${t.target} ${t.px}px`),
    ...each(m.overlapping, "layout/overlapping-targets", (t) => `tapping ${t.target} hits ${t.other}`),
    ...fixedLayerFindings(m.layers, fixedLayerMaxRatio),
  ];
}

/** Fixed/sticky layers eating a phone screen: one big layer (a consent banner), or a stack of bars. */
export function fixedLayerFindings(layers, maxRatio = DEFAULT_FIXED_LAYER_MAX_RATIO) {
  if (!layers?.layers?.length) return [];
  const { vw, vh } = layers;
  const height = (l) => l.bottom - l.top;
  const big = layers.layers.filter((l) => (height(l) * l.width) / (vw * vh) > SINGLE_LAYER_MAX_RATIO);
  if (big.length)
    return big.map((l) =>
      finding(
        "layout/fixed-layers-too-tall",
        `a fixed layer covers ${percent((height(l) * l.width) / (vw * vh))} of the viewport: ${l.target} — if it is a consent banner or a promo, pre-dismiss it (cookies/localStorage)`,
        { target: l.target },
      ),
    );
  const wide = layers.layers.filter((l) => l.width >= vw * WIDE_LAYER_RATIO);
  const covered = unionHeight(wide) / vh;
  if (covered <= maxRatio) return [];
  return [
    finding(
      "layout/fixed-layers-too-tall",
      `fixed/sticky layers cover ${percent(covered)} of the viewport height: ${wide.map((l) => `${l.target} ${height(l)}px`).join(", ")}`,
      { target: "fixed-layers" },
    ),
  ];
}

function unionHeight(intervals) {
  const sorted = [...intervals].sort((a, b) => a.top - b.top);
  let total = 0;
  let end = Number.NEGATIVE_INFINITY;
  for (const { top, bottom } of sorted) {
    if (bottom <= end) continue;
    total += bottom - Math.max(top, end);
    end = bottom;
  }
  return total;
}

/**
 * Bars that come loose between scroll stops: a bottom sticky bar that stuck to
 * its edge at one stop and sits above it at another, or a fixed bar whose gap
 * to its edge changes. Only stops where the bar is fully on screen count (a
 * header that hides on scroll is not loose).
 *
 * @param {StopMeasurement[]} stops
 */
export function detachedBarFindings(stops) {
  const byBar = new Map();
  for (const m of stops)
    for (const bar of m.layers?.bars ?? []) {
      if (!bar.inside) continue;
      if (!byBar.has(bar.id)) byBar.set(bar.id, []);
      byBar.get(bar.id).push({ ...bar, stop: m.stop ?? 0 });
    }
  const out = [];
  for (const seen of byBar.values()) {
    const { target, position, edge } = seen[0];
    if (position === "sticky") {
      if (edge !== "bottom") continue;
      const stuck = seen.find((b) => Math.abs(b.gap - b.offset) <= 1);
      const loose = seen.find((b) => b.gap - b.offset > DRIFT_PX);
      if (stuck && loose)
        out.push(
          finding(
            "layout/fixed-bar-detached",
            `sticky bar comes loose: ${target} sits ${stuck.gap}px from the bottom at ${percent(stuck.stop)} and ${loose.gap}px at ${percent(loose.stop)}`,
            { target },
          ),
        );
      continue;
    }
    const gaps = seen.map((b) => b.gap);
    if (Math.max(...gaps) - Math.min(...gaps) > DRIFT_PX)
      out.push(
        finding(
          "layout/fixed-bar-detached",
          `fixed bar moves: ${target} sits ${Math.min(...gaps)}–${Math.max(...gaps)}px from the ${edge} across scroll stops`,
          { target },
        ),
      );
  }
  return out;
}
