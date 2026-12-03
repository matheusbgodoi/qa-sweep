import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { joinUrl, loadPlaywright, SetupError } from "../lib/browser.js";

export const DEFAULT_STATE_PATH = ".auth/qa-sweep.json";

/**
 * Opens a real (headed) browser on the app, lets a person sign in — SSO, 2FA
 * and captchas included — and saves cookies + localStorage as a Playwright
 * storageState file. Point `auth.storageState` at it afterwards.
 *
 * storageState does not include sessionStorage: apps that keep the session
 * there need a `localStorage`/init-script workaround or a test login route.
 *
 * @param {Record<string, any>} config
 * @param {{ log?: (line: string) => void, cwd?: string, out?: string, route?: string, input?: NodeJS.ReadableStream }} [io]
 */
export async function runLogin(
  config,
  { log = console.log, cwd = process.cwd(), out, route = "/", input = process.stdin } = {},
) {
  const target = resolve(cwd, out ?? config.auth?.storageState ?? DEFAULT_STATE_PATH);
  const { chromium } = loadPlaywright();
  let browser;
  try {
    browser = await chromium.launch({ headless: false });
  } catch (error) {
    throw new SetupError(
      `Could not open a visible Chromium window: ${String(error).split("\n")[0]}\nRun: npx qa-sweep browsers chromium`,
    );
  }
  try {
    const context = await browser.newContext({ viewport: null });
    const page = await context.newPage();
    await page.goto(joinUrl(config.baseUrl, route)).catch(() => {});
    log(`→ Sign in in the browser window (${joinUrl(config.baseUrl, route)}).`);
    const rl = createInterface({ input, output: process.stdout });
    await rl.question("  Press Enter here when you are signed in… ");
    rl.close();
    mkdirSync(dirname(target), { recursive: true });
    await context.storageState({ path: target });
    log(`✓ Session saved to ${target}`);
    log(
      `  Use it with:  "auth": { "storageState": "${relativeHint(cwd, target)}" }   or  --storage-state ${relativeHint(cwd, target)}`,
    );
    if (!isGitIgnored(cwd, target))
      log(
        "! This file holds live session cookies. Add it to .gitignore (e.g. a line with `.auth/`) and never commit it.",
      );
    return 0;
  } finally {
    await browser.close().catch(() => {});
  }
}

const relativeHint = (cwd, path) => (path.startsWith(`${cwd}/`) ? path.slice(cwd.length + 1) : path);

/** Best-effort: looks for a .gitignore line covering the file or its first folder. */
function isGitIgnored(cwd, target) {
  const file = join(cwd, ".gitignore");
  if (!existsSync(file)) return false;
  const rel = relativeHint(cwd, target);
  const first = rel.split("/")[0];
  return readFileSync(file, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^\//, ""))
    .some((line) => line === rel || line === first || line === `${first}/` || line === `${first}/*`);
}
