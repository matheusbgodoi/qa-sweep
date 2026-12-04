#!/usr/bin/env node
// Regenerates docs/rules.md from the rule catalog and the README config defaults from the schema.
// CI fails when either is stale.
import { readFileSync, writeFileSync } from "node:fs";
import { withConfigDefaults } from "../src/lib/config-docs.js";
import { renderRulesMarkdown } from "../src/lib/rules.js";

writeFileSync(new URL("../docs/rules.md", import.meta.url), renderRulesMarkdown());
console.log("✓ docs/rules.md");
const readme = new URL("../README.md", import.meta.url);
writeFileSync(readme, withConfigDefaults(readFileSync(readme, "utf8")));
console.log("✓ README.md config defaults");
