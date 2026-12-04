import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_FILE, CONFIG_FILES } from "../lib/config.js";

/**
 * A starter config that passes on any app as written: only the base URL, the
 * home route and checks that need no app-specific expectations. States and
 * redirects describe one app, so they are printed as next steps instead.
 */
export const STARTER_CONFIG = {
  $schema: "https://unpkg.com/qa-sweep@1/schema/qa-sweep.schema.json",
  baseUrl: "http://127.0.0.1:3000",
  routes: ["/"],
  engines: ["chromium", "webkit"],
  outDir: "qa-results",
  checks: ["redirects", "seo", "security", "layout", "states", "a11y", "links", "perf"],
  failOn: "warning",
};

/** Examples the user adapts to their app before adding them to the config. */
const NEXT_STEPS = `Next steps:
  1. Set "baseUrl" and "routes" (npx qa-sweep discover --write routes.json lists them from your sitemap and links).
  2. Describe interactions and redirects of YOUR app, for example:
       "states": [
         { "name": "mobile-menu", "route": "/", "steps": [{ "click": { "role": "button", "name": "Menu" } }] }
       ],
       "redirects": [
         { "path": "/old-pricing", "status": 308, "location": "/pricing" },
         { "path": "/does-not-exist", "status": 404 }
       ]
  3. Run: npx qa-sweep doctor && npx qa-sweep all`;

/**
 * Writes qa-sweep.config.json. Refuses (exit 2) when ANY config file exists,
 * because a new JSON would shadow an existing .mjs/.js (CONFIG_FILES order).
 *
 * @param {{ cwd?: string, force?: boolean, log?: (line: string) => void }} [options]
 */
export function runInit({ cwd = process.cwd(), force = false, log = console.log } = {}) {
  const existing = CONFIG_FILES.find((name) => existsSync(join(cwd, name)));
  if (existing && !force) {
    log(`${existing} already exists. Use --force to write ${CONFIG_FILE} anyway.`);
    return 2;
  }
  const file = join(cwd, CONFIG_FILE);
  writeFileSync(file, `${JSON.stringify(STARTER_CONFIG, null, 2)}\n`);
  log(`✓ Wrote ${file}.`);
  log(NEXT_STEPS);
  return 0;
}
