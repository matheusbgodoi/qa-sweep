/**
 * Runs INSIDE the page. Measures the layer that opened (the topmost visible
 * dialog) or, when nothing opened, the page's <main>.
 *
 * @param {{ ignoreSelectors: string[], minTapTarget: number }} options
 */
export function measureLayer(options) {
  const { ignoreSelectors, minTapTarget } = options;
  const ignored = ignoreSelectors.join(", ");
  const vw = document.documentElement.clientWidth;
  const vh = document.documentElement.clientHeight;

  const label = (el) => {
    const cls = (el.className?.toString?.() || "").trim().split(/\s+/).filter(Boolean).slice(0, 2).join(".");
    const text = (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 30);
    return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ""}${text ? ` «${text}»` : ""}`;
  };

  const dialogs = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"], dialog[open]')].filter(
    (d) => d.getBoundingClientRect().height > 0,
  );
  const target = dialogs[dialogs.length - 1] ?? document.querySelector("main") ?? document.body;
  const rect = target.getBoundingClientRect();
  const isDialog = dialogs.length > 0;

  const scrollsItself = [target, ...target.querySelectorAll("*")].some((el) => {
    const style = getComputedStyle(el);
    return /auto|scroll/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 4;
  });

  const controls = [...target.querySelectorAll('a[href], button, input, select, textarea, [role="button"]')]
    .map((el) => ({ el, rect: el.getBoundingClientRect(), style: getComputedStyle(el) }))
    .filter((c) => c.rect.width > 0 && c.rect.height > 0 && c.style.visibility !== "hidden")
    .filter((c) => !(ignored && c.el.closest(ignored)));

  const smallTargets = controls
    .filter((c) => (c.rect.height < minTapTarget || c.rect.width < 24) && !c.style.display.startsWith("inline"))
    .filter((c) => {
      const wrappingLabel = c.el.closest("label");
      return !(wrappingLabel && wrappingLabel.getBoundingClientRect().height >= minTapTarget);
    })
    .map((c) => ({ target: label(c.el), w: Math.round(c.rect.width), h: Math.round(c.rect.height) }))
    .slice(0, 8);

  const offscreen = controls
    .filter((c) => c.rect.top > vh - 4 || c.rect.bottom < 4)
    .map((c) => ({ target: label(c.el), top: Math.round(c.rect.top) }))
    .slice(0, 6);

  return {
    isDialog,
    target: label(target),
    box: { x: Math.round(rect.left), y: Math.round(rect.top), w: Math.round(rect.width), h: Math.round(rect.height) },
    vw,
    vh,
    tallerThanViewport: rect.height > vh + 2,
    scrollsItself,
    overflowsX: target.scrollWidth > target.clientWidth + 2 || rect.right > vw + 1 || rect.left < -1,
    pageHorizontalScroll: document.documentElement.scrollWidth > vw + 1,
    smallTargets,
    offscreen,
    controlCount: controls.length,
  };
}
