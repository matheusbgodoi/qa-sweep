/**
 * In-page probes for WCAG checks axe-core does not automate. Each function is
 * serialized by Playwright and must stay self-contained.
 */

/** WCAG 1.4.12 bookmarklet values: line 1.5, paragraph 2em, letter 0.12em, word 0.16em. */
export const TEXT_SPACING_CSS = `
  * { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }
  p { margin-bottom: 2em !important; }
`;

/**
 * Describes the focused element: identity, box, whether it is visibly marked
 * (style differs from its unfocused state) and whether author content hides it.
 * Blurs and re-focuses the element to compare styles; tab order is unaffected
 * because the next Tab continues from the element that holds focus.
 */
export function inspectFocus() {
  const el = document.activeElement;
  if (!el || el === document.body || el === document.documentElement) return { kind: "none" };

  const label = (node) => {
    const cls = (node.className?.toString?.() || "").trim().split(/\s+/).filter(Boolean).slice(0, 2).join(".");
    const text = (node.getAttribute("aria-label") || node.textContent || "").replace(/\s+/g, " ").trim().slice(0, 30);
    return `${node.tagName.toLowerCase()}${node.id ? `#${node.id}` : ""}${cls ? `.${cls}` : ""}${text ? ` «${text}»` : ""}`;
  };
  const PROPS = [
    "outline-style",
    "outline-width",
    "outline-color",
    "outline-offset",
    "box-shadow",
    "border-top-color",
    "border-bottom-color",
    "border-left-color",
    "border-right-color",
    "border-top-width",
    "border-bottom-width",
    "background-color",
    "background-image",
    "color",
    "text-decoration-line",
    "text-decoration-color",
    "transform",
    "opacity",
    "filter",
  ];
  const signature = (node) => {
    const parts = [];
    for (const pseudo of [null, "::before", "::after"]) {
      const style = getComputedStyle(node, pseudo);
      for (const prop of PROPS) parts.push(style.getPropertyValue(prop));
    }
    // Indicators drawn by a wrapper through :focus-within count too.
    if (node.parentElement) {
      const parentStyle = getComputedStyle(node.parentElement);
      for (const prop of PROPS) parts.push(parentStyle.getPropertyValue(prop));
    }
    return parts.join("|");
  };

  const rect = el.getBoundingClientRect();
  const focusedSignature = signature(el);
  const focusVisible = el.matches(":focus-visible");
  el.blur();
  const blurredSignature = signature(el);
  el.focus({ preventScroll: true });

  // 2.4.11: entirely hidden by author content (sticky header/footer, banner).
  const vw = document.documentElement.clientWidth;
  const vh = document.documentElement.clientHeight;
  const inViewport = rect.bottom > 0 && rect.right > 0 && rect.top < vh && rect.left < vw;
  let coveredBy = null;
  if (inViewport && rect.width > 0 && rect.height > 0) {
    const inset = 2;
    const points = [
      [rect.left + rect.width / 2, rect.top + rect.height / 2],
      [rect.left + inset, rect.top + inset],
      [rect.right - inset, rect.top + inset],
      [rect.left + inset, rect.bottom - inset],
      [rect.right - inset, rect.bottom - inset],
    ].filter(([x, y]) => x >= 0 && y >= 0 && x < vw && y < vh);
    const hits = points.map(([x, y]) => document.elementFromPoint(x, y));
    const covered = hits.length > 0 && hits.every((hit) => hit && hit !== el && !el.contains(hit) && !hit.contains(el));
    if (covered) coveredBy = label(hits[0]);
  }

  return {
    kind: "element",
    id: label(el),
    key: `${label(el)}@${Math.round(rect.left)},${Math.round(rect.top)}`,
    box: { x: rect.left, y: rect.top, w: rect.width, h: rect.height },
    styleChanged: focusedSignature !== blurredSignature,
    focusVisible,
    coveredBy,
  };
}

/**
 * Animations still running after prefers-reduced-motion: reduce. Infinite or
 * longer than five seconds counts (WCAG 2.2.2 / 2.3.3); short transitions do not.
 */
export function runningMotion() {
  if (typeof document.getAnimations !== "function") return [];
  return document
    .getAnimations()
    .filter((animation) => animation.playState === "running")
    .map((animation) => {
      const timing = animation.effect?.getComputedTiming?.() ?? {};
      const target = animation.effect?.target;
      return {
        name: animation.animationName || animation.transitionProperty || animation.id || "animation",
        target: target
          ? `${target.tagName.toLowerCase()}${target.className ? `.${String(target.className).split(/\s+/)[0]}` : ""}`
          : "?",
        infinite: timing.iterations === Number.POSITIVE_INFINITY,
        durationMs: Number(timing.activeDuration) || 0,
      };
    })
    .filter((a) => a.infinite || a.durationMs > 5000)
    .slice(0, 6);
}

/**
 * Elements that hide part of their own text: overflow hidden/clip on either
 * axis with content larger than the box. Used before and after the WCAG 1.4.12
 * spacing so only clipping caused by the spacing is reported (fixed heights
 * are the classic failure). Screen-reader-only and ignored selectors are skipped.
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
    const text = [...el.childNodes]
      .filter((n) => n.nodeType === 3)
      .map((n) => n.textContent)
      .join("")
      .trim();
    if (text.length < 4 || ignored(el)) continue;
    const style = getComputedStyle(el);
    const clipsX = ["hidden", "clip"].includes(style.overflowX);
    const clipsY = ["hidden", "clip"].includes(style.overflowY);
    if (!clipsX && !clipsY) continue;
    if (el.clientWidth <= 2 || el.clientHeight <= 2) continue; // sr-only pattern
    const cutX = clipsX && style.textOverflow !== "ellipsis" && el.scrollWidth > el.clientWidth + 2;
    const cutY = clipsY && style.webkitLineClamp === "none" && el.scrollHeight > el.clientHeight + 2;
    if (cutX || cutY) out.push({ target: label(el), axis: cutX ? "horizontally" : "vertically" });
  }
  return out.slice(0, 20);
}
