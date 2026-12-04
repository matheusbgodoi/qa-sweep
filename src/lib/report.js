import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { playwrightInfo } from "./browser.js";
import { CLI_SCOPE, ConfigError } from "./config.js";
import { renderHtmlReport } from "./html-report.js";
import { applyRuleOverrides, isRunRule, RULES, reachesFailLevel, severityRank } from "./rules.js";
import { routeFromUrl, safeOrigin } from "./urls.js";

/**
 * @typedef {import("./rules.js").Finding & { isNew?: boolean }} ReportedFinding
 * @typedef {{ heading: string, route?: string, state?: string, variant?: string, profile?: string, engine?: string,
 *   url?: string, status?: "audited"|"not-audited"|"failed", findings: ReportedFinding[], screenshots?: string[],
 *   blockedOrigins?: string[], raw?: unknown }} Row
 *   `state`: states scenario name; `variant`: pseudo-locale / worst-case / mocked variant of the same screen.
 * @typedef {{ rowKey: string, rule: string, target?: string, message: string }} ResolvedFinding
 * @typedef {{ command: string, name: string, title: string, rows: Row[], resolved?: ResolvedFinding[] }} Section
 * @typedef {{ config: Record<string, any>, sections: Section[], startedAt: Date, version: string }} Run
 */

/**
 * @param {Record<string, any>} config
 * @param {string} [version]
 * @returns {Run}
 */
export function createRun(config, version = "0.0.0") {
  return { config, sections: [], startedAt: new Date(), version };
}

/** Marks the start of a check: the next recorded section is timed from here. */
export function beginSection(run) {
  run.sectionClock = new Date();
}

/**
 * Applies rule overrides and the baseline, stamps each row's status and the
 * section's timing, writes `<name>.md` / `<name>.json`, prints the failing
 * rows and records the section in the run.
 *
 * @param {Run} run
 * @param {Section} section
 * @param {(line: string) => void} log
 */
export function recordSection(run, section, log = console.log) {
  const { config } = run;
  const baseline = baselineFor(run);
  const rows = section.rows.map((row) => {
    const findings = applyRuleOverrides(row.findings, config.rules).map((f) =>
      baseline ? { ...f, isNew: !baseline.prints.has(fingerprint(section.command, row, f, config.baseUrl)) } : f,
    );
    return { ...row, status: rowStatus({ findings }), findings };
  });
  const resolved = baseline ? resolvedFindings(section.command, rows, baseline, config.baseUrl) : undefined;
  const startedAt = run.sectionClock ?? new Date();
  const finishedAt = new Date();
  run.sectionClock = finishedAt;
  run.sections.push({
    ...section,
    rows,
    ...(resolved ? { resolved } : {}),
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    durationMs: finishedAt.getTime() - startedAt.getTime(),
  });

  mkdirSync(config.outDir, { recursive: true });
  const failing = rows.filter((row) => row.findings.length > 0);
  for (const row of failing) {
    log(`\n✗ ${row.heading}`);
    for (const f of sortBySeverity(row.findings))
      log(`   ${icon(f.severity)} ${f.message}${f.isNew ? "  [new]" : ""}  (${f.rule})`);
  }
  if (resolved?.length) log(`\n✓ ${resolved.length} finding(s) resolved since baseline`);
  const notAudited = rows.filter((row) => row.status !== "audited").length;
  const summary =
    `${failing.length === 0 ? "✓" : "✗"} ${section.title}: ${rows.length - failing.length}/${rows.length} clean.` +
    (notAudited ? ` ${notAudited} screen(s) NOT audited.` : "");
  log(`\n${summary} Report: ${join(config.outDir, `${section.name}.md`)}`);
  writeFileSync(join(config.outDir, `${section.name}.json`), JSON.stringify(rows, null, 2));
  writeFileSync(join(config.outDir, `${section.name}.md`), renderSectionMarkdown(section.title, summary, failing));
  return { total: rows.length, failing: failing.length, exitCode: exitCodeFor(rows, config) };
}

/**
 * Writes the run-wide outputs (results.json, index.html, junit.xml, SARIF,
 * GitHub annotations and job summary) and returns the run's exit code:
 * 2 when most screens were not audited (session missing or expired?).
 *
 * @param {Run} run
 * @param {{ log?: (line: string) => void, env?: Record<string, string | undefined> }} [io]
 */
