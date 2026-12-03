import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";

const here = dirname(fileURLToPath(import.meta.url));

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

/** Fixture server for integration tests. Resolves with its base URL. */
export function startFixtureServer() {
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const path = url.pathname;
    if (path === "/old") {
      res.writeHead(308, { location: "/clean" });
      return res.end();
    }
    if (path === "/pixel.png" || path === "/big.png") {
      res.writeHead(200, { "content-type": "image/png" });
      return res.end(path === "/big.png" ? BIG : PIXEL);
    }
    if (path === "/robots.txt") {
      res.writeHead(200, { "content-type": "text/plain" });
      return res.end("User-agent: *\nAllow: /\nSitemap: /sitemap.xml\n");
    }
    if (path === "/sitemap.xml") {
      res.writeHead(200, { "content-type": "application/xml" });
      return res.end(
        '<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
          "<url><loc>https://fixture.test/seo</loc></url><url><loc>https://fixture.test/a11y-good</loc></url></urlset>",
      );
    }
    const page = {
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
    }[path];
    if (!page) {
      res.writeHead(404, { "content-type": "text/plain" });
      return res.end("not found");
    }
    const headers = { "content-type": page.endsWith(".css") ? "text/css" : "text/html; charset=utf-8" };
    if (page === "csp.html") headers["content-security-policy"] = "default-src 'self'; upgrade-insecure-requests";
    if (path === "/secure") Object.assign(headers, SECURE_HEADERS);
    let body = readFileSync(join(here, page), "utf8");
    // ?variant=red changes the rendering without changing the route: a visual regression.
    if (url.searchParams.get("variant") === "red")
      body = body.replace("</head>", "<style>body{background:#1d3557;color:#fff}</style></head>");
    res.writeHead(200, headers);
    res.end(body);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ baseUrl: `http://127.0.0.1:${port}`, close: () => new Promise((done) => server.close(done)) });
    });
  });
}
