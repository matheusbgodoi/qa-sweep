/**
 * Which layer did the steps open? Layers are dialogs (`[role=dialog]`,
 * `[role=alertdialog]`, `dialog[open]`, `[aria-modal=true]`) that are really
 * visible. A snapshot taken BEFORE the steps lets the probe ignore layers that
 * were already there (cookie banners) or are kept mounted while hidden
 * (MUI keepMounted, Radix forceMount): only a layer that is NEWLY visible after
 * the steps is the state under test.
 *
 * Everything here runs inside the page. `installLayerHelpers` is an init
 * script (like the DOM helpers) so every probe shares one definition of
 * "visible layer", "union box" and "can a scroller bring this into view".
 */

/** Runs inside the page (init script). Defines window.__qaSweepLayers. */
export function installLayerHelpers() {
  if (window.__qaSweepLayers) return;

  const LAYER_SELECTOR = '[role="dialog"], [role="alertdialog"], dialog[open], [aria-modal="true"]';
  const TEXT_INPUT_TYPES = new Set(["text", "search", "email", "url", "tel", "password", "number", ""]);
  const STATE_ATTRIBUTES =
    '[open], :checked, [aria-expanded="true"], [aria-pressed="true"], [aria-checked="true"], [aria-selected="true"]';
  const MAX_DESCENDANTS = 400;
  const dom = () => {
    const helpers = window.__qaSweepDom;
    if (!helpers) throw new Error("dom helpers missing");
    return helpers;
  };

  const parentOf = (node) => node.parentElement ?? node.getRootNode?.()?.host ?? null;

  /** True when `node` is `container` or inside it, across shadow roots. */
  const containsComposed = (container, node) => {
    for (let current = node; current; current = parentOf(current)) if (current === container) return true;
    return false;
  };

  const viewport = () => ({ vw: document.documentElement.clientWidth, vh: document.documentElement.clientHeight });

  const toBox = (r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });

  /**
   * The element's own box, or — when it is 0 px in either axis, like the
   * Headless UI root whose children are all position: fixed — the union of its
   * visible descendants' boxes.
   */
  const unionBox = (el) => {
    const own = el.getBoundingClientRect();
    if (own.width > 0 && own.height > 0) return toBox(own);
    let box = null;
    for (const child of [...el.querySelectorAll("*")].slice(0, MAX_DESCENDANTS)) {
      const r = child.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || dom().isInvisible(child)) continue;
      box = box
        ? {
            left: Math.min(box.left, r.left),
            top: Math.min(box.top, r.top),
            right: Math.max(box.right, r.right),
            bottom: Math.max(box.bottom, r.bottom),
          }
        : toBox(r);
    }
    return box;
  };

  /** Connected, not hidden by display/visibility/opacity, and with a non-empty (union) box. */
  const isShown = (el) => Boolean(el?.isConnected && !dom().isInvisible(el) && unionBox(el));

  const visibleLayers = () => [...document.querySelectorAll(LAYER_SELECTOR)].filter(isShown);

  const coverage = (box) => {
    const { vw, vh } = viewport();
    const w = Math.max(0, Math.min(box.right, vw) - Math.max(box.left, 0));
    const h = Math.max(0, Math.min(box.bottom, vh) - Math.max(box.top, 0));
    return (w * h) / (vw * vh);
  };

  /**
   * Out of the page flow: position fixed, or absolute inside a fixed or sticky
   * ancestor (the hamburger menu: a 100vh absolute child of a 60 px fixed nav).
   */
  const floatsOverPage = (el) => {
    const position = getComputedStyle(el).position;
    if (position === "fixed") return true;
    if (position !== "absolute") return false;
    for (let node = parentOf(el); node && node !== document.body; node = parentOf(node))
      if (["fixed", "sticky"].includes(getComputedStyle(node).position)) return true;
    return false;
  };

  /** Visible floating layers (floatsOverPage) covering more than half the viewport that have no dialog semantics. */
  const fixedOverlays = () =>
    [...document.body.querySelectorAll("*")].filter((el) => {
      if (!floatsOverPage(el) || !isShown(el)) return false;
      if (coverage(unionBox(el)) <= 0.5 || el.closest(LAYER_SELECTOR)) return false;
      return ![...el.querySelectorAll(LAYER_SELECTOR)].some(isShown);
    });

  /** The outermost elements of a list (an element inside another listed one is dropped). */
  const outermost = (elements) => elements.filter((el) => !elements.some((o) => o !== el && o.contains(el)));

  /**
   * A cheap fingerprint of what the user sees: URL, document height, rendered
   * text, toggled states and the number of visible elements in the viewport.
   * Equal before and after a click → the click changed nothing visible.
   */
  const signature = () => {
    const { vw, vh } = viewport();
    let inView = 0;
    for (const el of document.body.getElementsByTagName("*")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) continue;
      if (
        typeof el.checkVisibility === "function" &&
        !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      )
        continue;
      inView++;
    }
    return [
      location.href,
      document.documentElement.scrollHeight,
      // biome-ignore lint/performance/useDomNodeTextContent: rendered text on purpose (display: none content must not count)
      document.body.innerText.length,
      document.querySelectorAll(STATE_ATTRIBUTES).length,
      inView,
    ].join("|");
  };

  const isScroller = (el) => {
    const style = getComputedStyle(el);
    return /auto|scroll|overlay/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 4;
  };

  /**
   * Can scrolling `scroller` bring the vertical span [top, bottom] (viewport
   * coordinates) inside the visible window [visTop, visBottom]?
   */
  const scrollerReaches = (scroller, top, bottom, visTop, visBottom) => {
    const r = scroller.getBoundingClientRect();
    const windowTop = Math.max(r.top, visTop);
    const windowBottom = Math.min(r.bottom, visBottom);
    if (windowBottom - windowTop <= 0) return false;
    const maxScroll = scroller.scrollHeight - scroller.clientHeight;
    const scrollTop = scroller.scrollTop;
    // Scrolling by d moves the span by -d; d is limited to [-scrollTop, maxScroll - scrollTop].
    const needDown = bottom - windowBottom;
    const needUp = windowTop - top;
    if (needDown > 0) return needDown <= maxScroll - scrollTop + 1 && top - needDown >= windowTop - 1;
    if (needUp > 0) return needUp <= scrollTop + 1 && bottom + needUp <= windowBottom + 1;
    return true;
  };

  /**
   * True when `el` fits inside [visTop, visBottom], or a scroller between `el`
   * and `layer` (inclusive) can bring it there. Page scroll does not count: a
   * dialog must scroll by itself.
   */
  const reachableInside = (el, layer, visTop, visBottom) => {
    const r = el.getBoundingClientRect();
    if (r.top >= visTop - 1 && r.bottom <= visBottom + 1) return true;
    for (let node = parentOf(el); node; node = parentOf(node)) {
      if (isScroller(node) && scrollerReaches(node, r.top, r.bottom, visTop, visBottom)) return true;
      if (node === layer) break;
    }
    return false;
  };

  /** Fields that open an on-screen keyboard. */
  const isTextEntry = (el) => {
    if (el.isContentEditable) return true;
    if (el.tagName === "TEXTAREA") return !el.disabled && !el.readOnly;
    if (el.tagName !== "INPUT" || el.disabled || el.readOnly) return false;
    return TEXT_INPUT_TYPES.has((el.getAttribute("type") || "").toLowerCase());
  };

  const firstTextField = (layer) =>
    [...layer.querySelectorAll("input, textarea, [contenteditable]")].find(
      (el) => isTextEntry(el) && el.getBoundingClientRect().height > 0 && !dom().isInvisible(el),
    ) ?? null;

  const isModal = (el) => {
    if (el.getAttribute("aria-modal") === "true") return true;
    try {
      return el.matches(":modal");
    } catch {
      return false;
    }
  };

  /** Remembers the layers and overlays visible now; returns the visual signature. */
  const snapshot = () => {
    window.__qaSweepLayerBaseline = { layers: new WeakSet(visibleLayers()), overlays: new WeakSet(fixedOverlays()) };
    return signature();
  };

  const centreOf = (box) => {
    const { vw, vh } = viewport();
    return [
      (Math.max(box.left, 0) + Math.min(box.right, vw)) / 2,
      (Math.max(box.top, 0) + Math.min(box.bottom, vh)) / 2,
    ];
  };

  const intersection = (a, b) => {
    const box = {
      left: Math.max(a.left, b.left),
      top: Math.max(a.top, b.top),
      right: Math.min(a.right, b.right),
      bottom: Math.min(a.bottom, b.bottom),
    };
    return box.right > box.left && box.bottom > box.top ? box : null;
  };

  /**
   * Topmost of `candidates`: the one that wins the hit test at its own centre
   * and in every overlap with another candidate (a nested candidate beats its
   * container). Falls back to the last one in DOM order.
   */
  const topmost = (candidates) => {
    const ownerAt = ([x, y]) => {
      const hit = document.elementFromPoint(x, y);
      const owners = hit ? candidates.filter((el) => containsComposed(el, hit)) : [];
      return owners.find((el) => !owners.some((other) => other !== el && el.contains(other))) ?? null;
    };
    const boxes = new Map(candidates.map((el) => [el, unionBox(el)]));
    const wins = (el) =>
      ownerAt(centreOf(boxes.get(el))) === el &&
      candidates.every((other) => {
        if (other === el) return true;
        const overlap = intersection(boxes.get(el), boxes.get(other));
        return !overlap || ownerAt(centreOf(overlap)) !== other;
      });
    return candidates.find(wins) ?? candidates[candidates.length - 1];
  };

  /**
   * The layer the steps opened: newly visible dialogs (topmost wins), else a
   * newly visible fixed overlay without dialog semantics. `opened` lists every
   * newly visible dialog (outermost only) for the Escape check.
   */
  const openedLayer = () => {
    const baseline = window.__qaSweepLayerBaseline ?? { layers: new WeakSet(), overlays: new WeakSet() };
    const fresh = visibleLayers().filter((el) => !baseline.layers.has(el));
    if (fresh.length) {
      const layer = topmost(fresh);
      return { layer, kind: "dialog", modal: isModal(layer), opened: outermost(fresh) };
    }
    const overlays = outermost(fixedOverlays().filter((el) => !baseline.overlays.has(el)));
    if (overlays.length) return { layer: topmost(overlays), kind: "overlay", modal: false, opened: overlays };
    return { layer: null, kind: null, modal: false, opened: [] };
  };

  Object.defineProperty(window, "__qaSweepLayers", {
    value: Object.freeze({
      containsComposed,
      unionBox,
      isShown,
      isScroller,
      reachableInside,
      isTextEntry,
      firstTextField,
      snapshot,
      signature,
      openedLayer,
    }),
    configurable: false,
    enumerable: false,
    writable: false,
  });
}

