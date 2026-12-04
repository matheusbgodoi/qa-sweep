/**
 * States fixture routes: a small members API for network-mock tests, and a
 * per-method hit counter so tests can prove that mocks never reach the server.
 * All data is synthetic (example.com addresses, invented names).
 */
const MEMBERS = Object.freeze({
  members: [
    { id: 1, name: "Ada Example", email: "ada@example.com", role: "Owner", projectCount: 3 },
    { id: 2, name: "Ben Sample", email: "ben@example.com", role: "Editor", projectCount: 1 },
    { id: 3, name: "Cy Placeholder", email: "cy@example.com", role: "Viewer", projectCount: 0 },
  ],
  total: 3,
});

let hits = {};

const json = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};

/** @type {(req: any, res: any, url: URL) => boolean} */
export default function statesRoutes(req, res, url) {
  if (url.pathname === "/states-api/members") {
    hits[req.method] = (hits[req.method] ?? 0) + 1;
    if (req.method === "POST") json(res, 201, { invited: true });
    else json(res, 200, MEMBERS);
    return true;
  }
  if (url.pathname === "/states-api/hits") {
    // Test-only counter: `?reset` zeroes it.
    if (url.searchParams.has("reset")) hits = {};
    json(res, 200, hits);
    return true;
  }
  return false;
}
