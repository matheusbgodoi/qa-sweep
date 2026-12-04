import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";
import { indicatorContrast } from "../lib/contrast.js";
import { finding } from "../lib/rules.js";

/**
 * Keyboard walk (WCAG 2.1.2, 2.4.7, 2.4.11/12, 2.4.13, 3.2.1): presses Tab
 * through the page and checks each stop.
 *
 * Which element has focus: the deepest focused element, through open shadow
 * roots (`__qaSweepDom.deepActiveElement`) and frames — the frame that owns
 * focus is the one whose document has focus and whose own activeElement is
 * not a frame, so cross-origin iframes are inspected from inside. A stop is
 * keyed by frame + `__qaSweepDom.identity(element)`, never by label or
 * position: five identical "Read more" buttons scrolled into the same spot are
 * five stops. A trap is the SAME element keeping focus for three presses, or
 * for eleven when it has focus stops of its own that activeElement cannot see
 * (the month/day/year fields of a date input, video controls), or for its
 * number of inner stops plus three when it hosts a closed shadow root (the DOM
 * helpers record closed roots as the page attaches them).
 *
 * Is focus visible — without blur()/focus() (they fire focusout, close
 * focus-driven menus and change the tab order):
 * 1. style: before the walk every focusable element's unfocused style
 *    signature is stored per frame; at its stop the focused signature is
 *    compared with it (null for elements created later);
 * 2. pixels: a viewport screenshot is taken before every Tab and after it.
 *    When the page did not scroll, the crops of the focused element's box
 *    (+6 px) are compared;
 * 3. when the Tab scrolled the page and the style did not change, the focused
 *    crop is kept and, after the walk, compared with an unfocused crop of the
 *    same element scrolled back into view (no focus events). If that is not
 *    possible (element gone, still focused, box changed) the stop counts as
 *    `raw.unverifiedFocus` and nothing is reported — never a guess.
 *
 * WebKit moves focus to links and buttons only with Alt+Tab (Safari's
 * default), so the walk presses Alt+Tab there and Tab in Chromium.
 */

const PAD = 6;
const SETTLE_MS = 80;
const TRAP_REPEATS = 2;
const INTERNAL_STOP_REPEATS = 10;

/** Presses one element may keep focus before it is a trap: its own hidden stops (closed root, date parts) first. */
const allowedRepeats = (stop) =>
  Math.max(stop.closedStops + TRAP_REPEATS, stop.internalStops ? INTERNAL_STOP_REPEATS : TRAP_REPEATS);
const MAX_FINDINGS = 12;
const MIN_INDICATOR_CONTRAST = 3;

/**
 * The key that walks every focusable element in this engine.
 *
 * @param {string} engine "chromium" | "webkit"
 * @returns {"Tab" | "Alt+Tab"}
 */
export function walkKeyFor(engine) {
  return engine === "webkit" ? "Alt+Tab" : "Tab";
}

/**
 * @typedef {{ findings: import("../lib/rules.js").Finding[], visited: string[],
 *   raw: { key: string, stops: number, unverifiedFocus: number, unresolvedFrames: number } }} WalkResult
 */

/**
 * Walks the page with the keyboard from the top.
 *
 * @param {import("playwright").Page} page a page from createQaContext (DOM helpers installed)
 * @param {{ engine: string, maxTabs: number, changeOnFocus?: boolean, focusIndicatorContrast?: boolean }} options
 * @returns {Promise<WalkResult>}
 */
