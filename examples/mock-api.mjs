#!/usr/bin/env node
// A dependency-free mock API for auditing signed-in screens with qa-sweep.
// SYNTHETIC DATA ONLY: never put real customer data or real secrets here.
//
//   PORT=8010 MOCK_ROLE=customer node examples/mock-api.mjs
//   MOCK_ERROR=/api/billing      → that path answers 500 (error states)
//   MOCK_FIRST_ACCESS=1          → empty lists, onboarding and terms pending
//
// Unmatched routes answer 200 {} and log "NO_MOCK <METHOD> <path>": the to-do list.
import { createServer } from "node:http";

const PORT = Number(process.env.PORT ?? 8010);
const HOST = process.env.HOST ?? "127.0.0.1";
const ROLE = process.env.MOCK_ROLE ?? "customer";
const ERROR_PATH = process.env.MOCK_ERROR ?? null;
const FIRST_ACCESS = process.env.MOCK_FIRST_ACCESS === "1";
const MAX_BODY_BYTES = 1_000_000;

/* ── synthetic, deterministic data ─────────────────────────────────────── */

/** Mulberry32: the same rows on every run. */
function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const random = seeded(42);
const daysAgo = (days) => new Date(Date.now() - days * 86_400_000).toISOString();

/** An inline SVG avatar from the mock's own origin: no third-party image under a strict CSP. */
const avatarUrl = (initials) => `/avatars/${encodeURIComponent(initials)}.svg`;
const avatarSvg = (initials) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#5b6b8c"/>` +
  `<text x="32" y="40" font-family="sans-serif" font-size="24" text-anchor="middle" fill="#fff">${initials.replace(/[^A-Z]/g, "").slice(0, 2)}</text></svg>`;

// Layout-breaking extremes on purpose: a name over 90 characters, an unbroken handle, 5-digit counts.
const NAMES = [
  "Ana Example",
  "Maximiliano Bartolomeu de Albuquerque Cavalcanti Figueiredo Nascimento Vasconcelos Junior Neto",
  "averyveryveryverylongunbrokenhandle_without_any_spaces_at_all",
  "Zé",
];
const items = Array.from({ length: 24 }, (_, index) => {
  const name = NAMES[index % NAMES.length];
  return {
    id: `item-${index + 1}`,
    name,
    email: `user${index + 1}@example.test`,
    avatar: avatarUrl(name.slice(0, 2).toUpperCase()),
    count: index === 1 ? 98_765 : Math.floor(random() * 500),
    balance: index === 2 ? -12_345.67 : Math.round(random() * 100_000) / 100,
    updatedAt: daysAgo(index * 3),
  };
});

/* ── routing ───────────────────────────────────────────────────────────── */

const routes = [];
/** Registers a handler; `:param` segments are passed in `params`. */
function route(method, path, handler) {
  const pattern = new RegExp(`^${path.replace(/:[a-z]+/gi, "([^/]+)")}$`);
  const names = [...path.matchAll(/:([a-z]+)/gi)].map((match) => match[1]);
  routes.push({ method, pattern, names, handler });
}
/** A handler factory for a fixed value (use at registration). */
const ok = (value) => () => value;
/** A response value with a status (use inside a handler). */
const respond = (status, body) => ({ status, body });

route("GET", "/api/me", () =>
  FIRST_ACCESS
    ? { id: "u-1", name: "New Example User", role: ROLE, onboarded: false, termsAccepted: false }
    : { id: "u-1", name: NAMES[1], role: ROLE, onboarded: true, termsAccepted: true },
);
route("GET", "/api/items", () => (FIRST_ACCESS ? [] : items));
route(
  "GET",
  "/api/items/:id",
  ({ params }) => items.find((item) => item.id === params.id) ?? respond(404, { detail: "not found" }),
);
route("POST", "/api/items", ({ body }) =>
  body?.name
    ? respond(201, { ...body, id: "item-new" })
    : respond(422, { detail: { code: "name_required", message: "Name is required." } }),
);
route("DELETE", "/api/items/:id", () => respond(204, null));
route("GET", "/api/billing", ok({ plan: "pro", renewsAt: daysAgo(-30), amount: 1234567.89 }));
route("GET", "/api/admin/users", () => (ROLE === "admin" ? items : respond(403, { detail: "admins only" })));

/* ── server ────────────────────────────────────────────────────────────── */

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error("body too large"), { status: 413 });
    chunks.push(chunk);
  }
  if (!chunks.length) return null;
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Object.assign(new Error("invalid JSON"), { status: 400 });
  }
}

function send(res, status, body) {
  if (status === 204 || body === null) {
    res.writeHead(status);
    res.end();
    return;
  }
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

/** Server-sent events with a heartbeat, so proxies do not close an idle stream. */
function events(req, res) {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
  res.write(`data: ${JSON.stringify({ type: "hello" })}\n\n`);
  const heartbeat = setInterval(() => res.write(": ping\n\n"), 15_000);
  req.on("close", () => clearInterval(heartbeat));
}

const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url ?? "/", `http://${HOST}`);
  res.setHeader("access-control-allow-origin", process.env.MOCK_APP_ORIGIN ?? "http://127.0.0.1:3310");
  res.setHeader("access-control-allow-credentials", "true");
  if (req.method === "OPTIONS") {
    res.setHeader("access-control-allow-methods", "GET,POST,PUT,PATCH,DELETE");
    res.setHeader("access-control-allow-headers", "content-type,authorization");
    return send(res, 204, null);
  }
  if (ERROR_PATH && pathname === ERROR_PATH) return send(res, 500, { detail: "MOCK_ERROR: simulated server error" });
  if (pathname === "/api/events") return events(req, res);
  const avatar = pathname.match(/^\/avatars\/([^/]+)\.svg$/);
  if (avatar) {
    res.writeHead(200, { "content-type": "image/svg+xml" });
    return res.end(avatarSvg(decodeURIComponent(avatar[1])));
  }
  for (const { method, pattern, names, handler } of routes) {
    const match = req.method === method ? pathname.match(pattern) : null;
    if (!match) continue;
    try {
      const params = Object.fromEntries(names.map((name, index) => [name, decodeURIComponent(match[index + 1])]));
      const result = await handler({ params, body: await readJsonBody(req), req });
      const isResponse = result && typeof result === "object" && "status" in result && "body" in result;
      return send(res, isResponse ? result.status : 200, isResponse ? result.body : result);
    } catch (error) {
      return send(res, error.status ?? 500, { detail: error.message });
    }
  }
  process.stderr.write(`NO_MOCK ${req.method} ${pathname}\n`);
  return send(res, 200, {});
});

server.listen(PORT, HOST, () => console.log(`mock API (${ROLE}) on http://${HOST}:${PORT}`));
