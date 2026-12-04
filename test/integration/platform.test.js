/**
 * Platform behaviour end to end: unattended login (D52, G20) and merging
 * sliced runs (G12).
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { main } from "../../src/cli.js";
import { PLATFORM_CREDENTIALS } from "../fixtures/routes/platform.js";
import { startFixtureServer } from "../fixtures/server.js";

const BIN = fileURLToPath(new URL("../../bin/qa-sweep.js", import.meta.url));
const LAPTOP = { name: "laptop", width: 1366, height: 768, dpr: 1, touch: false };
const placeholder = (name) => ["$", "{", name, "}"].join("");

let server;
before(async () => {
  server = await startFixtureServer();
});
after(() => server.close());

const capture = () => {
  const lines = [];
  return { lines, log: (line) => lines.push(line), text: () => lines.join("\n") };
};
const tmp = () => mkdtempSync(join(tmpdir(), "qa-sweep-platform-"));
const credentialsEnv = {
  ...process.env,
  QA_PLATFORM_EMAIL: PLATFORM_CREDENTIALS.email,
  QA_PLATFORM_PASSWORD: PLATFORM_CREDENTIALS.password,
};

/** A project folder with a config file; `login` steps are scoped to form#login unless replaced. */
function project({ steps, extra = {} } = {}) {
  const cwd = tmp();
  const config = {
    baseUrl: server.baseUrl,
    engines: ["chromium"],
    screenshots: false,
    networkIdleTimeoutMs: 300,
    settleMs: 50,
    failOn: "error",
    reporters: ["html"],
    profiles: { chromium: [LAPTOP] },
    auth: {
      login: {
        route: "/platform/login",
        steps: steps ?? [
          { fill: { css: "form#login input[name=email]" }, value: placeholder("QA_PLATFORM_EMAIL") },
          { fill: { css: "form#login input[name=password]" }, value: placeholder("QA_PLATFORM_PASSWORD") },
          { click: { css: "form#login button[type=submit]" } },
        ],
        success: { notPath: "/platform/login", selector: "[data-signed-in]" },
        timeoutMs: 5000,
        stateFile: ".auth/login.json",
      },
    },
    ...extra,
  };
  writeFileSync(join(cwd, "qa-sweep.config.json"), JSON.stringify(config, null, 2));
  return cwd;
}

describe("login without a terminal (D52)", () => {
  it("exits 2 within 2 s with guidance when stdin is /dev/null and no unattended option is given", async () => {
    const cwd = tmp();
    const started = Date.now();
    const child = spawn(process.execPath, [BIN, "login", server.baseUrl], { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
    });
    const code = await new Promise((done) => child.on("close", done));
    assert.equal(code, 2, output);
    assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
    assert.match(output, /--scripted/);
    assert.match(output, /--until-url/);
    assert.match(output, /--until-cookie/);
    assert.ok(!existsSync(join(cwd, ".auth")), "nothing written");
  });
});

describe("interrupting a run", () => {
  for (const [signal, expected] of [
    ["SIGTERM", 143],
    ["SIGINT", 130],
  ])
    it(`${signal} stops the sweep within a few seconds (exit ${expected}), with no browser relaunch`, async () => {
      const cwd = tmp();
      const config = {
        baseUrl: server.baseUrl,
        engines: ["chromium"],
        routes: Array.from({ length: 20 }, (_, i) => `/slow?ms=1500&n=${i}`),
        screenshots: false,
        networkIdleTimeoutMs: 300,
        settleMs: 50,
        reporters: [],
        screen: { minTextChars: 0 },
        profiles: { chromium: [LAPTOP] },
      };
      writeFileSync(join(cwd, "qa-sweep.config.json"), JSON.stringify(config));
      const child = spawn(process.execPath, [BIN, "layout"], { cwd, stdio: ["ignore", "pipe", "pipe"] });
      let output = "";
      let errors = "";
      child.stdout.on("data", (chunk) => {
        output += chunk;
      });
      child.stderr.on("data", (chunk) => {
        errors += chunk;
      });
      const closed = new Promise((done) => child.on("close", (code) => done(code)));
      await new Promise((done) => setTimeout(done, 3000));
      const sent = Date.now();
      child.kill(signal);
      const code = await Promise.race([closed, new Promise((done) => setTimeout(() => done("still running"), 8000))]);
      if (code === "still running") child.kill("SIGKILL");
      assert.equal(code, expected, output);
      assert.ok(Date.now() - sent < 6000, `took ${Date.now() - sent} ms`);
      assert.match(errors, new RegExp(`✗ Interrupted \\(${signal}\\): closing the browsers`), errors);
      assert.doesNotMatch(`${output}\n${errors}`, /Internal error|qa-sweep bug/, "a cancel is not a crash");
    });
});

