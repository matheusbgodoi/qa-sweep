/**
 * Runs INSIDE the page. Describes the layers that do not scroll with the
 * content (fixed, and sticky while stuck), found by SHAPE and paint order —
 * never by selector or aria-label: a hidden sidebar can share the tab bar's label.
 *
 * - bars: wide (≥ 60 % of the viewport) and low (≤ 40 %) fixed/sticky boxes with
 *   their gap to the edge they are anchored to, so the caller can compare stops.
 * - layers: outermost fixed/stuck boxes that carry text or controls and are
 *   painted above the content (a hit-test lands on them), clamped to the viewport.
 *   A sticky full-viewport stage on a taller runway (a scroll-driven scene) is
 *   the content, not a layer over it.
 *
 * @param {{ ignoreSelectors: string[] }} options
 */
export function measureFixedLayers({ ignoreSelectors }) {
  const dom = window.__qaSweepDom;
  const layout = window.__qaSweepLayout;
  if (!dom || !layout) throw new Error("qa-sweep in-page helpers missing");
  const root = document.documentElement;
  const vw = root.clientWidth;
  const vh = root.clientHeight;

  const px = (value) => (value === "auto" ? null : Number.parseFloat(value));
  /**
   * The edge a pinned box is anchored to, its declared offset and its current gap
   * to that edge. A sticky box keeps `auto` for an unset inset; a fixed box
   * resolves both to px, so it is anchored to the nearer edge.
   */
  const anchorOf = (style, rect) => {
    const toBottom = Math.round(vh - rect.bottom);
    const toTop = Math.round(rect.top);
    if (style.position === "fixed") {
      return toBottom < toTop
        ? { edge: "bottom", offset: toBottom, gap: toBottom }
        : { edge: "top", offset: toTop, gap: toTop };
    }
    const bottom = px(style.bottom);
    if (bottom !== null) return { edge: "bottom", offset: bottom, gap: toBottom };
    const top = px(style.top);
    return top === null ? null : { edge: "top", offset: top, gap: toTop };
  };
  const hasContent = (el) =>
    layout.textOf(el).length > 0 || el.querySelector("a[href], button, input, select, textarea");
  /** Painted above the page: one of its visible sample points hits it. */
  const isOnTop = (el, r) => {
    const top = Math.max(r.top, 0) + 2;
    const bottom = Math.min(r.bottom, vh) - 2;
    const left = Math.max(r.left, 0) + 2;
    const right = Math.min(r.right, vw) - 2;
    const points = [
      [(left + right) / 2, (top + bottom) / 2],
      [left, top],
      [right, top],
      [left, bottom],
      [right, bottom],
    ];
    return points.some(([x, y]) => {
      const hit = document.elementFromPoint(x, y);
      return hit && el.contains(hit);
    });
  };

  const bars = [];
  const layers = [];
  for (const el of document.querySelectorAll("body *")) {
    const style = getComputedStyle(el);
    if (!layout.isPinned(style)) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    if (rect.bottom <= 0 || rect.top >= vh || rect.right <= 0 || rect.left >= vw) continue;
    if (dom.isInvisible(el) || dom.isScreenReaderOnly(el, ignoreSelectors)) continue;
    const anchor = anchorOf(style, rect);
    const stuck = style.position === "fixed" || (anchor !== null && Math.abs(anchor.gap - anchor.offset) <= 1);

    if (anchor && rect.width >= vw * 0.6 && rect.height <= vh * 0.4)
      bars.push({
        id: dom.identity(el),
        target: dom.label(el),
        position: style.position,
        ...anchor,
        inside: rect.top >= 0 && rect.bottom <= vh,
      });

    const outermost = !el.parentElement || !layout.pinnedLayerOf(el.parentElement);
    if (!stuck || !outermost || style.pointerEvents === "none" || !hasContent(el)) continue;
    // A pinned scrollytelling stage is the content itself: it unpins with its runway.
    if (layout.stickyStageOf(el) === el) continue;
    if (!isOnTop(el, rect)) continue;
    const top = Math.max(rect.top, 0);
    const bottom = Math.min(rect.bottom, vh);
    const width = Math.min(rect.right, vw) - Math.max(rect.left, 0);
    layers.push({ target: dom.label(el), top: Math.round(top), bottom: Math.round(bottom), width: Math.round(width) });
  }
  return { vw, vh, bars, layers };
}
