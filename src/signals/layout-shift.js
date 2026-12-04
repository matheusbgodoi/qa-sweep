/**
 * layout shifts while the screen is measured (G99).
 * Placeholder owned by the `perf` workstream: disabled until it replaces this file.
 */

/** @type {import("./index.js").PageSignal} */
export const layoutShiftSignal = {
  name: "layout-shift",
  enabled: () => false,
  async attach() {
    return { collect: async () => [] };
  },
};
