/**
 * In-page helpers shared by the layout probes (layout-probe, text-lines,
 * hit-test, fixed-layers). Probes are serialized into the page and cannot
 * import each other, so the layout command installs these once per page
 * (idempotent) as a frozen `window.__qaSweepLayout`, next to the generic
 * `window.__qaSweepDom` that createQaContext installs.
 */

/**
 * WCAG 2.5.8 inline exception: a target is "in a sentence" when the block it
 * sits in carries at least this many times its own text.
 */
export const RUNNING_TEXT_RATIO = 2.5;

/** Runs inside the page. Defines window.__qaSweepLayout. */
export function installLayoutHelpers({ runningTextRatio }) {
  if (window.__qaSweepLayout) return;

  const textOf = (el) => (el?.textContent || "").replace(/\s+/g, " ").trim();

  /** The block an inline element flows in (a matching prose container wins). */
  const blockAncestor = (el, proseSelector) => {
    for (let node = el.parentElement; node; node = node.parentElement) {
      if (proseSelector && node.matches(proseSelector)) return node;
      const display = getComputedStyle(node).display;
      if (!display.startsWith("inline") && display !== "contents") return node;
    }
    return null;
  };

  /**
   * True when `length` characters of el's text are a fragment of running text:
   * the block they flow in (el itself unless el is inline) carries at least
   * ratio × that many characters.
   */
  const inRunningText = (el, { prose = "", length = textOf(el).length } = {}) => {
    if (length === 0) return false;
    const block = getComputedStyle(el).display === "inline" ? blockAncestor(el, prose) : el;
    return Boolean(block) && textOf(block).length >= length * runningTextRatio;
  };

  /** Line height in px ("normal" ≈ 1.2 × font size). */
  const lineHeightOf = (el) => {
    const style = getComputedStyle(el);
    const declared = Number.parseFloat(style.lineHeight);
    return Number.isFinite(declared) ? declared : Number.parseFloat(style.fontSize) * 1.2 || 16;
  };

  /**
   * Visual lines covered by client rects: tops grouped by DISTANCE (half a line
   * height, at least 4 px), never by rounding — an icon 1 px off is not a line.
   */
  const countLines = (rects, lineHeight) => {
    const tops = [...rects]
      .filter((r) => r.width > 0 && r.height > 0)
      .map((r) => r.top)
      .sort((a, b) => a - b);
    if (tops.length === 0) return 0;
    const tolerance = Math.max(lineHeight * 0.5, 4);
    let lines = 1;
    for (let i = 1; i < tops.length; i++) if (tops[i] - tops[i - 1] > tolerance) lines++;
    return lines;
  };

  /** Lines of a text node slice [start, end). */
  const linesOfText = (node, start, end, lineHeight) => {
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, end);
    return countLines(range.getClientRects(), lineHeight);
  };

  /** Lines of every non-blank text node under el (only TEXT answers "did the label wrap?"). */
  const linesOfElement = (el) => {
    const lineHeight = lineHeightOf(el);
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const rects = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      rects.push(...range.getClientRects());
    }
    return countLines(rects, lineHeight);
  };

  /** fixed/sticky: a layer that does not scroll with the content. */
  const isPinned = (style) => style.position === "fixed" || style.position === "sticky";

  /** The outermost-first pinned ancestor-or-self of el, or null. */
  const pinnedLayerOf = (el) => {
    let layer = null;
    for (let node = el; node && node !== document.documentElement; node = node.parentElement)
      if (isPinned(getComputedStyle(node))) layer = node;
    return layer;
  };

  /** The nearest ancestor-or-self painted as its own layer: pinned, or positioned with a z-index. */
  const paintedLayerOf = (el) => {
    for (let node = el; node && node !== document.documentElement; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (isPinned(style)) return node;
      if (style.position !== "static" && style.zIndex !== "auto") return node;
    }
    return null;
  };

  /** True when el or an ancestor is taken out of flow (absolute/fixed). */
  const isOutOfFlow = (el) => {
    for (let node = el; node && node !== document.body; node = node.parentElement) {
      const position = getComputedStyle(node).position;
      if (position === "fixed" || position === "absolute") return true;
    }
    return false;
  };

  Object.defineProperty(window, "__qaSweepLayout", {
    value: Object.freeze({
      textOf,
      inRunningText,
      lineHeightOf,
      countLines,
      linesOfText,
      linesOfElement,
      isPinned,
      pinnedLayerOf,
      paintedLayerOf,
      isOutOfFlow,
    }),
    configurable: false,
    enumerable: false,
    writable: false,
  });
}
