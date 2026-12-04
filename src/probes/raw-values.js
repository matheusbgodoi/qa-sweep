/**
 * Raw and broken values users can see (G97): `undefined`, `NaN`,
 * `[object Object]`, template leftovers, float artefacts, double-escaped
 * entities, raw markdown, replacement characters, mojibake and untranslated
 * i18n keys.
 *
 * collectTextLeaves runs in the page; the pattern table and the findings are
 * pure. Precision over recall: whole words, anchored keys, and code-like
 * elements are never scanned.
 */
import { finding } from "../lib/rules.js";

const MAX_FINDINGS = 5;
const EXCERPT = 60;

/** Last key segments that make a dotted leaf a hostname or a file name, not an i18n key. */
const NOT_KEY_ENDINGS = new Set([
  "com",
  "org",
  "net",
  "edu",
  "gov",
  "io",
  "dev",
  "app",
  "info",
  "biz",
  "xyz",
  "site",
  "online",
  "store",
  "tech",
  "cloud",
  "js",
  "mjs",
  "cjs",
  "ts",
  "css",
  "html",
  "json",
  "xml",
  "pdf",
  "png",
  "jpg",
  "jpeg",
  "gif",
  "svg",
  "webp",
  "txt",
  "csv",
  "zip",
  "md",
  "doc",
  "docx",
  "xls",
  "xlsx",
]);

const I18N_KEY = /^[a-z]+(\.[a-z0-9_]+){2,}$/;

/**
 * Pattern name → test. Exported for the docs and the unit table.
 * @type {ReadonlyArray<readonly [string, (text: string) => boolean]>}
 */
export const RAW_VALUE_PATTERNS = Object.freeze([
  ["undefined", (text) => /(?<![\w$.-])undefined(?![\w-])/.test(text)],
  ["NaN", (text) => /(?<![\w$.-])NaN(?![\w-])/.test(text)],
  ["object-object", (text) => text.includes("[object Object]")],
  ["invalid-date", (text) => text.includes("Invalid Date")],
  ["template", (text) => /\{\{\s*[\w.$[\]-]+\s*\}\}|\$\{\s*[\w.$[\]-]+\s*\}/.test(text)],
  ["printf", (text) => /(?<![\w%])%[sd](?!\w)/.test(text)],
  // IEEE-754 noise (0.30000000000000004, 1.0999999999999999): a run of 0s or 9s after a significant digit.
  // Tiny crypto amounts (0.000…001) have no significant digit before the run.
  ["float-artifact", (text) => /(?<![\d.])\d+\.(?=\d{12,}(?!\d))\d*?[1-9](?:0{6,}|9{6,})\d+/.test(text)],
  ["escaped-entity", (text) => /&(?:amp|lt|gt|quot|apos|nbsp|#\d{2,5}|#x[\da-f]{2,4});/i.test(text)],
  ["markdown", (text) => /\*\*[^*\s](?:[^*]*[^*\s])?\*\*/.test(text)],
  ["replacement-char", (text) => text.includes("�")],
  ["lone-surrogate", (text) => /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(text)],
  // UTF-8 read as Latin-1/cp1252: "Ã©", "Ã£", "ÃŠ", "Â©", "â€™".
  ["mojibake", (text) => /Ã[\u0080-¿ŒœŠšŸŽžƒˆ˜–-•…‰‹›€™]|Â[ -¿]|â€/.test(text)],
  [
    "i18n-key",
    (text) => {
      const leaf = text.trim();
      return I18N_KEY.test(leaf) && !leaf.startsWith("www.") && !isHostOrFileEnding(leaf.split(".").at(-1));
    },
  ],
]);

function isHostOrFileEnding(segment) {
  return segment.length === 2 || NOT_KEY_ENDINGS.has(segment);
}

/**
 * Names of the raw-value patterns `text` matches.
 *
 * @param {string} text
 * @returns {string[]}
 */
export function rawValueKinds(text) {
  return RAW_VALUE_PATTERNS.filter(([, test]) => test(text)).map(([name]) => name);
}

/**
 * One content/raw-value warning per pattern and element, at most five per row.
 *
 * @param {Array<{ text: string, label: string }>} leaves
 * @param {{ max?: number }} [options]
 * @returns {import("../lib/rules.js").Finding[]}
 */
export function rawValueFindings(leaves, { max = MAX_FINDINGS } = {}) {
  const found = new Map();
  for (const { text, label } of leaves)
    for (const kind of rawValueKinds(text)) {
      const target = `${kind} ${label}`;
      if (!found.has(target)) found.set(target, { kind, label, text });
    }
  return [...found]
    .slice(0, max)
    .map(([target, { kind, label, text }]) =>
      finding("content/raw-value", `raw value "${excerpt(text)}" (${kind}) in ${label}`, { target }),
    );
}

function excerpt(text) {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > EXCERPT ? `${clean.slice(0, EXCERPT - 1)}…` : clean;
}

/**
 * Runs INSIDE the page (needs window.__qaSweepDom). Every visible text node
 * outside code-like, editable and SVG content, with the label of its element.
 *
 * @returns {Array<{ text: string, label: string }>}
 */
export function collectTextLeaves() {
  const dom = window.__qaSweepDom;
  if (!dom) throw new Error("dom helpers missing");
  const SKIP =
    "code, pre, kbd, samp, var, textarea, script, style, noscript, template, svg, [contenteditable]:not([contenteditable='false'])";
  const visible = new Map();
  const isVisible = (el) => {
    if (!visible.has(el)) visible.set(el, !el.closest(SKIP) && !dom.isInvisible(el));
    return visible.get(el);
  };
  const leaves = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const el = node.parentElement;
    if (!el || !node.data.trim() || !isVisible(el)) continue;
    leaves.push({ text: node.data, label: dom.label(el, { text: 0 }) });
  }
  return leaves;
}
