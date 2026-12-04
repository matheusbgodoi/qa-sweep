/**
 * What the security check reads from the rendered page. Runs INSIDE the page
 * (passed to loadDocument as `inspect`), so it must stay self-contained.
 *
 * @returns {{ interactive: boolean, formActions: string[], passwordFields: number,
 *   subresources: import("./supply-chain.js").Subresource[], inlineScripts: string[] }}
 */
export function inspectSecurityDom() {
  const MAX_INLINE_CHARS = 2_000_000;
  const absolute = (value) => {
    try {
      return new URL(value ?? "", document.baseURI).href;
    } catch {
      return "";
    }
  };
  const subresource = (el, url, kind) => ({
    url,
    integrity: el.getAttribute("integrity") ?? "",
    crossOrigin: el.getAttribute("crossorigin"),
    kind,
  });
  const scripts = [...document.scripts];
  return {
    interactive: Boolean(
      document.querySelector('form, input[type="password" i], button[type="submit" i], input[type="submit" i]'),
    ),
    // getAttribute, not form.action: an input named "action" shadows the property.
    formActions: [...document.querySelectorAll("form")].map((form) => absolute(form.getAttribute("action"))),
    passwordFields: document.querySelectorAll('input[type="password" i]').length,
    subresources: [
      ...scripts.filter((s) => s.src).map((s) => subresource(s, s.src, "script")),
      ...[...document.querySelectorAll('link[rel~="stylesheet" i][href], link[rel="modulepreload" i][href]')].map(
        (link) => subresource(link, link.href, link.relList.contains("stylesheet") ? "stylesheet" : "script"),
      ),
    ],
    inlineScripts: scripts.filter((s) => !s.src).map((s) => (s.textContent ?? "").slice(0, MAX_INLINE_CHARS)),
  };
}
