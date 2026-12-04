/**
 * In-page probes for WCAG checks axe-core does not automate. Each function is
 * serialized by Playwright and must stay self-contained (shared helpers come
 * from `window.__qaSweepDom`, see dom-helpers.js).
 */

/** WCAG 1.4.12 bookmarklet values: line 1.5, paragraph 2em, letter 0.12em, word 0.16em. */
export const TEXT_SPACING_CSS = `
  * { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }
  p { margin-bottom: 2em !important; }
`;

/**
 * Animations still running after prefers-reduced-motion: reduce. Infinite or
 * longer than five seconds counts (WCAG 2.2.2 / 2.3.3); short transitions do
 * not. Motion nobody can see does not count either: targets that are
 * invisible (display/visibility/opacity) or outside the page are skipped —
 * off-canvas horizontally (left or right of the viewport) or outside the
 * document vertically. Content below the fold still counts: it is seen on scroll.
 */
export function runningMotion() {
  const dom = window.__qaSweepDom;
  if (!dom) throw new Error("dom helpers missing");
  if (typeof document.getAnimations !== "function") return [];
  const vw = document.documentElement.clientWidth;
  const pageHeight = document.documentElement.scrollHeight;
  const seen = (target) => {
    if (!target?.isConnected || dom.isInvisible(target)) return false;
    const rect = target.getBoundingClientRect();
    const top = rect.top + window.scrollY;
    const onPage = rect.right > 0 && rect.left < vw && top + rect.height > 0 && top < pageHeight;
    return rect.width > 0 && rect.height > 0 && onPage;
  };
  return document
    .getAnimations()
    .filter((animation) => animation.playState === "running")
    .map((animation) => {
      const timing = animation.effect?.getComputedTiming?.() ?? {};
      const target = animation.effect?.target ?? null;
      return {
        name: animation.animationName || animation.transitionProperty || animation.id || "animation",
        element: target,
        target: target
          ? `${target.tagName.toLowerCase()}${target.className ? `.${String(target.className).split(/\s+/)[0]}` : ""}`
          : "?",
        infinite: timing.iterations === Number.POSITIVE_INFINITY,
        durationMs: Number(timing.activeDuration) || 0,
      };
    })
    .filter((a) => (a.infinite || a.durationMs > 5000) && seen(a.element))
    .slice(0, 6)
    .map(({ element: _element, ...rest }) => rest);
}

/**
 * Elements that hide part of their own text: overflow hidden/clip on either
 * axis with content larger than the box. Used before and after a text change
 * (WCAG 1.4.12 spacing, 1.4.4 resize) so only clipping caused by the change is
 * reported. The clipping box usually wraps its text in a child (a span in a
 * fixed-height chip), so its whole textContent counts, not only direct text.
 * Screen-reader-only, invisible (opacity 0, visibility hidden), decorative
 * (inside aria-hidden="true", like a phone mockup) and ignored elements are
 * skipped: no content is lost when their text is cut.
 *
 * @param {{ ignoreSelectors?: string[] }} options
 */
export function clippedTextBoxes({ ignoreSelectors = [] } = {}) {
  const ignored = (el) => ignoreSelectors.some((selector) => el.closest(selector));
  const label = (el) => {
    const cls = (el.className?.toString?.() || "").trim().split(/\s+/).filter(Boolean).slice(0, 2).join(".");
    return `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${cls ? `.${cls}` : ""}`;
  };
  const out = [];
  for (const el of document.querySelectorAll("body *")) {
    if (["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE"].includes(el.tagName)) continue;
    const style = getComputedStyle(el);
    const clipsX = ["hidden", "clip"].includes(style.overflowX);
    const clipsY = ["hidden", "clip"].includes(style.overflowY);
    if (!clipsX && !clipsY) continue;
    if ((el.textContent || "").trim().length < 4 || ignored(el) || el.closest("[aria-hidden='true']")) continue;
    if (el.clientWidth <= 2 || el.clientHeight <= 2) continue; // sr-only pattern
    if (window.__qaSweepDom?.isInvisible(el)) continue;
    const cutX = clipsX && style.textOverflow !== "ellipsis" && el.scrollWidth > el.clientWidth + 2;
    const cutY = clipsY && style.webkitLineClamp === "none" && el.scrollHeight > el.clientHeight + 2;
    if (cutX || cutY) out.push({ target: label(el), axis: cutX ? "horizontally" : "vertically" });
  }
  return out.slice(0, 20);
}

/**
 * WCAG 1.4.10 at the reflow viewport: horizontal scrolling, and content cut
 * off because html/body hide horizontal overflow (no scrollbar, still lost).
 * A cut element is visible, in normal flow (no fixed/absolute/transform on it
 * or an ancestor, which is how off-canvas drawers hide), starts inside the
 * viewport, ends past its right edge, carries text or media, and no inner
 * container clips it first (carousels clip their own tracks).
 */
export function reflowOverflow() {
  const dom = window.__qaSweepDom;
  if (!dom) throw new Error("dom helpers missing");
  const root = document.documentElement;
  const vw = root.clientWidth;
  const clips = (el) => ["hidden", "clip"].includes(getComputedStyle(el).overflowX);
  const result = {
    width: root.scrollWidth,
    clientWidth: vw,
    horizontal: root.scrollWidth > vw + 1,
    widest: null,
    cut: [],
  };
  if (result.horizontal) {
    // A fixed element (a parked drawer) or one inside a horizontally clipping or scrolling box never widens the page.
    const widensPage = (el) => {
      for (let node = el; node && node !== document.body; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.position === "fixed") return false;
        if (node !== el && ["hidden", "clip", "auto", "scroll"].includes(style.overflowX)) return false;
      }
      return true;
    };
    // Document order puts containers first: the outermost element that sticks out is the culprit.
    const widest = [...(document.body?.querySelectorAll("*") ?? [])].find(
      (el) => el.getBoundingClientRect().right > vw + 1 && !dom.isInvisible(el) && widensPage(el),
    );
    result.widest = widest ? dom.label(widest, { classes: 2, text: 24 }) : null;
    return result;
  }
  if (!(clips(root) || (document.body && clips(document.body)))) return result;

  const MEDIA = new Set(["IMG", "VIDEO", "CANVAS", "SVG", "svg", "TABLE", "INPUT", "SELECT", "TEXTAREA", "IFRAME"]);
  const carriesContent = (el) =>
    MEDIA.has(el.tagName) || [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 0);
  const inFlowUnclipped = (el) => {
    for (let node = el; node && node !== document.body; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.position === "fixed" || style.position === "absolute" || style.transform !== "none") return false;
      if (node !== el && ["hidden", "clip", "auto", "scroll"].includes(style.overflowX)) return false;
    }
    return true;
  };
  for (const el of document.body?.querySelectorAll("*") ?? []) {
    if (!carriesContent(el)) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0 || rect.left >= vw - 1 || rect.right <= vw + 1) continue;
    if (dom.isInvisible(el) || dom.isScreenReaderOnly(el) || !inFlowUnclipped(el)) continue;
    result.cut.push({ target: dom.label(el, { classes: 2, text: 24 }), right: Math.round(rect.right) });
    if (result.cut.length === 3) break;
  }
  return result;
}
