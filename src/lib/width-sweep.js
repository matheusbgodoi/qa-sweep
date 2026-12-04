/**
 * Width sweep (`--widths 320-1600:20`): breakpoint edges hide between the
 * device profiles. Every width becomes a temporary measure-only profile, and
 * the findings of one route are folded into width ranges
 * (`… @ 320–560px`) in a single row.
 */
import { MOBILE_USER_AGENT_DEVICE, resolveProfiles } from "./profiles.js";

/** Below this width the sweep behaves as a phone/tablet (touch, mobile UA); from it on, as a desktop. */
export const TOUCH_BELOW_PX = 768;
const PHONE_HEIGHT = 844;
const DESKTOP_HEIGHT = 900;

/**
 * @param {{ from: number, to: number, step: number }} sweep
 * @returns {number[]} from, from+step, … and always `to`
 */
export function sweepWidths({ from, to, step }) {
  const widths = [];
  for (let width = from; width <= to; width += step) widths.push(width);
  if (widths.at(-1) !== to) widths.push(to);
  return widths;
}

/**
 * Measure-only profiles for one engine: dpr 1, touch below 768 px. WebKit uses
 * the iPhone descriptor below 768 and Desktop Safari above, at the swept width.
 *
 * @param {"chromium"|"webkit"} engine
 * @param {Record<string, any>} devices Playwright's `devices` map
 * @param {{ from: number, to: number, step: number }} sweep
 */
export function widthSweepProfiles(engine, devices, sweep) {
  const viewports = sweepWidths(sweep).map((width) => {
    const touch = width < TOUCH_BELOW_PX;
    return { name: `${width}px`, width, height: touch ? PHONE_HEIGHT : DESKTOP_HEIGHT, dpr: 1, touch };
  });
  if (engine === "chromium") return resolveProfiles(engine, devices, { chromium: viewports }).profiles;
  const webkit = viewports.map((v) => ({ ...v, device: v.touch ? MOBILE_USER_AGENT_DEVICE : "Desktop Safari" }));
  return resolveProfiles(engine, devices, { webkit }).profiles;
}

/**
 * Folds per-width findings into one finding per rule+target, annotated with
 * the width ranges where it appears (consecutive swept widths form a range).
 *
 * @param {Array<{ width: number, findings: import("./rules.js").Finding[] }>} entries every swept width, in order
 * @returns {import("./rules.js").Finding[]}
 */
export function widthRangeFindings(entries) {
  const seen = new Map();
  entries.forEach(({ findings }, index) => {
    for (const f of findings) {
      const key = `${f.rule}\u0000${f.target ?? f.message}`;
      if (!seen.has(key)) seen.set(key, { first: f, indexes: [] });
      const { indexes } = seen.get(key);
      if (indexes.at(-1) !== index) indexes.push(index);
    }
  });
  return [...seen.values()].map(({ first, indexes }) => ({
    ...first,
    message: `${first.message} @ ${rangesOf(
      indexes.map((i) => entries[i].width),
      indexes,
    )}`,
  }));
}

function rangesOf(widths, indexes) {
  const ranges = [];
  for (let i = 0; i < widths.length; i++) {
    const continues = i > 0 && indexes[i] === indexes[i - 1] + 1;
    if (continues) ranges.at(-1).to = widths[i];
    else ranges.push({ from: widths[i], to: widths[i] });
  }
  return ranges.map(({ from, to }) => (from === to ? `${from}px` : `${from}–${to}px`)).join(", ");
}
