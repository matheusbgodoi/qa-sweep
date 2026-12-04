import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { mergeConfig } from "../lib/config.js";
import { assertWritableDir } from "../lib/output-paths.js";
import { countFindings, createRun, finalizeRun, renderSectionMarkdown, rowKey } from "../lib/report.js";
import { UsageError } from "../lib/usage-error.js";

/**
 * `qa-sweep merge <dir…> --out <dir>`: combines the results.json of sliced
 * runs (`--routes … --out out/slice-N`) into one report. Sections merge by
 * name; rows dedupe by rowKey (the later input wins, with a warning; runs
 * with different `--label`s never collide); totals and coverage are
 * recomputed; every reporter is written to `out`. Findings keep the marks the
 * slices gave them (new, waived): nothing is re-evaluated.
 *
 * @param {{ dirs: string[], out?: string, failOn?: string, reporters?: string[], onlyNew?: boolean,
 *   cwd?: string, log?: (line: string) => void, env?: Record<string, string | undefined> }} options
 * @returns {number} the merged run's exit code
 */
export function runMerge({
  dirs,
  out,
  failOn,
  reporters,
  onlyNew = false,
  cwd = process.cwd(),
  log = console.log,
  env = process.env,
}) {
  if (dirs.length < 1)
    throw new UsageError("merge needs at least one results folder: qa-sweep merge <dir…> --out <dir>");
  if (!out) throw new UsageError("merge needs --out <dir> (a new folder; inputs are never overwritten)");
  const outDir = resolve(cwd, out);
  const inputs = dirs.map((dir) => readResults(resolve(cwd, dir)));
  if (inputs.some((input) => input.dir === outDir))
    throw new UsageError(`--out ${outDir} is one of the inputs; choose another folder.`);
  assertWritableDir(outDir);
  const baseUrls = new Set(inputs.map((input) => input.results.baseUrl));
  if (baseUrls.size > 1) throw new UsageError(`Cannot merge runs of different sites: ${[...baseUrls].join(", ")}`);

  const first = inputs[0].results;
  const config = {
    ...mergeConfig({
      baseUrl: first.baseUrl,
      failOn: failOn ?? first.failOn ?? "warning",
      ...(reporters ? { reporters } : {}),
      onlyNew,
    }),
    outDir,
  };
  const run = createRun(config);
  run.startedAt = earliest(inputs.map((input) => input.results.startedAt));
  run.sections = mergeSections(inputs.map((input) => input.results));
  const replaced = replacedScreens(inputs.map((input) => input.results));
  if (replaced.length)
    log(
      `! merge: ${replaced.length} screen(s) appear in more than one input; the later input's rows were kept (${replaced[0]}). ` +
        "One run per role? Give each run a --label so its rows stay apart.",
    );

  mkdirSync(outDir, { recursive: true });
  for (const section of run.sections) writeSectionFiles(outDir, section);
  log(`qa-sweep merge: ${inputs.length} run(s) → ${outDir}`);
  return finalizeRun(run, {
    log,
    env,
    coverageFor: (totals) =>
      mergedCoverage(
        inputs.map((input) => input.results),
        run.sections,
        totals,
      ),
    provenance: { ...(first.provenance ?? {}), mergedFrom: inputs.map((input) => input.dir) },
  });
}

/** Reads `<dir>/results.json`, refusing anything that is not a qa-sweep results file. */
function readResults(dir) {
  const file = join(dir, "results.json");
  if (!existsSync(file)) throw new UsageError(`No results.json in ${dir}`);
  let results;
  try {
    results = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new UsageError(`${file} is not valid JSON: ${error.message}`);
  }
  if (results?.tool !== "qa-sweep" || !Array.isArray(results.sections))
    throw new UsageError(`${file} is not a qa-sweep results.json`);
  return { dir, results };
}

const earliest = (dates) =>
  new Date(Math.min(...dates.map((date) => new Date(date).getTime()).filter((time) => !Number.isNaN(time))));