export async function walkKeyboard(page, { engine, maxTabs, changeOnFocus = true, focusIndicatorContrast = true }) {
  const key = walkKeyFor(engine);
  const result = { findings: [], visited: [], raw: { key, stops: 0, unverifiedFocus: 0, unresolvedFrames: 0 } };
  const report = (rule, message, target) => result.findings.push(finding(rule, message, { target }));
  const watch = watchContextChanges(page);
  const frameIds = new Map();
  const deferred = [];
  const handles = new Set();
  try {
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      const active = document.activeElement;
      if (active && active !== document.body) active.blur();
    });
    await prepareFrames(page);
    let lastShot = await captureViewport(page);
    let dialogs = await openDialogs(page);
    const seen = new Set();
    let previous = null;
    let repeats = 0;
    for (let i = 0; i < maxTabs; i++) {
      const urlBefore = withoutHash(page.url());
      const marks = watch.marks();
      await page.keyboard.press(key);
      await page.waitForTimeout(SETTLE_MS);

      if (watch.navigated(marks) || withoutHash(page.url()) !== urlBefore) {
        if (changeOnFocus)
          report(
            "a11y/change-on-focus",
            `moving focus from ${previous?.id ?? "the top of the page"} navigated to ${page.url()}`,
            previous?.id ?? "navigation",
          );
        break; // the page is gone: nothing after this can be audited in this walk
      }

      const stop = await focusedStop(page, frameIds);
      if (stop.handle) handles.add(stop.handle).add(stop.boxHandle);
      const unfocusedShot = lastShot;
      lastShot = await captureViewport(page);
      const dialogsNow = await openDialogs(page);
      if (changeOnFocus && stop.kind === "element") {
        if (watch.popups(marks)) report("a11y/change-on-focus", `focusing ${stop.id} opened a new window`, stop.id);
        else if (dialogsNow > dialogs) report("a11y/change-on-focus", `focusing ${stop.id} opened a dialog`, stop.id);
      }
      dialogs = dialogsNow;

      if (stop.kind === "none") {
        if (i > 0) break; // focus left the document: one full cycle done
        continue;
      }
      if (stop.kind === "unresolved") {
        result.raw.unresolvedFrames++;
        previous = null;
        repeats = 0;
        continue;
      }
      if (stop.key === previous?.key) {
        repeats++;
        if (repeats < allowedRepeats(stop)) continue;
        report("a11y/keyboard-trap", `focus does not move past ${stop.id}`, stop.id);
        break;
      }
      if (seen.has(stop.key)) break; // wrapped around: full cycle
      repeats = 0;
      previous = stop;
      seen.add(stop.key);
      result.visited.push(stop.id);
      result.raw.stops++;
      const verdict = auditStop(stop, unfocusedShot, lastShot, report, focusIndicatorContrast);
      if (verdict.verdict === "deferred") deferred.push({ stop, focusedCrop: verdict.focusedCrop });
      if (verdict.verdict === "unverified") result.raw.unverifiedFocus++;
    }
    await verifyDeferred(page, deferred, result, report, focusIndicatorContrast);
  } finally {
    watch.dispose();
    await Promise.all([...handles].map((handle) => handle.dispose().catch(() => {})));
  }
  result.findings = result.findings.slice(0, MAX_FINDINGS);
  return result;
}

/** Obscured (2.4.11/12), focus visible (2.4.7) and indicator contrast (2.4.13) for one new stop. */
function auditStop(stop, unfocusedShot, focusedShot, report, wantContrast) {
  if (stop.coveredBy)
    report("a11y/focus-obscured", `focused ${stop.id} is entirely hidden by ${stop.coveredBy}`, stop.id);
  else if (stop.partlyCoveredBy)
    report(
      "a11y/focus-partly-obscured",
      `focused ${stop.id} is mostly hidden (${stop.covered} of ${stop.sampled} points) by ${stop.partlyCoveredBy}`,
      stop.id,
    );
  const visibility = judgeVisibility(stop, unfocusedShot, focusedShot);
  if (visibility.verdict === "hidden")
    report("a11y/focus-not-visible", `no visible focus indicator on ${stop.id}`, stop.id);
  if (wantContrast) reportLowContrast(visibility.contrast, stop, report);
  return visibility;
}

/** WCAG 2.4.13 exempts an indicator the browser draws (outline-style: auto) and the author did not restyle. */
function reportLowContrast(contrast, stop, report) {
  if (stop.userAgentRing) return;
  if (contrast === null || contrast === undefined || contrast >= MIN_INDICATOR_CONTRAST) return;
  report(
    "a11y/focus-indicator-contrast",
    `focus indicator on ${stop.id} contrasts ${contrast.toFixed(2)}:1 with the unfocused pixels (needs 3:1)`,
    stop.id,
  );
}

/**
 * Visible / hidden / deferred / unverified for one stop.
 * `contrast` is the indicator contrast when it could be measured.
 */