/**
 * Snapshot of the visible layers before the steps (kept in the page) and the
 * page's visual signature (returned).
 *
 * @param {import("playwright").Page} page
 * @returns {Promise<string>}
 */
export function snapshotLayers(page) {
  return page.evaluate(() => window.__qaSweepLayers.snapshot());
}

/**
 * The layer the steps opened, as an ElementHandle (null when none), and the
 * handles of every newly opened layer.
 *
 * @param {import("playwright").Page} page
 * @returns {Promise<{ layer: import("playwright").ElementHandle | null, kind: "dialog"|"overlay"|null, modal: boolean,
 *   opened: import("playwright").ElementHandle[] }>}
 */
export async function findOpenedLayer(page) {
  const result = await page.evaluateHandle(() => window.__qaSweepLayers.openedLayer());
  const layer = (await result.getProperty("layer")).asElement();
  const { kind, modal, openedCount } = await result.evaluate((r) => ({
    kind: r.kind,
    modal: r.modal,
    openedCount: r.opened.length,
  }));
  const openedList = await result.getProperty("opened");
  const opened = [];
  for (let i = 0; i < openedCount; i++) {
    const handle = (await openedList.getProperty(String(i))).asElement();
    if (handle) opened.push(handle);
  }
  return { layer, kind, modal, opened };
}

/**
 * True when the layer is still connected and visible.
 *
 * @param {import("playwright").ElementHandle} handle
 */
export function isLayerOpen(handle) {
  return handle.evaluate((el) => window.__qaSweepLayers.isShown(el)).catch(() => false);
}

/**
 * The visual signature now (see snapshotLayers).
 *
 * @param {import("playwright").Page} page
 */
export function pageSignature(page) {
  return page.evaluate(() => window.__qaSweepLayers?.signature() ?? "");
}
