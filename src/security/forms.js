/**
 * Forms that send what users type over plain HTTP (G48). Pure, over the
 * attributes read from the page; a form is never submitted.
 */
import { finding } from "../lib/rules.js";
import { isLoopbackOrPrivateHost } from "../lib/urls.js";

/**
 * @param {{ formActions: string[], passwordFields: number }} page absolute form action URLs
 * @param {string} pageUrl
 * @returns {import("../lib/rules.js").Finding[]}
 */
export function insecureFormFindings({ formActions, passwordFields }, pageUrl) {
  const page = new URL(pageUrl);
  if (page.protocol === "https:")
    return [...new Set(formActions.filter((action) => action.startsWith("http:")))].map((action) =>
      finding("security/insecure-form-action", `form on an https page submits over http: ${action.slice(0, 160)}`, {
        target: action.split(/[?#]/)[0].slice(0, 160),
      }),
    );
  if (page.protocol === "http:" && passwordFields > 0 && !isLoopbackOrPrivateHost(page.hostname))
    return [
      finding("security/insecure-form-action", "password field on a page served over http", {
        target: "password-over-http",
      }),
    ];
  return [];
}
