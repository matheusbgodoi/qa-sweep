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

  /**
   * A sticky, full-viewport stage on a taller in-flow runway (scrollytelling):
   * the page content while pinned, scrolled away with its runway. Nearest
   * ancestor-or-self, or null.
   */
  const stickyStageOf = (el) => {
    const vh = document.documentElement.clientHeight;
    for (let node = el; node && node !== document.body; node = node.parentElement) {
      if (getComputedStyle(node).position !== "sticky") continue;
      const height = node.getBoundingClientRect().height;
      const runway = node.parentElement?.getBoundingClientRect().height ?? 0;
      if (height >= vh * 0.9 && runway >= height + vh * 0.5) return node;
    }
    return null;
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

  /* ── tap targets: WCAG 2.5.8 (AA, with its spacing and inline exceptions) and the advisory size ─ */

  /** What a tap on the control hits: the wrapping <label> of an input when it is larger, else the control. */
  const tapAreaOf = (el, rect) => {
    const wrapper = el.tagName === "INPUT" ? el.closest("label") : null;
    const labelRect = wrapper?.getBoundingClientRect();
    if (!labelRect || labelRect.width * labelRect.height <= rect.width * rect.height) return { area: el, rect };
    return { area: wrapper, rect: labelRect };
  };

  /** A link inside a sentence is a word, not a standalone target (inline, or an inline-block link in prose). */
  const isInlineTarget = (el, style, prose) => {
    const inline = style.display === "inline" || (el.tagName === "A" && style.display === "inline-block");
    if (!inline) return false;
    const block = blockAncestor(el, prose);
    const own = textOf(el).length;
    return Boolean(block) && own > 0 && textOf(block).length >= own * runningTextRatio;
  };

  const centreOf = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
  const distanceToRect = (p, r) =>
    Math.hypot(Math.max(r.left - p.x, 0, p.x - r.right), Math.max(r.top - p.y, 0, p.y - r.bottom));
  const related = (a, b) => a.contains(b) || b.contains(a);

  /**
   * Splits visible controls into WCAG 2.5.8 failures (`small`: under minAA
   * and not spaced) and advisory ones (under `advisory`). Spaced = a minAA
   * circle centred on the target touches no other target and no other
   * undersized circle; a neighbour that another element covers where they
   * meet (a link scrolled under an opaque header) does not count.
   *
   * @param {Element[]} elements visible, measurable controls
   * @param {{ minAA: number, advisory: number, prose?: string }} sizes
   * @returns {{ small: Array<{ el: Element, rect: DOMRect }>, advisory: Array<{ el: Element, rect: DOMRect }> }}
   */
  const classifyTapTargets = (elements, { minAA, advisory, prose = "" }) => {
    const targets = elements.map((el) => ({
      el,
      ...tapAreaOf(el, el.getBoundingClientRect()),
      inline: isInlineTarget(el, getComputedStyle(el), prose),
    }));
    const isUndersized = (t) => !t.inline && Math.min(t.rect.width, t.rect.height) < minAA;
    const isOccludedNear = (other, centre, radius) => {
      const left = Math.max(other.rect.left, centre.x - radius);
      const right = Math.min(other.rect.right, centre.x + radius);
      const top = Math.max(other.rect.top, centre.y - radius);
      const bottom = Math.min(other.rect.bottom, centre.y + radius);
      if (right < left || bottom < top) return false;
      const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
      // The label text of a label-wrapped input is part of its tap area, not something above it.
      return Boolean(hit) && !other.area.contains(hit) && !hit.contains(other.el);
    };
    const isSpaced = (t) => {
      const centre = centreOf(t.rect);
      const radius = minAA / 2;
      return targets.every((other) => {
        if (other === t || other.inline || related(t.el, other.el)) return true;
        if (distanceToRect(centre, other.rect) < radius) return isOccludedNear(other, centre, radius);
        if (!isUndersized(other)) return true;
        const c = centreOf(other.rect);
        return Math.hypot(centre.x - c.x, centre.y - c.y) >= minAA;
      });
    };
    const small = [];
    const advisoryOnly = [];
    for (const t of targets) {
      if (t.inline) continue;
      if (isUndersized(t) && !isSpaced(t)) small.push({ el: t.el, rect: t.rect });
      else if (Math.min(t.rect.width, t.rect.height) < advisory) advisoryOnly.push({ el: t.el, rect: t.rect });
    }
    return { small, advisory: advisoryOnly };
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
      stickyStageOf,
      isOutOfFlow,
      classifyTapTargets,
    }),
    configurable: false,
    enumerable: false,
    writable: false,
  });
}