export function finalizeRun(run, { log = console.log, env = process.env } = {}) {
  const { config } = run;
  if (run.sections.length === 0) return 0;
  mkdirSync(config.outDir, { recursive: true });
  const allRows = run.sections.flatMap((s) => s.rows);
  const totals = countFindings(allRows, { resolved: run.sections.reduce((n, s) => n + (s.resolved?.length ?? 0), 0) });
  const coverage = coverageOf(run, totals);
  const provenance = provenanceOf(run);

  writeFileSync(
    join(config.outDir, "results.json"),
    JSON.stringify(
      {
        tool: "qa-sweep",
        version: run.version,
        startedAt: run.startedAt.toISOString(),
        finishedAt: new Date().toISOString(),
        baseUrl: config.baseUrl,
        failOn: config.failOn,
        totals,
        coverage,
        provenance,
        sections: run.sections.map((s) => ({
          command: s.command,
          name: s.name,
          title: s.title,
          startedAt: s.startedAt,
          finishedAt: s.finishedAt,
          durationMs: s.durationMs,
          rows: s.rows.map(({ raw: _raw, ...row }) => row),
          ...(s.resolved ? { resolved: s.resolved } : {}),
        })),
      },
      null,
      2,
    ),
  );

  const reporters = new Set(config.reporters);
  if (reporters.has("html")) {
    const html = renderHtmlReport(run, { relativize: (p) => relative(config.outDir, p), coverage, provenance });
    writeFileSync(join(config.outDir, "index.html"), html);
  }
  if (reporters.has("junit")) writeFileSync(join(config.outDir, "junit.xml"), renderJunit(run));
  if (reporters.has("sarif"))
    writeFileSync(join(config.outDir, "qa-sweep.sarif"), JSON.stringify(renderSarif(run), null, 2));
  if (reporters.has("github") && env.GITHUB_ACTIONS === "true") emitGithub(run, { log, env });

  const exitCode = exitCodeFor(allRows, config);
  const unaudited = totals.notAudited + totals.failed;
  log(
    `\n${exitCode === 0 && unaudited === 0 ? "✓" : "✗"} qa-sweep: ${totals.error} error(s), ${totals.warning} warning(s), ${totals.info} info · ` +
      `fail on: ${config.failOn}${config.baseline ? (config.onlyNew ? " (new findings only)" : " (baseline marked)") : ""}` +
      `${unaudited ? ` · ${unaudited} screen(s) NOT audited` : ""}` +
      `${coverage.partial ? ` · partial: ${coverage.reasons.join("; ")}` : ""}` +
      `${reporters.has("html") ? ` · open ${join(config.outDir, "index.html")}` : ""}`,
  );
  if (mostlyNotAudited(totals, config)) {
    log(
      `✗ Most screens were NOT audited (${totals.notAudited} of ${totals.audited + totals.notAudited}) — session missing or expired?` +
        (redirectedToLogin(allRows, config) ? " Run: qa-sweep login --scripted" : ""),
    );
    return 2;
  }
  return exitCode;
}

/** Run-level guard: with 2+ rows, more not-audited screens than `screen.maxNotAuditedRatio` allows. */
function mostlyNotAudited(totals, config) {
  const measured = totals.audited + totals.notAudited;
  const ratio = config.screen?.maxNotAuditedRatio ?? 0.5;
  return totals.rows >= 2 && measured > 0 && totals.notAudited / measured > ratio;
}

/** Did any screen bounce to `auth.login.route`? Then the saved session is the likely culprit. */
function redirectedToLogin(rows, config) {
  const loginRoute = config.auth?.login?.route;
  if (!loginRoute) return false;
  const bounced = new RegExp(`redirected to ${loginRoute.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w/-])`);
  return rows.some((row) =>
    row.findings.some((f) => f.rule === "run/not-audited" && f.target === "redirect" && bounced.test(f.message)),
  );
}

/** run/* findings always count, even with onlyNew: a screen that was not audited cannot be filtered out. */
function exitCodeFor(rows, config) {
  const findings = rows
    .flatMap((row) => row.findings)
    .filter((f) => isRunRule(f.rule) || !config.onlyNew || f.isNew !== false);
  return reachesFailLevel(findings, config.failOn) ? 1 : 0;
}

/**
 * What the run covered compared with what is configured, and why it is partial.
 *
 * @param {Run} run
 * @param {ReturnType<typeof countFindings>} totals
 */
