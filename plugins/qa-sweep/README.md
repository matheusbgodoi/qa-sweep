# qa-sweep plugin

![qa-sweep logo](assets/logo.png)

**Evidence-first QA for web apps, in real browsers.** This plugin adds the `qa-sweep` skill to
your coding agent. Ask it to "QA this project", "check mobile and desktop" or "audit
accessibility before the release", and the agent follows a step-by-step procedure: isolate the
code, serve it like production, sign in or mock the backend, measure in Chromium and WebKit
across phone, tablet and desktop profiles, triage the findings, fix, measure again, write a
report and clean up.

What it measures: responsive layout (overflow, clipped text, tap targets, iOS zoom, fixed
bars), dialogs and menus opened by interaction, accessibility (axe-core WCAG 2.2 AA plus
keyboard, focus, reflow and text spacing), Core Web Vitals, SEO metadata, security headers
and CSP, broken links, visual regression, redirects and content parity. Every finding is a
measurement with a rule id, a severity and a screenshot.

## Install

| Agent | Command |
|---|---|
| Claude Code | `/plugin marketplace add matheusbgodoi/qa-sweep`, then `/plugin install qa-sweep@qa-sweep` |
| Codex | `codex plugin marketplace add matheusbgodoi/qa-sweep`, then `codex plugin add qa-sweep@qa-sweep` |
| Cursor | install `qa-sweep` from the Cursor Marketplace, or clone this folder into `~/.cursor/plugins/local` |
| Any agent that reads `SKILL.md` | `npx skills add matheusbgodoi/qa-sweep` or `npx qa-sweep install` |

## What it runs, sends and fetches

The plugin contains only the skill: instructions and reference documents, with no hooks, no
MCP servers and no executables. When you ask for QA, the skill tells your agent to run the
open-source [qa-sweep CLI](https://github.com/matheusbgodoi/qa-sweep) on your machine with
`npx qa-sweep`, which downloads the package from the npm registry. `npx qa-sweep browsers`
downloads Playwright's Chromium and WebKit builds once per machine.

The CLI opens only the URLs you give it and requests that site's pages, assets and links as a
visitor would. Its security probes send GET and HEAD requests to that origin only, and the
exposed-file and CORS probes run only when you turn them on. Reports and screenshots are
written to `qa-results/` on your disk. There are no qa-sweep servers and no telemetry. Details
are in the [privacy policy](https://github.com/matheusbgodoi/qa-sweep/blob/main/PRIVACY.md).

## Requirements

Node.js 22.12 or later and a shell your agent can use. The first run downloads the browsers.

## Documentation and support

- Full documentation: [README](https://github.com/matheusbgodoi/qa-sweep#readme)
- Guia rápido em português: [guia-rapido-pt-BR.md](https://github.com/matheusbgodoi/qa-sweep/blob/main/docs/guia-rapido-pt-BR.md)
- Issues and questions: [GitHub issues](https://github.com/matheusbgodoi/qa-sweep/issues)

MIT License. The skill in this folder is a copy of the repository's `skills/qa-sweep`, kept in
step by `npm run docs`; edit the skill there.
