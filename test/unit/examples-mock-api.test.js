import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { after, before, describe, it } from "node:test";

const SCRIPT = new URL("../../examples/mock-api.mjs", import.meta.url).pathname;

/** A free local port (never 3000). */
const freePort = () =>
  new Promise((done) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => done(port));
    });
  });

async function startMock(env) {
  const port = await freePort();
  const child = spawn(process.execPath, [SCRIPT], { env: { ...process.env, PORT: String(port), ...env } });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  await new Promise((done, fail) => {
    child.stdout.once("data", done);
    child.once("exit", (code) => fail(new Error(`mock exited ${code}: ${stderr}`)));
  });
  return { url: (path) => `http://127.0.0.1:${port}${path}`, stop: () => child.kill(), stderr: () => stderr };
}

describe("examples/mock-api.mjs (synthetic data only)", () => {
  let mock;
  before(async () => {
    mock = await startMock({ MOCK_ROLE: "customer", MOCK_ERROR: "/api/billing" });
  });
  after(() => mock.stop());

  it("serves synthetic lists with layout-breaking extremes and example.test addresses only", async () => {
    const items = await (await fetch(mock.url("/api/items"))).json();
    assert.equal(items.length, 24);
    assert.ok(items.some((item) => item.name.length >= 90));
    assert.ok(items.some((item) => item.count >= 10_000));
    assert.ok(items.every((item) => item.email.endsWith("@example.test")));
  });

  it("answers 204 without a body, 403 for another role, 500 on demand, and logs unmocked routes", async () => {
    const deleted = await fetch(mock.url("/api/items/item-1"), { method: "DELETE" });
    assert.equal(deleted.status, 204);
    assert.equal(await deleted.text(), "");
    assert.equal((await fetch(mock.url("/api/admin/users"))).status, 403);
    assert.equal((await fetch(mock.url("/api/billing"))).status, 500);
    assert.equal((await fetch(mock.url("/api/unknown"))).status, 200);
    assert.match(mock.stderr(), /NO_MOCK GET \/api\/unknown/);
  });

  it("serves avatars from its own origin as SVG", async () => {
    const response = await fetch(mock.url("/avatars/AN.svg"));
    assert.equal(response.headers.get("content-type"), "image/svg+xml");
    assert.match(await response.text(), /^<svg/);
  });
});
