/**
 * Runs INSIDE the page. Rewrites visible text to expose i18n layout bugs
 * without any support from the app:
 *
 * - "accented": [Ŝéţţîñĝš ···] — accents catch encoding/font problems, the
 *   ~40% padding catches labels that only fit in English, and the brackets show
 *   strings that are cut or concatenated.
 * - "rtl": flips the document to dir="rtl" to expose physical (left/right)
 *   CSS that should be logical (start/end).
 *
 * Idempotent: already-rewritten nodes are remembered, so calling it again after
 * lazy content mounts only touches the new text.
 *
 * @param {"accented"|"rtl"} mode
 */
export function applyPseudoLocale(mode) {
  if (mode === "rtl") {
    document.documentElement.setAttribute("dir", "rtl");
    return 0;
  }
  const ACCENTS = {
    a: "á",
    b: "ƀ",
    c: "ç",
    d: "đ",
    e: "é",
    f: "ƒ",
    g: "ĝ",
    h: "ĥ",
    i: "î",
    j: "ĵ",
    k: "ķ",
    l: "ļ",
    m: "ɱ",
    n: "ñ",
    o: "ö",
    p: "þ",
    q: "ǫ",
    r: "ŕ",
    s: "š",
    t: "ţ",
    u: "û",
    v: "ṽ",
    w: "ŵ",
    x: "ẋ",
    y: "ý",
    z: "ž",
    A: "Å",
    B: "Ɓ",
    C: "Ç",
    D: "Đ",
    E: "É",
    F: "Ƒ",
    G: "Ĝ",
    H: "Ĥ",
    I: "Î",
    J: "Ĵ",
    K: "Ķ",
    L: "Ļ",
    M: "Ṁ",
    N: "Ñ",
    O: "Ö",
    P: "Þ",
    Q: "Ǫ",
    R: "Ŕ",
    S: "Š",
    T: "Ţ",
    U: "Û",
    V: "Ṽ",
    W: "Ŵ",
    X: "Ẋ",
    Y: "Ý",
    Z: "Ž",
  };
  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "CODE", "PRE", "KBD", "SAMP", "TEXTAREA", "SVG"]);
  if (!window.__qaSweepPseudo) window.__qaSweepPseudo = new WeakSet();
  const seen = window.__qaSweepPseudo;
  const transform = (text) => {
    const core = text.trim();
    if (!core || /^[\d\s.,:;%$€£+\-/()]+$/.test(core)) return text; // numbers and punctuation stay
    const accented = core.replace(/[a-zA-Z]/g, (ch) => ACCENTS[ch] ?? ch);
    const padding = "·".repeat(Math.max(1, Math.round(core.length * 0.4)));
    const lead = text.slice(0, text.indexOf(core[0]));
    const trail = text.slice(text.lastIndexOf(core.at(-1)) + 1);
    return `${lead}[${accented} ${padding}]${trail}`;
  };
  let changed = 0;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      for (let el = node.parentElement; el; el = el.parentElement)
        if (SKIP.has(el.tagName)) return NodeFilter.FILTER_REJECT;
      return seen.has(node) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const next = transform(node.textContent);
    if (next !== node.textContent) {
      node.textContent = next;
      changed++;
    }
    seen.add(node);
  }
  for (const el of document.querySelectorAll("input[placeholder], textarea[placeholder]")) {
    if (seen.has(el)) continue;
    el.setAttribute("placeholder", transform(el.getAttribute("placeholder")));
    seen.add(el);
  }
  return changed;
}
