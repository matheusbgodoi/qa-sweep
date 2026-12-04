import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PNG } from "pngjs";

const here = dirname(fileURLToPath(import.meta.url));
const PAGES_DIR = join(here, "pages");
const ROUTES_DIR = join(here, "routes");

const solidPng = (size, rgba) => {
  const image = new PNG({ width: size, height: size });
  for (let i = 0; i < size * size; i++) image.data.set(rgba, i * 4);
  return PNG.sync.write(image);
};
const PIXEL = solidPng(1, [0, 0, 0, 255]);
const BIG = solidPng(1200, [40, 90, 160, 255]);

/** Headers a hardened production server sends; served on /secure only. */
export const SECURE_HEADERS = {
  "strict-transport-security": "max-age=63072000",
  "content-security-policy": "default-src 'self'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
};

/** Synthetic Basic credentials guarding /protected/* (test-only, not a secret). */
export const FIXTURE_BASIC_AUTH = { username: "qa", password: "pw" };

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".txt": "text/plain",
  ".xml": "application/xml",
};

/** The v1.0 pages at the fixture root. */
const LEGACY_PAGES = {
  "/": "clean.html",
  "/clean": "clean.html",
  "/broken": "broken.html",
  "/dialog": "dialog.html",
  "/good-dialog": "good-dialog.html",
  "/covered": "covered.html",
  "/csp": "csp.html",
  "/secure": "clean.html",
  "/a11y-bad": "a11y-bad.html",
  "/a11y-good": "a11y-good.html",
  "/seo": "seo.html",
  "/links": "links.html",
  "/heavy": "heavy.html",
  "/i18n": "i18n.html",
  "/style.css": "style.css",
};

/**
 * Fixture server for integration tests, reachable through two origins
 * (`baseUrl` on 127.0.0.1 and `altOrigin` on localhost) for cross-origin tests.
 *
 * Precedence: route modules (test/fixtures/routes/*.js, file-name order), the
 * v1.0 built-ins, the foundation helpers (/protected/*, /hop, /echo-headers,
 * /slow), then pages under test/fixtures/pages/<dir>/<name>.<ext>.
 * Workstreams add pages and route modules only; they never edit this file.
 *
 * @returns {Promise<{ baseUrl: string, altOrigin: string, close: () => Promise<void> }>}
 */
