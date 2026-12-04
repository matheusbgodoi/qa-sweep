/**
 * In-page structure probes: label targets and ids, clickable elements the
 * keyboard cannot reach, autoplaying media and carousels. Serialized by
 * Playwright: each function is self-contained and uses `window.__qaSweepDom`.
 */

/**
 * `label[for]` pointing at a hidden twin, and interactive elements sharing an
 * id (light DOM: each shadow root is its own id scope).
 *
 * A twin: the label's id resolves (first in document order) to an element that
 * is not rendered, while another element with the same id is rendered — the
 * typical result of mounting a desktop and a mobile copy of the same form.
 */
export function labelsAndIds() {
  const dom = window.__qaSweepDom;
  if (!dom) throw new Error("dom helpers missing");
  const INTERACTIVE =
    "a[href], button, input:not([type=hidden]), select, textarea, summary, [tabindex], [contenteditable=''], [contenteditable=true], [role=button], [role=link], [role=checkbox], [role=radio], [role=switch], [role=tab], [role=menuitem], [role=option], [role=combobox], [role=textbox], [role=slider]";
  const rendered = (el) => el.getClientRects().length > 0 && !dom.isInvisible(el);
  const byId = new Map();
  for (const el of document.querySelectorAll("[id]")) {
    if (!el.id) continue;
    if (!byId.has(el.id)) byId.set(el.id, []);
    byId.get(el.id).push(el);
  }

  const hiddenTwins = [];
  for (const label of document.querySelectorAll("label[for]")) {
    const twins = byId.get(label.htmlFor) ?? [];
    if (twins.length < 2 || !rendered(label) || rendered(twins[0])) continue;
    if (!twins.slice(1).some(rendered)) continue;
    hiddenTwins.push({ id: label.htmlFor, label: dom.label(label, { classes: 2, text: 32 }) });
  }

  const duplicates = [];
  for (const [id, elements] of byId) {
    const interactive = elements.filter((el) => el.matches(INTERACTIVE));
    if (interactive.length < 2) continue;
    duplicates.push({ id, count: interactive.length, tags: interactive.map((el) => el.tagName.toLowerCase()) });
  }
  return { hiddenTwins: hiddenTwins.slice(0, 10), duplicates: duplicates.slice(0, 10) };
}

/**
 * Candidates for WCAG 2.1.1/4.1.2 non-semantic controls: visible, at least
 * `minSize` px on both sides, computed `cursor: pointer` (the outermost such
 * element, since the cursor is inherited), not keyboard-focusable, with no
 * focusable ancestor or descendant and not inside a <label>.
 *
 * Each candidate says whether the DOM alone proves it is clickable: an inline
 * onclick, a React `onClick` prop (`__reactProps$*`, React 17+ listens at the
 * root) or a widget role. The candidates are kept in
 * `window.__qaSweepNonSemantic` so the Chromium side can ask CDP for real
 * listeners on the others.
 *
 * @param {{ minSize: number, max: number }} options
 */
export function nonSemanticCandidates({ minSize, max }) {
  const dom = window.__qaSweepDom;
  if (!dom) throw new Error("dom helpers missing");
  const FOCUSABLE =
    "a[href], area[href], button, input:not([type=hidden]), select, textarea, summary, iframe, audio[controls], video[controls], [contenteditable=''], [contenteditable=true], [tabindex]:not([tabindex^='-'])";
  const ROLES = new Set(["button", "link", "checkbox", "radio", "switch", "tab", "menuitem", "option"]);
  const reactClick = (el) =>
    Object.keys(el).some((key) => key.startsWith("__reactProps$") && typeof el[key]?.onClick === "function");
  const candidates = [];
  const out = [];
  for (const el of document.body?.querySelectorAll("*") ?? []) {
    if (candidates.length >= max) break;
    if (getComputedStyle(el).cursor !== "pointer") continue;
    const parent = el.parentElement;
    if (parent && parent !== document.body && getComputedStyle(parent).cursor === "pointer") continue;
    if (el.tabIndex >= 0 || el.closest(FOCUSABLE) || el.querySelector(FOCUSABLE) || el.closest("label")) continue;
    if (el.getAttribute("aria-disabled") === "true" || dom.isInertOrHidden(el) || dom.isInvisible(el)) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < minSize || rect.height < minSize) continue;
    const role = el.getAttribute("role");
    const proof = el.hasAttribute("onclick")
      ? "onclick attribute"
      : reactClick(el)
        ? "React onClick"
        : ROLES.has(role)
          ? `role=${role} without tabindex`
          : null;
    candidates.push(el);
    out.push({ index: candidates.length - 1, label: dom.label(el, { classes: 2, text: 32 }), proof });
  }
  Object.defineProperty(window, "__qaSweepNonSemantic", { value: candidates, configurable: true });
  return out;
}

