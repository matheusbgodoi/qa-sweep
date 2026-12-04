/**
 * Line counting: defects that are not overflow at all — a label that wrapped,
 * an amount split over two lines, a text column squeezed to one letter per
 * line. Lines are counted from TEXT-node client rects grouped by distance
 * (window.__qaSweepLayout.countLines), so an inline icon or a min-height does
 * not fake a second line.
 */

/**
 * A value a reader must see whole: a date, an amount with a currency, a signed
 * percentage, or a number with decimal/thousands separators. Used unanchored to
 * find tokens in text and anchored to recognise a cell that is only a value.
 */
export const VALUE_PATTERN = [
  String.raw`\d{1,2}/\d{1,2}/\d{2,4}`,
  String.raw`\d{4}-\d{2}-\d{2}`,
  String.raw`(?:R\$|US\$|\$|€|£|¥)\s?[-−]?\d(?:[\d.,]*\d)?`,
  String.raw`[-+−]?\d+(?:[.,]\d+)?\s?%`,
  String.raw`[-−]?\d{1,3}(?:[.,]\d{3})+(?:[.,]\d+)?`,
  String.raw`[-−]?\d+[.,]\d+`,
].join("|");

/** Short labels — at most this many characters and words — are written to fit one line. */
export const LABEL_MAX = Object.freeze({ chars: 24, words: 3 });

/**
 * Runs INSIDE the page.
 *
 * @param {{ ignoreSelectors: string[], valuePattern: string, labelMax: { chars: number, words: number } }} options
 */
