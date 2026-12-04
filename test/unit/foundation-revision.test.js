import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SetupError } from "../../src/lib/browser.js";
import { verifyRevision } from "../../src/lib/command.js";
import { mergeConfig } from "../../src/lib/config.js";

const BASE = "https://app.example.com";
const respond = (body, headers = {}) => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(body, { status: 200, headers });
  };
  return { fetchImpl, calls };
};

describe("verifyRevision", () => {
  it("does nothing without expectRevision", async () => {
    const { fetchImpl, calls } = respond("{}");
    await verifyRevision({}, mergeConfig({ baseUrl: BASE }), fetchImpl);
    assert.equal(calls.length, 0);
  });

  it("accepts the expected JSON value and checks once per run", async () => {
    const config = mergeConfig({
      baseUrl: BASE,
      expectRevision: { url: "/version.json", json: "build.sha", equals: "abc123" },
    });
    const { fetchImpl, calls } = respond(JSON.stringify({ build: { sha: "abc123" } }));
    const run = {};
    await verifyRevision(run, config, fetchImpl);
    await verifyRevision(run, config, fetchImpl);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, `${BASE}/version.json`);
    assert.equal(calls[0].init.method, "GET");
  });

  it("fails with SetupError naming both builds when the header differs", async () => {
    const config = mergeConfig({
      baseUrl: BASE,
      expectRevision: { url: "/", header: "x-build", equals: "abc123" },
    });
    const { fetchImpl } = respond("ok", { "x-build": "old999" });
    await assert.rejects(verifyRevision({}, config, fetchImpl), (error) => {
      assert.ok(error instanceof SetupError);
      assert.equal(error.message, `Wrong build: expected abc123, got old999 at ${BASE}/`);
      return true;
    });
  });
});
