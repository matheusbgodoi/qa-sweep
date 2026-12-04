/**
 * SARIF 2.1.0 for tools that ingest it (GitHub code scanning, Azure DevOps,
 * IDE viewers). Web findings have no source file: the location is the route,
 * relative to a `SITE` base (the baseUrl), with line 1 as its region because
 * GitHub requires one.
 */
import { fingerprint, isReportable, sortBySeverity } from "./report.js";
import { RULES } from "./rules.js";

const DOCS_URL = "https://github.com/matheusbgodoi/qa-sweep/blob/main/docs/rules.md";
const AXE_HELP_URL = /https:\/\/dequeuniversity\.com\/rules\/axe\/\S+/;

/**
 * Reportable findings only (see isReportable): baseline findings under
 * --only-new are omitted; waived findings stay with an external suppression.
 *
 * @param {import("./report.js").Run} run
 */
export function renderSarif(run) {
  const { config } = run;
  const rules = new Map();
  const results = [];
  for (const section of run.sections)
    for (const row of section.rows)
      for (const f of sortBySeverity(row.findings)) {
        if (!f.waived && !isReportable(f, config)) continue;
        if (!rules.has(f.rule)) rules.set(f.rule, ruleDescriptor(f));
        results.push(resultFor(section, row, f, config.baseUrl));
      }
  const commands = [...new Set(run.sections.map((s) => s.command))];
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
            rules: [...rules.values()],
          },
        },
        automationDetails: { id: `qa-sweep/${commands.join("+") || "none"}/` },
        originalUriBaseIds: { SITE: { uri: `${config.baseUrl.replace(/\/+$/, "")}/` } },
        results,
      },
    ],
  };
}

function resultFor(section, row, f, baseUrl) {
  return {
    ruleId: f.rule,
    level: f.severity === "error" ? "error" : f.severity === "warning" ? "warning" : "note",
    message: { text: `${row.heading}: ${f.message}` },
    locations: [
      {
        physicalLocation: {
          artifactLocation: { uri: routeUri(row.route ?? "/"), uriBaseId: "SITE" },
          region: { startLine: 1, startColumn: 1 },
        },
      },
    ],
    partialFingerprints: { "qaSweep/v1": fingerprint(section.command, row, f, baseUrl) },
    ...(f.waived ? { suppressions: [{ kind: "external", justification: f.waived.reason }] } : {}),
  };
}

/**
 * A route as a relative URI reference: percent-encoded, and always starting
 * with "./" so a first segment with ":" can never read as a scheme.
 */
export function routeUri(route) {
  return `.${encodeURI(route.startsWith("/") ? route : `/${route}`)}`;
}

/** Catalog rules carry their help; axe rules link the axe docs found in the finding. */
function ruleDescriptor(f) {
  const help = RULES[f.rule]?.help;
  if (help)
    return {
      id: f.rule,
      shortDescription: { text: help },
      fullDescription: { text: help },
      help: { text: `${help} See ${DOCS_URL} for every rule and how to change its severity.` },
      helpUri: DOCS_URL,
    };
  const axeId = f.rule.replace(/^a11y\/axe\//, "");
  const helpUri = f.message.match(AXE_HELP_URL)?.[0] ?? `https://dequeuniversity.com/rules/axe/latest/${axeId}`;
  const summary = f.message.split(" — ")[0].replace(/^\[[^\]]*\]\s*/, "") || `axe-core rule ${axeId}`;
  return {
    id: f.rule,
    shortDescription: { text: `axe-core: ${axeId}` },
    fullDescription: { text: summary },
    help: { text: `${summary}. Details: ${helpUri}` },
    helpUri,
  };
}
