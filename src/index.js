// Programmatic API. The CLI (bin/qa-sweep.js) is a thin layer over these.
export { buildConfig, CHECK_ORDER, main, runAll } from "./cli.js";
export { runA11y } from "./commands/a11y.js";
export { runContentDiff } from "./commands/content-diff.js";
export { runDoctor } from "./commands/doctor.js";
export { runInit } from "./commands/init.js";
export { AGENT_TARGETS, resolveTargets, runInstall, runUninstall } from "./commands/install.js";
export { runLayout } from "./commands/layout.js";
export { runDiscover, runLinks } from "./commands/links.js";
export { runLogin } from "./commands/login.js";
export { runPerf } from "./commands/perf.js";
export { runRedirects } from "./commands/redirects.js";
export { runSecurity } from "./commands/security.js";
export { runSeo } from "./commands/seo.js";
export { runStates } from "./commands/states.js";
export { runVisual } from "./commands/visual.js";
export { ConfigError, DEFAULT_CONFIG, defineConfig, loadConfig, mergeConfig, validateConfig } from "./lib/config.js";
export { diffTextFragments, layoutFindings, redirectFindings, stateFindings } from "./lib/findings.js";
export {
  A11Y_PROFILES,
  CHROMIUM_PROFILES,
  PERF_PROFILES,
  STATE_PROFILES,
  VISUAL_PROFILES,
  WEBKIT_DEVICES,
} from "./lib/profiles.js";
export { createRun, finalizeRun, recordSection } from "./lib/report.js";
export { applyRuleOverrides, finding, RULES, reachesFailLevel } from "./lib/rules.js";
