import { describeTargetGroup, groupByRule } from "./finding-groups.js";
import { countFindings, isReportable, sortBySeverity } from "./report.js";
import { RULES, reachesFailLevel } from "./rules.js";
import { acceptedRisks } from "./waivers.js";

const escapeHtml = (text) =>
  String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/**
 * A single self-contained HTML file (no external assets, works from file://)
 * with totals, accepted risks, filters by severity / check / text, two views
 * (by section, and by rule → shared target → screens) with every finding's
 * rule help, and screenshot thumbnails linked relative to the report.
 *
 * @param {import("./report.js").Run} run
 * @param {{ relativize: (path: string) => string, coverage?: ReturnType<typeof import("./report.js").coverageOf>,
 *   provenance?: ReturnType<typeof import("./report.js").provenanceOf> }} options
 */
export function renderHtmlReport(run, { relativize, coverage, provenance }) {
  const allRows = run.sections.flatMap((s) => s.rows);
  const totals = countFindings(allRows);
  const commands = [...new Set(run.sections.map((s) => s.command))];
  const sections = run.sections.map((section) => renderSection(section, relativize)).join("\n");
  const verdict = verdictOf(totals, allRows, run.config);
  const byRule = groupByRule(run).map(renderRuleGroup).join("\n");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>qa-sweep report — ${escapeHtml(run.config.baseUrl)}</title>
<style>
:root { color-scheme: light dark; --bg:#fff; --fg:#1a1a1a; --muted:#666; --line:#e4e4e4; --card:#fafafa;
  --error:#c62828; --warning:#b26a00; --info:#4a6b8a; --ok:#2e7d32; }
@media (prefers-color-scheme: dark) { :root { --bg:#121212; --fg:#eaeaea; --muted:#9a9a9a; --line:#2c2c2c; --card:#1b1b1b;
  --error:#ef7a7a; --warning:#f0b35a; --info:#8db3d6; --ok:#7bc47f; } }
* { box-sizing: border-box; }
body { margin:0; font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif; background:var(--bg); color:var(--fg); }
header { padding:24px 32px 16px; border-bottom:1px solid var(--line); }
h1 { margin:0 0 4px; font-size:22px; }
.meta { color:var(--muted); font-size:13px; }
.totals { display:flex; gap:12px; flex-wrap:wrap; margin-top:16px; }
.pill { padding:6px 12px; border-radius:999px; border:1px solid var(--line); font-weight:600; font-variant-numeric:tabular-nums; }
.pill.error { color:var(--error); } .pill.warning { color:var(--warning); } .pill.info { color:var(--info); } .pill.ok { color:var(--ok); }
.verdict-clean { color:var(--ok); } .verdict-errors, .verdict-not-audited { color:var(--error); } .verdict-warnings { color:var(--warning); }
details.meta-block { margin-top:12px; font-size:13px; } details.meta-block table { border-collapse:collapse; margin-top:6px; }
details.meta-block td, details.meta-block th { text-align:left; padding:2px 12px 2px 0; vertical-align:top; }
.filters { position:sticky; top:0; z-index:1; display:flex; gap:16px; flex-wrap:wrap; align-items:center; padding:12px 32px;
  background:var(--bg); border-bottom:1px solid var(--line); }
.filters label { display:inline-flex; gap:6px; align-items:center; cursor:pointer; }
.filters input[type=search] { min-width:240px; padding:6px 10px; border:1px solid var(--line); border-radius:6px; background:var(--card); color:var(--fg); font:inherit; }
.filters select { padding:6px; border:1px solid var(--line); border-radius:6px; background:var(--card); color:var(--fg); font:inherit; }
main { padding:8px 32px 48px; max-width:1400px; }
section > h2 { margin:28px 0 8px; font-size:18px; }
section > h2 small { color:var(--muted); font-weight:400; }
details.row { border:1px solid var(--line); border-radius:8px; margin:8px 0; background:var(--card); }
details.row > summary { padding:10px 14px; cursor:pointer; display:flex; gap:10px; align-items:baseline; flex-wrap:wrap; }
details.row > summary .count { margin-left:auto; color:var(--muted); font-size:13px; }
details.row.clean > summary { color:var(--muted); }
ul.findings { list-style:none; margin:0; padding:0 14px 10px; }
ul.findings li { padding:8px 0; border-top:1px solid var(--line); overflow-wrap:anywhere; }
.sev { display:inline-block; min-width:64px; font-size:12px; font-weight:700; text-transform:uppercase; }
.sev.error { color:var(--error); } .sev.warning { color:var(--warning); } .sev.info { color:var(--info); }
code { font:12px ui-monospace,SFMono-Regular,Menlo,monospace; }
.help { display:block; color:var(--muted); font-size:13px; margin-top:2px; }
.new { font-size:11px; font-weight:700; color:var(--bg); background:var(--warning); border-radius:4px; padding:1px 5px; margin-left:6px; }
.shots { display:flex; gap:8px; flex-wrap:wrap; padding:0 14px 14px; }
.shots img { height:160px; border:1px solid var(--line); border-radius:4px; background:#fff; }
a { color:inherit; }
.hidden { display:none !important; }
.verdict-passed { color:var(--ok); }
li.waived { opacity:.55; } li.waived .reason { font-style:italic; }
.risks td.expired { color:var(--error); } .risks td.stale { color:var(--warning); }
.views { display:inline-flex; gap:12px; }
details.rule { border:1px solid var(--line); border-radius:8px; margin:8px 0; background:var(--card); }
details.rule > summary { padding:10px 14px; cursor:pointer; }
details.rule details.target { margin:0 14px 8px; } details.rule details.target > summary { cursor:pointer; }
details.rule ul { margin:4px 0 8px; } .duration { color:var(--muted); font-weight:400; }
footer { padding:16px 32px; color:var(--muted); font-size:13px; border-top:1px solid var(--line); }
</style>
</head>
<body>
<header>
  <h1>qa-sweep report <span class="verdict-${verdict}">· ${escapeHtml(verdictText(verdict, totals, run.config.failOn))}</span></h1>
  <div class="meta">${escapeHtml(run.config.baseUrl)} · qa-sweep ${escapeHtml(run.version)} · ${escapeHtml(run.startedAt.toISOString())} · fail on: ${escapeHtml(run.config.failOn)}</div>
  <div class="totals">
    <span class="pill error">${totals.error} error(s)</span>
    <span class="pill warning">${totals.warning} warning(s)</span>
    <span class="pill info">${totals.info} info</span>
    <span class="pill ok">${totals.rows - totals.failingRows} clean of ${totals.rows}</span>
    ${totals.notAudited + totals.failed ? `<span class="pill error">${totals.notAudited + totals.failed} NOT audited</span>` : ""}
    ${totals.waived ? `<span class="pill">${totals.waived} waived</span>` : ""}
  </div>
${coverage ? renderCoverage(coverage) : ""}
${renderAcceptedRisks(run)}
${provenance ? renderProvenance(provenance) : ""}
</header>
<div class="filters" role="search">
  <span class="views" role="radiogroup" aria-label="View">
    <label><input type="radio" name="view" value="section" checked> by section</label>
    <label><input type="radio" name="view" value="rule"> by rule</label>
  </span>
  <label><input type="checkbox" data-sev="error" checked> errors</label>
  <label><input type="checkbox" data-sev="warning" checked> warnings</label>
  <label><input type="checkbox" data-sev="info" checked> info</label>
  <label><input type="checkbox" id="show-clean"> show clean rows</label>
  <label><input type="checkbox" id="only-new"> only new</label>
  <select id="command" aria-label="Check"><option value="">all checks</option>${commands
    .map((c) => `<option>${escapeHtml(c)}</option>`)
    .join("")}</select>
  <input type="search" id="q" placeholder="Filter by route, rule or text" aria-label="Filter">
</div>
<main>
<div data-view="section">
${sections || "<p>No checks ran.</p>"}
</div>
<div data-view="rule" class="hidden">
${byRule || "<p>No findings.</p>"}
</div>
</main>
<footer>Generated by <a href="https://github.com/matheusbgodoi/qa-sweep">qa-sweep</a>. Automated checks find a subset of real problems; review screenshots and test with real devices and assistive technology before release.</footer>
<script>
(() => {
  const $ = (s) => document.querySelector(s);
  const sevs = [...document.querySelectorAll("[data-sev]")];
  function apply() {
    const allowed = new Set(sevs.filter((b) => b.checked).map((b) => b.dataset.sev));
    const q = $("#q").value.trim().toLowerCase();
    const view = document.querySelector("input[name=view]:checked").value;
    for (const pane of document.querySelectorAll("[data-view]")) pane.classList.toggle("hidden", pane.dataset.view !== view);
    for (const rule of document.querySelectorAll("details.rule")) {
      const show = allowed.has(rule.dataset.sev) && (!q || rule.textContent.toLowerCase().includes(q));
      rule.classList.toggle("hidden", !show || ($("#command").value && !rule.dataset.commands.split(" ").includes($("#command").value)));
    }
    const cmd = $("#command").value;
    const onlyNew = $("#only-new").checked;
    const showClean = $("#show-clean").checked;
    for (const section of document.querySelectorAll("section[data-command]")) {
      const sectionVisible = !cmd || section.dataset.command === cmd;
      let visibleRows = 0;
      for (const row of section.querySelectorAll("details.row")) {
        let visibleFindings = 0;
        for (const li of row.querySelectorAll("li[data-sev]")) {
          const show = allowed.has(li.dataset.sev) && (!onlyNew || li.dataset.new === "1") &&
            (!q || (row.dataset.text + " " + li.textContent).toLowerCase().includes(q));
          li.classList.toggle("hidden", !show);
          if (show) visibleFindings++;
        }
        const isClean = row.classList.contains("clean");
        const show = sectionVisible && (isClean ? showClean && !onlyNew && (!q || row.dataset.text.toLowerCase().includes(q)) : visibleFindings > 0);
        row.classList.toggle("hidden", !show);
        if (show) visibleRows++;
      }
      section.classList.toggle("hidden", !sectionVisible || visibleRows === 0);
    }
  }
  for (const el of document.querySelectorAll(".filters input, .filters select")) el.addEventListener("input", apply);
  apply();
})();
</script>
</body>
</html>
`;
}

/**
 * A run with screens that were not audited is never "clean"; a run whose
 * reportable findings all stay below failOn "passed" (not "needs attention").
 */
function verdictOf(totals, rows, config) {
  if (totals.notAudited + totals.failed > 0) return "not-audited";
  if (totals.failingRows === 0) return "clean";
  const gating = rows.flatMap((row) => row.findings).filter((f) => isReportable(f, config));
  if (!reachesFailLevel(gating, config.failOn)) return "passed";
  return totals.error > 0 ? "errors" : "warnings";
}

function verdictText(verdict, totals, failOn) {
  if (verdict === "clean") return "clean";
  if (verdict === "not-audited") return `${totals.notAudited + totals.failed} screen(s) NOT audited`;
  if (verdict === "passed")
    return `passed (fail on: ${failOn}) · ${totals.failingRows} of ${totals.rows} rows have lower findings`;
  return `${totals.failingRows} of ${totals.rows} checks need attention`;
}

/** Waivers and expiring rule overrides, with how often each matched; unused ones are stale. */
function renderAcceptedRisks(run) {
  const risks = acceptedRisks(run.config, run.today);
  if (!risks.length) return "";
  const status = (risk) => {
    if (risk.expired) return ["expired", `expired ${risk.until}`];
    if (risk.kind === "rule") return ["", risk.until ? `until ${risk.until}` : "no expiry"];
    const used = run.waiverUsage?.get(risk.index) ?? 0;
    if (!used) return ["stale", "matched nothing (stale?)"];
    return ["", `${used} finding(s)${risk.until ? ` · until ${risk.until}` : ""}`];
  };
  const rows = risks.map((risk) => {
    const [className, text] = status(risk);
    return `<tr><td><code>${escapeHtml(risk.rule)}</code></td><td>${escapeHtml(risk.scope)}</td><td>${escapeHtml(risk.reason)}</td><td class="${className}">${escapeHtml(text)}</td></tr>`;
  });
  return `  <details class="meta-block risks" open><summary>Accepted risks (${risks.length})</summary>
    <table><tr><th>Rule</th><th>Scope</th><th>Reason</th><th>Status</th></tr>${rows.join("")}</table></details>`;
}

function renderCoverage(coverage) {
  const rows = [
    ["Checks run", `${coverage.checksRun.join(", ")} (configured: ${coverage.checksConfigured.join(", ")})`],
    ["Engines", coverage.engines.join(", ")],
    ["Routes", `${coverage.routesRun} of ${coverage.routesConfigured} configured`],
    ["Partial", coverage.partial ? `yes — ${coverage.reasons.join("; ")}` : "no"],
  ];
  return `  <details class="meta-block coverage"${coverage.partial ? " open" : ""}><summary>Coverage${coverage.partial ? " · partial" : ""}</summary>
    <table>${rows.map(([k, v]) => `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`).join("")}</table></details>`;
}

function renderProvenance(provenance) {
  const browsers = Object.entries(provenance.browsers)
    .map(([engine, version]) => `${engine} ${version}`)
    .join(", ");
  const rows = [
    ["qa-sweep", provenance.qaSweep],
    ["Node", `${provenance.node} (${provenance.platform}/${provenance.arch})`],
    ["Playwright", provenance.playwright ?? "unknown"],
    ["Browsers", browsers || "none launched"],
    ["Git", provenance.git ? `${provenance.git.sha}${provenance.git.dirty ? " (dirty)" : ""}` : "not a git checkout"],
    ["Config hash", provenance.configHash],
    ["Auth", provenance.authModes.join(", ") || "none"],
    ["Profiles", provenance.profileSet],
  ];
  return `  <details class="meta-block provenance"><summary>Provenance</summary>
    <table>${rows.map(([k, v]) => `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`).join("")}</table></details>`;
}

function renderSection(section, relativize) {
  const t = countFindings(section.rows);
  const rows = [...section.rows]
    .sort((a, b) => (b.findings.length ? 1 : 0) - (a.findings.length ? 1 : 0))
    .map((row) => renderRow(row, relativize))
    .join("\n");
  const duration = section.durationMs === undefined ? "" : ` · ${formatDuration(section.durationMs)}`;
  return `<section data-command="${escapeHtml(section.command)}">
  <h2>${escapeHtml(section.title)} <small>${section.rows.length - t.failingRows}/${section.rows.length} clean · ${t.error} error(s) · ${t.warning} warning(s)${t.waived ? ` · ${t.waived} waived` : ""}<span class="duration">${duration}</span></small></h2>
${rows}
</section>`;
}

/** "416 s", "1.2 s", "850 ms" */
function formatDuration(ms) {
  if (ms < 1000) return `${ms} ms`;
  return ms < 10_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 1000)} s`;
}

/** Only http(s) URLs become links; anything else (javascript:, data:) is shown as text. */
const isWebUrl = (url) => /^https?:\/\//i.test(String(url ?? ""));

function renderRow(row, relativize) {
  const findings = sortBySeverity(row.findings);
  const worst = findings.find((f) => !f.waived)?.severity;
  const text = [row.heading, row.route, row.profile, row.engine].filter(Boolean).join(" ");
  const items = findings
    .map(
      (f) =>
        `<li data-sev="${f.severity}" data-new="${f.isNew ? 1 : 0}"${f.waived ? ' class="waived"' : ""}><span class="sev ${f.severity}">${f.severity}</span> <code>${escapeHtml(f.rule)}</code>${f.isNew ? '<span class="new">new</span>' : ""} — ${escapeHtml(f.message)}${
          f.waived
            ? ` <span class="reason">(waived${f.waived.until ? ` until ${escapeHtml(f.waived.until)}` : ""}: ${escapeHtml(f.waived.reason)})</span>`
            : ""
        }${RULES[f.rule]?.help ? `<span class="help">${escapeHtml(RULES[f.rule].help)}</span>` : ""}</li>`,
    )
    .join("");
  const shots = (row.screenshots ?? [])
    .map((path) => {
      const href = escapeHtml(relativize(path).split("\\").join("/"));
      return `<a href="${href}" target="_blank" rel="noopener"><img loading="lazy" src="${href}" alt="Screenshot: ${escapeHtml(row.heading)}"></a>`;
    })
    .join("");
  const link = isWebUrl(row.url) ? ` <a href="${escapeHtml(row.url)}" target="_blank" rel="noopener">open</a>` : "";
  return `  <details class="row${worst ? "" : " clean"}"${worst === "error" ? " open" : ""} data-text="${escapeHtml(text)}">
    <summary><span class="sev ${worst ?? ""}">${worst ?? "clean"}</span> <strong>${escapeHtml(row.heading)}</strong>${link}<span class="count">${findings.length} finding(s)</span></summary>
    ${items ? `<ul class="findings">${items}</ul>` : ""}
    ${shots ? `<div class="shots">${shots}</div>` : ""}
  </details>`;
}

/** One rule: its targets (grouped across screens) and, inside, the screens. Collapsed by default. */
function renderRuleGroup(group) {
  const commands = [...new Set(group.targets.flatMap((t) => t.occurrences.map((o) => o.command)))];
  const targets = group.targets
    .map((target) => {
      const screens = target.occurrences
        .map(({ row, section, finding }) => {
          const link = isWebUrl(row.url)
            ? ` <a href="${escapeHtml(row.url)}" target="_blank" rel="noopener">open</a>`
            : "";
          return `<li><span class="sev ${finding.severity}">${finding.severity}</span> ${escapeHtml(section)} · <strong>${escapeHtml(row.heading)}</strong>${link} — ${escapeHtml(finding.message)}</li>`;
        })
        .join("");
      return `    <details class="target"><summary>${escapeHtml(describeTargetGroup(target))}</summary><ul>${screens}</ul></details>`;
    })
    .join("\n");
  const help = RULES[group.rule]?.help;
  return `  <details class="rule" data-sev="${group.severity}" data-commands="${escapeHtml(commands.join(" "))}">
    <summary><span class="sev ${group.severity}">${group.severity}</span> <code>${escapeHtml(group.rule)}</code> · ${group.count} finding(s) on ${group.targets.length} target(s)${help ? `<span class="help">${escapeHtml(help)}</span>` : ""}</summary>
${targets}
  </details>`;
}
