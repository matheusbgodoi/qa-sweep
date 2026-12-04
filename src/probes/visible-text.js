/**
 * Visible text as BLOCKS (D25): what a reader sees, independent of how the
 * markup splits it into text nodes. Static "Total: 5 items" and React's
 * {label}{n}{suffix} (three text nodes, <!-- --> separators) give the same
 * block, and so does "Hello <b>world</b> again" vs plain text.
 *
 * Two halves: snapshotVisibleTree runs in the page and returns a pruned tree of
 * computed displays and text; textBlocks is pure and does the segmentation.
 */

/**
 * @typedef {{ display: string, children: Array<string | VisibleNode> }} VisibleNode
 *   A rendered element: its computed display and its children (strings are text nodes).
 */

/**
 * Runs INSIDE the page. Skips script/style/template content, everything inside
 * <svg> (CSS and <title> of icons are not copy, D45), display:none subtrees and
 * the text of visibility:hidden elements. Screen-reader-only text counts: it is
 * content. Comments (React's <!-- --> separators) are dropped.
 *
 * @returns {VisibleNode | null}
 */
export function snapshotVisibleTree() {
  const SKIP = new Set(["script", "style", "noscript", "template", "svg", "head"]);
  const walk = (el) => {
    if (SKIP.has(el.localName) || el.closest("svg")) return null;
    const style = getComputedStyle(el);
    if (style.display === "none") return null;
    const showsText = style.visibility !== "hidden";
    const children = [];
    if (el.localName === "br") children.push(" ");
    for (const child of el.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        if (showsText && child.data) children.push(child.data.replace(/\s+/g, " "));
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const node = walk(child);
        if (node) children.push(node);
      }
    }
    return children.some((child) => typeof child !== "string" || child.trim()) || el.localName === "br"
      ? { display: style.display, children }
      : null;
  };
  return document.body ? walk(document.body) : null;
}

/** inline, inline-block, inline-flex, inline-grid, inline-table, contents, ruby… join the surrounding text. */
const INLINE_LEVEL = /^(inline|contents|ruby)\b/;

/**
 * Whitespace-normalised text of every block: the inline content of a block-level
 * box, cut where a child block starts and ends.
 *
 * @param {VisibleNode | null} tree
 * @returns {string[]}
 */
export function textBlocks(tree) {
  const blocks = [];
  let line = [];
  const flush = () => {
    const text = line.join("").replace(/\s+/g, " ").trim();
    if (text) blocks.push(text);
    line = [];
  };
  const visit = (node) => {
    for (const child of node.children) {
      if (typeof child === "string") line.push(child);
      else if (INLINE_LEVEL.test(child.display)) visit(child);
      else {
        flush();
        visit(child);
        flush();
      }
    }
  };
  if (tree) visit(tree);
  flush();
  return blocks;
}
