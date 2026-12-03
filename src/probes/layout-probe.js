/**
 * Runs INSIDE the page (serialized by Playwright): it must stay self-contained.
 * Everything measured here depends on finished layout — none of it can be
 * answered by reading the source code.
 *
 * @param {{ ignoreSelectors: string[], proseSelectors: string[], minTapTarget: number, minInputFontPx: number }} options
 */
export function measureLayout(options) {
  const { ignoreSelectors, proseSelectors, minTapTarget, minInputFontPx } = options;
  const root = document.documentElement;
  const vw = root.clientWidth;
  const vh = root.clientHeight;
  const ignored = ignoreSelectors.join(", ");
  const prose = proseSelectors.join(", ");

  const label = (el) => {
    const cls = (el.className?.toString?.() || "").trim().split(/\s+/).filter(Boolean).slice(0, 3).join(".");
    const text = (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 32);
    const id = el.id ? `#${el.id}` : "";
    return `${el.tagName.toLowerCase()}${id}${cls ? `.${cls}` : ""}${text ? ` «${text}»` : ""}`;
  };

  /** Screen-reader-only content is 1px with `clip`: it ALWAYS "overflows" and is ALWAYS "clipped". */
  const isScreenReaderOnly = (el) => Boolean(ignored && el.closest(ignored));

  /** Off-screen on purpose: honeypots, 1px helpers, closed drawers parked at -100%. */
  const isDeliberatelyOffscreen = (el, rect, style) => {
    if (rect.width <= 2 && rect.height <= 2) return true;
    if (style.pointerEvents === "none" && rect.right <= 0) return true;
    if (rect.right <= 0 && (style.position === "absolute" || style.position === "fixed")) return true;
    if (el.getAttribute("aria-hidden") === "true" && rect.right <= 0) return true;
    return false;
  };

  const isRendered = (rect, style) =>
    rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";

  /** Who clips this element horizontally, if anyone does. */
  const horizontalClipper = (el) => {
    for (let parent = el.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      if (/hidden|clip|auto|scroll/.test(getComputedStyle(parent).overflowX)) return parent;
    }
    return null;
  };

  const hasContent = (el) =>
    (el.textContent || "").trim().length > 0 ||
    el.matches("a[href], button, input, select, textarea, img, [role='button']") ||
    el.querySelector("a[href], button, input, select, textarea, img");

  /* ── overflow ─────────────────────────────────────────────────────────── */
  const overflowing = new Set();
  const candidates = [];
  for (const el of document.querySelectorAll("body *")) {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    if (!isRendered(rect, style)) continue;
    if (isDeliberatelyOffscreen(el, rect, style) || isScreenReaderOnly(el)) continue;
    const excess = Math.round(Math.max(rect.right - vw, -rect.left));
    if (excess > 1) {
      overflowing.add(el);
      candidates.push({ el, excess });
    }
  }
  // Only the outermost culprit: a child that overflows usually does so with its parent.
  const outermost = candidates.filter(({ el }) => !overflowing.has(el.parentElement));

  const pushesViewport = [];
  const clippedByParent = [];
  for (const { el, excess } of outermost) {
    const clipper = horizontalClipper(el);
    if (!clipper) {
      pushesViewport.push({ target: label(el), excess });
      continue;
    }
    if (!hasContent(el)) continue;
    const rect = el.getBoundingClientRect();
    const clipRect = clipper.getBoundingClientRect();
    const visible = Math.min(rect.right, clipRect.right) - Math.max(rect.left, clipRect.left);
    // Fully hidden (a parked slide or drawer) is staging; fully visible is fine.
    // The defect is the element shown HALF-way, eaten by the parent's edge.
    if (visible <= 2 || visible >= rect.width - 2) continue;
    // Inside a parent that SCROLLS horizontally (carousel, tab strip) the cut
    // item is the affordance that there is more, and it is reachable.
    const clipperStyle = getComputedStyle(clipper);
    if (/auto|scroll/.test(clipperStyle.overflowX) && clipper.scrollWidth > clipper.clientWidth + 1) continue;
    clippedByParent.push({ target: label(el), excess, parent: label(clipper) });
  }

  /* ── fixed bottom bar (tab bar, cookie banner, sticky save bar) ──────── */
  let bottomBar = null;
  for (const el of document.querySelectorAll("body *")) {
    const style = getComputedStyle(el);
    if (style.position !== "fixed" && style.position !== "sticky") continue;
    const rect = el.getBoundingClientRect();
    if (rect.height === 0 || rect.width < vw * 0.6) continue;
    if (rect.bottom >= vh - 2 && rect.top > vh * 0.5 && (!bottomBar || rect.top < bottomBar.top)) {
      bottomBar = { top: rect.top, target: label(el), el };
    }
  }

  /* ── controls ─────────────────────────────────────────────────────────── */
  const CONTROL =
    'a[href], button, input, select, textarea, [role="button"], [role="tab"], [role="switch"], [role="checkbox"], [tabindex]:not([tabindex="-1"])';
  const NO_KEYBOARD = new Set([
    "checkbox",
    "radio",
    "range",
    "hidden",
    "color",
    "file",
    "submit",
    "button",
    "reset",
    "image",
  ]);
  const smallTargets = [];
  const iosZoomInputs = [];
  const coveredByBar = [];
  for (const el of document.querySelectorAll(CONTROL)) {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    if (rect.width === 0 || rect.height === 0 || style.visibility === "hidden") continue;
    if (isDeliberatelyOffscreen(el, rect, style) || isScreenReaderOnly(el)) continue;
    if (typeof el.checkVisibility === "function" && !el.checkVisibility({ contentVisibilityAuto: true })) continue;
    if (el.closest("details:not([open])") && !el.closest("summary")) continue;

    if (rect.height < minTapTarget || rect.width < 24) {
      // A link inside running text is a word, not a standalone tap target.
      const inProse = style.display.startsWith("inline") && prose && el.closest(prose);
      // A 16px checkbox inside a tall clickable <label> has the label's area.
      const labelRect = el.tagName === "INPUT" ? el.closest("label")?.getBoundingClientRect() : null;
      const labelIsBigEnough = labelRect && labelRect.height >= minTapTarget;
      if (!inProse && !labelIsBigEnough)
        smallTargets.push({ target: label(el), w: Math.round(rect.width), h: Math.round(rect.height) });
    }

    if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) {
      const type = (el.getAttribute("type") || "text").toLowerCase();
      const px = Number.parseFloat(style.fontSize);
      // iOS Safari zooms into any focused field under 16px and leaves the page zoomed.
      if (!NO_KEYBOARD.has(type) && px && px < minInputFontPx)
        iosZoomInputs.push({ target: label(el), px: Math.round(px * 10) / 10 });
    }

    // Partially OR fully under the bar: both leave the control untappable.
    const overlap = bottomBar ? Math.min(rect.bottom, vh) - Math.max(rect.top, bottomBar.top) : 0;
    if (bottomBar && !bottomBar.el.contains(el) && rect.top >= 0 && overlap > 4) {
      if (style.position !== "fixed" && style.position !== "sticky")
        coveredByBar.push({ target: label(el), overlap: Math.round(overlap) });
    }
  }

  /* ── text clipped without an ellipsis ─────────────────────────────────── */
  const clippedText = [];
  for (const el of document.querySelectorAll("body *")) {
    if (el.children.length > 0 || isScreenReaderOnly(el)) continue;
    if ((el.textContent || "").trim().length < 4) continue;
    const style = getComputedStyle(el);
    if (style.overflowX !== "hidden" && style.overflow !== "hidden") continue;
    if (style.textOverflow === "ellipsis") continue;
    if (el.scrollWidth > el.clientWidth + 2)
      clippedText.push({ target: label(el), cut: el.scrollWidth - el.clientWidth });
  }

  const byExcess = (a, b) => b.excess - a.excess;
  return {
    vw,
    vh,
    atBottom: Math.ceil(window.scrollY + window.innerHeight) >= root.scrollHeight - 2,
    horizontalScroll: root.scrollWidth > vw + 1,
    documentWidth: root.scrollWidth,
    overflow: pushesViewport.sort(byExcess).slice(0, 6),
    clippedByParent: clippedByParent.sort(byExcess).slice(0, 4),
    smallTargets: smallTargets.slice(0, 10),
    iosZoomInputs: iosZoomInputs.slice(0, 8),
    coveredByBar: coveredByBar.slice(0, 6),
    bottomBar: bottomBar ? bottomBar.target : null,
    clippedText: clippedText.slice(0, 6),
  };
}
