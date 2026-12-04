/**
 * Console signal: console errors and uncaught exceptions, split by who logged
 * them. First-party → page/console-error; a script from another site →
 * page/third-party-console-error at `console.thirdParty` (or dropped when "off").
 */
import { consoleFinding } from "../lib/findings/page.js";
import { isFirstParty } from "../lib/urls.js";
import { redactSecrets } from "../security/secrets.js";
import { failedRequestUrls } from "./failed-requests.js";

const MAX_TEXT = 200;
/** Chromium's error for a request qa-sweep aborted itself (network.block / blockThirdParty): not the page's fault. */
const BLOCKED_BY_QA_SWEEP = /net::ERR_BLOCKED_BY_CLIENT/;
/**
 * The browser's console lines about the CSP (Chromium and WebKit wordings): a
 * violation, WebKit's failed load of a blocked resource, and WebKit's notice
 * about a Report-Only policy without report-to.
 */
const CSP_CONSOLE_LINE =
  /(violates the following Content Security Policy|of the Content Security Policy|^Blocked by Content Security Policy|delivered in report-only mode)/i;
/** Chromium and WebKit log one of these for every failed request. */
const FAILED_TO_LOAD = /^Failed to load resource/;
/** A refused embed fires no securitypolicyviolation event in the page: the console line is its only trace. */
const FRAME_ANCESTORS = /frame-ancestors/i;

/**
 * Calls `onError({ text, url })` for every console error and uncaught
 * exception; `url` is the script (or failed resource) that produced it, "" when unknown.
 *
 * @param {import("playwright").Page} page
 * @param {(entry: { text: string, url: string }) => void} onError
 */
export function listenForPageErrors(page, onError) {
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const url = message.location()?.url ?? "";
    const text = message.text();
    // Chromium's "Failed to load resource" line does not say which resource.
    const withUrl = FAILED_TO_LOAD.test(text) && url ? `${text} (${url})` : text;
    onError({ text: shorten(withUrl), url });
  });
  page.on("pageerror", (error) => {
    onError({ text: `pageerror: ${shorten(String(error))}`, url: scriptUrlOf(error) });
  });
}

/** Redacted BEFORE the cut: a key that straddles it would no longer match a full pattern. */
const shorten = (text) => redactSecrets(text).slice(0, MAX_TEXT);

/** The first http(s) URL in an error's stack: the script that threw. */
function scriptUrlOf(error) {
  const match = /(https?:\/\/[^\s)]+?)(?::\d+){1,2}\)?(\s|$)/m.exec(String(error?.stack ?? ""));
  return match ? match[1] : "";
}

/**
 * Splits console entries into first-party and third-party texts, dropping
 * `console.ignore` matches and the errors of requests qa-sweep blocked. Entries without a URL (inline scripts, the page
 * itself) are first-party. Pure.
 *
 * @param {Array<{ text: string, url: string }>} entries
 * `dropCspViolations`: the csp-violations signal reports them (security/csp-blocked), once per directive and origin.
 *
 * @param {{ baseUrl: string, ignore?: string[], firstPartyOrigins?: string[], dropCspViolations?: boolean }} options
 */
export function classifyConsoleErrors(
  entries,
  { baseUrl, ignore = [], firstPartyOrigins = [], dropCspViolations = false },
) {
  const patterns = ignore.map((pattern) => new RegExp(pattern));
  const firstParty = [];
  const thirdParty = [];
  for (const entry of entries) {
    if (BLOCKED_BY_QA_SWEEP.test(entry.text) || patterns.some((re) => re.test(entry.text))) continue;
    if (dropCspViolations && CSP_CONSOLE_LINE.test(entry.text) && !FRAME_ANCESTORS.test(entry.text)) continue;
    const ours = !entry.url || !/^https?:/.test(entry.url) || isFirstParty(entry.url, baseUrl, firstPartyOrigins);
    (ours ? firstParty : thirdParty).push(entry.text);
  }
  return { firstParty, thirdParty };
}

/** @type {import("./index.js").PageSignal} */
export const consoleSignal = {
  name: "console",
  enabled: () => true,
  async attach(page, ctx) {
    const entries = [];
    listenForPageErrors(page, (entry) => entries.push(entry));
    return {
      async collect() {
        const { config } = ctx;
        // A failed fetch/XHR is already page/failed-request: its console line would report it twice.
        const reported = failedRequestUrls(page);
        const unreported = entries.filter((entry) => !(FAILED_TO_LOAD.test(entry.text) && reported.has(entry.url)));
        const { firstParty, thirdParty } = classifyConsoleErrors(unreported, {
          baseUrl: ctx.baseUrl,
          ignore: config.console?.ignore ?? [],
          firstPartyOrigins: [...(config.network?.allowOrigins ?? []), ...(config.security?.firstPartyOrigins ?? [])],
          dropCspViolations: config.security?.cspViolations !== false,
        });
        const findings = [];
        if (firstParty.length) findings.push(consoleFinding(firstParty));
        const thirdPartySeverity = config.console?.thirdParty ?? "info";
        if (thirdParty.length && thirdPartySeverity !== "off")
          findings.push(consoleFinding(thirdParty, { thirdParty: true, severity: thirdPartySeverity }));
        return findings;
      },
    };
  },
};
