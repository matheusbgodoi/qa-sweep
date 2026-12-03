import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

/** Fixture server for integration tests. Resolves with its base URL. */
export function startFixtureServer() {
  const server = createServer((req, res) => {
    const path = new URL(req.url, "http://x").pathname;
    if (path === "/old") {
      res.writeHead(308, { location: "/clean" });
      return res.end();
    }
    const page = {
      "/": "clean.html",
      "/clean": "clean.html",
      "/broken": "broken.html",
      "/dialog": "dialog.html",
      "/good-dialog": "good-dialog.html",
      "/covered": "covered.html",
      "/csp": "csp.html",
      "/style.css": "style.css",
    }[path];
    if (!page) {
      res.writeHead(404, { "content-type": "text/plain" });
      return res.end("not found");
    }
    const headers = { "content-type": page.endsWith(".css") ? "text/css" : "text/html; charset=utf-8" };
    if (page === "csp.html") headers["content-security-policy"] = "default-src 'self'; upgrade-insecure-requests";
    res.writeHead(200, headers);
    res.end(readFileSync(join(here, page)));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ baseUrl: `http://127.0.0.1:${port}`, close: () => new Promise((done) => server.close(done)) });
    });
  });
}
