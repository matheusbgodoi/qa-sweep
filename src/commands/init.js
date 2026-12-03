import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_FILE } from "../lib/config.js";

/** A starter config: realistic enough to edit, valid as-is. */
export const STARTER_CONFIG = {
  baseUrl: "http://127.0.0.1:3000",
  routes: ["/", "/login", "/settings"],
  engines: ["chromium", "webkit"],
  outDir: "qa-results",
  localStorage: { "cookie-consent": "dismissed" },
  states: [
    {
      name: "mobile-menu",
      route: "/",
      only: ["iphone-se", "iphone-pro"],
      steps: [{ click: { role: "button", name: "Menu" } }],
    },
    { name: "delete-account", route: "/settings", steps: [{ click: { text: "Delete account" } }] },
  ],
  redirects: [
    { path: "/old-pricing", status: 308, location: "/pricing" },
    { path: "/does-not-exist", status: 404 },
  ],
};

/** @param {{ cwd?: string, force?: boolean, log?: (line: string) => void }} [options] */
export function runInit({ cwd = process.cwd(), force = false, log = console.log } = {}) {
  const file = join(cwd, CONFIG_FILE);
  if (existsSync(file) && !force) {
    log(`${CONFIG_FILE} already exists. Use --force to overwrite.`);
    return 1;
  }
  writeFileSync(file, `${JSON.stringify(STARTER_CONFIG, null, 2)}\n`);
  log(`✓ Wrote ${file}. Edit routes, states and redirects, then run: npx qa-sweep all`);
  return 0;
}