function judgeVisibility(stop, before, after) {
  const clip = clipFor(stop.box, after);
  if (!clip) return { verdict: "unverified", contrast: null };
  const scrolled = before.scrollX !== after.scrollX || before.scrollY !== after.scrollY;
  if (scrolled) {
    if (stop.styleChanged === true) return { verdict: "visible", contrast: null };
    return { verdict: "deferred", focusedCrop: { clip, data: crop(after.png, clip) } };
  }
  const unfocused = crop(before.png, clip);
  const focused = crop(after.png, clip);
  if (!regionsDiffer(unfocused, focused, clip))
    return { verdict: stop.styleChanged === true ? "visible" : "hidden", contrast: null };
  return { verdict: "visible", contrast: indicatorContrast(unfocused, focused).ratio };
}

/** Compares each scrolled stop with an unfocused crop of it, taken after the walk. */
async function verifyDeferred(page, deferred, result, report, wantContrast) {
  for (const { stop, focusedCrop } of deferred) {
    const ready = await stop.handle
      .evaluate((el) => el.isConnected && !el.matches(":focus") && !el.contains(document.activeElement))
      .catch(() => false);
    if (!ready) {
      result.raw.unverifiedFocus++;
      continue;
    }
    await stop.handle.scrollIntoViewIfNeeded({ timeout: 1000 }).catch(() => {});
    await page.waitForTimeout(SETTLE_MS);
    const box = await stop.boxHandle.boundingBox().catch(() => null);
    const shot = await captureViewport(page);
    const clip = box && clipFor(box, shot);
    if (!clip || clip.width !== focusedCrop.clip.width || clip.height !== focusedCrop.clip.height) {
      result.raw.unverifiedFocus++;
      continue;
    }
    const unfocused = crop(shot.png, clip);
    if (!regionsDiffer(unfocused, focusedCrop.data, clip)) {
      if (stop.styleChanged !== true)
        report("a11y/focus-not-visible", `no visible focus indicator on ${stop.id}`, stop.id);
      continue;
    }
    if (wantContrast) reportLowContrast(indicatorContrast(unfocused, focusedCrop.data).ratio, stop, report);
  }
}

/** Main-frame navigations and popups seen since a mark. */
function watchContextChanges(page) {
  let navigations = 0;
  let popups = 0;
  const onRequest = (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) navigations++;
  };
  const onPopup = (popup) => {
    popups++;
    popup.close().catch(() => {});
  };
  page.on("request", onRequest);
  page.on("popup", onPopup);
  return {
    marks: () => ({ navigations, popups }),
    navigated: (marks) => navigations > marks.navigations,
    popups: (marks) => popups > marks.popups,
    dispose: () => {
      page.off("request", onRequest);
      page.off("popup", onPopup);
    },
  };
}

function withoutHash(url) {
  const hash = url.indexOf("#");
  return hash === -1 ? url : url.slice(0, hash);
}

async function prepareFrames(page) {
  await page.mainFrame().evaluate(prepareFocusInspection);
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue;
    // A frame that cannot be prepared (detached, about:blank) falls back to pixels only.
    await frame.evaluate(prepareFocusInspection).catch(() => {});
  }
}

