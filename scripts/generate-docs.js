#!/usr/bin/env node
// Regenerates docs/rules.md from the rule catalog. CI fails when it is stale.
import { writeFileSync } from "node:fs";
import { renderRulesMarkdown } from "../src/lib/rules.js";

writeFileSync(new URL("../docs/rules.md", import.meta.url), renderRulesMarkdown());
console.log("✓ docs/rules.md");
