/**
 * Request-handling decisions in src/lib/browser.js that need no browser.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { servesLocally } from "../../src/lib/browser.js";

describe("servesLocally: where upgrade-insecure-requests is stripped (D23)", () => {
  it("is true for http on loopback and private hosts", () => {
    for (const url of ["http://localhost:4173/", "http://127.0.0.1:8080/a", "http://192.168.0.12/", "http://10.0.0.5/"])
      assert.equal(servesLocally(url), true, url);
  });

  it("is false for https and for public hosts, so their CSP stays untouched", () => {
    for (const url of ["https://localhost/", "https://shop.example.com/", "http://shop.example.com/", "not a url"])
      assert.equal(servesLocally(url), false, url);
  });
});
