/**
 * Perf fixture routes: responses whose headers or bodies are generated —
 * uncompressed and short-cached hashed assets, long-cached HTML, a slow
 * server, large rasters and a busy deferred script. Every body is synthetic.
 */
import { PNG } from "pngjs";

const page = (title, head, body) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>${head}</head><body><main>${body}</main></body></html>`;

/** Deterministic noise: a PNG that does not compress (about 4 bytes per pixel). */
function noisePng(width, height) {
  const image = new PNG({ width, height });
  let seed = 42;
  for (let i = 0; i < image.data.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    image.data[i] = i % 4 === 3 ? 255 : seed >> 16;
  }
  return PNG.sync.write(image);
}

const solidPng = (width, height) => {
  const image = new PNG({ width, height });
  for (let i = 0; i < width * height; i++) image.data.set([40, 90, 160, 255], i * 4);
  return PNG.sync.write(image);
};

const NOISE = noisePng(200, 200);
const WIDE = solidPng(1600, 900);
const BIG_JS = `/* synthetic bundle */\n${"window.__qaFixture = (window.__qaFixture || 0) + 1;\n".repeat(1000)}`;
const BIG_CSS = `/* synthetic stylesheet */\n${Array.from({ length: 800 }, (_, i) => `.rule-${i} { margin: ${i % 7}px; }`).join("\n")}`;
/** About 300 KB: under Slow 4G it alone takes well over a second to arrive. */
const BLOCKING_CSS = `/* synthetic render-blocking stylesheet */\n${Array.from({ length: 9000 }, (_, i) => `.blocking-${i} { padding: ${i % 9}px; }`).join("\n")}`;
const BUSY_JS = "{ const end = performance.now() + 400; while (performance.now() < end) {} }";

const send = (res, status, headers, body) => {
  res.writeHead(status, { "content-length": Buffer.byteLength(body), ...headers });
  res.end(body);
};

/** @type {(req: any, res: any, url: URL, ctx: { baseUrl: string, altOrigin: string }) => Promise<boolean>} */
export default async function perfRoutes(_req, res, url, ctx) {
  const path = url.pathname;
  if (path === "/perf/network") {
    send(
      res,
      200,
      { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=86400" },
      page(
        "Network diagnostics",
        `<link rel="preconnect" href="${ctx.altOrigin}"><link rel="stylesheet" href="/perf/assets/big.css">`,
        `<h1>Network diagnostics</h1><p>A page whose server forgets compression and caching.</p>
<img src="/perf/noise.png" width="200" height="200" alt="Noise">
<script src="/perf/assets/app-A1b2C3d4.js"></script>`,
      ),
    );
    return true;
  }
  if (path === "/perf/blocking-css") {
    send(
      res,
      200,
      { "content-type": "text/html; charset=utf-8" },
      page(
        "Render-blocking stylesheet",
        '<link rel="stylesheet" href="/perf/blocking.css">',
        "<h1>Blocked render</h1><p>Nothing paints before the stylesheet arrives.</p>",
      ),
    );
    return true;
  }
  if (path === "/perf/blocking.css") {
    send(res, 200, { "content-type": "text/css" }, BLOCKING_CSS);
    return true;
  }
  if (path === "/perf/assets/app-A1b2C3d4.js") {
    send(res, 200, { "content-type": "text/javascript", "cache-control": "public, max-age=60" }, BIG_JS);
    return true;
  }
  if (path === "/perf/assets/big.css") {
    send(res, 200, { "content-type": "text/css", "cache-control": "public, max-age=60" }, BIG_CSS);
    return true;
  }
  if (path === "/perf/noise.png" || path === "/perf/wide.png") {
    send(res, 200, { "content-type": "image/png" }, path === "/perf/noise.png" ? NOISE : WIDE);
    return true;
  }
  if (path === "/perf/busy.js") {
    send(res, 200, { "content-type": "text/javascript" }, BUSY_JS);
    return true;
  }
  if (path === "/perf/slow-server") {
    await new Promise((done) => setTimeout(done, 800));
    send(
      res,
      200,
      { "content-type": "text/html; charset=utf-8" },
      page("Slow server", "", "<h1>Slow server</h1><p>Rendered after a long backend call.</p>"),
    );
    return true;
  }
  return false;
}
