<div align="center">

# qa-sweep

**Evidence-first QA for web apps — and a portable QA skill for every coding agent.**

Sweep every route across real phone, tablet and desktop profiles in **Chromium and WebKit (Safari)**,
audit the dialogs and menus that only exist after a tap, verify redirects and content parity —
and get a report where every finding is a measurement, not an opinion.

[![CI](https://github.com/matheusbgodoi/qa-sweep/actions/workflows/ci.yml/badge.svg)](https://github.com/matheusbgodoi/qa-sweep/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/qa-sweep.svg)](https://www.npmjs.com/package/qa-sweep)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Node](https://img.shields.io/badge/node-%E2%89%A520-brightgreen)

</div>

```bash
npx qa-sweep install            # give Claude Code, Codex, Antigravity, Cursor… the QA skill
npx qa-sweep layout http://127.0.0.1:3000 --engine both
```

```text
✗ /settings @ iphone-se (375px, chromium)
   overflows the viewport: table.billing-history +212px
   tap target too small: button.icon-btn «Edit» 32x32
   iOS zooms on focus (font < 16px): input#coupon 14px
   still covered by nav.tab-bar at the end of scroll: button «Save changes» (+48px)

✗ Layout sweep (chromium): 52/60 clean. Report: qa-results/layout-chromium.md
```

---

## Contents

- [Why](#why)
- [Quick start](#quick-start)
- [Install the agent skill](#install-the-agent-skill)
- [The QA workflow](#the-qa-workflow)
- [CLI reference](#cli-reference)
- [What gets measured](#what-gets-measured)
- [Device profiles](#device-profiles)
- [Configuration](#configuration)
- [Interaction states](#interaction-states)
- [CI](#ci)
- [Programmatic API](#programmatic-api)
- [Troubleshooting](#troubleshooting)
- [Development](#development)
- [License](#license)

## Why

"Looks fine on my machine" is not QA. Most responsive bugs are invisible in the
source and in a desktop browser: a table that pushes a phone sideways, a
confirm button hidden under the tab bar, an input that makes iOS zoom in and
stay zoomed, a dialog taller than the screen that does not scroll.

qa-sweep measures those things **in a real browser, with finished layout**, for
every route × device profile × engine, and exits non-zero when anything needs
action. It is also opinionated about the traps that make naive checks lie:

- `fullPage` screenshots skip IntersectionObserver reveals → it **scrolls in steps** instead.
- WebKit upgrades `http://localhost` subresources to HTTPS under a production
  CSP → it **strips only `upgrade-insecure-requests`**, only from documents.
- Every control passes under a tab bar while scrolling → it only flags what is
  **still covered at the end of scroll**.
- `.sr-only` content always "overflows" → screen-reader-only content, honeypots
  and parked drawers are **ignored by design**.
- Long sweeps kill the browser → it **relaunches automatically**.

The bundled **skill** turns this into a complete, repeatable QA procedure any
agent can follow on any project: isolate the code, serve it like production,
mock the backend, sweep, verify static leads in the browser, fix, re-measure,
report, clean up.

## Quick start

Requirements: Node.js ≥ 20.

```bash
# 1. In the project you want to test
npx qa-sweep init                                  # writes qa-sweep.config.json
npx qa-sweep browsers                              # once per machine: Chromium + WebKit

# 2. Serve a production build on a free port, then
npx qa-sweep doctor http://127.0.0.1:3200          # Playwright, browsers, server reachable?
npx qa-sweep all    http://127.0.0.1:3200 --engine both
```

Results land in `qa-results/`: one Markdown report and one JSON file per sweep,
plus screenshots per route and profile.

> Not on npm yet in your environment? Every command also works straight from
> GitHub: `npx github:matheusbgodoi/qa-sweep <command>`.

## Install the agent skill

```bash
npx qa-sweep install
```

Copies the `qa-sweep` skill (a `SKILL.md` plus reference guides) into every
agent it detects on your machine:

| Agent | Detected when this exists | Installed to |
|---|---|---|
| Claude Code | `~/.claude` | `~/.claude/skills/qa-sweep` |
| Claude Code (extra profile) | `$CLAUDE_CONFIG_DIR` is set | `$CLAUDE_CONFIG_DIR/skills/qa-sweep` |
| OpenAI Codex | `~/.codex` | `~/.codex/skills/qa-sweep` |
| Shared agents folder | `~/.agents` | `~/.agents/skills/qa-sweep` |
| Gemini CLI | `~/.gemini` | `~/.gemini/skills/qa-sweep` |
| Google Antigravity | `~/.gemini/antigravity` | `~/.gemini/antigravity/skills/qa-sweep` |
| Antigravity CLI | `~/.gemini/antigravity-cli` | `~/.gemini/antigravity-cli/skills/qa-sweep` |
| Cursor | `~/.cursor` | `~/.cursor/skills/qa-sweep` |
| OpenCode | `~/.config/opencode` | `~/.config/opencode/skills/qa-sweep` |

Folders shared through symlinks are written once. Options:

```bash
npx qa-sweep install --agents claude,codex        # only these agents
npx qa-sweep install --dir ~/my-agent/skills      # any other folder (repeatable)
npx qa-sweep install --project                    # ./.claude/skills and ./.agents/skills of this repo
npx qa-sweep install --dry-run                    # show what would be written
npx qa-sweep install --force                      # replace a qa-sweep folder you created yourself
npx qa-sweep uninstall                            # removes only what qa-sweep installed
```

The installer never overwrites a `qa-sweep` folder it did not create unless you
pass `--force`, and `uninstall` never deletes one.

The repository also follows the common `skills/<name>/SKILL.md` layout, so
skill managers that install skills straight from a GitHub repository can use it
as well.

Then just ask your agent:

> Run a full QA pass on this project — mobile, tablet and desktop, Chromium and Safari.

> QA the `feature/checkout` branch against `main` and write the report.

## The QA workflow

The skill ([`skills/qa-sweep/SKILL.md`](skills/qa-sweep/SKILL.md)) is the procedure; the CLI is the measuring tape.

| Step | What happens | Guide |
|---|---|---|
| 0. Scope | Target ref/URL, surfaces, baseline, promised platforms, hard limits (production is read-only, no real customer data) | — |
| 1. Get the code | Fresh clone or a `git worktree` per ref — never someone else's working copy or port | — |
| 2. Serve like production | Production build, free port, separate build output; framework recipes incl. Next.js standalone | [serving.md](skills/qa-sweep/references/serving.md) |
| 3. Unblock signed-in screens | Typed mock backend with layout-breaking fixtures and error paths, one per role | [mock-backend.md](skills/qa-sweep/references/mock-backend.md) |
| 4. Configure | `qa-sweep init`: routes, first-visit storage keys, states, redirects | [Configuration](#configuration) |
| 5. Sweep | `redirects`, `layout --engine both`, `states`, `content-diff` — one at a time, sliced inside agents | [pitfalls.md](skills/qa-sweep/references/pitfalls.md) |
| 6. Static review | Read code by cluster in parallel; every lead verified in the browser before it is a finding | [static-review.md](skills/qa-sweep/references/static-review.md) |
| 7. Beyond the viewport | Keyboard, focus, first-visit flows, error paths, iOS/Android devices, desktop apps | [native-and-desktop.md](skills/qa-sweep/references/native-and-desktop.md) |
| 8. Fix → re-measure | Rerun the exact slice; clean in both engines | — |
| 9. Report | Measured findings with severity, leads that did not reproduce, what was not covered, how to repeat | [report-template.md](skills/qa-sweep/references/report-template.md) |
| 10. Clean up | Stop your servers, remove your worktrees — and only yours | — |

## CLI reference

```text
qa-sweep install [--agents a,b] [--dir <path>] [--project] [--force] [--dry-run]
qa-sweep uninstall [--agents a,b] [--dir <path>] [--project]
qa-sweep init [--force]
qa-sweep browsers [chromium] [webkit] [--with-deps]
qa-sweep doctor [url]
qa-sweep layout [url]
qa-sweep states [url] [--only name,name]
qa-sweep redirects [url]
qa-sweep content-diff <baseline-url> <candidate-url>
qa-sweep all [url]                      # redirects + layout + states
```

| Option | Description |
|---|---|
| `-c, --config <file>` | Config file. Default: `./qa-sweep.config.json` (optional) |
| `-r, --routes <list\|file>` | Comma-separated paths (`/,/login`) or a JSON array file (`routes-admin.json`) |
| `-e, --engine <name>` | `chromium`, `webkit` or `both` |
| `-o, --out <dir>` | Output directory. Default: `qa-results` |
| `--no-screenshots` | Measure only — much faster for re-checks |
| `--only <names>` | `states`: run only these scenarios |

A URL argument overrides `baseUrl`; flags override the config file.

**Exit codes:** `0` clean · `1` findings that need action · `2` usage or config error.

### Output

```text
qa-results/
├── layout-chromium.md / .json     # findings per route × profile
├── layout-webkit.md   / .json
├── states-chromium.md / .json
├── redirects.md       / .json
├── content-diff.md    / .json
├── screenshots/<route>/<engine>-<profile>-01.png …
└── states/<scenario>/<engine>-<profile>.png
```

The Markdown lists only what needs action; the JSON keeps every raw measurement.

## What gets measured

### `layout` — every route × profile × engine

| Finding | Rule |
|---|---|
| Horizontal scroll | Document wider than the viewport |
| Overflows the viewport | Element past the left/right edge — only the outermost culprit |
| Half-clipped by a non-scrolling parent | Content partially cut by an `overflow: hidden/clip` ancestor (carousels and scrolling tab strips are exempt) |
| Tap target too small | Under 44 px tall or 24 px wide, touch profiles only; inline links in prose and checkboxes in tall labels are exempt |
| iOS zooms on focus | Text field with `font-size` < 16 px, touch profiles only |
| Still covered by a fixed bar | A control under a bottom fixed/sticky bar **with the page scrolled to the end** |
| Text clipped without ellipsis | `overflow: hidden` text wider than its box, no `text-overflow: ellipsis` |
| Console / page errors | `console.error` and uncaught exceptions |
| Redirected | Final URL differs from the requested route (often: no session — screen not audited) |

### `states` — after interaction

Opens a route, performs the scenario's steps, and measures the topmost dialog
(`[role=dialog]`, `[role=alertdialog]`, `dialog[open]`) or `<main>`:

- Dialog taller than the viewport **without** internal scroll
- Controls unreachable inside a non-scrolling dialog
- Primary action still reachable with the **virtual keyboard** open (viewport shrunk to 45 %)
- `Escape` closes the dialog
- Horizontal overflow, small tap targets, page errors
- A missing trigger is reported as **not audited** — never as clean

### `redirects`

Requests each path without following redirects and compares status and
`Location` (relative and absolute same-origin URLs are equivalent).

### `content-diff`

Renders each route on two servers, extracts the **visible text** (scrolling first so lazy sections mount) and compares it as a multiset: order may change, wording and count may not. Proves a redesign or refactor did not change content.

## Device profiles

**Chromium** (declared viewports — cover Android, Windows and macOS):

| Name | Viewport | DPR | Touch |
|---|---|---|---|
| `phone-320` | 320 × 568 | 2 | ✓ |
| `android-360` | 360 × 800 | 3 | ✓ |
| `iphone-se` | 375 × 667 | 2 | ✓ |
| `iphone-pro` | 393 × 852 | 3 | ✓ |
| `iphone-pro-max` | 440 × 956 | 3 | ✓ |
| `ipad-portrait` | 834 × 1194 | 2 | ✓ |
| `windows-1366` | 1366 × 768 | 1 | |
| `macbook-air-13` | 1440 × 900 | 2 | |
| `macbook-pro-14` | 1512 × 982 | 2 | |
| `desktop-1080p` | 1920 × 1080 | 1 | |

**WebKit** (Playwright's real device descriptors — the iOS Safari engine):
`iPhone SE`, `iPhone 15`, `iPhone 15 Pro Max`, `iPad Mini`, `iPad Pro 11`.

**States** run on `iphone-se`, `iphone-pro`, `ipad-portrait` and `laptop-1366`.

All three lists are replaceable in the config.

## Configuration

`qa-sweep.config.json` in the working directory (or `--config <file>`). Every
key is optional; unknown keys are rejected so typos fail loudly. A complete
example lives in [`examples/qa-sweep.config.json`](examples/qa-sweep.config.json).

| Key | Default | Description |
|---|---|---|
| `baseUrl` | `http://127.0.0.1:3000` | Server under test |
| `routes` | `["/"]` | Paths to sweep |
| `engines` | `["chromium"]` | `chromium`, `webkit` or both |
| `outDir` | `qa-results` | Output directory |
| `screenshots` | `true` | Capture screenshots while scrolling |
| `screenshotsPerRoute` | `3` | Viewport-sized captures per route × profile |
| `maxScrollSteps` | `10` | Scroll steps used to wake lazy content |
| `minTapTarget` | `44` | Minimum touch target height (px) |
| `minInputFontPx` | `16` | Smallest input font that does not trigger iOS zoom |
| `stripUpgradeInsecureRequests` | `true` | Remove that CSP directive from documents (see [Troubleshooting](#troubleshooting)) |
| `localStorage` | `{}` | Key/values set before page scripts run — e.g. dismiss cookie banners |
| `ignoreSelectors` | `.sr-only`, `[data-sr-only]`, `.visually-hidden` | Never reported |
| `proseSelectors` | `p`, `li`, `blockquote`, `td` | Inline links inside these are prose, not tap targets |
| `navigationTimeoutMs` | `45000` | Navigation timeout |
| `networkIdleTimeoutMs` | `5000` | Cap on waiting for network idle (pages that poll never idle) |
| `settleMs` | `700` | Pause after load before measuring |
| `profiles.chromium` | built-in | `[{ name, width, height, dpr, touch }]` |
| `profiles.webkit` | built-in | Playwright device names |
| `profiles.states` | built-in | `[{ name, width, height, dpr, touch }]` |
| `states` | `[]` | Interaction scenarios — see below |
| `redirects` | `[]` | `[{ path, status, location? }]` |
| `contentDiff.routes` | `routes` | Routes compared by `content-diff` |
| `contentDiff.width` / `height` | `1440` / `900` | Viewport for `content-diff` |

## Interaction states

```json
{
  "states": [
    {
      "name": "invite-member",
      "route": "/settings",
      "only": ["iphone-se", "laptop-1366"],
      "steps": [
        { "click": { "role": "button", "name": "Invite" } },
        { "fill": { "css": "input[type=email]" }, "value": "someone@example.com" },
        { "press": "Tab" },
        { "wait": 300 }
      ]
    }
  ]
}
```

| Step | Meaning |
|---|---|
| `{ "click": { "css": "…" } }` | Click the first match of a CSS selector |
| `{ "click": { "text": "…" } }` | Click the first element containing the text |
| `{ "click": { "role": "button", "name": "…" } }` | Click by ARIA role and accessible name |
| `{ "fill": { … }, "value": "…" }` | Type into a field (same targeting) |
| `{ "press": "Escape" }` | Press a key |
| `{ "wait": 300 }` | Wait in milliseconds |

`only` limits a scenario to some profiles (e.g. a hamburger menu that exists
only on phones). Set `"escapeCloses": false` for layers that intentionally
ignore `Escape`.

## CI

Every command exits non-zero on findings, so it can gate a pull request:

```yaml
# .github/workflows/qa.yml
name: QA
on: pull_request
jobs:
  qa:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: npm }
      - run: npm ci && npm run build
      - run: npm start -- --port 3200 &
      - run: npx wait-on http://127.0.0.1:3200
      - run: npx qa-sweep browsers --with-deps
      - run: npx qa-sweep all http://127.0.0.1:3200 --engine both --no-screenshots
      - if: always()
        uses: actions/upload-artifact@v4
        with: { name: qa-results, path: qa-results }
```

## Programmatic API

```js
import { mergeConfig, runLayout, runStates } from "qa-sweep";

const config = mergeConfig({ baseUrl: "http://127.0.0.1:3200", routes: ["/", "/pricing"], engines: ["webkit"] });
const exitCode = await runLayout(config);
```

Also exported: `runRedirects`, `runContentDiff`, `runDoctor`, `runInstall`,
`runUninstall`, `loadConfig`, `validateConfig`, `layoutFindings`,
`stateFindings`, `diffTextFragments` and the profile lists.

## Troubleshooting

**WebKit pages render unstyled on localhost (Times New Roman, no layout).**
Your CSP contains `upgrade-insecure-requests`; WebKit applies it even on
`http://localhost` and the HTTPS requests fail. Keep
`stripUpgradeInsecureRequests: true` (the default).

**Unstyled page in both engines with Next.js `output: "standalone"`.** Static
files are not copied into `.next/standalone` by `next build`. See
[serving.md](skills/qa-sweep/references/serving.md#nextjs-standalone-copy-the-static-files).

**Every route says "redirected to /login".** The screens need a session. Use a
seeded staging account or the [mock backend recipe](skills/qa-sweep/references/mock-backend.md).

**Every route reports "still covered by" a cookie banner.** Pre-dismiss it with
`localStorage` and audit the banner once as its own state.

**The sweep never finishes inside an agent.** Some harnesses suspend background
processes between tool calls. Slice the run: `--routes /a,/b,/c` or `--only …`.

**"The chromium browser for Playwright X is not installed".** Run
`npx qa-sweep browsers`. It downloads the builds for the exact Playwright
version qa-sweep uses — a bare `npx playwright install` may fetch a different
version whose browsers do not match. On CI/Linux add `--with-deps`.

**"Nothing is answering at …".** The sweep checks the server before launching
any browser. Start the production build first (see
[serving.md](skills/qa-sweep/references/serving.md)).

**The iOS Simulator will not load `http://localhost`.** It forces HTTPS. Use
`--engine webkit` locally and the simulator for HTTPS deployments — see
[native-and-desktop.md](skills/qa-sweep/references/native-and-desktop.md).

## Development

```bash
git clone https://github.com/matheusbgodoi/qa-sweep && cd qa-sweep
npm install
node bin/qa-sweep.js browsers
npm run lint                 # Biome
npm test                     # unit tests (node:test)
npm run test:integration     # real Chromium + WebKit against fixture pages with planted defects
```

The integration fixtures in [`test/fixtures`](test/fixtures) contain one page per
defect class; each rule is proven to fire on a broken page and stay quiet on a
clean one. Contributions are welcome — please add a fixture with every new rule.

## License

[MIT](LICENSE) © Matheus Godoi