export function measureTextLines({ ignoreSelectors, valuePattern, labelMax }) {
  const dom = window.__qaSweepDom;
  const layout = window.__qaSweepLayout;
  if (!dom || !layout) throw new Error("qa-sweep in-page helpers missing");

  const hiddenCache = new Map();
  /** Not on screen for a reader: unrendered, invisible, screen-reader-only, or inside a shadow root. */
  const isHidden = (el) => {
    if (!hiddenCache.has(el)) {
      const rect = el.getBoundingClientRect();
      hiddenCache.set(
        el,
        rect.width === 0 ||
          rect.height === 0 ||
          !dom.inLightDom(el) ||
          dom.isInvisible(el) ||
          dom.isScreenReaderOnly(el, ignoreSelectors),
      );
    }
    return hiddenCache.get(el);
  };

  /* ── text nodes grouped by the element that renders them ──────────────── */
  const ownText = new Map();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.textContent.trim() && !/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(node.parentElement?.tagName ?? "SCRIPT")
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_REJECT,
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement;
    if (isHidden(el)) continue;
    if (!ownText.has(el)) ownText.set(el, []);
    ownText.get(el).push(node);
  }

  /* ── values split over two lines ──────────────────────────────────────── */
  const token = new RegExp(valuePattern, "gu");
  const digits = /\d[\d.,]*\d|\d/u;
  const splitNumbers = [];
  for (const [el, nodes] of ownText) {
    const lineHeight = layout.lineHeightOf(el);
    for (const node of nodes) {
      for (const match of node.textContent.matchAll(token)) {
        const start = match.index;
        if (layout.linesOfText(node, start, start + match[0].length, lineHeight) < 2) continue;
        // The digits themselves broken is always wrong; a currency sign parted from
        // its amount at a space is only wrong outside running text.
        const number = match[0].match(digits);
        const numberStart = start + number.index;
        const numberBroken = layout.linesOfText(node, numberStart, numberStart + number[0].length, lineHeight) > 1;
        if (!numberBroken && layout.inRunningText(el, { length: match[0].length })) continue;
        splitNumbers.push({ target: dom.label(el), text: match[0].replace(/\s+/g, " ") });
      }
    }
  }

  /* ── squeezed: a column narrower than a word, one letter per line ─────── */
  const squeezed = [];
  for (const [el, nodes] of ownText) {
    const text = nodes
      .map((n) => n.textContent)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (text.length < 4) continue;
    const lineHeight = layout.lineHeightOf(el);
    const rects = nodes.flatMap((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return [...range.getClientRects()];
    });
    const lines = layout.countLines(rects, lineHeight);
    if (lines < 2) continue;
    if (lines > text.length / 2) {
      squeezed.push({ target: dom.label(el), reason: `${text.length} characters on ${lines} lines` });
      continue;
    }
    if (getComputedStyle(el).hyphens === "auto") continue;
    const broken = brokenWord(nodes, lineHeight);
    if (broken) squeezed.push({ target: dom.label(el), reason: `the word «${broken}» is broken across lines` });
  }

  /** A plain word (letters only, 4..24) rendered on more than one line. */
  function brokenWord(nodes, lineHeight) {
    const words = nodes.flatMap((node) =>
      [...node.textContent.matchAll(/\S+/gu)]
        .filter((m) => /^\p{L}{4,24}[.,;:!?]?$/u.test(m[0]))
        .map((m) => ({ node, start: m.index, word: m[0] })),
    );
    const longest = words.sort((a, b) => b.word.length - a.word.length).slice(0, 3);
    const hit = longest.find(
      ({ node, start, word }) => layout.linesOfText(node, start, start + word.length, lineHeight) > 1,
    );
    return hit?.word ?? null;
  }

  const TOGGLES = 'input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="radio"], [role="switch"]';
  for (const el of document.querySelectorAll(TOGGLES)) {
    if (isHidden(el)) continue;
    const rect = el.getBoundingClientRect();
    const size = `${Math.round(rect.width)}x${Math.round(rect.height)}`;
    if (el.getAttribute("role") === "switch") {
      if (rect.width < rect.height)
        squeezed.push({ target: dom.label(el), reason: `switch narrower than tall ${size}` });
    } else if (Math.min(rect.width, rect.height) < 12) {
      squeezed.push({ target: dom.label(el), reason: `rendered at ${size}` });
    }
  }

  /* ── short labels that wrapped ────────────────────────────────────────── */
  const LABELS = 'button, [role="button"], a[href], label, summary, [role="tab"], [role="menuitem"], th';
  /**
   * Lines forced by the markup, not a label that did not fit: two block boxes,
   * a block box next to the label's own text ("WhatsApp" + a block number),
   * or a <br>.
   */
  const isMultiBlock = (el) => {
    if (el.querySelector("br")) return true;
    const ownText = [...el.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
    let blocks = ownText ? 1 : 0;
    for (const child of el.querySelectorAll("*")) {
      if (!layout.textOf(child) || child.getBoundingClientRect().height === 0) continue;
      if (/^(block|flex|grid|list-item|table)$/.test(getComputedStyle(child).display) && ++blocks > 1) return true;
    }
    return false;
  };
  const labelWraps = [];
  for (const el of document.querySelectorAll(LABELS)) {
    const text = layout.textOf(el);
    if (!text || text.length > labelMax.chars || text.split(" ").length > labelMax.words) continue;
    if (isHidden(el)) continue;
    // A link inside prose wraps because the paragraph wraps.
    if (getComputedStyle(el).display === "inline" && layout.inRunningText(el)) continue;
    // Segmented controls choose wrapping over truncating, on purpose.
    if (el.closest('[role="radiogroup"]')) continue;
    // A row that declares flex-wrap offers the line break as the way out.
    if (el.parentElement && getComputedStyle(el.parentElement).flexWrap === "wrap") continue;
    // An ancestor label with the same text answers for it.
    const outer = el.parentElement?.closest(LABELS);
    if (outer && layout.textOf(outer) === text) continue;
    const rect = el.getBoundingClientRect();
    if (text.length <= 2 && Math.abs(rect.width - rect.height) < 4) continue;
    if (isMultiBlock(el)) continue;
    const lines = layout.linesOfElement(el);
    if (lines > 1) labelWraps.push({ target: dom.label(el), text, lines });
  }

  return { splitNumbers, squeezed, labelWraps };
}
