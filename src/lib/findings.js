/**
 * Public re-export of the pure finding builders. Each area owns its module in
 * src/lib/findings/; this file only keeps the 1.0 import path working.
 */
export { diffTextFragments } from "./findings/content.js";
export { layoutFindings } from "./findings/layout.js";
export {
  capFindings,
  consoleFinding,
  devBuildRow,
  failedFinding,
  failureMessage,
  notAuditedFinding,
} from "./findings/page.js";
export { redirectFindings } from "./findings/redirects.js";
export { layerNoun, stateFindings } from "./findings/states.js";