export function coverageOf(run, totals) {
  const { config } = run;
  const scope = config[CLI_SCOPE] ?? {};
  const checksRun = [...new Set(run.sections.map((s) => s.command))];
  const routesConfigured = (scope.configuredRoutes ?? config.routes).length;
  const routesRun = config.routes.length;
  const reasons = [];
  if (scope.routesFromCli && routesRun < routesConfigured)
    reasons.push(`routes sliced with --routes: ${routesRun} of ${routesConfigured}`);
  const missingChecks = config.checks.filter((check) => !checksRun.includes(check));
  if (scope.checksFromCli && missingChecks.length) reasons.push(`checks: ${checksRun.join(", ") || "none"} only`);
  if (totals.notAudited) reasons.push(`${totals.notAudited} screen(s) not audited`);
  return {
    checksConfigured: [...config.checks],
    checksRun,
    engines: [...config.engines],
    routesConfigured,
    routesRun,
    partial: reasons.length > 0,
    reasons,
  };
}

/**
 * Where the results came from: tool, runtime, browsers, git revision and a
 * hash of the config with every secret-bearing value redacted. Never a secret.
 *
 * @param {Run} run
 * @param {{ cwd?: string }} [options]
 */
export function provenanceOf(run, { cwd = process.cwd() } = {}) {
  const { config } = run;
  const auth = config.auth ?? {};
  const authModes = [
    auth.storageState && "storageState",
    auth.httpCredentials && "httpCredentials",
    Object.keys(auth.headers ?? {}).length && "headers",
    config.cookies?.length && "cookies",
    auth.login && "login",
  ].filter(Boolean);
  return {
    qaSweep: run.version,
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    playwright: playwrightVersion(),
    browsers: { ...(run.provenance?.browsers ?? {}) },
    git: gitRevision(cwd),
    configHash: configHash(config),
    authModes,
    profileSet: config.profileSet ?? "default",
    engines: [...(config.engines ?? [])],
  };
}

function playwrightVersion() {
  try {
    return playwrightInfo().version;
  } catch {
    return null;
  }
}

function gitRevision(cwd) {
  const git = (args) => spawnSync("git", args, { cwd, encoding: "utf8", timeout: 5000 });
  const head = git(["rev-parse", "HEAD"]);
  if (head.status !== 0) return null;
  const status = git(["status", "--porcelain"]);
  if (status.status !== 0) return null;
  return { sha: head.stdout.trim(), dirty: status.stdout.trim().length > 0 };
}

/** Keys whose values may hold secrets: every string beneath them is redacted before hashing. */
const REDACTED_KEYS = new Set(["auth", "cookies", "localStorage"]);

/**
 * sha256 of the canonical JSON (sorted keys) of the config, with values under
 * auth, cookies and localStorage replaced by "<redacted>".
 *
 * @param {Record<string, any>} config
 */
export function configHash(config) {
  return createHash("sha256")
    .update(canonicalJson(redact(config, false)))
    .digest("hex");
}

