/**
 * The seo-links fixture site, mounted under /sl (baseUrl `<server>/sl`, a base
 * path like Astro `base` or GitHub Pages). Its "production host" is the alt
 * origin: robots.txt, sitemaps, canonicals, hreflang and some links name it,
 * and every request that reaches it under /sl is logged, so tests can prove a
 * local run never talks to production.
 */

/** Requests that reached the alt ("production") origin under /sl: `{ path, headers }`. */
export const altOriginRequests = [];

const html = (res, status, body, headers = {}) => {
  res.writeHead(status, { "content-type": "text/html; charset=utf-8", ...headers });
  res.end(body);
};

const text = (res, type, body) => {
  res.writeHead(200, { "content-type": type });
  res.end(body);
};

const redirect = (res, status, location) => {
  res.writeHead(status, { location });
  res.end();
};

const DESCRIPTION =
  "A fixture site that exercises sitemaps, canonical links, redirects and hreflang in qa-sweep tests.";

/**
 * @param {string} title
 * @param {{ canonical?: string, description?: string, head?: string, body?: string }} [options]
 */
const page = (title, { canonical, description = `${title}: ${DESCRIPTION}`, head = "", body = "" } = {}) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} — SL fixture</title><meta name="description" content="${description}">
${canonical ? `<link rel="canonical" href="${canonical}">` : ""}
<meta property="og:title" content="${title}"><meta property="og:description" content="${title}"><meta property="og:image" content="https://fixture.test/og.png">
${head}</head><body><main><h1>${title}</h1>${body}</main></body></html>`;

const links = (...hrefs) => hrefs.map((href) => `<a href="${href}">${href}</a>`).join(" ");

/** @type {(req: any, res: any, url: URL, ctx: { baseUrl: string, altOrigin: string }) => Promise<boolean>} */
export default async function seoLinksRoutes(req, res, url, ctx) {
  if (url.pathname !== "/sl" && !url.pathname.startsWith("/sl/")) return false;
  if (req.headers.host === new URL(ctx.altOrigin).host)
    altOriginRequests.push({ path: url.pathname + url.search, headers: { ...req.headers } });
  return serve(req, res, url, ctx);
}

function serve(_req, res, url, ctx) {
  const path = url.pathname.slice("/sl".length) || "/";
  const prod = `${ctx.altOrigin}/sl`;
  const self = (route) => ({ canonical: `${prod}${route}` });

  if (path.startsWith("/spa/")) {
    // A single-page app fallback: every path, robots.txt included, answers 200 with the shell.
    html(res, 200, page("App shell", { ...self("/spa/"), body: "<p>Client-rendered app.</p>" }));
    return true;
  }

  switch (path) {
    case "/robots.txt":
      text(res, "text/plain", `User-agent: *\nAllow: /\nSitemap: ${prod}/sitemap-index.xml\n`);
      return true;
    case "/sitemap-index.xml":
      text(
        res,
        "application/xml",
        `<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>${prod}/sitemap-0.xml</loc></sitemap><sitemap><loc>${prod}/sitemap-1.xml</loc></sitemap></sitemapindex>`,
      );
      return true;
    case "/sitemap-0.xml":
    case "/sitemap-1.xml": {
      const routes =
        path === "/sitemap-0.xml"
          ? ["/", "/about", "/politica-de-privacidade", "/orphan"]
          : ["/en/", "/pt/", "/noindexed", "/gone", "/b", "/privacidade"];
      const entries = routes.map((route) => `<url><loc>${prod}${route}</loc></url>`).join("");
      text(
        res,
        "application/xml",
        `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries}</urlset>`,
      );
      return true;
    }
    case "/": {
      const sorts = Array.from({ length: 10 }, (_, i) => `/sl/list?sort=${i + 1}`);
      html(
        res,
        200,
        page("Home", {
          ...self("/"),
          description: DESCRIPTION,
          body: links(
            `${prod}/about`,
            `${prod}/alias-only`,
            "/sl/politica-de-privacidade",
            "/sl/privacidade",
            "/sl/chain",
            "/sl/missing",
            "/sl/unlisted",
            "/sl/b",
            "/sl/b/",
            "/sl/en/",
            "/sl/pt/",
            "/sl/noindexed",
            "/sl/list?utm_source=newsletter",
            ...sorts,
          ),
        }),
      );
      return true;
    }
    case "/about":
      // Same meta description as the home page.
      html(res, 200, page("About", { ...self("/about"), description: DESCRIPTION, body: links("/sl/") }));
      return true;
    case "/alias-only":
    case "/politica-de-privacidade":
    case "/orphan":
    case "/unlisted":
    case "/never-crawled":
    case "/seo/dup-main":
    case "/target":
      html(res, 200, page(path.slice(1).replace(/\//g, " "), self(path)));
      return true;
    case "/b":
    case "/b/":
      // Both forms answer 200, no redirect and no canonical: duplicate URLs.
      html(res, 200, page("B"));
      return true;
    case "/list":
      html(res, 200, page(`List ${url.searchParams.get("sort") ?? ""}`, self("/list")));
      return true;
    case "/noindexed":
      html(res, 200, page("Noindexed", { ...self("/noindexed"), head: '<meta name="robots" content="noindex">' }));
      return true;
    case "/missing":
      // A 404 page full of links the crawler must not follow.
      html(res, 404, page("Not found", { body: links("/sl/never-crawled") }));
      return true;
    case "/privacidade":
      redirect(res, 301, "/sl/politica-de-privacidade");
      return true;
    case "/chain":
      redirect(res, 301, "/sl/chain-2");
      return true;
    case "/chain-2":
      redirect(res, 301, "/sl/politica-de-privacidade");
      return true;
    case "/en/":
    case "/pt/": {
      const alternates =
        path === "/en/"
          ? [
              ["en", `${prod}/en/`],
              ["pt", `${prod}/pt/`],
              ["x-default", `${prod}/en/`],
            ]
          : [["pt", `${prod}/pt/`]]; // no link back to /en/
      const head = alternates
        .map(([lang, href]) => `<link rel="alternate" hreflang="${lang}" href="${href}">`)
        .join("");
      html(res, 200, page(path === "/en/" ? "English" : "Português", { ...self(path), head }));
      return true;
    }
    case "/hreflang-bad":
      html(
        res,
        200,
        page("Bad hreflang", {
          ...self("/hreflang-bad"),
          head: '<link rel="alternate" hreflang="english" href="/sl/en/"><link rel="alternate" hreflang="pt-BR" href="https://other.invalid/pt/">',
        }),
      );
      return true;
    case "/externals":
      html(
        res,
        200,
        page("Externals", {
          ...self("/externals"),
          body: links(`${ctx.altOrigin}/sl/bot-wall`, `${ctx.altOrigin}/sl/forbidden`, `${ctx.altOrigin}/sl/gone-ext`),
        }),
      );
      return true;
    case "/bot-wall":
      res.writeHead(999);
      res.end();
      return true;
    case "/forbidden":
      res.writeHead(403, { "content-type": "text/plain" });
      res.end("forbidden");
      return true;
    case "/seo/robots-tokens":
      html(
        res,
        200,
        page("Robots tokens", {
          ...self("/seo/robots-tokens"),
          head: '<meta name="robots" content="index, follow, max-image-preview:none">',
        }),
        { "x-robots-tag": "otherbot: noindex" },
      );
      return true;
    case "/seo/mismatch":
      html(res, 200, page("Mismatch", self("/somewhere-else")));
      return true;
    case "/seo/everything-a":
    case "/seo/everything-b":
      html(res, 200, page(`Everything ${path.slice(-1)}`, self("/")));
      return true;
    case "/seo/dup-a":
    case "/seo/dup-b":
      html(res, 200, page(`Duplicate ${path.slice(-1)}`, self("/seo/dup-main")));
      return true;
    case "/seo/to-noindexed":
      html(res, 200, page("To noindexed", self("/noindexed")));
      return true;
    case "/drop-query":
      redirect(res, 301, "/sl/target");
      return true;
    case "/keep-query":
      redirect(res, 301, `/sl/target${url.search}`);
      return true;
    case "/to-https":
      redirect(res, 301, `https://${url.host}/sl/target${url.search}`);
      return true;
    default:
      return false;
  }
}
