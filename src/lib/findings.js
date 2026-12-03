/**
 * Pure functions that turn raw measurements into structured findings.
 * Kept apart from Playwright so the rules can be unit-tested.
 */
import { finding } from "./rules.js";

const list = (items, format) => items.map(format).join(" | ");

/**
 * @param {{ route: string, finalPath: string | null, touch: boolean, measurement: any, errors: string[], failure: string | null }} result
 * @returns {import("./rules.js").Finding[]}
 */
export function layoutFindings(result) {
  const out = [];
  const m = result.measurement;
  if (result.failure) out.push(finding("run/failed", result.failure));
  if (result.finalPath && result.finalPath !== result.route)
    out.push(finding("layout/redirected", `redirected to ${result.finalPath}`, { target: result.finalPath }));
  if (m?.horizontalScroll)
    out.push(
      finding("layout/horizontal-scroll", `horizontal scroll (document ${m.documentWidth}px > viewport ${m.vw}px)`),
    );
  for (const o of m?.overflow ?? [])
    out.push(finding("layout/overflow", `overflows the viewport: ${o.target} +${o.excess}px`, { target: o.target }));
  for (const o of m?.clippedByParent ?? [])
    out.push(
      finding("layout/clipped-by-parent", `half-clipped: ${o.target} −${o.excess}px (inside ${o.parent})`, {
        target: o.target,
      }),
    );
  // Tap-target and iOS-zoom rules are coarse-pointer rules: they only apply to touch profiles.
  if (result.touch) {
    for (const t of m?.smallTargets ?? [])
      out.push(finding("layout/tap-target", `tap target too small: ${t.target} ${t.w}x${t.h}`, { target: t.target }));
    for (const t of m?.iosZoomInputs ?? [])
      out.push(
        finding("layout/ios-input-zoom", `iOS zooms on focus (font < 16px): ${t.target} ${t.px}px`, {
          target: t.target,
        }),
      );
  }
  for (const t of m?.coveredByBar ?? [])
    out.push(
      finding(
        "layout/covered-by-fixed-bar",
        `still covered by ${m.bottomBar ?? "a fixed bar"} at the end of scroll: ${t.target} (+${t.overlap}px)`,
        { target: t.target },
      ),
    );
  for (const t of m?.clippedText ?? [])
    out.push(
      finding("layout/clipped-text", `text clipped without ellipsis: ${t.target} -${t.cut}px`, { target: t.target }),
    );
  if (result.errors?.length) out.push(consoleFinding(result.errors));
  return out;
}

/** @param {string[]} errors */
export function consoleFinding(errors) {
  return finding("page/console-error", `console: ${errors.slice(0, 3).join(" ‖ ")}`, {
    target: errors[0]?.slice(0, 80),
  });
}

/**
 * @param {{ touch: boolean, triggered: boolean, measurement: any, withKeyboard: any, escapeCloses: boolean | null, errors: string[], failure: string | null }} result
 */
export function stateFindings(result) {
  const out = [];
  if (result.failure) out.push(finding("run/failed", result.failure));
  if (!result.triggered)
    out.push(finding("states/not-triggered", "trigger not found on screen — this state was NOT audited"));
  const m = result.measurement;
  if (m) {
    if (m.pageHorizontalScroll) out.push(finding("states/page-horizontal-scroll", "the page gained horizontal scroll"));
    if (m.overflowsX)
      out.push(finding("states/overflow-x", `${m.isDialog ? "the dialog" : "the content"} overflows horizontally`));
    // "Taller than the screen" and "unreachable control" only mean something
    // inside a dialog. On a regular page, the page scrolls — that is how pages work.
    if (m.isDialog) {
      if (m.tallerThanViewport && !m.scrollsItself)
        out.push(
          finding(
            "states/dialog-no-scroll",
            `the dialog is taller than the viewport (${m.box.h}px > ${m.vh}px) and does NOT scroll`,
          ),
        );
      if (!m.scrollsItself && m.offscreen.length)
        out.push(
          finding(
            "states/unreachable-control",
            `unreachable control in the dialog: ${list(m.offscreen, (c) => `${c.target}@${c.top}px`)}`,
            { target: m.offscreen[0].target },
          ),
        );
    }
    if (result.touch && m.smallTargets.length)
      out.push(
        finding(
          "states/tap-target",
          `tap target too small: ${list(m.smallTargets, (c) => `${c.target} ${c.w}x${c.h}`)}`,
          {
            target: m.smallTargets[0].target,
          },
        ),
      );
  }
  const k = result.withKeyboard;
  if (k?.isDialog && !k.scrollsItself && k.offscreen?.length)
    out.push(
      finding(
        "states/keyboard-hides-action",
        `with the virtual keyboard open the dialog does not scroll and hides: ${list(k.offscreen, (c) => c.target)}`,
        { target: k.offscreen[0].target },
      ),
    );
  if (result.escapeCloses === false)
    out.push(finding("states/escape-does-not-close", "Escape does not close the dialog"));
  if (result.errors?.length) out.push(consoleFinding(result.errors));
  return out;
}

/**
 * Compares two lists of visible text fragments as multisets: order may change,
 * wording may not.
 *
 * @param {string[]} baseline
 * @param {string[]} candidate
 */
export function diffTextFragments(baseline, candidate) {
  const count = (items) => {
    const map = new Map();
    for (const text of items) map.set(text, (map.get(text) ?? 0) + 1);
    return map;
  };
  const a = count(baseline);
  const b = count(candidate);
  const only = (left, right) => {
    const out = [];
    for (const [text, n] of left) {
      const delta = n - (right.get(text) ?? 0);
      if (delta > 0) out.push(delta > 1 ? `${text}  (×${delta})` : text);
    }
    return out;
  };
  return { removed: only(a, b), added: only(b, a) };
}

/**
 * @param {{ status: number, location: string | null }} actual
 * @param {{ path: string, status: number, location?: string }} rule
 * @param {string} baseUrl
 */
export function redirectFindings(actual, rule, baseUrl) {
  const out = [];
  if (actual.status !== rule.status)
    out.push(finding("redirects/status", `expected ${rule.status}, got ${actual.status}`));
  if (rule.location !== undefined) {
    const got = normalizeLocation(actual.location, baseUrl);
    const want = normalizeLocation(rule.location, baseUrl);
    if (got !== want)
      out.push(finding("redirects/location", `expected Location ${rule.location}, got ${actual.location ?? "(none)"}`));
  }
  return out;
}

function normalizeLocation(location, baseUrl) {
  if (!location) return null;
  try {
    const url = new URL(location, baseUrl);
    const base = new URL(baseUrl);
    return url.origin === base.origin ? url.pathname + url.search : url.href;
  } catch {
    return location;
  }
}