function redact(value, secret) {
  if (Array.isArray(value)) return value.map((item) => redact(item, secret));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, redact(item, secret || REDACTED_KEYS.has(key))]),
    );
  return secret && value !== null && value !== undefined ? "<redacted>" : value;
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .filter((key) => value[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(",")}}`;
  return JSON.stringify(value ?? null);
}

/**
 * A finding target made stable across runs: digit runs become "#" (pixel
 * counts, generated ids) and a same-origin URL becomes its route.
 *
 * @param {string | undefined} target
 * @param {string} [baseUrl]
 */
export function normalizeTarget(target, baseUrl = "") {
  if (target === undefined || target === null) return "";
  let text = String(target);
  if (baseUrl && safeOrigin(text) && safeOrigin(text) === safeOrigin(baseUrl))
    text = routeFromUrl(text, baseUrl) ?? new URL(text).pathname;
  return text.replace(/\d+/g, "#");
}

/**
 * Stable identity of a finding across runs: which screen, which rule, which
 * element — never the message (it carries measurements).
 *
 * @param {string} command
 * @param {Row} row
 * @param {import("./rules.js").Finding} f
 * @param {string} [baseUrl] the run's baseUrl, so URL targets compare as routes
 */
export function fingerprint(command, row, f, baseUrl = "") {
  return [rowKey(command, row), f.rule, normalizeTarget(f.target, baseUrl)].join("|");
}

/** Identity of the screen a row measured (command, route, state, variant, profile, engine). */
export function rowKey(command, row) {
  return [
    command,
    row.route ?? row.heading,
    row.state ?? "",
    row.variant ?? "",
    row.profile ?? "",
    row.engine ?? "",
  ].join("|");
}

/**
 * Was the row's screen measured? "not-audited" when the screen guard or a
 * missing trigger says the requested screen was never seen, "failed" when it
 * could not be loaded, otherwise "audited".
 *
 * @param {{ findings: Array<{ rule: string }> }} row
 * @returns {"audited"|"not-audited"|"failed"}
 */
export function rowStatus(row) {
  const rules = new Set(row.findings.map((f) => f.rule));
  if (rules.has("run/not-audited") || rules.has("states/not-triggered")) return "not-audited";
  if (rules.has("run/failed")) return "failed";
  return "audited";
}

/**
 * Reads and indexes a previous results.json. Throws ConfigError when it is
 * missing or not a qa-sweep results file, so the run fails before it starts.
 *
 * @param {string} path
 * @returns {{ prints: Set<string>, rows: Map<string, { status: string, findings: ResolvedFinding[] }> }}
 */
export function loadBaseline(path) {
  if (!existsSync(path)) throw new ConfigError(`Baseline not found: ${path}`);
  let previous;
  try {
    previous = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new ConfigError(`Baseline ${path} is not valid JSON: ${error.message}`);
  }
  if (!Array.isArray(previous?.sections))
    throw new ConfigError(`Baseline ${path} is not a qa-sweep results.json (no "sections").`);
  const baseUrl = previous.baseUrl ?? "";
  const prints = new Set();
  const rows = new Map();
  for (const section of previous.sections)
    for (const row of section.rows ?? []) {
      const findings = row.findings ?? [];
      const key = rowKey(section.command, row);
      const entry = { status: row.status ?? rowStatus({ findings }), findings: [] };
      for (const f of findings) {
        const print = fingerprint(section.command, row, f, baseUrl);
        prints.add(print);
        entry.findings.push({ print, rowKey: key, rule: f.rule, target: f.target, message: f.message });
      }
      rows.set(key, entry);
    }
  return { prints, rows };
}

/** The run's baseline index, loaded once. */
function baselineFor(run) {
  if (!run.config.baseline) return null;
  run.baselineIndex ??= loadBaseline(run.config.baseline);
  return run.baselineIndex;
}

/**
 * Baseline findings that are gone now — counted only on screens audited in
 * BOTH runs, so a screen that was not measured this time never looks fixed.
 */
function resolvedFindings(command, rows, baseline, baseUrl) {
  const out = [];
  for (const row of rows) {
    const key = rowKey(command, row);
    const before = baseline.rows.get(key);
    if (before?.status !== "audited" || rowStatus(row) !== "audited") continue;
    const now = new Set(row.findings.map((f) => fingerprint(command, row, f, baseUrl)));
    for (const { print, ...f } of before.findings) if (!now.has(print)) out.push(f);
  }
  return out;
}

/**
 * Totals of a set of rows. `resolved` is passed in: it lives on sections, not rows.
 *
 * @param {Row[]} rows
 * @param {{ resolved?: number }} [extra]
 */
export function countFindings(rows, { resolved = 0 } = {}) {
  const totals = {
    error: 0,
    warning: 0,
    info: 0,
    rows: rows.length,
    failingRows: 0,
    audited: 0,
    notAudited: 0,
    failed: 0,
    resolved,
  };
  const statusKey = { audited: "audited", "not-audited": "notAudited", failed: "failed" };
  for (const row of rows) {
    totals[statusKey[row.status ?? rowStatus(row)]]++;
    if (row.findings.length) totals.failingRows++;
    for (const f of row.findings) totals[f.severity]++;
  }
  return totals;
}

export const sortBySeverity = (findings) =>
  [...findings].sort((a, b) => severityRank(b.severity) - severityRank(a.severity));
const icon = (severity) => ({ error: "✗", warning: "!", info: "·" })[severity] ?? "·";

/** @param {string} title @param {string} summary @param {Row[]} failing */
export function renderSectionMarkdown(title, summary, failing) {
  const out = [`# ${title}`, "", `_Generated by qa-sweep on ${new Date().toISOString()}_`, "", `**${summary}**`, ""];
  if (failing.length === 0) out.push("No findings.");
  for (const row of failing) {
    out.push(`## ${escapeMarkdown(row.heading)}`, "");
    for (const f of sortBySeverity(row.findings))
      out.push(`- **${f.severity}** \`${f.rule}\` — ${escapeMarkdown(f.message)}${f.isNew ? " _(new)_" : ""}`);
    out.push("");
  }
  return `${out.join("\n")}\n`;
}

const escapeMarkdown = (text) => String(text).replace(/([<>|])/g, "\\$1");

/* ── JUnit ─────────────────────────────────────────────────────────────── */

const xml = (text) =>
  String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    // biome-ignore lint/suspicious/noControlCharactersInRegex: XML 1.0 forbids these characters.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");

/**
 * One <testsuite> per section, one <testcase> per row (names are unique, which
 * GitLab requires); findings at or above failOn become one <failure>.
 */
