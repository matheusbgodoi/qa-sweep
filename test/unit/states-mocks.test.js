import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { ConfigError } from "../../src/lib/config.js";
import { loadNetworkMocks, transformJson } from "../../src/lib/network-mocks.js";
import { WORST_CASE } from "../../src/lib/worst-case-data.js";

const MEMBERS = Object.freeze({
  members: [
    { id: 1, uuid: "3f2a9c4e-1b7d-4c8e-9f0a-6d5e4c3b2a19", name: "Ada", email: "ada@example.com", projectCount: 3 },
    { id: 2, uuid: "5b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e", name: "Ben", email: "ben@example.com", projectCount: 1 },
  ],
  total: 2,
  tags: ["a", "b"],
});

describe("transformJson", () => {
  it("empty: every outermost array becomes []", () => {
    assert.deepEqual(transformJson(MEMBERS, "empty"), { members: [], total: 2, tags: [] });
    assert.deepEqual(transformJson([1, 2], "empty"), []);
  });

  it("one: keeps the first item of every outermost array", () => {
    const one = transformJson(MEMBERS, "one");
    assert.deepEqual(one.members, [MEMBERS.members[0]]);
    assert.deepEqual(one.tags, ["a"]);
  });

  it("many:N repeats the items with unique id, uuid and string ids", () => {
    const many = transformJson(MEMBERS, "many:5");
    assert.equal(many.members.length, 5);
    assert.deepEqual(
      many.members.map((m) => m.id),
      [1, 2, 3, 4, 5],
    );
    assert.equal(new Set(many.members.map((m) => m.uuid)).size, 5);
    assert.match(many.members[4].uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(many.members[2].name, "Ada", "items cycle");
    const strings = transformJson([{ id: "m" }], "many:3");
    assert.deepEqual(
      strings.map((m) => m.id),
      ["m-1", "m-2", "m-3"],
    );
    assert.deepEqual(transformJson({ items: [] }, "many:10"), { items: [] }, "nothing to repeat");
  });

  it("worst: replaces names, emails and counters by key, rotating across rows, and keeps ids", () => {
    const worst = transformJson(MEMBERS, "worst");
    assert.equal(worst.members[0].name, WORST_CASE.nameLong[0]);
    assert.equal(worst.members[1].name, WORST_CASE.nameShort[0], "the second row gets a different failure");
    assert.equal(worst.members[0].email, WORST_CASE.email[0]);
    assert.equal(worst.members[0].projectCount, 1_000_000);
    assert.equal(worst.members[1].projectCount, 0);
    assert.equal(worst.members[0].id, 1);
    assert.equal(worst.members[0].uuid, MEMBERS.members[0].uuid);
    assert.equal(worst.total, 1_000_000);
  });

  it("worst: never points an image field at another host", () => {
    const worst = transformJson(
      { avatarUrl: "/a.png", photo: "x", website: "https://example.org", cover: "/c.jpg?x=1", url: "/i.webp" },
      "worst",
    );
    assert.equal(worst.avatarUrl, "/a.png");
    assert.equal(worst.url, "/i.webp");
    assert.equal(worst.website, WORST_CASE.url[0]);
  });

  it("does not mutate its input and rejects an unknown transform", () => {
    const input = structuredClone(MEMBERS);
    transformJson(input, "worst");
    transformJson(input, "many:3");
    assert.deepEqual(input, MEMBERS);
    assert.throws(() => transformJson(input, "lots"), /Unknown transform: lots/);
  });
});

describe("loadNetworkMocks", () => {
  it("replaces jsonFile with its parsed content", () => {
    const dir = mkdtempSync(join(tmpdir(), "qa-sweep-mocks-"));
    const file = join(dir, "empty.json");
    writeFileSync(file, '{"members":[]}');
    assert.deepEqual(loadNetworkMocks([{ url: "**/api", jsonFile: file, status: 200 }]), [
      { url: "**/api", status: 200, json: { members: [] } },
    ]);
    assert.deepEqual(loadNetworkMocks(undefined), []);
  });

  it("fails as a config error when the file is missing or not JSON", () => {
    const dir = mkdtempSync(join(tmpdir(), "qa-sweep-mocks-"));
    const bad = join(dir, "bad.json");
    writeFileSync(bad, "{nope");
    for (const jsonFile of [join(dir, "missing.json"), bad])
      assert.throws(
        () => loadNetworkMocks([{ url: "**/api", jsonFile }]),
        (error) => {
          assert.ok(error instanceof ConfigError);
          assert.match(error.message, /network mock \*\*\/api: cannot read jsonFile/);
          return true;
        },
      );
  });
});