async function openDialogs(page) {
  return page.evaluate(
    () =>
      [...document.querySelectorAll("dialog[open], [role=dialog], [role=alertdialog], [aria-modal=true]")].filter(
        (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden",
      ).length,
  );
}

/** Viewport screenshot in CSS pixels plus the main window's scroll position. */
async function captureViewport(page) {
  const [buffer, scroll] = await Promise.all([
    page.screenshot({ scale: "css", animations: "disabled", caret: "hide" }),
    page.evaluate(() => ({ x: window.scrollX, y: window.scrollY })),
  ]);
  return { png: PNG.sync.read(buffer), scrollX: scroll.x, scrollY: scroll.y };
}

function clipFor(box, shot) {
  if (!box) return null;
  const x = Math.max(0, Math.floor(box.x - PAD));
  const y = Math.max(0, Math.floor(box.y - PAD));
  const right = Math.min(shot.png.width, Math.ceil(box.x + box.width + PAD));
  const bottom = Math.min(shot.png.height, Math.ceil(box.y + box.height + PAD));
  if (right - x < 1 || bottom - y < 1) return null;
  return { x, y, width: right - x, height: bottom - y };
}

function crop(png, { x, y, width, height }) {
  const out = Buffer.alloc(width * height * 4);
  for (let row = 0; row < height; row++) {
    const start = ((y + row) * png.width + x) * 4;
    png.data.copy(out, row * width * 4, start, start + width * 4);
  }
  return out;
}

function regionsDiffer(a, b, { width, height }) {
  return pixelmatch(a, b, null, width, height, { threshold: 0.05 }) > 0;
}

/**
 * The stop after a key press: none (focus left the page), unresolved (a frame
 * holds focus but none of the frames could be inspected) or an element.
 */
async function focusedStop(page, frameIds) {
  const main = page.mainFrame();
  const top = await locateFocus(main);
  if (top.state === "none") return { kind: "none" };
  if (top.state === "element") return describeStop(main, top.handle, frameIds);
  for (const frame of page.frames()) {
    if (frame === main) continue;
    const inner = await locateFocus(frame).catch(() => ({ state: "none" }));
    if (inner.state === "element") return describeStop(frame, inner.handle, frameIds);
  }
  return { kind: "unresolved" };
}

async function locateFocus(frame) {
  const handle = await frame.evaluateHandle(() => {
    if (!document.hasFocus()) return "none";
    const active = document.activeElement;
    if (active && (active.tagName === "IFRAME" || active.tagName === "FRAME")) return "frame";
    const dom = window.__qaSweepDom;
    if (!dom) throw new Error("dom helpers missing");
    const deep = dom.deepActiveElement();
    return !deep || deep === document.body || deep === document.documentElement ? "none" : deep;
  });
  const element = handle.asElement();
  if (element) return { state: "element", handle: element };
  const state = await handle.jsonValue();
  await handle.dispose();
  return { state };
}

async function describeStop(frame, handle, frameIds) {
  const info = await handle.evaluate(inspectFocus);
  if (!frameIds.has(frame)) frameIds.set(frame, frameIds.size);
  // A visually hidden control (custom checkbox) shows focus on its wrapper: judge the parent's box.
  const boxHandle = info.hidden
    ? ((await handle.evaluateHandle((el) => el.parentElement)).asElement() ?? handle)
    : handle;
  const box = await boxHandle.boundingBox();
  return { kind: "element", key: `${frameIds.get(frame)}:${info.identity}`, handle, boxHandle, box, ...info };
}

/**
 * Runs in every frame before the walk: defines the focus style signature and
 * stores each focusable element's unfocused signature (shadow roots included).
 */
export function prepareFocusInspection() {
  const PAINT = [
    "box-shadow",
    "background-color",
    "background-image",
    "color",
    "text-decoration-line",
    "text-decoration-color",
    "transform",
    "opacity",
    "filter",
  ];
  // Only what paints: an outline-offset change under outline: none, or a border colour at 0 px, is invisible.
  const outline = (style) =>
    style.outlineStyle === "none" || style.outlineWidth === "0px"
      ? "none"
      : `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor} ${style.outlineOffset}`;
  const border = (style, side) => {
    const width = style.getPropertyValue(`border-${side}-width`);
    const line = style.getPropertyValue(`border-${side}-style`);
    return width === "0px" || line === "none" || line === "hidden"
      ? "none"
      : `${width} ${line} ${style.getPropertyValue(`border-${side}-color`)}`;
  };
  const paint = (style) =>
    [
      outline(style),
      ...["top", "right", "bottom", "left"].map((side) => border(style, side)),
      ...PAINT.map((prop) => style.getPropertyValue(prop)),
    ].join("|");
  const signature = (node) => {
    const parts = [paint(getComputedStyle(node))];
    for (const pseudo of ["::before", "::after"]) {
      const style = getComputedStyle(node, pseudo);
      if (style.content !== "none" && style.content !== "normal") parts.push(paint(style));
    }
    // Indicators drawn by a wrapper through :focus-within count too.
    const parent = node.parentElement ?? node.getRootNode()?.host;
    if (parent) parts.push(paint(getComputedStyle(parent)));
    return parts.join("||");
  };
  const unfocused = new WeakMap();
  const visit = (root) => {
    for (const el of root.querySelectorAll("*")) {
      if (el.tabIndex >= 0) unfocused.set(el, signature(el));
      if (el.shadowRoot) visit(el.shadowRoot);
    }
  };
  visit(document);
  Object.defineProperty(window, "__qaSweepFocus", { value: { signature, unfocused }, configurable: true });
}

/**
 * Runs in the frame that owns focus, on the deepest focused element: identity,
 * label, whether its style changed from the stored unfocused one, and how
 * much author content covers it (3×3 sample points; WCAG 2.4.11 all of them,
 * 2.4.12 five or more). Visually hidden controls (custom checkboxes) are not
 * sampled: their indicator is drawn elsewhere.
 *
 * @param {Element} el
 */
export function inspectFocus(el) {
  const dom = window.__qaSweepDom;
  if (!dom) throw new Error("dom helpers missing");
  const focus = window.__qaSweepFocus;
  const stored = focus?.unfocused.get(el);
  const styleChanged = stored === undefined ? null : focus.signature(el) !== stored;
  const hidden = dom.isScreenReaderOnly(el) || dom.isInvisible(el);
  const id = dom.label(el, { classes: 2, text: 30 });
  const internalStops = hasInternalFocusStops(el);
  const closedStops = dom.closedFocusStops(el);
  const userAgentRing = getComputedStyle(el).outlineStyle === "auto";

  const composedContains = (ancestor, node) => {
    for (let current = node; current; current = current.parentElement ?? current.getRootNode?.()?.host ?? null)
      if (current === ancestor) return true;
    return false;
  };
  const ownLabel = (hit) => [...(el.labels ?? [])].some((label) => composedContains(label, hit));
  const root = el.getRootNode();
  // The topmost hit a sighted user sees: an opacity-0 or visibility-hidden layer hides nothing.
  const fromPoint = (x, y) =>
    (root.elementsFromPoint ? root.elementsFromPoint(x, y) : document.elementsFromPoint(x, y)).find(
      (hit) => !dom.isInvisible(hit),
    ) ?? null;

  const rect = el.getBoundingClientRect();
  const vw = document.documentElement.clientWidth;
  const vh = document.documentElement.clientHeight;
  const inViewport = rect.bottom > 0 && rect.right > 0 && rect.top < vh && rect.left < vw;
  let coveredBy = null;
  let partlyCoveredBy = null;
  let covered = 0;
  let sampled = 0;
  if (!hidden && inViewport && rect.width > 0 && rect.height > 0) {
    const inset = 2;
    const xs = [rect.left + inset, rect.left + rect.width / 2, rect.right - inset];
    const ys = [rect.top + inset, rect.top + rect.height / 2, rect.bottom - inset];
    const hits = xs
      .flatMap((x) => ys.map((y) => [x, y]))
      .filter(([x, y]) => x >= 0 && y >= 0 && x < vw && y < vh)
      .map(([x, y]) => fromPoint(x, y));
    const covering = hits.filter(
      (hit) => hit && !composedContains(el, hit) && !composedContains(hit, el) && !ownLabel(hit),
    );
    sampled = hits.length;
    covered = covering.length;
    if (sampled > 0 && covered === sampled) coveredBy = dom.label(covering[0], { classes: 2, text: 30 });
    else if (covered >= 5) partlyCoveredBy = dom.label(covering[0], { classes: 2, text: 30 });
  }
  return {
    id,
    identity: dom.identity(el),
    styleChanged,
    hidden,
    coveredBy,
    partlyCoveredBy,
    covered,
    sampled,
    internalStops,
    closedStops,
    userAgentRing,
  };

  /** Tab moves between parts of these while document.activeElement stays on them (closed roots: closedStops). */
  function hasInternalFocusStops(node) {
    const name = node.localName;
    if (name === "input") return ["date", "time", "datetime-local", "month", "week"].includes(node.type);
    if (name === "video" || name === "audio") return node.controls;
    return false;
  }
}
