/**
 * Security fixture routes (all values SYNTHETIC; secrets are assembled at
 * runtime from fragments so the repository never holds a credential-shaped
 * string):
 *
 * - /security/csp-violation   enforced CSP blocks an alt-origin image; Report-Only CSP reports a fetch
 * - /security/third-party-embed  an alt-origin widget whose own CSP blocks and reports inside the widget
 * - /security/static-nonce    the same CSP nonce in every response; /security/fresh-nonce a new one each time
 * - /security/bundle-secret   a first-party bundle with a fake Stripe live key, a named fake AWS secret
 *                             access key (no key id) and an inline service_role JWT
 * - /security/debug-api       a page whose API call answers a Django DEBUG = True 500 page
 * - /security/cookies         server-set cookies (a flagged session cookie, an exempt CSRF cookie) + a JS-set one
 * - /security/maps            a script with a public source map and a dynamic chunk mapped by header
 * - /security/third-party     an alt-origin script with a source map comment and a fake key (must be ignored)
 * - /security/polyfill       scripts from polyfill.io and an unpinned unpkg URL (tests block both: nothing leaves the machine)
 * - /security/forms          an http form action and a password field
 * - /security/cors-reflect    reflects any Origin with credentials
 * - /security/version-header  Server / X-Powered-By with versions
 * - /sec-exposed/*            an app mounted at /sec-exposed with a readable .git/HEAD and an SPA fallback for the rest
 *
 * `securityRequests` records every request this module sees (host, path,
 * user agent), so tests can prove probes never reach the alt origin.
 */
import { randomUUID } from "node:crypto";

/** @type {Array<{ host: string, path: string, userAgent: string, origin: string | null }>} */
export const securityRequests = [];

const FAKE_STRIPE_LIVE_KEY = ["sk_", "live_", "0123456789abcdef", "0123456789abcdef"].join("");
const FAKE_AWS_SECRET = ["Zq8vB3nL5m", "K2pR7tX9wY", "4cH6jF1dG0", "sA3eU8iO2u"].join("");
const b64url = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const FAKE_SERVICE_ROLE_JWT = [
  b64url({ alg: "HS256", typ: "JWT" }),
  b64url({ iss: "fixture", role: "service_role" }),
  ["fixtureSignature", "0123456789"].join(""),
].join(".");
const STATIC_NONCE = "c3RhdGljLW5vbmNlLWZpeHR1cmU";