/**
 * Starts autoplay sampling: finds videos and carousels worth watching and
 * keeps them in `window.__qaSweepAutoplay`. Returns how many of each.
 *
 * Videos: playing (not paused), no `controls`, no visible pause/play/stop
 * button over their box. Carousels: `[aria-roledescription=carousel]`,
 * `.swiper-wrapper`, `.slick-track` or a `[class*=carousel]` element, visible,
 * without a pause/stop/play control inside it or its parent.
 */
export function startAutoplaySampling() {
  const dom = window.__qaSweepDom;
  if (!dom) throw new Error("dom helpers missing");
  const PAUSE = /\b(pause|play|stop|pausar|parar|reproduzir)\b/i;
  const controlName = (el) =>
    `${el.getAttribute("aria-label") ?? ""} ${el.getAttribute("title") ?? ""} ${el.textContent ?? ""}`;
  const visible = (el) => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && !dom.isInvisible(el);
  };
  const pauseControlsIn = (root) =>
    [...root.querySelectorAll("button, [role=button], a[href]")].filter(
      (el) => visible(el) && PAUSE.test(controlName(el)),
    );
  const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

  const videos = [...document.querySelectorAll("video")].filter((video) => {
    if (video.paused || video.hasAttribute("controls") || !visible(video)) return false;
    const box = video.getBoundingClientRect();
    return !pauseControlsIn(document).some((control) => overlaps(control.getBoundingClientRect(), box));
  });
  const CAROUSEL = "[aria-roledescription=carousel], .swiper-wrapper, .slick-track, [class*=carousel]";
  const carousels = [...document.querySelectorAll(CAROUSEL)]
    .filter((el) => !el.parentElement?.closest(CAROUSEL))
    .filter((el) => visible(el) && pauseControlsIn(el.parentElement ?? el).length === 0)
    .slice(0, 5);
  Object.defineProperty(window, "__qaSweepAutoplay", { value: { videos, carousels }, configurable: true });
  return { videos: videos.length, carousels: carousels.length };
}

/**
 * One autoplay sample: each watched video's playback state and each
 * carousel's motion signature (transform, scroll position and active-slide
 * markers of the element and its first descendants).
 */
export function sampleAutoplay() {
  const dom = window.__qaSweepDom;
  const watched = window.__qaSweepAutoplay;
  if (!dom || !watched) throw new Error("autoplay sampling not started");
  const signature = (root) =>
    [root, ...root.querySelectorAll("*")]
      .slice(0, 60)
      .map((el) => {
        const active = /\b(active|current|selected)\b/.test(el.className?.toString?.() ?? "");
        return `${getComputedStyle(el).transform}|${el.scrollLeft}|${active}|${el.getAttribute("aria-hidden")}`;
      })
      .join(";");
  return {
    videos: watched.videos.map((video) => ({
      label: dom.label(video, { classes: 2, text: 0 }),
      paused: video.paused,
      currentTime: Number(video.currentTime) || 0,
      duration: Number(video.duration) || 0,
      loop: video.loop,
    })),
    carousels: watched.carousels.map((el) => ({
      label: dom.label(el, { classes: 2, text: 0 }),
      signature: signature(el),
    })),
  };
}