export function renderJunit(run) {
  const { failOn } = run.config;
  const suites = run.sections.map((section) => {
    let failures = 0;
    const cases = section.rows.map((row) => {
      const failing = row.findings.filter((f) => reachesFailLevel([f], failOn));
      const others = row.findings.filter((f) => !failing.includes(f));
      if (failing.length) failures++;
      const failure = failing.length
        ? `<failure message="${xml(`${failing.length} finding(s)`)}" type="${xml(failing[0].rule)}">${xml(
            failing.map((f) => `[${f.severity}] ${f.rule}: ${f.message}`).join("\n"),
          )}</failure>`
        : "";
      const out = others.length
        ? `<system-out>${xml(others.map((f) => `[${f.severity}] ${f.rule}: ${f.message}`).join("\n"))}</system-out>`
        : "";
      return `    <testcase classname="qa-sweep.${xml(section.name)}" name="${xml(row.heading)}">${failure}${out}</testcase>`;
    });
    return `  <testsuite name="${xml(section.title)}" tests="${section.rows.length}" failures="${failures}" errors="0" skipped="0">\n${cases.join("\n")}\n  </testsuite>`;
  });
  const tests = run.sections.reduce((n, s) => n + s.rows.length, 0);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="qa-sweep" tests="${tests}">\n${suites.join("\n")}\n</testsuites>\n`;
}

/* ── SARIF 2.1.0 ───────────────────────────────────────────────────────── */

/**
 * SARIF for tools that ingest it (Azure DevOps, IDE viewers, dashboards).
 * Web findings have no source file: the location is the route path, kept
 * relative because GitHub code scanning rejects absolute https URIs.
 */
export function renderSarif(run) {
  const usedRules = new Set();
  const results = [];
  for (const section of run.sections) {
    for (const row of section.rows) {
      for (const f of row.findings) {
        usedRules.add(f.rule);
        results.push({
          ruleId: f.rule,
          level: f.severity === "error" ? "error" : f.severity === "warning" ? "warning" : "note",
          message: { text: `${row.heading}: ${f.message}` },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: (row.route ?? "/").replace(/^\//, "") || "index" },
              },
            },
          ],
          partialFingerprints: { qaSweep: fingerprint(section.command, row, f) },
        });
      }
    }
  }
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "qa-sweep",
            version: run.version,
            informationUri: "https://github.com/matheusbgodoi/qa-sweep",
            rules: [...usedRules].map((id) => ({
              id,
              shortDescription: { text: RULES[id]?.help ?? id },
              helpUri: `https://github.com/matheusbgodoi/qa-sweep/blob/main/docs/rules.md`,
            })),
          },
        },
        results,
      },
    ],
  };
}

/* ── GitHub Actions ────────────────────────────────────────────────────── */

/** GitHub shows at most 10 annotations per type per step; we emit the worst first. */
const MAX_ANNOTATIONS = 30;

function emitGithub(run, { log, env }) {
  const escapeData = (s) => String(s).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
  const escapeProperty = (s) => escapeData(s).replace(/:/g, "%3A").replace(/,/g, "%2C");
  const all = run.sections.flatMap((s) => s.rows.flatMap((row) => row.findings.map((f) => ({ row, f }))));
  all.sort((a, b) => severityRank(b.f.severity) - severityRank(a.f.severity));
  for (const { row, f } of all.slice(0, MAX_ANNOTATIONS)) {
    const command = f.severity === "error" ? "error" : f.severity === "warning" ? "warning" : "notice";
    log(`::${command} title=${escapeProperty(`qa-sweep ${f.rule}`)}::${escapeData(`${row.heading} — ${f.message}`)}`);
  }
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, renderJobSummary(run));
}

export function renderJobSummary(run) {
  const lines = ["## qa-sweep", "", "| Sweep | Rows | Clean | Errors | Warnings |", "|---|---:|---:|---:|---:|"];
  for (const s of run.sections) {
    const t = countFindings(s.rows);
    lines.push(`| ${s.title} | ${s.rows.length} | ${s.rows.length - t.failingRows} | ${t.error} | ${t.warning} |`);
  }
  const errors = run.sections
    .flatMap((s) =>
      s.rows.flatMap((row) => row.findings.filter((f) => f.severity === "error").map((f) => ({ row, f }))),
    )
    .slice(0, 25);
  if (errors.length) {
    lines.push("", "<details><summary>First errors</summary>", "");
    for (const { row, f } of errors)
      lines.push(`- **${escapeMarkdown(row.heading)}** — \`${f.rule}\` ${escapeMarkdown(f.message)}`);
    lines.push("", "</details>");
  }
  return `${lines.join("\n")}\n\n`;
}
