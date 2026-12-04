/**
 * Runs INSIDE the page (serialized by Playwright): it must stay self-contained
 * and relies on window.__qaSweepDom (createQaContext) and
 * window.__qaSweepLayout (installLayoutHelpers). Everything measured here
 * depends on finished layout — none of it can be answered by reading the source.
 */

/** Everything a person can tap or tab to. Shared by the layout probes through their options. */
export const CONTROL_SELECTOR =
  'a[href], button, input, select, textarea, [role="button"], [role="tab"], [role="switch"], [role="checkbox"], [tabindex]:not([tabindex="-1"])';

/**
 * @param {{ ignoreSelectors: string[], proseSelectors: string[], minTapTarget: number, minTapTargetAA: number,
 *   minInputFontPx: number, controlSelector: string, valuePattern: string }} options
 */
export function measureLayout(options) {
  const dom = window.__qaSweepDom;
  const layout = window.__qaSweepLayout;
  if (!dom || !layout) throw new Error("qa-sweep in-page helpers missing");
  const { ignoreSelectors, proseSelectors, minTapTarget, minTapTargetAA, minInputFontPx, controlSelector } = options;
  const root = document.documentElement;
  const vw = root.clientWidth;
  const vh = root.clientHeight;
  const prose = proseSelectors.join(", ");
  const label = (el) => dom.label(el);
  const isScreenReaderOnly = (el) => dom.isScreenReaderOnly(el, ignoreSelectors);
  const atTop = window.scrollY <= 1;
  const atBottom = Math.ceil(window.scrollY + window.innerHeight) >= root.scrollHeight - 2;

  const isOutsideX = (rect) => rect.left >= vw || rect.right <= 0;

  /** Off-screen on purpose: honeypots, 1px helpers, closed drawers parked on either side. */
  const isDeliberatelyOffscreen = (el, rect, style) => {
    if (rect.width <= 2 && rect.height <= 2) return true;
    if (!isOutsideX(rect)) return false;
    return style.pointerEvents === "none" || dom.isInertOrHidden(el) || layout.isOutOfFlow(el);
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

  /**
   * A media-only container enlarged with a transform (parallax or zoom on a
   * cover image): its cut edges are the effect, not content being lost.
   */
  const isScaledDecoration = (el) => {
    if ((el.textContent || "").trim().length > 0) return false;
    if (el.querySelector("a[href], button, input, select, textarea")) return false;
    const transform = getComputedStyle(el).transform;
    if (!transform || transform === "none") return false;
    const { a, b } = new DOMMatrixReadOnly(transform);
    return Math.hypot(a, b) > 1.001;
  };

  /** A marquee or a staged element: animated now, or a track far wider than its window. */
  const isMovingTrack = (el, clipper) => {
    if (el.getBoundingClientRect().width >= clipper.getBoundingClientRect().width * 2) return true;
    for (let node = el; node && node !== clipper; node = node.parentElement) {
      if (node.getAnimations({ subtree: false }).some((a) => a.playState === "running")) return true;
    }
    return false;
  };

  /** The viewport clips sideways when the propagated overflow-x (html, else body) is hidden/clip. */
  const viewportOverflowX = () => {
    const own = getComputedStyle(root).overflowX;
    return own === "visible" ? getComputedStyle(document.body).overflowX : own;
  };

  /* ── overflow ─────────────────────────────────────────────────────────── */
  const overflowing = new Set();
  const candidates = [];
  for (const el of document.querySelectorAll("body *")) {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    if (!isRendered(rect, style)) continue;
    const excess = Math.round(Math.max(rect.right - vw, -rect.left));
    if (excess <= 1) continue;
    if (isDeliberatelyOffscreen(el, rect, style) || isScreenReaderOnly(el) || dom.isInvisible(el)) continue;
    overflowing.add(el);
    candidates.push({ el, excess });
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
    if (!hasContent(el) || isScaledDecoration(el)) continue;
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
    if (isMovingTrack(el, clipper)) continue;
    clippedByParent.push({ target: label(el), excess, parent: label(clipper) });
  }

  /* ── fixed bottom bar (tab bar, cookie banner, sticky save bar) ──────── */
  let bottomBar = null;
  for (const el of document.querySelectorAll("body *")) {
    const style = getComputedStyle(el);
    if (!layout.isPinned(style)) continue;
    const rect = el.getBoundingClientRect();
    if (rect.height === 0 || rect.width < vw * 0.6) continue;
    if (rect.bottom >= vh - 2 && rect.top > vh * 0.5 && (!bottomBar || rect.top < bottomBar.top)) {
      bottomBar = { top: rect.top, target: label(el), el };
    }
  }

  /* ── controls ─────────────────────────────────────────────────────────── */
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
  /** The area that answers a tap: a small input inside a bigger <label> has the label's. */
  /** What a tap on the control hits: the wrapping <label> of an input when it is larger, else the control. */
  const tapAreaOf = (el, rect) => {
    const wrapper = el.tagName === "INPUT" ? el.closest("label") : null;
    const labelRect = wrapper?.getBoundingClientRect();
    if (!labelRect || labelRect.width * labelRect.height <= rect.width * rect.height) return { area: el, rect };
    return { area: wrapper, rect: labelRect };
  };
  const targets = [];
  const iosZoomInputs = [];
  const coveredByBar = [];
  for (const el of document.querySelectorAll(controlSelector)) {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    if (rect.width === 0 || rect.height === 0 || style.visibility === "hidden") continue;
    if (isOutsideX(rect) || isDeliberatelyOffscreen(el, rect, style)) continue;
    if (typeof el.checkVisibility === "function" && !el.checkVisibility({ contentVisibilityAuto: true })) continue;
    if (el.closest("details:not([open])") && !el.closest("summary")) continue;
    if (isScreenReaderOnly(el) || dom.isInvisible(el)) continue;

    // A link inside running text is a word, not a standalone tap target (WCAG 2.5.8 inline exception).
    const inline = style.display === "inline" && layout.inRunningText(el, { prose });
    targets.push({ el, ...tapAreaOf(el, rect), inline });

    if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) {
      const type = (el.getAttribute("type") || "text").toLowerCase();
      const px = Number.parseFloat(style.fontSize);
      // iOS Safari zooms into any focused field under 16px and leaves the page zoomed.
      if (!NO_KEYBOARD.has(type) && px && px < minInputFontPx)
        iosZoomInputs.push({ target: label(el), px: Math.round(px * 10) / 10 });
    }

    // "Covered by the fixed bar" only means unreachable when the page is
    // already scrolled to the end: every control passes under a tab bar at
    // some point while scrolling, which is how tab bars work.
    const overlap = bottomBar ? Math.min(rect.bottom, vh) - Math.max(rect.top, bottomBar.top) : 0;
    if (atBottom && bottomBar && !bottomBar.el.contains(el) && rect.top >= 0 && overlap > 4) {
      if (!layout.isPinned(style)) coveredByBar.push({ target: label(el), overlap: Math.round(overlap) });
    }
  }

  /* ── tap-target size: WCAG 2.5.8 (AA, with its spacing exception) and the advisory size ─ */
  const centreOf = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
  const distanceToRect = (p, r) =>
    Math.hypot(Math.max(r.left - p.x, 0, p.x - r.right), Math.max(r.top - p.y, 0, p.y - r.bottom));
  const isUndersized = (t) => !t.inline && Math.min(t.rect.width, t.rect.height) < minTapTargetAA;
  const related = (a, b) => a.contains(b) || b.contains(a);
  /**
   * The neighbour cannot be tapped where it meets the circle: another element
   * (an opaque fixed header it scrolled under) wins the hit test at the
   * centre of their overlap. Outside the viewport nothing is judged.
   */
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
  /** A 24 px circle centred on an undersized target touches no other target and no other undersized circle. */
  const isSpaced = (t) => {
    const centre = centreOf(t.rect);
    const radius = minTapTargetAA / 2;
    return targets.every((other) => {
      if (other === t || other.inline || related(t.el, other.el)) return true;
      if (distanceToRect(centre, other.rect) < radius) return isOccludedNear(other, centre, radius);
      if (!isUndersized(other)) return true;
      const c = centreOf(other.rect);
      return Math.hypot(centre.x - c.x, centre.y - c.y) >= minTapTargetAA;
    });
  };
  const smallTargets = [];
  const advisoryTargets = [];
  for (const t of targets) {
    if (t.inline) continue;
    const size = { target: label(t.el), w: Math.round(t.rect.width), h: Math.round(t.rect.height) };
    if (isUndersized(t) && !isSpaced(t)) smallTargets.push(size);
    else if (Math.min(t.rect.width, t.rect.height) < minTapTarget) advisoryTargets.push(size);
  }

  /* ── text clipped without an ellipsis, and values cut by one ──────────── */
  const valueOnly = new RegExp(`^(?:${options.valuePattern})$`, "u");
  const clippedText = [];
  const truncatedValues = [];
  for (const el of document.querySelectorAll("body *")) {
    if (el.children.length > 0) continue;
    const text = (el.textContent || "").trim();
    if (text.length < 4) continue;
    const style = getComputedStyle(el);
    const truncates = style.textOverflow === "ellipsis" || (style.webkitLineClamp && style.webkitLineClamp !== "none");
    const hides = style.overflowX === "hidden" || style.overflow === "hidden" || style.overflowX === "clip";
    if (!truncates && !hides) continue;
    if (el.clientWidth <= 2 || el.clientHeight <= 2 || isScreenReaderOnly(el)) continue;
    const cutX = el.scrollWidth > el.clientWidth + 1;
    const cutY = el.scrollHeight > el.clientHeight + 1;
    if (truncates) {
      // An ellipsis on prose is a product decision; on an amount or a date it hides the value.
      if ((cutX || cutY) && valueOnly.test(layout.textOf(el)) && !dom.isInvisible(el))
        truncatedValues.push({ target: label(el), text: layout.textOf(el) });
      continue;
    }
    if (el.scrollWidth > el.clientWidth + 2 && !dom.isInvisible(el))
      clippedText.push({ target: label(el), cut: el.scrollWidth - el.clientWidth });
  }

  /* ── images: stretched, or broken where the user can see them ────────── */
  const intersectsViewport = (r) => r.right > 0 && r.left < vw && r.bottom > 0 && r.top < vh;
  const fileName = (src) => {
    if (src.startsWith("data:")) return "data URI";
    const path = new URL(src, location.href).pathname;
    return decodeURIComponent(path.slice(path.lastIndexOf("/") + 1)) || path;
  };
  const isSvg = (src) => /\.svg(?:[?#]|$)/i.test(src) || src.startsWith("data:image/svg");
  const contentBox = (el, style) => ({
    w: el.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight),
    h: el.clientHeight - Number.parseFloat(style.paddingTop) - Number.parseFloat(style.paddingBottom),
  });
  const distortedImages = [];
  const brokenImages = [];
  for (const el of document.querySelectorAll("img, video")) {
    const rect = el.getBoundingClientRect();
    if (!intersectsViewport(rect) || dom.isInvisible(el) || isScreenReaderOnly(el)) continue;
    const isImage = el.tagName === "IMG";
    if (isImage && el.complete && el.naturalWidth === 0) {
      if (el.currentSrc) brokenImages.push({ target: fileName(el.currentSrc), element: label(el) });
      continue;
    }
    const natural = isImage
      ? el.complete && { w: el.naturalWidth, h: el.naturalHeight }
      : el.readyState >= 1 && { w: el.videoWidth, h: el.videoHeight };
    if (!natural?.w || !natural.h || (isImage && isSvg(el.currentSrc))) continue;
    const style = getComputedStyle(el);
    if (style.objectFit !== "fill") continue;
    const box = contentBox(el, style);
    if (box.w < 2 || box.h < 2) continue;
    const skew = box.w / box.h / (natural.w / natural.h);
    if (Math.abs(skew - 1) > 0.05)
      distortedImages.push({
        target: label(el),
        natural: `${natural.w}x${natural.h}`,
        rendered: `${Math.round(box.w)}x${Math.round(box.h)}`,
      });
  }

  const byExcess = (a, b) => b.excess - a.excess;
  return {
    vw,
    vh,
    atTop,
    atBottom,
    horizontalScroll: root.scrollWidth > vw + 1,
    documentWidth: root.scrollWidth,
    viewportClipsX: /hidden|clip/.test(viewportOverflowX()),
    overflow: pushesViewport.sort(byExcess),
    clippedByParent: clippedByParent.sort(byExcess),
    smallTargets,
    advisoryTargets,
    iosZoomInputs,
    coveredByBar,
    bottomBar: bottomBar ? bottomBar.target : null,
    clippedText,
    truncatedValues,
    distortedImages,
    brokenImages,
  };
}

/**
 * Runs INSIDE the page. Scrolls to a fraction of the scrollable height without
 * smooth scrolling, then waits until the page is still: no finite animation or
 * transition running on the document timeline and no scroll movement for
 * `quietMs` (capped at `capMs`). A header that shrinks while scrolled must be
 * measured after it has grown back, in every engine.
 *
 * @param {{ fraction: number, quietMs: number, capMs: number }} options
 * @returns {Promise<{ y: number, settled: boolean }>}
 */
export async function scrollToAndSettle({ fraction, quietMs, capMs }) {
  const root = document.documentElement;
  const max = Math.max(0, root.scrollHeight - window.innerHeight);
  window.scrollTo({ top: Math.round(fraction * max), left: 0, behavior: "instant" });
  const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
  const frame = () => Promise.race([new Promise((done) => requestAnimationFrame(() => done())), sleep(100)]);
  await frame();
  await frame();
  const isFiniteRunning = (animation) =>
    animation.playState === "running" &&
    animation.timeline === document.timeline &&
    Number.isFinite(animation.effect?.getComputedTiming?.().endTime);
  const start = performance.now();
  let lastBusy = start;
  let lastY = window.scrollY;
  while (performance.now() - start < capMs) {
    const busy = document.getAnimations().some(isFiniteRunning) || Math.abs(window.scrollY - lastY) > 0.5;
    lastY = window.scrollY;
    const now = performance.now();
    if (busy) lastBusy = now;
    else if (now - lastBusy >= quietMs) return { y: window.scrollY, settled: true };
    await sleep(50);
  }
  return { y: window.scrollY, settled: false };
}
