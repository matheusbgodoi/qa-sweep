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

/** Server hits per "METHOD path?query" under /foundation/count/, reset by GET /foundation/hits?reset. */
let hits = {};
/** What the alt origin received under /foundation/alt/: the path and which credentials came along. */
let altSeen = [];

/** @type {(req: any, res: any, url: URL, ctx: { baseUrl: string, altOrigin: string, dispatch: Function }) => Promise<boolean>} */
export default async function foundationRoutes(req, res, url, ctx) {
  const path = url.pathname;
  if (path === "/foundation/hits") {
    if (url.searchParams.has("reset")) {
      hits = {};
      altSeen = [];
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ hits, altSeen }));
    return true;
  }
  if (path.startsWith("/foundation/count/")) {
    const key = `${req.method} ${path.slice("/foundation/count".length)}${url.search}`;
    hits[key] = (hits[key] ?? 0) + 1;
    return countedRoute(req, res, url, hits[key]);
  }
  if (path.startsWith("/foundation/alt/")) {
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization" };
    if (req.method === "OPTIONS") {
      res.writeHead(204, cors);
      res.end();
      return true;
    }
    altSeen.push({
      path: path + url.search,
      secret: req.headers["x-secret"] ?? null,
      authorization: req.headers.authorization ?? null,
      cookie: req.headers.cookie ?? null,
      host: req.headers.host,
    });
    res.writeHead(200, { "content-type": "image/svg+xml", ...cors });
    res.end('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
    return true;
  }
  if (path === "/foundation/own-auth") {
    // The page calls another origin (its API) with its own bearer token.
    const api = `${ctx.altOrigin}/foundation/alt/api`;
    html(
      res,
      200,
      page(
        "Own auth",
        `<h1>Account</h1><p>Loads the account from the API.</p><script>fetch("${api}", { headers: { Authorization: "Bearer page-token" } }).then((r) => { document.body.dataset.status = r.status; }, () => { document.body.dataset.status = "error"; })</script>`,
      ),
    );
    return true;
  }
  if (path === "/foundation/rate-limited" || path === "/foundation/rate-once") {
    // rate-limited: always the rate-limit page; rate-once: only on the first hit of each ?key=.
    const key = `GET ${path}${url.search}`;
    hits[key] = (hits[key] ?? 0) + 1;
    const limited = path === "/foundation/rate-limited" || hits[key] === 1;
    html(
      res,
      200,
      limited
        ? page("Slow down", "<h1>Too many requests</h1><p>Please wait a minute and try again.</p>")
        : page("Dashboard", "<h1>Dashboard</h1><p>Your projects and recent activity.</p>"),
    );
    return true;
  }
  if (path === "/foundation/avatar") {
    // A same-origin image that 302s to the alt origin (an avatar behind a presigned bucket URL).
    const target = `${ctx.altOrigin}/foundation/alt/avatar.svg`;
    html(
      res,
      200,
      page(
        "Avatar",
        `<h1>Profile</h1><p>Profile picture below.</p><img src="/hop?to=${encodeURIComponent(target)}" width="10" height="10" alt="">`,
      ),
    );
    return true;
  }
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

const readBody = (req) =>
  new Promise((done) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => done(body));
  });

/**
 * /count/once?token=… redirects to /count/ok on its first hit only (a one-time
 * link), then to /count/used. /count/form posts to /count/submit, which
 * answers 303 → /count/done (post/redirect/get). /count/api-page posts with
 * fetch to /count/api/see-other (303 → /count/api/done) and to
 * /count/api/temporary (307 → /count/api/moved, which echoes what it got).
 */
async function countedRoute(req, res, url, hit) {
  const path = url.pathname.slice("/foundation/count".length);
  const redirects = {
    "/api/see-other": [303, "/foundation/count/api/done"],
    "/api/temporary": [307, "/foundation/count/api/moved"],
  };
  if (redirects[path]) {
    await readBody(req);
    res.writeHead(redirects[path][0], { location: redirects[path][1] });
    res.end();
    return true;
  }
  if (path === "/api/done" || path === "/api/moved") {
    const echo = { method: req.method, body: await readBody(req), secret: req.headers["x-secret"] ?? null };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(echo));
    return true;
  }
  if (path === "/api-page") {
    const post = (to) => `fetch("${to}", { method: "POST", body: "payload" }).then((r) => r.json(), () => "error")`;
    html(
      res,
      200,
      page(
        "Fetch posts",
        `<h1>Fetch posts</h1><p>Posts twice.</p><script>Promise.all([${post("/foundation/count/api/see-other")}, ${post("/foundation/count/api/temporary")}]).then((answers) => { document.body.dataset.answers = JSON.stringify(answers); })</script>`,
      ),
    );
    return true;
  }
  if (path === "/once") {
    res.writeHead(302, { location: hit === 1 ? "/foundation/count/ok" : "/foundation/count/used" });
    res.end();
    return true;
  }
  if (path === "/submit") {
    res.writeHead(303, { location: "/foundation/count/done" });
    res.end();
    return true;
  }
  if (path === "/form") {
    html(
      res,
      200,
      page(
        "Form",
        '<h1>Form</h1><form method="post" action="/foundation/count/submit"><input name="q" value="hello"><button>Send</button></form>',
      ),
    );
    return true;
  }
  const body = { "/ok": "Link accepted", "/used": "Link already used", "/done": "Thanks, received" }[path];
  if (!body) return false;
  html(res, 200, page(body, `<h1>${body}</h1><p>${body}.</p>`));
  return true;
}
