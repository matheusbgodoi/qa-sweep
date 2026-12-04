/**
 * Foundation fixture routes: a session wall (/private → 302 /login), a 500
 * page, the /app base-path mount and a page that loads a script from the alt
 * origin (third-party console error).
 */
const html = (res, status, body, headers = {}) => {
  res.writeHead(status, { "content-type": "text/html; charset=utf-8", ...headers });
  res.end(body);
};

const page = (title, body) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title></head><body><main>${body}</main></body></html>`;

/** @type {(req: any, res: any, url: URL, ctx: { baseUrl: string, altOrigin: string, dispatch: Function }) => Promise<boolean>} */
export default async function foundationRoutes(req, res, url, ctx) {
  const path = url.pathname;
  if (path === "/private") {
    res.writeHead(302, { location: "/login" });
    res.end();
    return true;
  }
  if (path === "/login") {
    await ctx.dispatch(req, res, new URL("/foundation/login", url));
    return true;
  }
  if (path === "/server-error") {
    html(res, 500, page("Server error", "<h1>Internal server error</h1><p>Something broke on our side.</p>"));
    return true;
  }
  if (path === "/app" || path.startsWith("/app/")) {
    // Base-path mount: /app/<rest> serves /<rest>, like an app deployed under a sub-path.
    await ctx.dispatch(req, res, new URL(path.slice(4) || "/", url));
    return true;
  }
  if (path.startsWith("/red/")) {
    // Route alias: /red/<rest> serves <rest>?variant=red — same route, different rendering (visual regression).
    const target = new URL(path.slice(4), url);
    target.searchParams.set("variant", "red");
    await ctx.dispatch(req, res, target);
    return true;
  }
  if (path === "/foundation/third-party") {
    html(
      res,
      200,
      page(
        "Third-party console",
        `<h1>Widgets</h1><p>A first-party error and a third-party one.</p>
<script src="${ctx.altOrigin}/foundation/widget.js"></script>
<script>console.error("first-party boom")</script>`,
      ),
    );
    return true;
  }
  if (path === "/foundation/widget.js") {
    res.writeHead(200, { "content-type": "text/javascript", "access-control-allow-origin": "*" });
    res.end('console.error("widget vendor failure");');
    return true;
  }
  if (path === "/foundation/hop-subresource") {
    // A same-origin image that 302s to the alt origin: the second hop must carry no auth headers.
    html(
      res,
      200,
      page(
        "Hop subresource",
        `<h1>Hop</h1><p>Loads a hop.</p><script>fetch("/hop?to=${encodeURIComponent(`${ctx.altOrigin}/echo-headers`)}").then((r) => r.json()).then((h) => { document.body.dataset.echo = JSON.stringify(h); })</script>`,
      ),
    );
    return true;
  }
  if (path === "/foundation/style-hop") {
    // The only stylesheet is same-origin by its href but 302s to the alt origin (a CDN): styled, yet unreadable.
    const sheet = `/hop?to=${encodeURIComponent(`${ctx.altOrigin}/style.css`)}`;
    html(
      res,
      200,
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Styled from a CDN</title><link rel="stylesheet" href="${sheet}"></head><body><main><h1>Styled</h1><p>The stylesheet comes from another origin after a redirect.</p></main></body></html>`,
    );
    return true;
  }
  if (path === "/foundation/fetch-fail") {
    html(res, 200, page("Fetch fails", '<h1>Orders</h1><p>Loading orders.</p><script>fetch("/api/fail")</script>'));
    return true;
  }
  if (path === "/api/fail") {
    res.writeHead(500, { "content-type": "application/json" });
    res.end('{"error":"boom"}');
    return true;
  }
  return false;
}
