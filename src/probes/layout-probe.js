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
 *   minInputFontPx: number, minTextFontPx: number, controlSelector: string, valuePattern: string }} options
 */
export function measureLayout(options) {
  const dom = window.__qaSweepDom;
  const layout = window.__qaSweepLayout;
  if (!dom || !layout) throw new Error("qa-sweep in-page helpers missing");
  const { ignoreSelectors, proseSelectors, minTapTarget, minTapTargetAA, minInputFontPx, controlSelector } = options;
  const minTextFontPx = options.minTextFontPx ?? 12;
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

  const SLIDE_SELECTOR =
    "[aria-roledescription='slide'], .swiper-slide, .slick-slide, .splide__slide, .glide__slide, .keen-slider__slide, .embla__slide";
  const CAROUSEL_VIEWPORT_SELECTOR =
    "[aria-roledescription='carousel'], .swiper, .slick-list, .splide__track, .glide__track, .flickity-viewport, .keen-slider, .embla__viewport";

  /**
   * A carousel showing a slice of the next slide on purpose (slidesPerView
   * 1.2): carousel library or ARIA markup, or equal slides in a track moved
   * with a transform (how carousels slide) while one slide is fully shown.
   */
  const isCarouselPeek = (el, clipper, clipRect) => {
    if (el.matches(SLIDE_SELECTOR) || clipper.matches(CAROUSEL_VIEWPORT_SELECTOR)) return true;
    const track = el.parentElement;
    if (!track || track === clipper || getComputedStyle(track).transform === "none") return false;
    const width = el.getBoundingClientRect().width;
    const slides = [...track.children].map((child) => child.getBoundingClientRect()).filter((r) => r.width > 0);
    return (
      slides.length >= 2 &&
      width >= clipRect.width * 0.25 &&
      slides.every((r) => Math.abs(r.width - width) <= 2) &&
      slides.some((r) => r.left >= clipRect.left - 1 && r.right <= clipRect.right + 1)
    );
  };

  const CUT_CONTENT_SELECTOR = "a[href], button, input, select, textarea, img, video, canvas, svg";
  const PICTURE_SELECTOR = "img, video, canvas, svg";
  const MAX_TEXT_NODES = 300;

  /**
   * True when a line of text, a control or a picture inside el reaches past
   * the clipper's side edges: what is cut, not the box. A wide decorative
   * panel whose copy sits inside the window loses nothing, and a picture at
   * least as wide as the window (a wave or photo backdrop) is cropped on
   * purpose: it could never fit.
   */
  const cutsContent = (el, clipRect) => {
    const past = (r) => r.width > 0 && r.height > 0 && (r.left < clipRect.left - 1 || r.right > clipRect.right + 1);
    const range = document.createRange();
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let seen = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim()) continue;
      if (++seen > MAX_TEXT_NODES) return true; // too much to read: judge it as cut
      range.selectNodeContents(node);
      if ([...range.getClientRects()].some(past)) return true;
    }
    const pieces = [el, ...el.querySelectorAll(CUT_CONTENT_SELECTOR)].filter((node) =>
      node.matches(CUT_CONTENT_SELECTOR),
    );
    return pieces.some((node) => {
      const rect = node.getBoundingClientRect();
      if (node.matches(PICTURE_SELECTOR) && rect.width >= clipRect.width - 1) return false;
      return past(rect);
    });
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
    if (isMovingTrack(el, clipper) || isCarouselPeek(el, clipper, clipRect) || !cutsContent(el, clipRect)) continue;
    const stage = layout.stickyStageOf(clipper);
    clippedByParent.push({
      target: label(el),
      excess,
      parent: label(clipper),
      // Inside a sticky scroll scene the clip may be the scene itself: the caller scrolls through its runway.
      ...(stage ? { staged: { id: dom.identity(el), stage: dom.identity(stage), left: Math.round(rect.left) } } : {}),
    });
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
  const tapControls = [];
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

    tapControls.push(el);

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

  /* ── tap-target size: WCAG 2.5.8 (AA, with its spacing and inline exceptions) and the advisory size ─ */
  const sizeOf = ({ el, rect }) => ({ target: label(el), w: Math.round(rect.width), h: Math.round(rect.height) });
  const tapTargets = layout.classifyTapTargets(tapControls, { minAA: minTapTargetAA, advisory: minTapTarget, prose });
  const smallTargets = tapTargets.small.map(sizeOf);
  const advisoryTargets = tapTargets.advisory.map(sizeOf);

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
  /*
   * ── tiny text: visible text anywhere on the page below minTextFontPx (not only in this viewport:
   *    a disclaimer between the scroll stops counts); decorative aria-hidden and SVG text excluded ─
   */
  const tinyText = [];
  const judged = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode() && tinyText.length < 20) {
    const el = walker.currentNode.parentElement;
    if (!el || judged.has(el) || walker.currentNode.data.trim().length < 2) continue;
    judged.add(el);
    if (el.closest("svg, script, style, noscript, [aria-hidden='true']")) continue;
    const px = Number.parseFloat(getComputedStyle(el).fontSize);
    if (!px || px >= minTextFontPx) continue;
    const rect = el.getBoundingClientRect();
    if (isOutsideX(rect) || rect.width < 1 || rect.height < 1) continue;
    if (isScreenReaderOnly(el) || dom.isInvisible(el)) continue;
    tinyText.push({ target: label(el), px: Math.round(px * 10) / 10, min: minTextFontPx });
  }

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
    tinyText,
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
