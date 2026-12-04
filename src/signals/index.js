/**
 * Page signals: collectors attached to a page BEFORE navigation that turn what
 * happened while the screen was measured into findings. Each workstream owns
 * its signal file; this registry is the only place they are listed.
 */
import { consoleSignal } from "./console.js";
import { cspViolationsSignal } from "./csp-violations.js";
import { failedRequestsSignal } from "./failed-requests.js";
import { layoutShiftSignal } from "./layout-shift.js";
import { rawValuesSignal } from "./raw-values.js";

/**
 * @typedef {{ config: Record<string, any>, engine: string, profile: string, firstProfile: boolean, route: string,
 *   phase: "layout"|"states"|"a11y", baseUrl: string }} SignalContext
 *   firstProfile: true for the first profile of the engine's list — route-level signals run once per route.
 * @typedef {{ name: string, enabled: (config: Record<string, any>) => boolean,
 *   attach: (page: import("playwright").Page, ctx: SignalContext) => Promise<{ collect: () => Promise<import("../lib/rules.js").Finding[]> }> }} PageSignal
 */

/** @type {PageSignal[]} */
export const PAGE_SIGNALS = [
  consoleSignal,
  failedRequestsSignal,
  cspViolationsSignal,
  rawValuesSignal,
  layoutShiftSignal,
];

/**
 * Attaches every enabled signal (optionally only the named ones) BEFORE
 * navigation; collect() merges their findings in registry order.
 *
 * @param {import("playwright").Page} page
 * @param {SignalContext} ctx
 * @param {{ only?: string[] }} [options]
 * @returns {Promise<{ collect: () => Promise<import("../lib/rules.js").Finding[]> }>}
 */
export async function attachSignals(page, ctx, { only } = {}) {
  const selected = PAGE_SIGNALS.filter((signal) => (!only || only.includes(signal.name)) && signal.enabled(ctx.config));
  const attached = await Promise.all(selected.map((signal) => signal.attach(page, ctx)));
  return {
    async collect() {
      const results = await Promise.all(attached.map((signal) => signal.collect()));
      return results.flat();
    },
  };
}
