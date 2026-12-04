/**
 * Cookie flags (D8, D41). Only cookies the app's own server set through a
 * first-party Set-Cookie header are judged: JS-set cookies can never be
 * HttpOnly and vendor cookies are not the team's to change. Pure.
 */
import { finding } from "../lib/rules.js";

/** Names that suggest a session or credential cookie (HttpOnly matters there). */
const SESSION_LIKE = /sess|auth|token|sid|jwt|login/i;
/** Double-submit CSRF cookies must be readable by JavaScript by design. */
const CSRF_NAME = /csrf|xsrf/i;

/**
 * @param {Array<{ url: string, cookie: import("../lib/network-ledger.js").ParsedSetCookie }>} setCookies
 *   first-party Set-Cookie headers of the page load (loadDocument's `setCookies`)
 * @param {{ https: boolean, now?: number }} page https: the document was served over https
 * @returns {import("../lib/rules.js").Finding[]}
 */
export function cookieFindings(setCookies, { https, now = Date.now() }) {
  const judged = new Map();
  for (const { cookie } of setCookies) if (!isDeletion(cookie, now)) judged.set(cookie.name, cookie);
  return [...judged.values()].flatMap((cookie) => {
    const problems = cookieProblems(cookie, https);
    if (!problems.length) return [];
    return [finding("security/cookie-flags", `cookie ${cookie.name}: ${problems.join(", ")}`, { target: cookie.name })];
  });
}

/** @param {import("../lib/network-ledger.js").ParsedSetCookie} cookie */
function cookieProblems(cookie, https) {
  const problems = [];
  if (https && !cookie.secure) problems.push("no Secure");
  if (SESSION_LIKE.test(cookie.name) && !CSRF_NAME.test(cookie.name) && !cookie.httpOnly) problems.push("no HttpOnly");
  if (cookie.sameSite === "None" && !cookie.secure) problems.push("SameSite=None without Secure (browsers reject it)");
  return problems;
}

/** A Set-Cookie that removes the cookie (Max-Age ≤ 0 or Expires in the past) sets nothing to judge. */
function isDeletion(cookie, now) {
  if (cookie.maxAge !== null && cookie.maxAge <= 0) return true;
  const expires = cookie.expires ? Date.parse(cookie.expires) : Number.NaN;
  return Number.isFinite(expires) && expires < now;
}
