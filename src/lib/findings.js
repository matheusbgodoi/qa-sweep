/**
 * Pure functions that turn raw measurements into human-readable findings.
 * Kept apart from Playwright so the rules can be unit-tested.
 */

/**
 * @param {{ route: string, finalPath: string | null, touch: boolean, measurement: any, errors: string[], failure: string | null }} result
 * @returns {string[]}
 */
export function layoutFindings(result) {
  const findings = [];
  const m = result.measurement;
  if (result.failure) findings.push(`FAILED: ${result.failure}`);
  if (result.finalPath && result.finalPath !== result.route) findings.push(`redirected to ${result.finalPath}`);
  if (m?.horizontalScroll) findings.push(`horizontal scroll (document ${m.documentWidth}px > viewport ${m.vw}px)`);
  if (m?.overflow?.length)
    findings.push(`overflows the viewport: ${m.overflow.map((o) => `${o.target} +${o.excess}px`).join(" | ")}`);
  if (m?.clippedByParent?.length)
    findings.push(
      `half-clipped by a non-scrolling parent: ${m.clippedByParent.map((o) => `${o.target} −${o.excess}px (inside ${o.parent})`).join(" | ")}`,
    );
  // Tap-target and iOS-zoom rules are coarse-pointer rules: they only apply to touch profiles.
  if (result.touch && m?.smallTargets?.length)
    findings.push(`tap target too small: ${m.smallTargets.map((t) => `${t.target} ${t.w}x${t.h}`).join(" | ")}`);
  if (result.touch && m?.iosZoomInputs?.length)
    findings.push(
      `iOS zooms on focus (font < 16px): ${m.iosZoomInputs.map((t) => `${t.target} ${t.px}px`).join(" | ")}`,
    );
  if (m?.coveredByBar?.length)
    findings.push(
      `still covered by ${m.bottomBar ?? "a fixed bar"} at the end of scroll: ${m.coveredByBar.map((t) => `${t.target} (+${t.overlap}px)`).join(" | ")}`,
    );
  if (m?.clippedText?.length)
    findings.push(`text clipped without ellipsis: ${m.clippedText.map((t) => `${t.target} -${t.cut}px`).join(" | ")}`);
  if (result.errors.length) findings.push(`console: ${result.errors.slice(0, 3).join(" ‖ ")}`);
  return findings;
}

/**
 * @param {{ touch: boolean, triggered: boolean, measurement: any, withKeyboard: any, escapeCloses: boolean | null, errors: string[], failure: string | null }} result
 * @returns {string[]}
 */
export function stateFindings(result) {
  const findings = [];
  if (result.failure) findings.push(`FAILED: ${result.failure}`);
  if (!result.triggered) findings.push("trigger not found on screen — this state was NOT audited");
  const m = result.measurement;
  if (m) {
    if (m.pageHorizontalScroll) findings.push("the page gained horizontal scroll");
    if (m.overflowsX) findings.push(`${m.isDialog ? "the dialog" : "the content"} overflows horizontally`);
    // "Taller than the screen" and "unreachable control" only mean something
    // inside a dialog. On a regular page, the page scrolls — that is how pages work.
    if (m.isDialog) {
      if (m.tallerThanViewport && !m.scrollsItself)
        findings.push(`the dialog is taller than the viewport (${m.box.h}px > ${m.vh}px) and does NOT scroll`);
      if (!m.scrollsItself && m.offscreen.length)
        findings.push(
          `unreachable control in the dialog: ${m.offscreen.map((c) => `${c.target}@${c.top}px`).join(" | ")}`,
        );
    }
    if (result.touch && m.smallTargets.length)
      findings.push(`tap target too small: ${m.smallTargets.map((c) => `${c.target} ${c.w}x${c.h}`).join(" | ")}`);
  }
  const k = result.withKeyboard;
  if (k?.isDialog && !k.scrollsItself && k.offscreen?.length)
    findings.push(
      `with the virtual keyboard open the dialog does not scroll and hides: ${k.offscreen.map((c) => c.target).join(" | ")}`,
    );
  if (result.escapeCloses === false) findings.push("Escape does not close the dialog");
  if (result.errors.length) findings.push(`page error: ${result.errors[0]}`);
  return findings;
}

/**
 * Compares two lists of visible text fragments as multisets: order may change,
 * wording may not.
 *
 * @param {string[]} baseline
 * @param {string[]} candidate
 */
export function diffTextFragments(baseline, candidate) {
  const count = (list) => {
    const map = new Map();
    for (const text of list) map.set(text, (map.get(text) ?? 0) + 1);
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
  const findings = [];
  if (actual.status !== rule.status) findings.push(`expected ${rule.status}, got ${actual.status}`);
  if (rule.location !== undefined) {
    const got = normalizeLocation(actual.location, baseUrl);
    const want = normalizeLocation(rule.location, baseUrl);
    if (got !== want) findings.push(`expected Location ${rule.location}, got ${actual.location ?? "(none)"}`);
  }
  return findings;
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
