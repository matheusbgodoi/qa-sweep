/**
 * Pure helpers over the layout shifts recorded by the vitals observer:
 * session windows (the CLS definition), shift-source descriptions and the
 * findings shared by `perf` and the layout-shift page signal.
 */
import { finding } from "../lib/rules.js";

/**
 * @typedef {{ x: number, y: number, width: number, height: number }} Rect
 * @typedef {{ selector: string, from: Rect, to: Rect, control: string | null }} ShiftSource
 * @typedef {{ time: number, value: number, sources: ShiftSource[] }} Shift
 * @typedef {{ start: number, value: number, shifts: Shift[] }} ShiftWindow
 */

/** A control must move at least this far for a mis-tap finding (smaller moves are not mis-taps). */
export const MIN_CONTROL_MOVE_PX = 8;
/** Shifts that sum to less than this are visual noise (sub-pixel rounding, 1 px nudges). */
export const MIN_SHIFT_SCORE = 0.01;
/**
 * A session window worth less than this moved nothing a user notices (value-0
 * entries of an animated header, a 0.0003 font reflow), unless a control in it
 * left its own footprint (see leftItsSpot). Far lower than MIN_SHIFT_SCORE:
 * the score scales with the moved area relative to the viewport, so one
 * full-width control pushed 76 px down on a desktop scores below 0.01, and a
 * 120×40 button pushed as far scores 0.0005.
 */
export const MIN_MOVED_CONTROL_SCORE = 0.001;
const MAX_SOURCES = 5;

/**
 * Session windows as CLS defines them: a new window starts after a 1 s gap or
 * once the current one spans 5 s.
 *
 * @param {Shift[]} shifts in time order
 * @returns {ShiftWindow[]}
 */
export function sessionWindows(shifts) {
  const windows = [];
  let current = null;
  let last = 0;
  for (const shift of shifts) {
    if (!current || shift.time - last >= 1000 || shift.time - current.start >= 5000) {
      current = { start: shift.time, value: 0, shifts: [] };
      windows.push(current);
    }
    current.value += shift.value;
    current.shifts.push(shift);
    last = shift.time;
  }
  return windows;
}

/** The window with the largest score (the CLS value), or null when nothing shifted. */
export function worstWindow(shifts) {
  return sessionWindows(shifts).reduce((worst, w) => (!worst || w.value > worst.value ? w : worst), null);
}

/** @param {ShiftSource} source */
export function moveOf(source) {
  const dx = source.to.x - source.from.x;
  const dy = source.to.y - source.from.y;
  return { dx, dy, distance: Math.max(Math.abs(dx), Math.abs(dy)) };
}

/**
 * The moved node ended up entirely off the spot it occupied (it moved at
 * least its own height, or width for a sideways move): a tap aimed anywhere
 * at it lands elsewhere, however small its share of the viewport.
 */
function leftItsSpot(source) {
  const { dx, dy, distance } = moveOf(source);
  const size = Math.abs(dy) >= Math.abs(dx) ? source.from.height : source.from.width;
  return distance >= Math.max(MIN_CONTROL_MOVE_PX, size);
}

/** Control moves of a window that count: any in a window worth MIN_MOVED_CONTROL_SCORE, else only far ones. */
function countedMoves(window) {
  if (window.value <= 0) return [];
  const worthy = window.value >= MIN_MOVED_CONTROL_SCORE;
  return window.shifts
    .flatMap((shift) => shift.sources.map((source) => ({ source, time: shift.time })))
    .filter(({ source }) => source.control && moveOf(source).distance >= MIN_CONTROL_MOVE_PX)
    .filter(({ source }) => worthy || leftItsSpot(source));
}

/** "main > section:nth-of-type(2) moved 120px down" — no page text, only the selector path. */
export function describeSource(source) {
  const { dx, dy } = moveOf(source);
  if (dx === 0 && dy === 0) return `${source.selector} resized`;
  const direction = Math.abs(dy) >= Math.abs(dx) ? (dy > 0 ? "down" : "up") : dx > 0 ? "right" : "left";
  return `${source.selector} moved ${Math.max(Math.abs(dx), Math.abs(dy))}px ${direction}`;
}

/** Up to five sources of a window, the largest moves first. */
export function windowSources(window) {
  return window.shifts
    .flatMap((shift) => shift.sources.map((source) => ({ ...source, time: Math.round(shift.time) })))
    .sort((a, b) => moveOf(b).distance - moveOf(a).distance)
    .slice(0, MAX_SOURCES);
}

/** " — worst window at 2.1s: main > … moved 120px down" (empty when no source could be described). */
export function windowSummary(window) {
  const [top] = windowSources(window);
  if (!top) return "";
  return ` — worst window at ${(window.start / 1000).toFixed(1)}s: ${describeSource(top)}`;
}

/**
 * One perf/shift-moved-control finding for the control that moved the most
 * (at least MIN_CONTROL_MOVE_PX) in these shifts, or none. Only shifts at or
 * after `notBefore` (first contentful paint: nothing is tappable earlier)
 * count, and only in a session window worth MIN_MOVED_CONTROL_SCORE or by a
 * control that left its own footprint: a chain of value-0 entries (an animated
 * header collapsing) or a 17 px font reflow of 0.0003 moves nothing a user
 * notices, a small button pushed past its own height on a desktop does.
 *
 * @param {Shift[]} shifts
 * @param {string} when e.g. "during load", "after the steps"
 * @param {{ notBefore?: number }} [options]
 */
export function movedControlFindings(shifts, when, { notBefore = 0 } = {}) {
  const moved = sessionWindows(shifts.filter((shift) => shift.time >= notBefore))
    .flatMap(countedMoves)
    .sort((a, b) => moveOf(b.source).distance - moveOf(a.source).distance);
  if (!moved.length) return [];
  const { source, time } = moved[0];
  const via = source.control === source.selector ? "" : ` (moved with ${source.selector})`;
  return [
    finding(
      "perf/shift-moved-control",
      `${source.control} moved ${moveOf(source).distance}px at ${(time / 1000).toFixed(1)}s ${when}, without user input${via}: a tap aimed at it lands elsewhere`,
      { target: source.control },
    ),
  ];
}

/**
 * A shift finding for the shifts after `since` (null: none), when they add up
 * to MIN_SHIFT_SCORE or more.
 *
 * @param {"perf/scroll-shift" | "perf/late-shift"} rule
 * @param {Shift[]} shifts
 * @param {number | null} since
 * @param {string} text message prefix
 */
export function shiftsAfter(rule, shifts, since, text) {
  if (since === null) return { shifts: [], findings: [] };
  const later = shifts.filter((shift) => shift.time >= since);
  const window = worstWindow(later);
  if (!window || window.value < MIN_SHIFT_SCORE) return { shifts: later, findings: [] };
  const [top] = windowSources(window);
  const detail = top ? `: ${describeSource(top)}` : "";
  return {
    shifts: later,
    findings: [finding(rule, `${text} (score ${window.value.toFixed(3)})${detail}`, { target: top?.selector ?? rule })],
  };
}
