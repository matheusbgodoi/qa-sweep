/**
 * The "worst" pseudo-locale (G95): swaps DATA-looking text for realistic
 * worst-case values, so the existing layout rules can measure what real data
 * does to the screen. Plain copy (headings, paragraphs) is left alone: only
 * leaves that look like data are rewritten, which keeps the mode quiet on
 * chrome that never holds user data. See skills/qa-sweep/references/worst-case-data.md.
 */
import { WORST_CASE } from "../lib/worst-case-data.js";

const byLengthDesc = (values) => [...values].sort((a, b) => b.length - a.length);

/**
 * Values per kind of leaf, rotated across the page so sibling rows get
 * different failures (one dataset, many failures). Emails without hyphens
 * first: Chromium breaks lines at hyphens, so a hyphenated address wraps.
 */
export const WORST_TEXT = Object.freeze({
  email: byLengthDesc(WORST_CASE.email.filter((email) => !email.includes("-"))),
  url: [...WORST_CASE.url],
  number: [...WORST_CASE.numberBig],
  name: [...WORST_CASE.nameLong, ...WORST_CASE.nameShort, ...WORST_CASE.emoji, ...WORST_CASE.rtl],
  label: [...WORST_CASE.compound],
});

/**
 * Runs INSIDE the page. Rewrites each text leaf by kind:
 * - email → long unbreakable addresses; URL or UUID → long tokens;
 * - a leaf with digits and no letters → big or negative numbers (the digit run only);
 * - a leaf in an element whose class/id/itemprop/test id says name, user,
 *   author… → long, one-letter, emoji, stacked-diacritic and RTL names;
 * - a one-word label in a button, link, tab, badge… → a German compound.
 * Code, pre, kbd, samp, form fields, editable content and SVG are skipped.
 *
 * Idempotent like applyPseudoLocale: rewritten nodes are remembered, so
 * calling it again after lazy content mounts only touches the new text.
 *
 * @param {Record<"email"|"url"|"number"|"name"|"label", string[]>} values WORST_TEXT
 * @returns {number} text nodes rewritten
 */
export function applyWorstCase(values) {
  const SKIP =
    "script, style, noscript, template, svg, code, pre, kbd, samp, var, textarea, input, select, option, [contenteditable]:not([contenteditable='false'])";
  const LABELS =
    "button, a, label, th, dt, legend, summary, [role=button], [role=tab], [role=menuitem], [class*=badge], [class*=chip], [class*=tag]";
  const NAME_HINT = /name|user|author|customer|contact|person|member|owner/i;
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const URL_OR_UUID = /^(https?:\/\/|www\.)\S+$|^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const DIGITS = /\d(?:[\d.,]*\d)?/;

  if (!window.__qaSweepWorst) window.__qaSweepWorst = { seen: new WeakSet(), next: {} };
  const state = window.__qaSweepWorst;
  const pick = (kind) => {
    const index = state.next[kind] ?? 0;
    state.next[kind] = index + 1;
    return values[kind][index % values[kind].length];
  };
  const hintsName = (el) =>
    [el, el.parentElement].some(
      (node) =>
        node &&
        NAME_HINT.test(
          [node.className, node.id, node.getAttribute("itemprop"), node.getAttribute("data-testid")].join(" "),
        ),
    );
  const worstValue = (core, el) => {
    if (EMAIL.test(core)) return pick("email");
    if (URL_OR_UUID.test(core)) return pick("url");
    if (/^[^\p{L}]*\d[^\p{L}]*$/u.test(core)) return core.replace(DIGITS, pick("number"));
    if (core.length <= 60 && hintsName(el)) return pick("name");
    if (/^\p{L}{1,14}$/u.test(core) && el.closest(LABELS)) return pick("label");
    return null;
  };

  let changed = 0;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    if (state.seen.has(node)) continue;
    state.seen.add(node);
    const el = node.parentElement;
    const core = node.data.trim();
    if (!el || !core || el.closest(SKIP)) continue;
    const next = worstValue(core, el);
    if (next === null) continue;
    node.data = node.data.replace(core, () => next);
    changed++;
  }
  return changed;
}
