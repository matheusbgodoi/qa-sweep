/**
 * DOM helpers shared by every in-page probe. Probes are serialized into the
 * page and cannot import, so `createQaContext` installs these once per frame
 * (context.addInitScript) as a frozen `window.__qaSweepDom`. A probe that needs
 * them starts with:
 *
 *   const dom = window.__qaSweepDom;
 *   if (!dom) throw new Error("dom helpers missing");
 *
 * so a page created outside createQaContext fails loudly instead of measuring wrong.
 */

/** Runs inside the page (init script). Defines window.__qaSweepDom. */
export function installDomHelpers() {
  if (window.__qaSweepDom) return;

  // Closed shadow roots are invisible from outside (host.shadowRoot is null, as for a light-DOM
  // custom element): record them as the page creates them. Runs before any page script.
  const closedRoots = new WeakMap();
  const attachShadow = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function attachShadowRecorded(init) {
    const root = attachShadow.call(this, init);
    if (init?.mode === "closed") closedRoots.set(this, root);
    return root;
  };

  /** True when the page gave el a closed shadow root. */
  const hasClosedShadowRoot = (el) => closedRoots.has(el);

  const FOCUSABLE =
    'a[href], area[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), iframe, summary, audio[controls], video[controls], [contenteditable=""], [contenteditable="true"], [tabindex]:not([tabindex="-1"])';
  const MAX_COUNTED_STOPS = 200;

  /** Tab stops inside el's closed shadow root, nested roots included (0 when it has none). */
  const closedFocusStops = (el) => {
    let count = 0;
    const visit = (root) => {
      for (const node of root.querySelectorAll("*")) {
        if (count >= MAX_COUNTED_STOPS) return;
        if (node.matches(FOCUSABLE)) count++;
        const inner = node.shadowRoot ?? closedRoots.get(node);
        if (inner) visit(inner);
      }
    };
    const root = closedRoots.get(el);
    if (root) visit(root);
    return count;
  };

  /** Parent across shadow roots (host) — the composed tree. */
  const parentOf = (node) => node.parentElement ?? node.getRootNode?.()?.host ?? null;

  const ancestorsAndSelf = (el, limit = Number.POSITIVE_INFINITY) => {
    const out = [];
    for (let node = el; node && out.length <= limit; node = parentOf(node)) out.push(node);
    return out;
  };

  const SMALL_CLIP = /rect\(\s*[01](px)?[\s,]+[01](px)?[\s,]+[01](px)?[\s,]+[01](px)?\s*\)/;

  const isVisuallyHiddenBox = (node) => {
    const style = getComputedStyle(node);
    const rects = node.getClientRects();
    const rect = node.getBoundingClientRect();
    if (rects.length > 0 && rect.width <= 1 && rect.height <= 1) return true;
    if (/inset\(\s*50%\s*\)/.test(style.clipPath)) return true;
    return SMALL_CLIP.test(style.clip) && style.position === "absolute" && style.overflow.includes("hidden");
  };

  const matchesAny = (node, selectors) =>
    selectors.some((selector) => {
      try {
        return node.matches(selector);
      } catch {
        return false;
      }
    });

  /** sr-only by BEHAVIOUR: el or an ancestor (up to 4 levels) is ≤1×1 or clipped away, or matches ignoreSelectors. */
  const isScreenReaderOnly = (el, ignoreSelectors = []) =>
    ancestorsAndSelf(el, 4).some((node) => matchesAny(node, ignoreSelectors) || isVisuallyHiddenBox(node));

  /** Effective opacity 0, visibility hidden, display none or content-visibility hidden on el or an ancestor. */
  const isInvisible = (el) => {
    if (
      typeof el.checkVisibility === "function" &&
      !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    )
      return true;
    const own = getComputedStyle(el);
    if (own.visibility === "hidden" || own.visibility === "collapse") return true;
    return ancestorsAndSelf(el).some((node) => {
      const style = getComputedStyle(node);
      if (style.display === "none" || Number(style.opacity) === 0) return true;
      return node !== el && style.contentVisibility === "hidden";
    });
  };

  /** inert or aria-hidden="true" on el or an ancestor (across shadow roots). */
  const isInertOrHidden = (el) =>
    ancestorsAndSelf(el).some((node) => node.inert === true || node.getAttribute?.("aria-hidden") === "true");

  /** The deepest focused element: through open shadow roots and same-origin iframes. */
  const deepActiveElement = () => {
    let active = document.activeElement;
    for (;;) {
      if (active?.shadowRoot?.activeElement) {
        active = active.shadowRoot.activeElement;
        continue;
      }
      if (active && (active.tagName === "IFRAME" || active.tagName === "FRAME")) {
        let inner = null;
        try {
          inner = active.contentDocument?.activeElement ?? null;
        } catch {
          inner = null; // cross-origin frame: the frame itself is the deepest we can see
        }
        if (inner && inner !== active.contentDocument.body) {
          active = inner;
          continue;
        }
      }
      return active;
    }
  };

  /** Finding label: tag#id.cls1.cls2.cls3 «text» — the 1.0 layout-probe format. */
  const label = (el, { classes = 3, text = 32 } = {}) => {
    const cls = (el.className?.toString?.() || "").trim().split(/\s+/).filter(Boolean).slice(0, classes).join(".");
    const content = (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, text);
    const id = el.id ? `#${el.id}` : "";
    return `${el.tagName.toLowerCase()}${id}${cls ? `.${cls}` : ""}${content ? ` «${content}»` : ""}`;
  };

  /** True when el is not inside a shadow root. */
  const inLightDom = (el) => el.getRootNode() === el.ownerDocument;

  const ids = new WeakMap();
  let nextId = 1;
  /** Stable per-element id for this page's lifetime (same element → same number). */
  const identity = (el) => {
    if (!ids.has(el)) ids.set(el, nextId++);
    return ids.get(el);
  };

  Object.defineProperty(window, "__qaSweepDom", {
    value: Object.freeze({
      isScreenReaderOnly,
      isInvisible,
      isInertOrHidden,
      deepActiveElement,
      label,
      inLightDom,
      identity,
      hasClosedShadowRoot,
      closedFocusStops,
    }),
    configurable: false,
    enumerable: false,
    writable: false,
  });
}