/**
 * Sections with the same name become one; within it, rows with the same
 * rowKey collapse to the one from the later input. Timings add up.
 *
 * @param {Array<Record<string, any>>} inputs results.json contents, in order
 */
export function mergeSections(inputs) {
  const byName = new Map();
  for (const results of inputs)
    for (const section of results.sections) {
      const merged = byName.get(section.name) ?? {
        command: section.command,
        name: section.name,
        title: section.title,
        startedAt: section.startedAt,
        finishedAt: section.finishedAt,
        durationMs: 0,
        rows: new Map(),
        resolved: new Map(),
      };
      merged.finishedAt = section.finishedAt ?? merged.finishedAt;
      merged.durationMs += section.durationMs ?? 0;
      for (const row of section.rows) merged.rows.set(rowKey(section.command, row), row);
      for (const f of section.resolved ?? []) merged.resolved.set(`${f.rowKey}|${f.rule}|${f.target ?? ""}`, f);
      byName.set(section.name, merged);
    }
  return [...byName.values()].map(({ rows, resolved, ...section }) => ({
    ...section,
    rows: [...rows.values()],
    ...(resolved.size ? { resolved: [...resolved.values()] } : {}),
  }));
}

/** Row keys measured by more than one input: merge keeps only the later one. */
function replacedScreens(inputs) {
  const seen = new Map();
  const replaced = new Set();
  inputs.forEach((results, index) => {
    for (const section of results.sections)
      for (const row of section.rows) {
        const key = `${section.name}|${rowKey(section.command, row)}`;
        if (seen.has(key) && seen.get(key) !== index) replaced.add(row.heading);
        seen.set(key, index);
      }
  });
  return [...replaced];
}

/**
 * Coverage of the merged report: partial when the union of measured routes is
 * still below the configured count, a check ran in no slice, or screens were
 * not audited.
 */
export function mergedCoverage(inputs, sections, totals) {
  const coverages = inputs.map((results) => results.coverage).filter(Boolean);
  const routesConfigured = Math.max(0, ...coverages.map((c) => c.routesConfigured ?? 0));
  const routesRun = new Set(sections.filter((s) => s.command !== "run").flatMap((s) => s.rows.map((r) => r.route)))
    .size;
  const checksConfigured = [...new Set(coverages.flatMap((c) => c.checksConfigured ?? []))];
  const checksRun = [...new Set(sections.map((s) => s.command))];
  const reasons = [];
  if (routesConfigured && routesRun < routesConfigured)
    reasons.push(`routes: ${routesRun} of ${routesConfigured} after merging ${inputs.length} run(s)`);
  const missingChecks = checksConfigured.filter((check) => !checksRun.includes(check));
  if (missingChecks.length && coverages.some((c) => (c.reasons ?? []).some((r) => r.startsWith("checks:"))))
    reasons.push(`checks not run: ${missingChecks.join(", ")}`);
  if (totals.notAudited) reasons.push(`${totals.notAudited} screen(s) not audited`);
  return {
    checksConfigured,
    checksRun,
    engines: [...new Set(coverages.flatMap((c) => c.engines ?? []))],
    routesConfigured,
    routesRun,
    partial: reasons.length > 0,
    reasons,
  };
}

function writeSectionFiles(outDir, section) {
  const failing = section.rows.filter((row) => row.findings.some((f) => !f.waived));
  const t = countFindings(section.rows);
  const summary = `${failing.length === 0 ? "✓" : "✗"} ${section.title}: ${section.rows.length - failing.length}/${section.rows.length} clean.${t.notAudited ? ` ${t.notAudited} screen(s) NOT audited.` : ""}`;
  writeFileSync(join(outDir, `${section.name}.json`), JSON.stringify(section.rows, null, 2));
  writeFileSync(join(outDir, `${section.name}.md`), renderSectionMarkdown(section.title, summary, failing));
}
