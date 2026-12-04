/**
 * CSP violations reported by the page (G30).
 * Placeholder owned by the `security` workstream: disabled until it replaces this file.
 */

/** @type {import("./index.js").PageSignal} */
export const cspViolationsSignal = {
  name: "csp-violations",
  enabled: () => false,
  async attach() {
    return { collect: async () => [] };
  },
};
