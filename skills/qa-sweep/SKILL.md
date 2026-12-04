---
name: qa-sweep
description: Run an evidence-first QA pass on any web app, landing page or web-based product — check out the code in isolation, serve it like production, sign in or mock the backend, then measure in real browsers (Chromium and WebKit/Safari) — responsive layout on phones, tablets and desktops, dialogs and menus opened by interaction, accessibility (axe-core WCAG 2.2 AA plus text spacing, reflow, keyboard focus, reduced motion), Core Web Vitals, SEO metadata, security headers, broken links, visual regression, redirects and content parity — and write a measured report, then clean up. Use when asked to QA, test, audit, review or "check mobile/desktop/accessibility/performance" for a project, branch, PR or deploy, or before a release.
license: MIT
compatibility: Needs Node.js 22.12+ and network access to download Playwright browsers once (npx qa-sweep browsers). Works in any agent that can run shell commands.
metadata:
  author: Matheus Godoi
  homepage: https://github.com/matheusbgodoi/qa-sweep
  version: "1.0.0"
---

# qa-sweep — evidence-first QA

Every finding in a QA report must be **measured in a real browser**, reproducible
with one command, and re-measured after the fix. Opinions, code-reading guesses
and screenshots that cannot be regenerated are not findings.

The `qa-sweep` CLI does the mechanical measuring; this skill is the procedure
around it. Run it with `npx qa-sweep <command>` (no install needed) or a local
`node_modules/.bin/qa-sweep`. `npx qa-sweep --help` lists every command and flag;
`npx qa-sweep rules` lists every rule id a finding can carry.

## 0. Scope — before touching anything

Write down, in the report draft:

- **Target**: repo + branch/PR/commit, or a URL (local, preview, production).
- **Surfaces**: public pages, signed-in app, admin/back-office, emails, native shells.
- **Baseline** to compare against (usually `main` or the last release), if any.
- **Platforms promised** by the product. Default matrix: 320–440px phones, iPad portrait,
  1366/1440/1512/1920 desktops, Chromium **and** WebKit.
- **Checks that matter** for this product (all are on by default except `visual`):
  layout, states, a11y, perf, seo, security, links, redirects, visual, content-diff.
- **Limits**: production is read-only; never create real orders, messages, payments or
  account changes; never use real customer data; never commit secrets, session files
  or evidence that contains them.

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

QA of a deployed URL only (no code)? Skip to step 2's checks with `npx qa-sweep doctor <url>`.

## 2. Serve it like production

QA the **production build**, not the dev server: dev mode hides minification,
static-export, CSP and caching bugs, and its performance numbers are meaningless.
Use a free port and a separate build output so you never overwrite someone
else's build. Framework recipes: [references/serving.md](references/serving.md).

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

Pick one, in this order of preference:

1. **Real session, test account**: `npx qa-sweep login <url> --route /login` opens a
   visible browser; sign in by hand (SSO and 2FA work), press Enter, and the session is
   saved to `.auth/qa-sweep.json`. Use it with `--storage-state .auth/qa-sweep.json` or
   `auth.storageState` in the config. Make sure `.auth/` is git-ignored.