describe("login --scripted (G20)", () => {
  it("signs in through the scoped form, writes a 0600 state file, and a layout run with it is audited", async () => {
    const cwd = project();
    const login = capture();
    assert.equal(await main(["login", "--scripted"], { log: login.log, cwd, env: credentialsEnv }), 0, login.text());
    const stateFile = join(cwd, ".auth/login.json");
    assert.ok(existsSync(stateFile));
    assert.equal(statSync(stateFile).mode & 0o777, 0o600, "owner-only permissions");
    const state = JSON.parse(readFileSync(stateFile, "utf8"));
    assert.ok(state.cookies.some((cookie) => cookie.name === "qa_platform_session"));
    assert.doesNotMatch(login.text(), new RegExp(PLATFORM_CREDENTIALS.password), "credentials never logged");

    const signedIn = capture();
    const args = ["layout", "--routes", "/platform/home", "--out", "signed-in"];
    assert.equal(
      await main([...args, "--storage-state", ".auth/login.json"], { log: signedIn.log, cwd, env: credentialsEnv }),
      0,
      signedIn.text(),
    );
    const [row] = JSON.parse(readFileSync(join(cwd, "signed-in/layout-chromium.json"), "utf8"));
    assert.equal(row.status, "audited", JSON.stringify(row.findings));

    const anonymous = capture();
    await main(["layout", "--routes", "/platform/home", "--out", "anonymous"], {
      log: anonymous.log,
      cwd,
      env: credentialsEnv,
    });
    const [bounced] = JSON.parse(readFileSync(join(cwd, "anonymous/layout-chromium.json"), "utf8"));
    assert.equal(bounced.status, "not-audited", "control: without the session the route bounces to /platform/login");
  });

  it("fails (exit 2) instead of saving a useless session when an unscoped target hits the sign-up form", async () => {
    const cwd = project({
      steps: [
        { fill: { css: "input[name=email]" }, value: placeholder("QA_PLATFORM_EMAIL") },
        { fill: { css: "input[name=password]" }, value: placeholder("QA_PLATFORM_PASSWORD") },
        { click: { css: "button[type=submit]" } },
      ],
    });
    const out = capture();
    assert.equal(await main(["login", "--scripted"], { log: out.log, cwd, env: credentialsEnv }), 2);
    assert.match(out.text(), /Scripted login did not succeed/);
    assert.match(out.text(), /scoped to the sign-in form/);
    assert.ok(!existsSync(join(cwd, ".auth/login.json")), "no partial state file");
  });

  it("refuses a literal password typed into the config file, without printing it", async () => {
    const cwd = project({
      steps: [
        { fill: { css: "form#login input[name=email]" }, value: placeholder("QA_PLATFORM_EMAIL") },
        { fill: { css: "form#login input[name=password]" }, value: PLATFORM_CREDENTIALS.password },
        { click: { css: "form#login button[type=submit]" } },
      ],
    });
    const out = capture();
    assert.equal(await main(["login", "--scripted"], { log: out.log, cwd, env: credentialsEnv }), 2);
    assert.match(out.text(), /literal value/);
    assert.doesNotMatch(out.text(), new RegExp(PLATFORM_CREDENTIALS.password));
    assert.ok(!existsSync(join(cwd, ".auth/login.json")));
  });

  it("--scripted without auth.login is a config error", async () => {
    const cwd = tmp();
    const out = capture();
    assert.equal(await main(["login", server.baseUrl, "--scripted"], { log: out.log, cwd }), 2);
    assert.match(out.text(), /auth\.login/);
  });
});

describe("merge of sliced runs (G12)", () => {
  it("two layout slices with their own --out merge into one complete report", async () => {
    const cwd = project({ extra: { routes: ["/clean", "/broken"] } });
    for (const [route, out] of [
      ["/clean", "slice-1"],
      ["/broken", "slice-2"],
    ])
      await main(["layout", "--routes", route, "--out", out, "--fail-on", "never"], {
        ...capture(),
        cwd,
        env: credentialsEnv,
      });
    const sliced = JSON.parse(readFileSync(join(cwd, "slice-1/results.json"), "utf8"));
    assert.equal(sliced.coverage.partial, true);

    const out = capture();
    await main(["merge", "slice-1", "slice-2", "--out", "merged"], { log: out.log, cwd, env: {} });
    const merged = JSON.parse(readFileSync(join(cwd, "merged/results.json"), "utf8"));
    assert.deepEqual(
      merged.sections[0].rows.map((row) => row.route),
      ["/clean", "/broken"],
    );
    assert.equal(merged.coverage.routesRun, 2);
    assert.equal(merged.coverage.partial, false, out.text());
    assert.ok(existsSync(join(cwd, "merged/index.html")));
  });
});
