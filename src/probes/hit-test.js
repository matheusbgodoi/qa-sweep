/**
 * Runs INSIDE the page. Asks the browser what a finger would actually hit:
 * `elementFromPoint` at the centre of every visible control (plus 4 points
 * inset 2 px from its corners, reported as evidence). Geometry alone cannot
 * see a floating button, a badge or a banner stacked above a tab bar.
 *
 * - obscured: the centre hits a fixed/sticky/positioned layer that does not
 *   contain the control. A control in the page flow under a PINNED layer counts
 *   only when no scroll position shows it whole and uncovered (at the end of the
 *   page under a tab bar, at the top under a header) — every control passes
 *   under a tab bar while scrolling, which is how tab bars work.
 * - invisible cover: the centre hits an element nobody sees (opacity 0 on it
 *   or an ancestor) — not an obscured control, but a tap there reaches it.
 * - overlapping (touch): the centre hits another interactive element in the flow.
 *
 * Light DOM only: `elementFromPoint` stops at shadow hosts.
 *
 * @param {{ ignoreSelectors: string[], controlSelector: string }} options
 */
export function measureHitTest({ ignoreSelectors, controlSelector }) {
  const dom = window.__qaSweepDom;
  const layout = window.__qaSweepLayout;
  if (!dom || !layout) throw new Error("qa-sweep in-page helpers missing");
  const root = document.documentElement;
  const vw = root.clientWidth;
  const vh = root.clientHeight;
  const scrolledBy = window.scrollY;
  const scrollLeft = Math.max(0, root.scrollHeight - window.innerHeight - window.scrollY);

  const related = (a, b) => a === b || a.contains(b) || b.contains(a);
  /** The hit belongs to the control: itself, its content, a wrapper, or its <label>. */
  const belongsTo = (el, hit) => related(el, hit) || [...(el.labels ?? [])].some((l) => l.contains(hit));
  const samplePoints = (r) => [
    [r.left + r.width / 2, r.top + r.height / 2],
    [r.left + 2, r.top + 2],
    [r.right - 2, r.top + 2],
    [r.left + 2, r.bottom - 2],
    [r.right - 2, r.bottom - 2],
  ];
  const insideViewport = ([x, y]) => x >= 0 && x < vw && y >= 0 && y < vh;
  /** Viewport rects of the pinned layers a finger cannot tap through (computed once, when needed). */
  let pinnedRects = null;
  const pinnedLayers = () => {
    pinnedRects ??= [...document.querySelectorAll("body *")]
      .filter((el) => {
        const style = getComputedStyle(el);
        return layout.isPinned(style) && style.pointerEvents !== "none" && !dom.isInvisible(el);
      })
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < vh);
    return pinnedRects;
  };
  /**
   * Some scroll position shows the in-flow control whole in a band free of pinned
   * layers: shifting the content by d (down > 0, limited by the scroll available)
   * puts its top inside the band with room for its height.
   */
  const canScrollOut = (rect) => {
    const blockers = pinnedLayers()
      .filter((r) => r.left < rect.right && r.right > rect.left)
      .sort((a, b) => a.top - b.top);
    const bands = [];
    let cursor = 0;
    for (const r of blockers) {
      if (r.top > cursor) bands.push([cursor, r.top]);
      cursor = Math.max(cursor, r.bottom);
    }
    if (cursor < vh) bands.push([cursor, vh]);
    return bands.some(([top, bottom]) => {
      const lowest = Math.max(top - rect.top, -scrollLeft);
      const highest = Math.min(bottom - rect.height - rect.top, scrolledBy);
      return lowest <= highest;
    });
  };

  const obscured = [];
  const overlapping = [];
  const invisibleCovers = [];
  for (const el of document.querySelectorAll(controlSelector)) {
    const rect = el.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) continue;
    const points = samplePoints(rect);
    if (!insideViewport(points[0])) continue;
    if (el.closest("details:not([open])") && !el.closest("summary")) continue;
    if (dom.isScreenReaderOnly(el, ignoreSelectors) || dom.isInvisible(el) || dom.isInertOrHidden(el)) continue;
    const hits = points.map(([x, y]) => (insideViewport([x, y]) ? document.elementFromPoint(x, y) : null));
    const centre = hits[0];
    if (!centre || belongsTo(el, centre)) continue;

    const cover = layout.paintedLayerOf(centre);
    if (dom.isInvisible(centre) || (cover && dom.isInvisible(cover))) {
      // Nothing a user sees covers the control, but a tap there reaches the invisible element.
      invisibleCovers.push({ target: dom.label(el), by: dom.label(centre) });
      continue;
    }
    if (cover && !cover.contains(el)) {
      const inFlow = !layout.pinnedLayerOf(el);
      const pinnedCover = layout.isPinned(getComputedStyle(cover));
      if (inFlow && pinnedCover && canScrollOut(rect)) continue;
      const covered = hits.filter((hit) => hit && !belongsTo(el, hit) && cover.contains(hit)).length;
      obscured.push({ target: dom.label(el), by: dom.label(cover), points: covered });
      continue;
    }
    const other = centre.closest(controlSelector);
    if (other && !related(el, other)) overlapping.push({ target: dom.label(el), other: dom.label(other) });
  }
  return { obscured, overlapping, invisibleCovers };
}
