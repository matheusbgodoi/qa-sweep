/**
 * a11y fixture routes: a page that embeds a toolbar from the other origin
 * (`altOrigin`), for the keyboard walk's cross-origin frame handling, and a
 * page whose CSP forbids the vendor script it references (the alt origin
 * records any request in /foundation/hits).
 */

/** @type {(req: any, res: any, url: URL, ctx: { baseUrl: string, altOrigin: string }) => Promise<boolean>} */
export default async function a11yRoutes(_req, res, url, ctx) {
  if (url.pathname === "/a11y/csp-blocks-vendor") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-security-policy": "script-src 'self'" });
    res.end(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Vendor blocked by CSP</title>
<script src="${ctx.altOrigin}/foundation/alt/analytics.js"></script></head>
<body><main><h1>Analytics blocked</h1><p>The policy forbids the analytics script.</p></main></body></html>`);
    return true;
  }
  if (url.pathname !== "/a11y/xo-iframe-kbd") return false;
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Cross-origin iframe toolbar</title>
<style>
  body { margin: 0; font: 16px/1.5 system-ui, sans-serif; color: #111; background: #fff; }
  main { max-width: 40rem; margin: 0 auto; padding: 16px; }
  a { color: #0b4f9c; }
  a:focus-visible { outline: 3px solid #1a5fb4; outline-offset: 2px; }
  iframe { width: 100%; height: 80px; border: 1px solid #666; }
</style></head>
<body><main>
  <h1>Toolbar from another origin</h1>
  <p><a href="#before">Before the frame</a></p>
  <iframe title="Toolbar" src="${ctx.altOrigin}/a11y/xo-inner"></iframe>
  <p><a href="#after">After the frame</a></p>
</main></body></html>`);
  return true;
}
