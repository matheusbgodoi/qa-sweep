/**
 * Layout-shift signal (G99): shifts without recent input while layout scrolls
 * the page or after a states scenario ran its steps. Chromium only — WebKit has
 * no layout-shift entries, so its rows report nothing rather than "no shift".
 *
 * The findings use the `perf/` rule ids even on layout and states rows: the
 * rule module is owned by perf, and the shift math is shared with it.
 */

import { movedControlFindings, shiftsAfter } from "../perf/shifts.js";
import { installVitalsObserver } from "../perf/vitals-observer.js";

const NONE = { collect: async () => [] };

/**
 * Pure: findings for the recorded shifts of one page in one phase.
 *
 * @param {"layout" | "states" | "a11y"} phase
 * @param {{ shifts: import("../perf/shifts.js").Shift[], firstScrollAt: number | null, firstInputAt: number | null }} recorded
 */
export function layoutShiftFindings(phase, recorded) {
  if (phase === "layout")
    return shiftsAfter(
      "perf/scroll-shift",
      recorded.shifts,
      recorded.firstScrollAt,
      "content shifted while scrolling (lazy block inserted above the reader)",
    ).findings;
  if (phase === "states") {
    const late = shiftsAfter(
      "perf/late-shift",
      recorded.shifts,
      recorded.firstInputAt,
      "content shifted after the steps, without user input",
    );
    return [...late.findings, ...movedControlFindings(late.shifts, "after the steps")];
  }
  return [];
}

/** @type {import("./index.js").PageSignal} */
export const layoutShiftSignal = {
  name: "layout-shift",
  enabled: () => true,
  async attach(page, ctx) {
    if (ctx.engine !== "chromium" || !["layout", "states"].includes(ctx.phase)) return NONE;
    // The pseudo-locale rewrites text while layout scrolls: every resize it causes would read as a shift.
    if (ctx.phase === "layout" && ctx.config.pseudoLocale) return NONE;
    await page.addInitScript(installVitalsObserver);
    return {
      async collect() {
        const recorded = await page.evaluate(() => window.__qaSweepVitals?.shifts() ?? null).catch(() => null);
        return recorded ? layoutShiftFindings(ctx.phase, recorded) : [];
      },
    };
  },
};
