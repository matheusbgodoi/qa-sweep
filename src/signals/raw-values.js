/**
 * raw template values, NaN, undefined, [object Object] in visible text (G97).
 * Placeholder owned by the `content-visual` workstream: disabled until it replaces this file.
 */

/** @type {import("./index.js").PageSignal} */
export const rawValuesSignal = {
  name: "raw-values",
  enabled: () => false,
  async attach() {
    return { collect: async () => [] };
  },
};
