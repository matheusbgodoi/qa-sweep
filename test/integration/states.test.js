/**
 * States in real browsers: which layer the steps opened, iOS keyboard,
 * focus management, network-boundary data states and expect steps.
 * Fixtures: test/fixtures/pages/states/*, test/fixtures/routes/states.js.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { runStates } from "../../src/commands/states.js";
import { ConfigError, mergeConfig } from "../../src/lib/config.js";
import { rowStatus } from "../../src/lib/report.js";
import { startFixtureServer } from "../fixtures/server.js";

const PHONE = { name: "iphone-se", width: 375, height: 667, dpr: 2, touch: true };
const LAPTOP = { name: "laptop", width: 1366, height: 768, dpr: 1, touch: false };
const silent = () => {};

let server;
before(async () => {
  server = await startFixtureServer();
});
after(() => server.close());

const configFor = (overrides) =>
  mergeConfig({
    baseUrl: server.baseUrl,
    outDir: mkdtempSync(join(tmpdir(), "qa-sweep-states-")),
    screenshots: false,
    networkIdleTimeoutMs: 500,
    settleMs: 100,
    profiles: { states: [PHONE] },
    checks: ["states"],
    ...overrides,
  });

const readRows = (config, engine = "chromium") =>
  JSON.parse(readFileSync(join(config.outDir, `states-${engine}.json`), "utf8"));
const rulesOf = (row) => row.findings.map((f) => f.rule);
const text = (row) => row.findings.map((f) => `${f.rule}: ${f.message}`).join("\n");
const scenario = (name, route, steps, extra = {}) => ({ name, route, steps, ...extra });
const clickText = (label) => [{ click: { text: label } }];
const errorsOf = (row) => row.findings.filter((f) => f.severity === "error");

/** Runs one scenario and returns its rows for every engine (chromium first). */
async function sweep(states, overrides = {}) {
  const config = configFor({ states, ...overrides });
  const code = await runStates(config, { log: silent });
  const engines = overrides.engines ?? ["chromium"];
  return { code, config, rows: engines.flatMap((engine) => readRows(config, engine)) };
}

const hits = async (reset = false) => (await fetch(`${server.baseUrl}/states-api/hits${reset ? "?reset" : ""}`)).json();