export async function startFixtureServer() {
  // Chromium's Local Network Access checks block 127.0.0.1 → localhost requests: tests only, never production.
  process.env.QA_SWEEP_TEST_LAUNCH_ARGS ??= "--disable-features=LocalNetworkAccessChecks";
  const routeModules = await loadRouteModules();
  const ctx = { baseUrl: "", altOrigin: "", dispatch: null };
  const dispatch = async (req, res, url) => {
    for (const handle of routeModules) if (await handle(req, res, url, ctx)) return;
    if (serveLegacy(req, res, url)) return;
    if (serveHelpers(req, res, url)) return;
    if (servePage(res, url.pathname)) return;
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
  };
  ctx.dispatch = dispatch;
  const server = createServer((req, res) => {
    dispatch(req, res, new URL(req.url, "http://x")).catch((error) => {
      res.writeHead(500, { "content-type": "text/plain" });
      res.end(String(error));
    });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address();
  ctx.baseUrl = `http://127.0.0.1:${port}`;
  ctx.altOrigin = `http://localhost:${port}`;
  return {
    baseUrl: ctx.baseUrl,
    altOrigin: ctx.altOrigin,
    close: () =>
      new Promise((done) => {
        server.closeAllConnections?.();
        server.close(() => done());
      }),
  };
}

async function loadRouteModules() {
  if (!existsSync(ROUTES_DIR)) return [];
  const files = readdirSync(ROUTES_DIR)
    .filter((file) => file.endsWith(".js"))
    .sort();
  const modules = await Promise.all(files.map((file) => import(pathToFileURL(join(ROUTES_DIR, file)).href)));
  return modules.map((module) => module.default).filter((handle) => typeof handle === "function");
}

function serveLegacy(req, res, url) {
  const path = url.pathname;
  if (path === "/old") {
    res.writeHead(308, { location: "/clean" });
    res.end();
    return true;
  }
  if (path === "/pixel.png" || path === "/big.png") {
    res.writeHead(200, { "content-type": "image/png" });
    res.end(path === "/big.png" ? BIG : PIXEL);
    return true;
  }
  if (path === "/robots.txt") {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("User-agent: *\nAllow: /\nSitemap: /sitemap.xml\n");
    return true;
  }
  if (path === "/sitemap.xml") {
    res.writeHead(200, { "content-type": "application/xml" });
    res.end(
      '<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
        "<url><loc>https://fixture.test/seo</loc></url><url><loc>https://fixture.test/a11y-good</loc></url></urlset>",
    );
    return true;
  }
  const page = LEGACY_PAGES[path];
  if (!page) return false;
  const headers = { "content-type": CONTENT_TYPES[extname(page)] };
  if (page === "csp.html") headers["content-security-policy"] = "default-src 'self'; upgrade-insecure-requests";
  if (path === "/secure") Object.assign(headers, SECURE_HEADERS);
  let body = readFileSync(join(here, page), "utf8");
  // ?variant=red changes the rendering without changing the route: a visual regression.
  if (url.searchParams.get("variant") === "red")
    body = body.replace("</head>", "<style>body{background:#1d3557;color:#fff}</style></head>");
  res.writeHead(200, headers);
  res.end(req.method === "HEAD" ? undefined : body);
  return true;
}

function serveHelpers(req, res, url) {
  const path = url.pathname;
  if (path.startsWith("/protected/")) {
    if (!hasBasicAuth(req)) {
      res.writeHead(401, { "www-authenticate": 'Basic realm="fixture"', "content-type": "text/plain" });
      res.end("authentication required");
      return true;
    }
    const sub = path.slice("/protected".length);
    if (sub === "/robots.txt" || sub === "/sitemap.xml") return serveLegacy(req, res, new URL(sub, url));
    return servePage(res, "/foundation/protected");
  }
  if (path === "/hop") {
    // Open redirect for TESTS only (the server is bound to 127.0.0.1): proves headers never follow a cross-origin hop.
    res.writeHead(302, { location: url.searchParams.get("to") ?? "/" });
    res.end();
    return true;
  }
  if (path === "/echo-headers") {
    res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
    res.end(JSON.stringify(req.headers));
    return true;
  }
  if (path === "/slow") {
    const ms = Math.min(30000, Number(url.searchParams.get("ms")) || 0);
    setTimeout(() => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end(`waited ${ms} ms`);
    }, ms);
    return true;
  }
  return false;
}

function hasBasicAuth(req) {
  const expected = Buffer.from(`${FIXTURE_BASIC_AUTH.username}:${FIXTURE_BASIC_AUTH.password}`).toString("base64");
  return req.headers.authorization === `Basic ${expected}`;
}

/**
 * Serves test/fixtures/pages/<dir>/<name>.html at /<dir>/<name> and any other
 * extension at /<dir>/<name>.<ext>. Siblings: <name>.headers.json (merged into
 * the headers) and <name>.status (status code).
 */
function servePage(res, pathname) {
  const file = pageFileFor(pathname);
  if (!file) return false;
  const base = file.slice(0, -extname(file).length);
  const headers = { "content-type": CONTENT_TYPES[extname(file)] ?? "application/octet-stream" };
  if (existsSync(`${base}.headers.json`))
    Object.assign(headers, JSON.parse(readFileSync(`${base}.headers.json`, "utf8")));
  const status = existsSync(`${base}.status`) ? Number(readFileSync(`${base}.status`, "utf8").trim()) : 200;
  res.writeHead(status, headers);
  res.end(readFileSync(file));
  return true;
}

function pageFileFor(pathname) {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length < 2 || segments.some((s) => s === ".." || s.startsWith("."))) return null;
  const relative = join(...segments.map(decodeURIComponent));
  const candidates = extname(relative) ? [relative] : [`${relative}.html`];
  const file = candidates.map((c) => join(PAGES_DIR, c)).find((f) => f.startsWith(PAGES_DIR) && existsSync(f));
  if (!file || file.endsWith(".headers.json") || file.endsWith(".status")) return null;
  return file;
}