const PROSE = "<p>This fixture page has enough visible text for the wrong-screen guard to audit it.</p>";
const page = (title, body, head = "") =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>${head}</head><body><main><h1>${title}</h1>${PROSE}${body}</main></body></html>`;

const send = (res, status, body, headers = {}) => {
  res.writeHead(status, { "content-type": "text/html; charset=utf-8", ...headers });
  res.end(body);
};
const js = (res, body, headers = {}) => send(res, 200, body, { "content-type": "text/javascript", ...headers });

const DJANGO_DEBUG_PAGE = `<!doctype html><html><head><title>OperationalError at /api/orders</title></head><body>
<h1>OperationalError at /api/orders</h1><pre class="exception_value">no such table: orders</pre>
<div id="explanation"><p>You're seeing this error because you have <code>DEBUG = True</code> in your Django settings file.</p></div>
</body></html>`;

const SOURCE_MAP = JSON.stringify({
  version: 3,
  file: "app.js",
  sources: ["src/app.ts"],
  sourcesContent: ["export const answer = 42;"],
  mappings: "AAAA",
});

/** @type {(req: any, res: any, url: URL, ctx: { baseUrl: string, altOrigin: string, dispatch: Function }) => Promise<boolean>} */
export default async function securityRoutes(req, res, url, ctx) {
  const path = url.pathname;
  if (!path.startsWith("/security/") && path !== "/sec-exposed" && !path.startsWith("/sec-exposed/")) return false;
  securityRequests.push({
    host: req.headers.host ?? "",
    path,
    userAgent: req.headers["user-agent"] ?? "",
    origin: req.headers.origin ?? null,
  });
  if (path.startsWith("/sec-exposed")) return exposedApp(res, path.slice("/sec-exposed".length) || "/");
  const handler = HANDLERS[path];
  if (!handler) return false;
  handler(req, res, ctx);
  return true;
}

const HANDLERS = {
  "/security/csp-violation": (_req, res, ctx) =>
    send(
      res,
      200,
      page(
        "CSP violations",
        `<img src="${ctx.altOrigin}/pixel.png" alt="" width="1" height="1"><script src="/security/connect.js"></script>`,
      ),
      {
        "content-security-policy": "default-src 'self'; img-src 'self'",
        "content-security-policy-report-only": "connect-src 'none'",
      },
    ),
  "/security/csp-frames": (_req, res, ctx) =>
    send(
      res,
      200,
      page(
        "Embeds",
        `<h1>Embeds</h1><p>A refused widget and a frame whose own policy blocks its script.</p><iframe title="Widget" src="${ctx.altOrigin}/security/frame-refused" width="300" height="150"></iframe><iframe title="Inner" src="/security/frame-inner" width="300" height="150"></iframe>`,
      ),
    ),
  "/security/third-party-embed": (_req, res, ctx) =>
    send(
      res,
      200,
      page(
        "Embed",
        `<h1>Embed</h1><p>A vendor widget with its own policy.</p><iframe title="Vendor widget" src="${ctx.altOrigin}/security/vendor-widget" width="300" height="150"></iframe>`,
      ),
    ),
  "/security/vendor-widget": (_req, res, ctx) =>
    send(
      res,
      200,
      page(
        "Vendor widget",
        `<p>widget</p><img src="${ctx.baseUrl}/pixel.png" alt="" width="1" height="1"><script>1</script>`,
      ),
      {
        "content-security-policy": "img-src 'self'",
        "content-security-policy-report-only": "script-src 'none'",
      },
    ),
  "/security/frame-refused": (_req, res) =>
    send(res, 200, page("Widget", "<p>widget</p>"), { "content-security-policy": "frame-ancestors 'none'" }),
  "/security/frame-inner": (_req, res) =>
    send(res, 200, page("Inner", "<p>inner frame</p><script>document.body.append('ran')</script>"), {
      "content-security-policy": "script-src 'none'",
    }),
  "/security/connect.js": (_req, res) => js(res, 'fetch("/security/connect-target").catch(() => {});'),
  "/security/connect-target": (_req, res) => send(res, 200, "ok", { "content-type": "text/plain" }),

  "/security/static-nonce": (_req, res) => noncePage(res, STATIC_NONCE),
  "/security/fresh-nonce": (_req, res) => noncePage(res, randomUUID().replaceAll("-", "")),

  "/security/bundle-secret": (_req, res) =>
    send(
      res,
      200,
      page(
        "Bundle secret",
        `<script id="__NEXT_DATA__" type="application/json">{"props":{"supabaseKey":"${FAKE_SERVICE_ROLE_JWT}"}}</script><script src="/security/bundle.js"></script>`,
      ),
    ),
  "/security/bundle.js": (_req, res) =>
    js(
      res,
      `!function(){var e={stripe:"${FAKE_STRIPE_LIVE_KEY}",AWS_SECRET_ACCESS_KEY:"${FAKE_AWS_SECRET}"};window.__cfg=e}();`,
    ),

  "/security/debug-api": (_req, res) =>
    send(res, 200, page("Orders", '<script>fetch("/security/api/orders").catch(() => {})</script>')),
  "/security/api/orders": (_req, res) => send(res, 500, DJANGO_DEBUG_PAGE),

  "/security/cookies": (_req, res) => {
    res.setHeader("set-cookie", ["app_session=synthetic; Path=/; SameSite=Lax", "XSRF-TOKEN=synthetic; Path=/"]);
    send(res, 200, page("Cookies", '<script>document.cookie = "analytics_sid=synthetic; path=/";</script>'));
  },

  "/security/maps": (_req, res) =>
    send(res, 200, page("Maps", '<script type="module" src="/security/app.js"></script>')),
  "/security/app.js": (_req, res) =>
    js(res, 'import("/security/chunk.js");\nconsole.log("app");\n//# sourceMappingURL=app.js.map\n'),
  "/security/app.js.map": (_req, res) => send(res, 200, SOURCE_MAP, { "content-type": "application/json" }),
  "/security/chunk.js": (_req, res) => js(res, "export const chunk = 1;\n", { sourcemap: "/security/maps/chunk.map" }),
  "/security/maps/chunk.map": (_req, res) =>
    send(res, 200, JSON.stringify({ version: 3, sources: ["src/chunk.ts"], mappings: "AAAA" }), {
      "content-type": "application/json",
    }),

  "/security/third-party": (_req, res, ctx) =>
    send(res, 200, page("Third-party script", `<script src="${ctx.altOrigin}/security/vendor.js"></script>`)),
  "/security/vendor.js": (_req, res) =>
    js(res, `window.vendor={k:"${FAKE_STRIPE_LIVE_KEY}"};\n//# sourceMappingURL=vendor.js.map\n`, {
      "access-control-allow-origin": "*",
    }),
  "/security/vendor.js.map": (_req, res) => send(res, 200, SOURCE_MAP, { "content-type": "application/json" }),

  "/security/cors-reflect": (req, res) => {
    const origin = req.headers.origin;
    send(res, 200, page("Account", "<p>Signed-in data.</p>"), {
      "set-cookie": "account_sid=synthetic; Path=/; HttpOnly; SameSite=Lax",
      ...(origin ? { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" } : {}),
    });
  },

  "/security/version-header": (_req, res) =>
    send(res, 200, page("Versions", ""), { server: "Apache/2.4.41 (Ubuntu)", "x-powered-by": "PHP/7.4.3" }),

  "/security/polyfill": (_req, res) =>
    send(
      res,
      200,
      page(
        "Polyfill",
        '<script src="https://polyfill.io/v3/polyfill.min.js?features=fetch"></script><script src="https://unpkg.com/htmx.org/dist/htmx.min.js"></script>',
      ),
    ),

  "/security/forms": (_req, res) =>
    send(
      res,
      200,
      page(
        "Forms",
        `<form action="http://insecure.example.test/login"><input name="action" value="shadow"><input type="password" name="pw"><button>Sign in</button></form>`,
      ),
    ),
};

function noncePage(res, nonce) {
  send(res, 200, page("Nonce", `<script nonce="${nonce}">document.body.dataset.booted = "1";</script>`), {
    "content-security-policy": `script-src 'nonce-${nonce}' 'strict-dynamic'; object-src 'none'; base-uri 'none'`,
  });
}

/** An SPA mounted at /sec-exposed: every unknown path answers the app shell with 200 (a soft 404). */
function exposedApp(res, subPath) {
  if (subPath === "/.git/HEAD") {
    send(res, 200, "ref: refs/heads/main\n", { "content-type": "application/octet-stream" });
    return true;
  }
  send(res, 200, page("Exposed app", '<div id="root"></div>'));
  return true;
}
