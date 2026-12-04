/**
 * Platform fixture routes: a cookie session behind /platform/login (two forms:
 * sign-up first, sign-in second). Credentials are synthetic test values.
 */
export const PLATFORM_CREDENTIALS = Object.freeze({ email: "qa@example.com", password: "synthetic-passphrase" });
const SESSION_COOKIE = "qa_platform_session=valid";

const HOME = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Account</title>
<style>body{margin:0;font:16px/1.5 system-ui,sans-serif}main{max-width:960px;margin:0 auto;padding:16px}</style></head>
<body><main><h1 data-signed-in>Welcome back</h1><p>Your account overview, visible only with a session cookie.</p></main></body></html>`;

const redirect = (res, location, headers = {}) => {
  res.writeHead(303, { location, ...headers });
  res.end();
};

const readForm = (req) =>
  new Promise((done) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => done(new URLSearchParams(body)));
  });

/** @type {(req: any, res: any, url: URL) => Promise<boolean>} */
export default async function platformRoutes(req, res, url) {
  const path = url.pathname;
  if (path === "/platform/session" && req.method === "POST") {
    const form = await readForm(req);
    const valid =
      form.get("email") === PLATFORM_CREDENTIALS.email && form.get("password") === PLATFORM_CREDENTIALS.password;
    if (!valid) redirect(res, "/platform/login?error=credentials");
    else redirect(res, "/platform/home", { "set-cookie": `${SESSION_COOKIE}; Path=/; HttpOnly; SameSite=Lax` });
    return true;
  }
  if (path === "/platform/signup" && req.method === "POST") {
    redirect(res, "/platform/login?error=signup");
    return true;
  }
  if (path === "/platform/home") {
    if (!(req.headers.cookie ?? "").split(/;\s*/).includes(SESSION_COOKIE)) {
      res.writeHead(302, { location: "/platform/login" });
      res.end();
      return true;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(HOME);
    return true;
  }
  return false;
}
