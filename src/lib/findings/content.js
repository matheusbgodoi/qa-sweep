/** Pure visible-text comparison used by content-diff. */

/**
 * Compares two lists of visible text fragments as multisets: order may change,
 * wording may not.
 *
 * @param {string[]} baseline
 * @param {string[]} candidate
 */
export function diffTextFragments(baseline, candidate) {
  const count = (items) => {
    const map = new Map();
    for (const text of items) map.set(text, (map.get(text) ?? 0) + 1);
    return map;
  };
  const a = count(baseline);
  const b = count(candidate);
  const only = (left, right) => {
    const out = [];
    for (const [text, n] of left) {
      const delta = n - (right.get(text) ?? 0);
      if (delta > 0) out.push(delta > 1 ? `${text}  (×${delta})` : text);
    }
    return out;
  };
  return { removed: only(a, b), added: only(b, a) };
}