describe("states: which layer the steps opened (D17, D72, D18)", () => {
  it("ignores kept-mounted and invisible dialogs: Escape closes the real modal", async () => {
    const { code, rows } = await sweep([scenario("prefs", "/states/escape-fp", clickText("Open modal"))], {
      engines: ["chromium", "webkit"],
      profiles: { states: [PHONE, LAPTOP] },
    });
    for (const row of rows) {
      assert.deepEqual(rulesOf(row), [], `${row.heading}: ${text(row)}`);
      assert.match(row.raw.measurement.target, /div\.modal/);
    }
    assert.equal(code, 0);
  });

  it("does not audit a cookie banner that was already visible instead of the opened accordion", async () => {
    const { code, rows } = await sweep(
      [scenario("shipping", "/states/banner-accordion", clickText("Shipping details"))],
      { engines: ["chromium", "webkit"], profiles: { states: [PHONE, LAPTOP] } },
    );
    for (const row of rows) {
      assert.deepEqual(rulesOf(row), [], `${row.heading}: ${text(row)}`);
      assert.equal(row.raw.measurement.isDialog, false);
      assert.equal(row.raw.escapeCloses, null, "no layer opened, so Escape is not judged");
    }
    assert.equal(code, 0);
  });

  it("measures a Headless UI dialog whose role=dialog root is 0px high", async () => {
    const { code, rows } = await sweep([scenario("delete", "/states/headless-dialog", clickText("Delete account"))]);
    const [row] = rows;
    assert.equal(code, 1);
    assert.equal(row.raw.measurement.isDialog, true);
    assert.match(text(row), /states\/dialog-no-scroll: the dialog is taller than the viewport \(900px > 667px\)/);
    assert.match(
      text(row),
      /states\/unreachable-control: unreachable control in the dialog: button\.confirm «Confirm»/,
    );
  });

  it("reports a click that opened nothing visible as not audited (dialog-not-detected)", async () => {
    const { code, rows } = await sweep([scenario("noop", "/states/noop-trigger", clickText("Open settings"))], {
      profiles: { states: [PHONE, LAPTOP] },
    });
    for (const row of rows) assert.deepEqual(rulesOf(row), ["states/dialog-not-detected"], row.heading);
    assert.equal(code, 1, "warning reaches the default failOn");
  });

  it("flags a full-screen overlay without dialog semantics and still measures it", async () => {
    const { rows } = await sweep([scenario("menu", "/states/fake-overlay", clickText("Menu"))]);
    const [row] = rows;
    assert.match(text(row), /states\/overlay-without-dialog-role: nav#overlay\.overlay\.open .*has no role="dialog"/);
    assert.equal(row.raw.layerKind, "overlay");
    assert.match(text(row), /states\/escape-does-not-close/);
  });

  it("reports Tab moving focus under an open full-screen menu, not a menu that keeps it (D70)", async () => {
    const { rows } = await sweep(
      [
        scenario("escapes", "/states/menu-focus-escape", clickText("Menu")),
        scenario("contained", "/states/menu-focus-contained", clickText("Menu")),
      ],
      { engines: ["chromium", "webkit"], profiles: { states: [PHONE, LAPTOP] } },
    );
    assert.equal(rows.length, 8);
    for (const row of rows) {
      const escapes = row.findings.filter((f) => f.rule === "states/focus-escapes-overlay");
      if (row.route === "/states/menu-focus-contained") {
        assert.deepEqual(escapes, [], `${row.heading}: ${text(row)}`);
        continue;
      }
      assert.equal(escapes.length, 1, `${row.heading}: ${text(row)}`);
      assert.equal(escapes[0].severity, "warning");
      assert.match(escapes[0].message, /Tab moved focus out of the overlay to a «Instagram», hidden under it/);
    }
  });

  it("detects a menu positioned absolute inside a fixed nav: measures it, not the page behind it", async () => {
    const { rows } = await sweep([scenario("menu", "/states/nav-menu", [{ click: { css: "#burger" } }])], {
      engines: ["chromium", "webkit"],
    });
    for (const row of rows) {
      assert.equal(row.raw.layerKind, "overlay", `${row.heading}: ${text(row)}`);
      assert.match(row.raw.measurement.target, /div#menu/, row.heading);
      assert.match(text(row), /states\/overlay-without-dialog-role: div#menu/, row.heading);
      assert.match(text(row), /states\/escape-does-not-close/, row.heading);
      assert.doesNotMatch(text(row), /tap-target.*«[12]»/, "page content behind the menu is not measured");
    }
  });

  it("flags horizontal overflow and page horizontal scroll caused by the opened layer", async () => {
    const { rows } = await sweep([scenario("columns", "/states/wide-dialog", clickText("Show columns"))]);
    const found = rulesOf(rows[0]);
    assert.ok(found.includes("states/page-horizontal-scroll"), text(rows[0]));
    assert.ok(found.includes("states/overflow-x"), text(rows[0]));
  });
});

describe("states: geometry inside the layer (D19, D39)", () => {
  it("applies the WCAG 2.5.8 spacing and in-sentence exceptions like layout; measures no tap targets when no layer opened", async () => {
    const { rows } = await sweep([
      scenario("prefs", "/states/spaced-small", clickText("Open preferences")),
      scenario("faq", "/states/spaced-small", [{ click: { css: "#q1" } }]),
    ]);
    const [prefs, faq] = rows;
    assert.ok(!rulesOf(prefs).includes("states/tap-target"), text(prefs));
    assert.match(text(prefs), /states\/tap-target-advisory: .*button «Opt» 75x16/);
    assert.doesNotMatch(text(prefs), /learn more/, "an inline-block link inside a sentence is part of the text");
    assert.ok(!rulesOf(faq).some((rule) => rule.startsWith("states/tap-target")), text(faq));
  });

  it("checks inline-block and inline-flex buttons, skips links in running text, splits AA from advisory", async () => {
    const { rows } = await sweep([scenario("filters", "/states/tiny-buttons", clickText("Open filters"))]);
    const tap = rows[0].findings.find((f) => f.rule === "states/tap-target");
    assert.equal(tap.severity, "warning");
    // The 18 px dot sits 4 px from the next button: its 24 px circle touches no target (WCAG 2.5.8
    // spacing exception, as layout judges it), so it is advisory only.
    assert.doesNotMatch(tap.message, /button\.dot/);
    assert.match(tap.message, /button\.flexbtn «Flex» \d+x20/);
    assert.match(tap.message, /button\.blockbtn «Block» \d+x20/);
    assert.doesNotMatch(tap.message, /terms/);
    const advisory = rows[0].findings.find((f) => f.rule === "states/tap-target-advisory");
    assert.equal(advisory.severity, "info");
    assert.match(advisory.message, /button\.mid «Mid» \d+x32/);
    assert.match(advisory.message, /button\.dot 18x18/);
    assert.doesNotMatch(advisory.message, /terms|Close/);
  });

  it("does not let a scrollable textarea hide a non-scrolling dialog shell", async () => {
    for (const route of ["/states/dialog-plain", "/states/dialog-textarea"]) {
      const { rows } = await sweep([scenario("feedback", route, clickText("Give feedback"))]);
      const found = text(rows[0]);
      assert.match(found, /states\/dialog-no-scroll/, route);
      assert.match(
        found,
        /states\/unreachable-control: unreachable control in the dialog: button\.send «Send feedback»@761px/,
        route,
      );
    }
  });

  it("passes a native <dialog> that scrolls inside", async () => {
    const { code, rows } = await sweep([
      scenario("terms", "/good-dialog", [{ click: { role: "button", name: "Open terms" } }]),
    ]);
    assert.deepEqual(rulesOf(rows[0]), []);
    assert.equal(code, 0);
  });
});

describe("states: on-screen keyboard (D4, D20)", () => {
  it("finds the iOS bottom-sheet bug: the CSS viewport keeps its size and the action ends behind the keyboard", async () => {
    for (const engine of ["webkit", "chromium"]) {
      const { rows } = await sweep([scenario("note", "/states/ios-sheet", clickText("Add note"))], {
        engines: [engine],
      });
      const covers = rows[0].findings.find((f) => f.rule === "states/keyboard-covers-action");
      assert.ok(covers, `${engine}: ${text(rows[0])}`);
      assert.equal(covers.severity, "error");
      assert.match(covers.message, /button\.confirm «Save note» ends at \d+px/);
      assert.ok(!rulesOf(rows[0]).includes("states/unreachable-control"), "without the keyboard everything fits");
    }
  });

  it("passes the same sheet once it follows visualViewport", async () => {
    const { code, rows } = await sweep([scenario("note", "/states/ios-sheet-fixed", clickText("Add note"))], {
      engines: ["webkit", "chromium"],
    });
    for (const row of rows) assert.deepEqual(rulesOf(row), [], `${row.heading}: ${text(row)}`);
    assert.equal(code, 0);
  });

  it("honours primaryAction", async () => {
    const { rows } = await sweep([
      scenario("note", "/states/ios-sheet", clickText("Add note"), { primaryAction: { css: "#note" } }),
    ]);
    assert.ok(!rulesOf(rows[0]).includes("states/keyboard-covers-action"), "the field itself stays visible");
  });

  it("never simulates a keyboard on a desktop profile or for a dialog without a text field", async () => {
    const { rows } = await sweep(
      [
        scenario("confirm", "/states/confirm-dialog", clickText("Delete project")),
        scenario("note", "/states/ios-sheet", clickText("Add note"), { only: ["laptop"] }),
      ],
      { profiles: { states: [PHONE, LAPTOP] }, engines: ["chromium", "webkit"] },
    );
    for (const row of rows) {
      assert.ok(!rulesOf(row).some((r) => r.startsWith("states/keyboard-")), `${row.heading}: ${text(row)}`);
      assert.deepEqual(errorsOf(row), [], `${row.heading}: ${text(row)}`);
    }
  });

  it("keeps the 1.0 layout-viewport emulation behind keyboard: layout-viewport", async () => {
    const { rows } = await sweep([
      scenario("feedback", "/states/dialog-plain", clickText("Give feedback"), { keyboard: "layout-viewport" }),
    ]);
    assert.match(text(rows[0]), /states\/keyboard-hides-action: .*button\.send «Send feedback»/);
    assert.ok(!rulesOf(rows[0]).includes("states/keyboard-covers-action"));
  });

  it("keyboard: off disables the keyboard pass", async () => {
    const { rows } = await sweep([scenario("note", "/states/ios-sheet", clickText("Add note"), { keyboard: "off" })]);
    assert.deepEqual(rulesOf(rows[0]), []);
  });
});

describe("states: triggers (D40, G128)", () => {
  it("uses the first VISIBLE match for text and css targets", async () => {
    const { code, rows } = await sweep([
      scenario("by-text", "/states/dup-trigger", clickText("Open menu")),
      scenario("by-css", "/states/dup-trigger", [{ click: { css: ".menu-btn" } }]),
    ]);
    for (const row of rows) assert.deepEqual(rulesOf(row), [], `${row.heading}: ${text(row)}`);
    assert.equal(code, 0);
  });

  it("says how many elements matched when none is visible, and when none matched", async () => {
    const { rows } = await sweep([
      scenario("hidden", "/states/dup-trigger", [{ click: { css: "nav .menu-btn" } }]),
      scenario("missing", "/states/dup-trigger", [{ click: { css: ".nope" } }]),
    ]);
    const [hidden, missing] = rows;
    assert.match(
      text(hidden),
      /states\/not-triggered: .*step 1: css "nav \.menu-btn" matched 1 element\(s\), none visible.*NOT audited/,
    );
    assert.match(text(missing), /states\/not-triggered: .*step 1: no element matched css "\.nope"/);
    assert.equal(rowStatus(hidden), "not-audited");
    assert.equal(hidden.raw.escapeCloses, null, "a state that never opened is not measured");
    assert.equal(hidden.raw.measurement, null);
  });
});

describe("states: focus management (G14)", () => {
  const engines = ["chromium", "webkit"];
  const profiles = { states: [LAPTOP] };

  it("passes a modal that moves focus in and restores it on Escape", async () => {
    const { code, rows } = await sweep([scenario("invite", "/states/focus-trap-good", clickText("Invite member"))], {
      engines,
      profiles: { states: [LAPTOP, PHONE] },
    });
    for (const row of rows) assert.deepEqual(rulesOf(row), [], `${row.heading}: ${text(row)}`);
    assert.equal(code, 0);
  });

  it("flags focus left outside a modal", async () => {
    const { rows } = await sweep([scenario("unfocused", "/states/focus-trap-bad", clickText("Open unfocused"))], {
      engines,
      profiles,
    });
    for (const row of rows) {
      const found = row.findings.find((f) => f.rule === "states/focus-not-in-dialog");
      assert.ok(found, `${row.heading}: ${text(row)}`);
      assert.equal(found.severity, "error");
      assert.ok(!rulesOf(row).includes("states/focus-not-restored"), "focus never left the trigger");
    }
  });

  it("flags focus not restored to the trigger after Escape", async () => {
    const { rows } = await sweep([scenario("norestore", "/states/focus-trap-bad", clickText("Open no restore"))], {
      engines,
      profiles,
    });
    for (const row of rows) {
      assert.match(
        text(row),
        /states\/focus-not-restored: after Escape closed the dialog, focus did not return to text "Open no restore"/,
        row.heading,
      );
      assert.ok(!rulesOf(row).includes("states/focus-not-in-dialog"));
    }
  });

  it("flags focus that falls to <body> after an action", async () => {
    const { rows } = await sweep([scenario("archive", "/states/focus-lost", clickText("Archive"))], {
      engines,
      profiles,
    });
    for (const row of rows) assert.deepEqual(rulesOf(row), ["states/focus-lost"], `${row.heading}: ${text(row)}`);
  });

  it("flags one Escape that closes every nested layer", async () => {
    const { rows } = await sweep(
      [
        scenario("color", "/states/nested-escape", [
          { click: { text: "Your account" } },
          { click: { text: "Choose color" } },
        ]),
      ],
      { engines, profiles },
    );
    for (const row of rows) {
      assert.match(row.raw.measurement.target, /div#inner/, "the topmost layer is measured");
      const found = row.findings.find((f) => f.rule === "states/escape-closed-too-much");
      assert.ok(found, `${row.heading}: ${text(row)}`);
      assert.match(found.message, /closed 2 layers/);
    }
  });

  it("does not call focus lost when the trigger navigated to another document", async () => {
    const { code, rows } = await sweep([scenario("next", "/states/link-nav", clickText("Next page"))], {
      engines,
      profiles,
    });
    for (const row of rows) assert.deepEqual(rulesOf(row), [], `${row.heading}: ${text(row)}`);
    assert.equal(code, 0);
  });

  it("expectFocus: false skips the focus rules", async () => {
    const { rows } = await sweep(
      [scenario("unfocused", "/states/focus-trap-bad", clickText("Open unfocused"), { expectFocus: false })],
      { profiles },
    );
    assert.deepEqual(rulesOf(rows[0]), []);
  });
});

describe("states: network-boundary data states (G96, G10, L11)", () => {
  it("audits the error state of a mocked API 500 without sending the request", async () => {
    await hits(true);
    const { code, rows } = await sweep([
      scenario("members-error", "/states/list-api", [{ expect: { text: "Could not load members" } }], {
        network: [{ url: "**/states-api/members", status: 500, json: { error: "boom" } }],
      }),
    ]);
    const [row] = rows;
    assert.deepEqual(rulesOf(row), [], `${text(row)}`);
    assert.equal(rowStatus(row), "audited");
    assert.equal(row.variant, "mocked: 1 route(s)");
    assert.match(row.heading, /members-error \(\/states\/list-api\) \[mocked: 1 route\(s\)\] @ iphone-se, chromium/);
    assert.deepEqual(await hits(), {}, "the mocked endpoint received no request");
    assert.equal(code, 0);
  });

  it("transforms the real response: empty, many and worst", async () => {
    await hits(true);
    const { code, rows } = await sweep([
      scenario("empty", "/states/list-api", [{ expect: { text: "No members yet" } }], {
        network: [{ url: "**/states-api/members", transform: "empty" }],
      }),
      scenario("many", "/states/list-api", [{ expect: { visible: { css: "li:nth-child(200)" } } }], {
        network: [{ url: "**/states-api/members", transform: "many:200" }],
      }),
      scenario("worst", "/states/list-api", [{ expect: { text: "Maximiliana Konstantinopoulou" } }], {
        network: [{ url: "**/states-api/members", transform: "worst" }],
      }),
    ]);
    const [empty, many, worst] = rows;
    assert.deepEqual(rulesOf(empty), [], text(empty));
    assert.deepEqual(rulesOf(many), [], text(many));
    // The unbreakable worst-case email widens the list: the data state reaches the layout rules.
    assert.deepEqual(rulesOf(worst), ["states/page-horizontal-scroll", "states/overflow-x"], text(worst));
    assert.deepEqual(await hits(), { GET: 3 }, "each transform issued the page's own GET exactly once");
    assert.equal(code, 1);
  });

  it("matches a mock by method and never sends the write", async () => {
    await hits(true);
    const { rows } = await sweep([
      scenario(
        "invite",
        "/states/list-api",
        [{ click: { text: "Invite" } }, { expect: { text: "Invite answered 202" } }],
        {
          network: [{ url: "**/states-api/members", method: "POST", status: 202, json: { ok: true } }],
        },
      ),
    ]);
    assert.deepEqual(rulesOf(rows[0]), [], text(rows[0]));
    assert.deepEqual(await hits(), { GET: 1 }, "only the page's unmocked GET reached the server, never the POST");
  });

  it("aborts requests and goes offline", async () => {
    const { rows } = await sweep([
      scenario("aborted", "/states/list-api", [{ expect: { text: "Could not load members" } }], {
        network: [{ url: "**/states-api/members", abort: true }],
      }),
      scenario("offline", "/states/list-api", [
        { offline: true },
        { click: { text: "Reload" } },
        { expect: { text: "Could not load members" } },
      ]),
    ]);
    // Induced failures (an aborted mock, the offline step) are the state under test, not findings.
    for (const row of rows) assert.deepEqual(rulesOf(row), [], `${row.heading}: ${text(row)}`);
  });

  it("reads jsonFile mocks", async () => {
    const dir = mkdtempSync(join(tmpdir(), "qa-sweep-mock-"));
    const file = join(dir, "one.json");
    writeFileSync(file, JSON.stringify({ members: [{ id: 9, name: "Only Member", email: "only@example.com" }] }));
    const { rows } = await sweep([
      scenario("file", "/states/list-api", [{ expect: { text: "Only Member" } }], {
        network: [{ url: "**/states-api/members", jsonFile: file }],
      }),
    ]);
    assert.deepEqual(rulesOf(rows[0]), [], text(rows[0]));
  });

  it("flags a skeleton whose height differs from the loaded content, not one that matches", async () => {
    const network = [{ url: "**/states-api/members", delayMs: 2500 }];
    const { rows } = await sweep([
      scenario("bad", "/states/slow-skeleton", [], { network }),
      scenario("good", "/states/slow-skeleton-good", [], { network }),
    ]);
    const [bad, good] = rows;
    assert.match(
      text(bad),
      /states\/skeleton-mismatch: main was \d+px tall while loading and \d+px once the data arrived/,
    );
    assert.ok(!rulesOf(good).includes("states/skeleton-mismatch"), text(good));
  });
});

describe("states: expect steps (G116)", () => {
  it("stops at the first failing expectation, keeps the row audited and skips the rest", async () => {
    const { code, rows } = await sweep([
      scenario("save", "/states/list-api", [{ expect: { text: "Saved" } }, { click: { text: "No such button" } }]),
    ]);
    const [row] = rows;
    const failed = row.findings.find((f) => f.rule === "states/expectation-failed");
    assert.match(failed.message, /stopped at step 1: expected the text "Saved" to be visible — the remaining steps/);
    assert.equal(failed.target, "step-1");
    assert.ok(!rulesOf(row).includes("states/not-triggered"), "step 2 never ran");
    assert.equal(rowStatus(row), "audited");
    assert.equal(row.raw.measurement, null);
    assert.equal(code, 1);
  });

  it("checks url, visible and hidden", async () => {
    const { rows } = await sweep([
      scenario("ok", "/states/list-api", [
        { expect: { url: "/states/*", visible: { role: "heading", name: "Members" }, hidden: { css: "#nothing" } } },
      ]),
      scenario("bad-url", "/states/list-api", [{ expect: { url: "/orders/**" } }]),
    ]);
    assert.deepEqual(rulesOf(rows[0]), [], text(rows[0]));
    assert.match(text(rows[1]), /expected the route to match \/orders\/\*\*, got \/states\/list-api/);
  });
});

describe("states: scroll lock and interaction latency (G100, G63, G103)", () => {
  it("flags content that shifts when the scroll lock removes a classic scrollbar", async () => {
    const { rows } = await sweep(
      [
        scenario("share", "/states/scroll-lock", clickText("Share")),
        scenario("share-good", "/states/scroll-lock-good", clickText("Share")),
      ],
      { profiles: { states: [LAPTOP] } },
    );
    const [bad, good] = rows;
    assert.match(text(bad), /states\/scroll-lock-shift: opening the layer moved main sideways by [\d.]+px/);
    assert.deepEqual(rulesOf(good), [], text(good));
  });

  it("never reports a scroll-lock shift without classic scrollbars", async () => {
    const { rows } = await sweep([scenario("share", "/states/scroll-lock", clickText("Share"))], {
      profiles: { states: [LAPTOP] },
      classicScrollbars: false,
    });
    assert.deepEqual(rulesOf(rows[0]), [], text(rows[0]));
  });

  it("records interaction latency and reports a slow click (Chromium, workers=1)", async () => {
    const { rows } = await sweep([scenario("report", "/states/slow-click", clickText("Open report"))]);
    const [row] = rows;
    const slow = row.findings.find((f) => f.rule === "states/interaction-latency");
    assert.ok(slow, text(row));
    assert.equal(slow.severity, "error");
    assert.match(slow.message, /step 1 click text "Open report" took \d+ ms to paint .*lab measurement, not field INP/);
    assert.ok(row.metrics.interactions[0].durationMs >= 500);
  });

  it("keeps latency as metrics only when workers > 1", async () => {
    const { rows } = await sweep([scenario("report", "/states/slow-click", clickText("Open report"))], { workers: 2 });
    assert.ok(!rulesOf(rows[0]).includes("states/interaction-latency"));
    assert.ok(rows[0].metrics.interactions.length > 0);
  });
});

describe("states: --only and states[].only (D57)", () => {
  it("rejects an --only name that matches no state, listing the valid ones", async () => {
    const config = configFor({ states: [scenario("menu", "/states/dup-trigger", clickText("Open menu"))] });
    await assert.rejects(runStates(config, { only: ["menu-typo"], log: silent }), (error) => {
      assert.ok(error instanceof ConfigError);
      assert.match(error.message, /no state named "menu-typo".*States in the config: menu/);
      return true;
    });
  });

  it("rejects a scenario whose only names no profile", async () => {
    const config = configFor({
      states: [scenario("menu", "/states/dup-trigger", clickText("Open menu"), { only: ["iphone-15"] })],
    });
    await assert.rejects(runStates(config, { log: silent }), /states "menu": only names no profile: iphone-15/);
  });
});
