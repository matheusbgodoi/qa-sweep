/**
 * iOS-style on-screen keyboard. iOS Safari does NOT shrink the layout viewport
 * when the keyboard opens: `100dvh`, `position: fixed; inset: 0` and
 * `innerHeight` keep their size, and only `window.visualViewport` shrinks (and
 * pans to keep the focused field visible). A sheet pinned to the bottom of the
 * layout viewport therefore ends up behind the keyboard — unless the app
 * listens to visualViewport.
 *
 * The init script lets the probe reproduce that: `open(fraction)` overrides
 * visualViewport.height/offsetTop and fires `resize` + `scroll` on it, so an
 * app that adapts to the keyboard adapts here too; the CSS viewport is
 * untouched.
 */

/** Fraction of the layout viewport left visible above an iOS keyboard (852 → ~470 on an iPhone 15 Pro). */
export const VISIBLE_FRACTION = 0.55;

/** Runs inside the page (init script). Defines window.__qaSweepKeyboard. */
export function installVisualViewportControl() {
  if (window.__qaSweepKeyboard || !window.visualViewport) return;
  const viewport = window.visualViewport;
  const proto = Object.getPrototypeOf(viewport);
  const native = (name) => Object.getOwnPropertyDescriptor(proto, name).get.call(viewport);
  let override = null;
  for (const name of ["height", "offsetTop", "pageTop"]) {
    Object.defineProperty(viewport, name, {
      configurable: true,
      get: () => {
        if (!override) return native(name);
        if (name === "height") return override.height;
        if (name === "offsetTop") return override.offsetTop;
        return window.scrollY + override.offsetTop;
      },
    });
  }
  const notify = () => {
    viewport.dispatchEvent(new Event("resize"));
    viewport.dispatchEvent(new Event("scroll"));
  };

  Object.defineProperty(window, "__qaSweepKeyboard", {
    value: Object.freeze({
      /**
       * Opens the keyboard: the visual viewport keeps `fraction` of the layout
       * height, then pans like iOS to keep the focused field visible.
       */
      open(fraction) {
        override = { height: Math.round(document.documentElement.clientHeight * fraction), offsetTop: 0 };
        return this.pan();
      },
      /** Pans down only when the focused field is outside the visible part (call again after the app adapted). */
      pan() {
        if (!override) return null;
        const focused = window.__qaSweepDom?.deepActiveElement?.() ?? document.activeElement;
        const rect = focused && focused !== document.body ? focused.getBoundingClientRect() : null;
        const { height, offsetTop } = override;
        if (rect && (rect.top < offsetTop || rect.bottom > offsetTop + height)) {
          const maxOffset = document.documentElement.clientHeight - height;
          override = { height, offsetTop: Math.max(0, Math.min(maxOffset, Math.round(rect.bottom + 8 - height))) };
        }
        notify();
        return override;
      },
      close() {
        override = null;
        notify();
      },
    }),
    configurable: false,
    enumerable: false,
    writable: false,
  });
}
