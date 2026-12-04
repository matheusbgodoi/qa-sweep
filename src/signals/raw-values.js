/**
 * Raw-values signal (G97): `undefined`, `NaN`, `[object Object]`, template
 * leftovers, mojibake, i18n keys… in visible text → content/raw-value.
 *
 * Text does not depend on the viewport, so layout scans once per route (first
 * engine, first profile); states scans every row, after its steps ran. A
 * pseudo-locale run is skipped: its text is synthetic.
 */
import { collectTextLeaves, rawValueFindings } from "../probes/raw-values.js";

const PHASES = new Set(["layout", "states"]);

/** @param {import("./index.js").SignalContext} ctx */
function scansThisRow(ctx) {
  if (!PHASES.has(ctx.phase) || ctx.config.pseudoLocale) return false;
  if (ctx.phase === "states") return true;
  return ctx.firstProfile && ctx.engine === ctx.config.engines[0];
}

/** @type {import("./index.js").PageSignal} */
export const rawValuesSignal = {
  name: "raw-values",
  enabled: () => true,
  async attach(page, ctx) {
    return {
      async collect() {
        if (!scansThisRow(ctx)) return [];
        return rawValueFindings(await page.evaluate(collectTextLeaves));
      },
    };
  },
};
