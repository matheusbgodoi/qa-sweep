/**
 * Runs INSIDE the page. Measures the layer the steps opened (an element handle
 * found by layer-snapshot.js) or, when nothing opened, the page's <main>.
 * Needs the DOM and layer helpers (createQaContext + installLayerHelpers).
 *
 * @param {{ layer: Element | null, ignoreSelectors: string[], minTapTarget: number, minTapTargetAA: number }} options
 */
export function measureLayer(options) {
  const { layer, ignoreSelectors, minTapTarget, minTapTargetAA } = options;
  const dom = window.__qaSweepDom;
  const layers = window.__qaSweepLayers;
  if (!dom || !layers) throw new Error("dom helpers missing");
  const ignored = ignoreSelectors.join(", ");
  const vw = document.documentElement.clientWidth;
  const vh = document.documentElement.clientHeight;
  const label = (el) => dom.label(el, { classes: 2, text: 30 });

  const target = layer ?? document.querySelector("main") ?? document.body;
  const box = layers.unionBox(target) ?? { left: 0, top: 0, right: 0, bottom: 0 };
  const height = box.bottom - box.top;

  // The SHELL scrolls: the layer itself or a scroller covering at least half of
  // it. A small inner scroller (a textarea, a code block) does not count.
  const shellScrolls = [target, ...target.querySelectorAll("*")].some(
    (el) => layers.isScroller(el) && el.clientHeight >= 0.5 * Math.min(height, vh),
  );

  const controls = [...target.querySelectorAll('a[href], button, input, select, textarea, [role="button"]')]
    .map((el) => ({ el, rect: el.getBoundingClientRect(), style: getComputedStyle(el) }))
    .filter((c) => c.rect.width > 0 && c.rect.height > 0 && !dom.isInvisible(c.el))
    .filter((c) => !dom.isScreenReaderOnly(c.el, ignoreSelectors))
    .filter((c) => !(ignored && c.el.closest(ignored)));

  // A link inside running text is a word, not a standalone tap target: its
  // nearest block ancestor holds much more text than the link itself.
  const inRunningText = (c) => {
    if (c.el.tagName !== "A" || c.style.display !== "inline") return false;
    let block = c.el.parentElement;
    while (block && getComputedStyle(block).display.startsWith("inline")) block = block.parentElement;
    const own = (c.el.textContent || "").trim().length;
    return Boolean(block) && own > 0 && (block.textContent || "").trim().length >= 2.5 * own;
  };
  // A 16px checkbox inside a tall clickable <label> has the label's area.
  const tapSize = (c) => {
    const labelRect = c.el.tagName === "INPUT" ? c.el.closest("label")?.getBoundingClientRect() : null;
    return {
      w: Math.max(c.rect.width, labelRect?.width ?? 0),
      h: Math.max(c.rect.height, labelRect?.height ?? 0),
    };
  };
  const smallTargets = [];
  const advisoryTargets = [];
  for (const c of controls) {
    if (inRunningText(c)) continue;
    const size = tapSize(c);
    const entry = { target: label(c.el), w: Math.round(c.rect.width), h: Math.round(c.rect.height) };
    if (size.w < minTapTargetAA || size.h < minTapTargetAA) smallTargets.push(entry);
    else if (size.w < minTapTarget || size.h < minTapTarget) advisoryTargets.push(entry);
  }

  const offscreen = controls
    .filter((c) => c.rect.top > vh - 4 || c.rect.bottom < 4)
    .map((c) => ({
      target: label(c.el),
      top: Math.round(c.rect.top),
      reachable: layers.reachableInside(c.el, target, 0, vh),
    }))
    .slice(0, 6);

  return {
    isDialog: Boolean(layer),
    target: label(target),
    box: {
      x: Math.round(box.left),
      y: Math.round(box.top),
      w: Math.round(box.right - box.left),
      h: Math.round(height),
    },
    vw,
    vh,
    tallerThanViewport: height > vh + 2,
    scrollsItself: shellScrolls,
    overflowsX: target.scrollWidth > target.clientWidth + 2 || box.right > vw + 1 || box.left < -1,
    pageHorizontalScroll: document.documentElement.scrollWidth > vw + 1,
    smallTargets: smallTargets.slice(0, 8),
    advisoryTargets: advisoryTargets.slice(0, 8),
    offscreen,
    controlCount: controls.length,
    hasTextField: Boolean(layer && layers.firstTextField(layer)),
  };
}

/**
 * Runs INSIDE the page. With the keyboard open, can the user still reach the
 * layer's primary action? Reachable = it sits inside the visible part
 * [offsetTop, offsetTop + height] of the visual viewport, or a scroller inside
 * the layer can bring it there.
 *
 * @param {{ layer: Element, action: Element | null, visibleTop: number, visibleBottom: number }} options
 * @returns {{ action: string, bottom: number, visibleBottom: number, reachable: boolean } | null}
 */
export function measureActionReach({ layer, action, visibleTop, visibleBottom }) {
  const dom = window.__qaSweepDom;
  const layers = window.__qaSweepLayers;
  if (!dom || !layers) throw new Error("dom helpers missing");
  const enabledButtons = [...layer.querySelectorAll('button, [role="button"], input[type="submit"]')].filter(
    (el) => !el.disabled && el.getAttribute("aria-disabled") !== "true" && !dom.isInvisible(el),
  );
  const target = action ?? enabledButtons[enabledButtons.length - 1] ?? null;
  if (!target) return null;
  const rect = target.getBoundingClientRect();
  return {
    action: dom.label(target, { classes: 2, text: 30 }),
    bottom: Math.round(rect.bottom),
    visibleBottom: Math.round(visibleBottom),
    reachable: layers.reachableInside(target, layer, visibleTop, visibleBottom - 4),
  };
}
