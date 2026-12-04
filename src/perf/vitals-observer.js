/**
 * The in-page observer shared by `perf` and the layout-shift page signal.
 * Installed with `addInitScript` (before any page script), so it must stay
 * self-contained: Playwright serializes the function, closures are lost.
 *
 * It records what pure Node code later turns into metrics and findings:
 * largest-contentful-paint (with the element), first-contentful-paint, long
 * tasks, layout shifts without recent input (with their sources), the first
 * scroll and the first trusted input (until endShifts() is called). Shift sources are described by a
 * selector path WITHOUT page text: findings must never echo what a page says.
 */
export function installVitalsObserver() {
  if (window.__qaSweepVitals) return;
  const MAX_SHIFTS = 100;
  const CONTROL = "a[href], button, input, select, textarea, [role=button], [role=tab], [role=link]";
  const LANDMARK = new Set(["main", "header", "footer", "nav", "aside", "form", "dialog"]);
  const state = {
    lcp: null,
    fcp: 0,
    longTasks: [],
    shifts: [],
    shiftsEndAt: null,
    firstScrollAt: null,
    firstInputAt: null,
  };

  const selectorOf = (node) => {
    const start = node?.nodeType === 1 ? node : node?.parentElement;
    if (!start) return null;
    const parts = [];
    let element = start;
    while (element && element !== document.body && element !== document.documentElement) {
      if (parts.length === 4) {
        parts.unshift("…");
        break;
      }
      const tag = element.localName;
      if (element.id && /^[A-Za-z][\w-]{0,40}$/.test(element.id)) {
        parts.unshift(`${tag}#${element.id}`);
        break;
      }
      const className = [...element.classList].find((name) => /^[A-Za-z][\w-]{0,30}$/.test(name));
      const siblings = element.parentElement
        ? [...element.parentElement.children].filter((s) => s.localName === tag)
        : [element];
      const nth = siblings.length > 1 ? `:nth-of-type(${siblings.indexOf(element) + 1})` : "";
      parts.unshift(`${tag}${className ? `.${className}` : ""}${nth}`);
      if (LANDMARK.has(tag)) break;
      element = element.parentElement;
    }
    return parts.join(" > ") || start.localName;
  };
  const rectOf = (r) => ({
    x: Math.round(r.x),
    y: Math.round(r.y),
    width: Math.round(r.width),
    height: Math.round(r.height),
  });
  const inViewport = (r) =>
    r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  /** The control a moved node is (or is inside), else the first visible control it contains. */
  const controlOf = (element) => {
    const own = element.closest(CONTROL);
    if (own) return own;
    return [...element.querySelectorAll(CONTROL)].find((c) => inViewport(c.getBoundingClientRect())) ?? null;
  };
  const describeSource = (source) => {
    const element = source.node?.nodeType === 1 ? source.node : source.node?.parentElement;
    if (!element) return null;
    const control = controlOf(element);
    return {
      selector: selectorOf(element),
      from: rectOf(source.previousRect),
      to: rectOf(source.currentRect),
      control: control ? selectorOf(control) : null,
    };
  };

  const observe = (type, callback) => {
    try {
      new PerformanceObserver((list) => list.getEntries().forEach(callback)).observe({ type, buffered: true });
    } catch {
      /* entry type not supported by this engine */
    }
  };
  observe("largest-contentful-paint", (entry) => {
    state.lcp = entry;
  });
  observe("paint", (entry) => {
    if (entry.name === "first-contentful-paint") state.fcp = entry.startTime;
  });
  observe("longtask", (entry) => state.longTasks.push({ start: entry.startTime, duration: entry.duration }));
  observe("layout-shift", (entry) => {
    if (entry.hadRecentInput || state.shifts.length >= MAX_SHIFTS) return;
    if (state.shiftsEndAt !== null && entry.startTime >= state.shiftsEndAt) return;
    const sources = (entry.sources ?? []).map(describeSource).filter(Boolean);
    state.shifts.push({ time: entry.startTime, value: entry.value, sources });
  });
  addEventListener(
    "scroll",
    () => {
      if (state.firstScrollAt === null && scrollY > 0) state.firstScrollAt = performance.now();
    },
    { capture: true, passive: true },
  );
  for (const type of ["pointerdown", "keydown", "input"])
    addEventListener(
      type,
      (event) => {
        if (event.isTrusted && state.firstInputAt === null) state.firstInputAt = performance.now();
      },
      { capture: true, passive: true },
    );

  const describeLcp = () => {
    const entry = state.lcp;
    if (!entry) return null;
    const element = entry.element;
    const tag = element?.localName ?? null;
    const isImage = tag === "img" || tag === "image" || tag === "video";
    const url = entry.url || null;
    const resource = url ? performance.getEntriesByName(url, "resource")[0] : null;
    const preloads = [...document.querySelectorAll("link[rel~=preload][as=image]")];
    return {
      timeMs: entry.renderTime || entry.loadTime || entry.startTime,
      tag,
      selector: element ? selectorOf(element) : null,
      url,
      kind: !url ? "text" : isImage ? "image" : "background",
      srcAttribute: element?.getAttribute?.("src") ?? null,
      srcsetAttribute: element?.getAttribute?.("srcset") ?? null,
      loading: element?.getAttribute?.("loading") ?? null,
      fetchPriority: element?.getAttribute?.("fetchpriority") ?? null,
      preloaded: Boolean(url) && preloads.some((link) => link.href === url || (link.imageSrcset ?? "").includes(url)),
      resource: resource
        ? { requestStart: resource.requestStart, responseEnd: resource.responseEnd, startTime: resource.startTime }
        : null,
    };
  };
  const navigationTiming = () => {
    const nav = performance.getEntriesByType("navigation")[0];
    return nav ? { startTime: nav.startTime, requestStart: nav.requestStart, responseStart: nav.responseStart } : null;
  };
  const renderBlocking = () =>
    performance
      .getEntriesByType("resource")
      .filter((r) => r.renderBlockingStatus === "blocking" && (!state.fcp || r.responseEnd <= state.fcp))
      .map((r) => ({ url: r.name, type: r.initiatorType, bytes: r.encodedBodySize || 0, endMs: r.responseEnd }));
  const preconnects = () =>
    [...document.querySelectorAll("link[rel~=preconnect]")].map((link) => ({
      href: link.href,
      crossorigin: link.hasAttribute("crossorigin"),
    }));

  Object.defineProperty(window, "__qaSweepVitals", {
    value: {
      snapshot: () => ({
        fcpMs: state.fcp,
        longTasks: state.longTasks,
        shifts: state.shifts,
        lcp: describeLcp(),
        navigation: navigationTiming(),
        renderBlocking: renderBlocking(),
        preconnects: preconnects(),
      }),
      shifts: () => ({ shifts: state.shifts, firstScrollAt: state.firstScrollAt, firstInputAt: state.firstInputAt }),
      /**
       * Stops recording shifts from now on: what qa-sweep does next (an emulated
       * keyboard, Escape) stands in for user input and must not read as a shift
       * "without user input". The first call wins.
       */
      endShifts: () => {
        state.shiftsEndAt ??= performance.now();
      },
    },
  });
}
