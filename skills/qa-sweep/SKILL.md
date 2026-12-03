---
name: qa-sweep
description: Run an evidence-first QA pass on any web app, landing page or web-based product — clone or check out the code in isolation, serve it like production, mock the backend when auth blocks the screens, sweep every route across real phone/tablet/desktop profiles in Chromium and WebKit (Safari), audit dialogs and menus opened by interaction, verify redirects and content parity, then write a measured report and clean up. Use when asked to QA, test, audit, review or "check mobile/desktop" for a project, branch, PR or deploy, or before a release.
---

# qa-sweep — evidence-first QA

Every finding in a QA report must be **measured in a real browser**, reproducible
with one command, and re-measured after the fix. Opinions, code-reading guesses
and screenshots that cannot be regenerated are not findings.

The `qa-sweep` CLI does the mechanical measuring. This skill is the procedure
around it. Run it with `npx qa-sweep <command>` (no install needed) or a local
`node_modules/.bin/qa-sweep`.

## 0. Scope — before touching anything

Write down, in the report draft:

- **Target**: repo + branch/PR/commit, or a URL (local, preview, production).
- **Surfaces**: public pages, signed-in app, admin/back-office, emails, native shells.
- **Baseline** to compare against (usually `main` or the last release), if any.
- **Platforms promised** by the product. Default matrix: 320–440px phones, iPad portrait,
  1366/1440/1512/1920 desktops, Chromium **and** WebKit.
- **Limits**: production is read-only; never create real orders, messages, payments or
  account changes; never use real customer data; never commit secrets or evidence that
  contains them.

## 1. Get the code — isolated

Never QA inside someone else's working copy, and never take their dev server's port.

```bash
# fresh clone
git clone <repo-url> qa-<project>-<yyyy-mm-dd> && cd qa-<project>-<yyyy-mm-dd>
git switch <branch>              # or: gh pr checkout <number>

# or, from an existing clone: a worktree per ref under test
git worktree add ../qa-<branch> <branch>
git worktree add ../qa-main main   # baseline, if comparing
```

Install with the lockfile's tool (`npm ci`, `pnpm i --frozen-lockfile`, `yarn --immutable`,
`bun i --frozen-lockfile`). Record the exact commit SHA in the report.

## 2. Serve it like production

QA the **production build**, not the dev server: dev mode hides minification,
static-export, CSP and caching bugs. Use a free port and a separate build output
so you never overwrite someone else's build. Details and framework recipes:
[references/serving.md](references/serving.md).

Then confirm the environment before sweeping:

```bash
npx qa-sweep browsers                        # once per machine (matching Chromium + WebKit)
npx qa-sweep doctor http://127.0.0.1:<port>
```

Open one page and check it is **styled**. An unstyled page makes the whole run a
false positive (most common causes: static files not copied into a standalone
server; `upgrade-insecure-requests` on http://localhost in WebKit — the CLI strips
it by default).

## 3. Unblock signed-in screens

If most of the product needs a session and the backend is expensive to run,
stand up a **mock backend** that returns typed fixtures with layout-breaking
extremes. Run one mock per role (customer, admin…) because many apps redirect
each role away from the other's screens. Recipe and pitfalls:
[references/mock-backend.md](references/mock-backend.md).

Alternatively use a seeded staging account — never a real customer's.

## 4. Configure

```bash
npx qa-sweep init        # writes qa-sweep.config.json
```

Fill in: every route (public, customer, admin — separate route files are fine),
`localStorage` keys that dismiss first-visit banners (audit the banner itself
separately), interaction `states` (menus, sheets, confirm dialogs, editors in
modals) and expected `redirects`/404s. Full reference: the project README.

## 5. Sweep

Run **one sweep at a time** — parallel sweeps saturate the browser and take
longer than serial ones.

```bash
npx qa-sweep redirects                  # status codes and Location headers
npx qa-sweep layout --engine both       # routes × profiles, Chromium + WebKit
npx qa-sweep states --engine both       # dialogs/sheets/menus after interaction
npx qa-sweep content-diff <baseline-url> <candidate-url>   # redesigns: proves no copy changed
```

**Inside an agent harness that suspends background processes between calls,
slice the run**: ~3 routes per call (`--routes /a,/b,/c`) or a few states
(`--only menu,checkout`). Full lists never finish there.

On re-checks after fixes, add `--no-screenshots`: screenshots dominate wall time.

What each sweep measures and what it deliberately ignores:
[references/pitfalls.md](references/pitfalls.md). Read it before calling
anything a false positive.

## 6. Read the code in parallel — then verify in the browser

While sweeps run, read the code by cluster (app shell/navigation, design-system
primitives, each feature area, auth/legal/error pages, admin). Each static
suspicion is a **lead, not a finding**: reproduce it in the browser before it
enters the report. Record leads that did not reproduce, with why — that is part
of the evidence. Checklist: [references/static-review.md](references/static-review.md).

## 7. Beyond the viewport

The CLI covers responsive web layout. Also cover, as the product requires:

- Keyboard-only navigation, visible focus, Escape/Enter behaviour, screen-reader labels.
- First-visit flows (cookie banners, onboarding, legal acceptance gates).
- Error paths: 4xx/5xx from the backend, empty states, very long names, 5-digit counts.
- Native shells, desktop apps, real iOS/Android devices:
  [references/native-and-desktop.md](references/native-and-desktop.md).

## 8. Fix → re-measure

For every fix: rerun the exact sweep slice that found it and attach before/after
numbers. A fix is done only when the measurement is clean in **both** engines.

## 9. Report

Use [references/report-template.md](references/report-template.md). Severity
reflects user impact (who, how often, can they recover), not how the code looks.
Each finding: where (route @ profile @ engine), what was measured, impact, fix,
re-measurement. Keep the `qa-results/*.json` and screenshots next to the report.

## 10. Clean up — only your own residue

Stop the servers and mocks you started, remove the worktrees/clones you created
(`git worktree remove ../qa-<branch>`), delete temporary build outputs. Do not
touch other people's servers, branches, stashes or data.

## Exit codes

Every command exits `0` when clean and `1` when something needs action, `2` on
usage/config errors — safe to wire into CI as-is.