2. **Header/basic auth** for preview deployments: `auth.headers` (sent only to the
   app's own origin) or `auth.httpCredentials`, with secrets as `${ENV_VAR}` in the config.
3. **Mock backend** when the backend is expensive to run: typed fixtures with
   layout-breaking extremes, one mock per role. Recipe: [references/mock-backend.md](references/mock-backend.md).

Details, sessionStorage apps and pitfalls: [references/auth.md](references/auth.md).
Never use a real customer's account.

## 4. Configure

```bash
npx qa-sweep init                          # starter qa-sweep.config.json (with $schema for autocomplete)
npx qa-sweep discover --write routes.json  # routes from sitemap.xml + crawl, to paste into "routes"
```

Fill in: every route (public, customer, admin — separate route files are fine),
`localStorage` keys that dismiss first-visit banners (audit the banner itself
separately), interaction `states` (menus, sheets, confirm dialogs, editors in
modals, form errors), expected `redirects`/404s, perf `budgets`, and `rules`
overrides for accepted findings. The config is validated strictly: a typo is an
error, not a silently ignored key. Full reference: the project README.

## 5. Sweep

```bash
npx qa-sweep all --engine both        # every check in "checks", one HTML report
```

or one check at a time — run them **one at a time**, parallel sweeps saturate the browser:

```bash
npx qa-sweep redirects                # status codes and Location headers
npx qa-sweep layout --engine both     # routes × profiles: overflow, tap targets, iOS zoom, fixed bars, clipped text
npx qa-sweep layout --orientation landscape       # phones and tablets turned sideways
npx qa-sweep layout --pseudo-locale accented      # ~40% longer, accented text: i18n truncation
npx qa-sweep layout --pseudo-locale rtl           # dir=rtl: physical left/right CSS
npx qa-sweep states --engine both     # dialogs/sheets/menus after interaction (+ axe inside them)
npx qa-sweep a11y                     # axe WCAG 2.2 AA + text spacing, reflow, focus, traps, motion, dark mode
npx qa-sweep perf                     # LCP/CLS/TBT/FCP, mobile throttled, median of 3, images, weight
npx qa-sweep seo                      # title, description, canonical, robots, OG, JSON-LD, sitemap
npx qa-sweep security                 # headers, cookie flags, public source maps
npx qa-sweep links                    # crawl: broken links, failed requests, mixed content
npx qa-sweep visual                   # screenshot baselines + pixel diff (first run creates baselines)
npx qa-sweep content-diff <baseline-url> <candidate-url>   # redesigns: proves no copy changed
```

Open `qa-results/index.html`: findings by severity, filterable by check and text,
with screenshots. `results.json` has everything machine-readable.

**Inside an agent harness that suspends background processes between calls,
slice the run**: ~3 routes per call (`--routes /a,/b,/c`), a few states
(`--only menu,checkout`) or one check at a time. Full lists may not finish there.
On re-checks after fixes, add `--no-screenshots`: screenshots dominate wall time.

What each check measures, what it deliberately ignores, and the known false
positives: [references/pitfalls.md](references/pitfalls.md). Accessibility and
performance specifics: [references/accessibility.md](references/accessibility.md),
[references/performance.md](references/performance.md). Read them before calling
anything a false positive — or a pass.

## 6. Triage every finding

For each finding, in the HTML report or `results.json`:

1. **Reproduce** it: open the route at that profile and engine, look at the screenshot.
2. **Classify**: real defect, accepted (a `waivers` entry with its `reason` and an
   `until` date — it stays in the report and comes back when it expires; prefer it to
   `rules: { "<id>": "off" }`), needs validation (keep it, say what would settle it), or a
   tool false positive (report it upstream with a minimal page). Keep rejected leads with
   their reason.
3. **Never drop a "NOT audited" / `run/failed` / `states/not-triggered` row**: something
   was not checked. Fix the config or the environment and rerun.

## 7. Read the code in parallel — then verify in the browser

While sweeps run, read the code by cluster (app shell/navigation, design-system
primitives, each feature area, auth/legal/error pages, admin). Each static
suspicion is a **lead, not a finding**: reproduce it in the browser before it
enters the report. Record leads that did not reproduce, with why — that is part
of the evidence. Checklist: [references/static-review.md](references/static-review.md).

## 8. Beyond what the CLI measures

Automated checks find a fraction of real problems (for accessibility, roughly a third
to a half). Also cover, as the product requires:

- **Screen reader pass** on the key flows (VoiceOver on iOS/macOS, NVDA or TalkBack):
  names, order, announcements of errors and route changes.
- **Keyboard-only** walkthrough of the key flows end to end (the CLI checks focus is
  visible and moves; it cannot judge whether the order makes sense).
- First-visit flows (cookie banners, onboarding, legal acceptance gates).
- Error paths: 4xx/5xx from the backend, offline, empty states, very long names, 5-digit counts.
- Real devices for anything touch- or keyboard-critical; native shells and desktop apps:
  [references/native-and-desktop.md](references/native-and-desktop.md).
- Field performance (CrUX / RUM) — lab numbers are for regressions, not for what users feel.
- **Manual security checks, with the team's own test accounts** — what the CLI deliberately
  does not do: authorization between two accounts (can user A open user B's record by
  changing an id?), role changes, session expiry and logout, rate limits on login and
  password reset, file-upload handling. Ask before testing anything that writes data.

### Security rules of engagement

`qa-sweep security` is black-box and non-destructive: GET/HEAD only, to the app's own
origin, no payloads, no fuzzing, no crafted headers. The default probes fetch the page a few
times, a random 404 path and (for an https host) `http://<host>/`. The active probes
`security.probes.exposedFiles` and `security.probes.cors` are **off** by default: before
enabling them against production, tell whoever owns its WAF and alerting (they look like
reconnaissance), and never probe a host you are not authorised to test.

### Secrets found during QA

A credential in a bundle, a page or a log is reported **redacted** (first and last four
characters and its length) in every qa-sweep output. Keep it that way: never paste the
value into the report, a ticket, chat or a commit; refer to it by its redacted fingerprint
and file. Ask the owner to **rotate it first**, then remove it from client code.

## 9. Fix → re-measure

For every fix: rerun the exact slice that found it and attach before/after
numbers. A fix is done only when the measurement is clean in **both** engines.
Keep the first run's `qa-results/results.json` as a baseline and rerun with
`--baseline <old>/results.json` to see which findings are new and which are gone (resolved
findings are listed only for screens audited in both runs).

## 10. Report

Use [references/report-template.md](references/report-template.md). Severity
reflects user impact (who, how often, can they recover), not how the code looks.
Each finding: where (route @ profile @ engine), the rule id, what was measured,
impact, fix, re-measurement. Keep `qa-results/` (HTML, JSON, screenshots) next
to the report.

Be exact about coverage: copy `results.json` → `coverage` (checks run, engines, routes
run of configured, `partial` and its reasons) into the report, list every NOT audited
screen, and end with one verdict line — **PASS**, **FAIL** or **NOT COVERED** (partial:
say what was not covered). Never call a partial run a pass.

## 11. Put it in CI (optional, when asked)

The same config runs in CI with the GitHub Action or plain `npx`, with JUnit,
SARIF and GitHub annotations, and `--baseline` + `--only-new` so a legacy app
can adopt it without fixing everything first: [references/ci.md](references/ci.md).

## 12. Clean up — only your own residue

Stop the servers and mocks you started, remove the worktrees/clones you created
(`git worktree remove ../qa-<branch>`), delete temporary build outputs and any
session file you created for this task. Do not touch other people's servers,
branches, stashes or data.

## Exit codes

`0` clean · `1` findings at or above `failOn` (default `warning`) · `2` usage,
config or setup problem (server not answering, browser missing, invalid config,
styles that did not load, most screens NOT audited) · `3` internal error (a
qa-sweep bug: rerun with `QA_SWEEP_DEBUG=1` and report it). Safe to wire into CI
as-is.
