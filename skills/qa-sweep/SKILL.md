---
name: qa-sweep
description: Run an evidence-first QA pass on any web app, landing page or web-based product — check out the code in isolation, serve it like production, sign in or mock the backend, then measure in real browsers (Chromium and WebKit/Safari) — responsive layout on phones, tablets and desktops, dialogs and menus opened by interaction, accessibility (axe-core WCAG 2.2 AA plus text spacing, reflow, keyboard focus, reduced motion), Core Web Vitals, SEO metadata, security headers, broken links, visual regression, redirects and content parity — and write a measured report, then clean up. Use when asked to QA, test, audit, review or "check mobile/desktop/accessibility/performance" for a project, branch, PR or deploy, or before a release.
license: MIT
compatibility: Needs Node.js 22.12+ and network access to download Playwright browsers once (npx qa-sweep browsers). Works in any agent that can run shell commands.
metadata:
  author: Matheus Godoi
  homepage: https://github.com/matheusbgodoi/qa-sweep
  version: "1.1.1"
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
- **Checks that matter** for this product. `qa-sweep all` runs `config.checks`: by default
  redirects, layout, states, a11y, seo, security, links and perf. `visual` is opt-in (add it
  to `checks`), and `content-diff` is never part of `all`: run it on its own for redesigns.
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

Keep the server's log as evidence: start it with `… 2>&1 | tee qa-server.log`, and after
each sweep grep it for 5xx, unhandled errors and stack traces. A page that looks fine while
the server logs an exception is a finding (server-side, with the log line as evidence).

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
   **An agent has no terminal to press Enter in** (the interactive login refuses to run
   without a TTY). Use one of:
   - `npx qa-sweep login --scripted`: runs the `auth.login` steps from the config headless,
     credentials only as `${ENV}` placeholders (README, "Scripted login").
   - `npx qa-sweep login <url> --route /login --until-url '/dashboard'` (or
     `--until-cookie session`): a person signs in in the visible window and the session is
     saved as soon as the URL or cookie shows success, with no Enter needed.
2. **Header/basic auth** for preview deployments: `auth.headers` (sent only to the
   app's own origin) or `auth.httpCredentials`, with secrets as `${ENV_VAR}` in the config.
3. **Mock backend** when the backend is expensive to run: typed fixtures with
   layout-breaking extremes, one mock per role. Recipe: [references/mock-backend.md](references/mock-backend.md).

**One run per role.** Admin, customer and guest see different screens, and many apps
redirect a role away from the others' routes. Save one session per role and run each with
`--label <role> --out qa-results/<role>`, then `qa-sweep merge` them: labelled rows never
replace each other. A route a role is not meant to see belongs in that role's
`screen.allowRedirects` (or out of its routes), not in the findings.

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
modals, form errors), expected `redirects`/404s, perf `budgets`, and `waivers`
for accepted findings. The config is validated strictly: a typo is an
error, not a silently ignored key. Full reference: the project README.

- **Wrong-screen guard**: tell qa-sweep what a real screen looks like, so a login wall, a
  plan-limit page or a half-rendered shell is reported as `run/not-audited` instead of being
  audited: `screen.ready` / `screen.readyByRoute` (an app-shell selector), `screen.blockedText`
  (text only blocking screens show), `screen.expectStatus` for routes meant to answer 404.
- **Network-boundary states**: a `states` entry with `network` mocks shows the screens a
  happy-path backend never does, with the rest of the app real: a 500
  (`{ "url": "**/api/items", "status": 500 }`), an empty list (`transform: "empty"`), one item,
  5,000 items (`many:5000`), worst-case values (`worst`), a slow answer (`delayMs`, which also
  measures the loading skeleton), a failed request (`abort`) or `{ "offline": true }` as a step.
  A canned answer never reaches the server; a `transform` fetches only the page's own GET.
- **Build identity**: `expectRevision` makes the run exit 2 unless the server reports the
  commit you meant to test (a stale preview is the commonest wrong target).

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
npx qa-sweep a11y                     # axe WCAG 2.2 AA + text spacing, reflow, resize, keyboard walk, focus, labels, motion
npx qa-sweep perf                     # LCP/CLS/TBT/FCP, mobile throttled, median of 3, images, weight
npx qa-sweep seo                      # title, description, canonical, robots, OG, JSON-LD, sitemap
npx qa-sweep security                 # headers, CSP, cookies, source maps, secrets in bundles (GET/HEAD only)
npx qa-sweep links                    # crawl: broken links, failed requests, mixed content
npx qa-sweep visual                   # screenshot baselines + pixel diff (first run creates baselines)
npx qa-sweep content-diff <baseline-url> <candidate-url>   # redesigns: proves no copy changed
```

Open `qa-results/index.html`: findings by severity, filterable by check and text,
with screenshots. `results.json` has everything machine-readable.

**Inside an agent harness that suspends background processes between calls,
slice the run**: ~3 routes per call (`--routes /a,/b,/c`), a few states
(`--only menu,checkout`) or one check at a time, each slice with its own `--out`, then
combine them into one report:

```bash
npx qa-sweep layout --routes /,/pricing,/login --out out/slice-1
npx qa-sweep layout --routes /app,/app/settings --out out/slice-2
npx qa-sweep merge out/slice-1 out/slice-2 --out qa-results
```

Full lists may not finish in one call there. On re-checks after fixes, add
`--no-screenshots`: screenshots dominate wall time. Agents read the console with
`--summary` (the default without a TTY): totals per rule, the worst findings and every
NOT audited screen, instead of thousands of lines.

For data-driven layout bugs, run `layout --pseudo-locale worst` (long names, huge
numbers, long words: [references/worst-case-data.md](references/worst-case-data.md)), the
network-boundary states above for empty, error and huge lists, and pair the sweep with a
manual "break the UI" pass on the key screens (`break-ui` skill, when your agent has it).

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
4. **Separate noise from defects** before counting anything
   ([references/triage.md](references/triage.md)): group findings by component (one design-system
   button under 24 px is one defect, not 80 findings), treat `info` advisories
   (`layout/tap-target-advisory`, `layout/tiny-text`, hardening notes) as notes, and confirm
   environment-caused findings (local headers, third-party console noise) on the deployed URL.
5. **Negative control.** Before trusting a clean result on a rule that matters, show the
   detector fires here: a route or state known to have the defect (or a planted one in a
   scratch page) must be reported. A rule that cannot fail proves nothing.
6. **Refute before you send.** Before findings reach developers, run an independent
   refutation pass: a second agent (or you, after a fresh rerun of the slice) tries to
   prove each finding wrong: reproduce it from its command alone, check the screenshot is
   the right screen, check the environment (local vs production headers, third-party
   noise). Whatever does not survive moves to "leads that did not reproduce".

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
  password reset, file-upload handling. Also:
  - **Logout and the back button**: after logout, Back must not show the signed-in
    screens from the cache (`Cache-Control: no-store` on private pages).
  - **Account switch**: sign out of A and into B in the same tab; nothing of A's data
    (lists, drafts, avatars, cached API responses) may show for B.
  - **Delete propagation**: a deleted item (or account) disappears everywhere it was
    shown: lists, search, counters, shared links and other open tabs, after a reload.

  Ask before testing anything that writes data.

### Security rules of engagement and secrets

Everything stays black-box and non-destructive, for qa-sweep and for you: GET/HEAD only to
the app's own origin, no payloads, fuzzing, load tests or brute force, and **stop at the
minimum evidence**. The probes `security.probes.exposedFiles` and `.cors` are off by
default; warn the WAF/alerting owner before enabling them against production. A credential
found during QA is referred to only by its redacted fingerprint, and its owner **rotates it
first**. Route URLs and screenshots are not redacted. What each probe sends and the full
procedure: [references/security.md](references/security.md).

## 9. Fix → re-measure

**See it fail first**: before fixing, rerun the slice and confirm it reports the finding
(a fix "verified" by a slice that never failed proves nothing). For every fix: rerun the
exact slice that found it and attach **before/after numbers** (e.g. `document 412px →
375px`, `LCP 4.1 s → 2.3 s`, `12 → 0 findings of layout/overflow`). A fix is done only when the measurement is clean in **both** engines.
Keep the first run's `qa-results/results.json` as a baseline and rerun with
`--baseline <old>/results.json` to see which findings are new and which are gone (resolved
findings are listed only for screens audited in both runs). Lock fixes in: keep that
baseline (or a `states` entry, or a `--pseudo-locale worst` run) in CI with `--only-new`, so
the defect cannot come back unnoticed. Evidence you gathered by hand (screen reader,
real device) goes into a manual-evidence table in the report.

## 10. Report

Use [references/report-template.md](references/report-template.md). Severity
reflects user impact (who, how often, can they recover), not how the code looks.
Each finding: where (route @ profile @ engine), the rule id, what was measured,
impact, fix, re-measurement. Keep `qa-results/` (HTML, JSON, screenshots) next
to the report.

Be exact about coverage: copy `results.json` → `coverage` (checks run, engines, routes
run of configured, `partial` and its reasons) and `provenance` (qa-sweep, browser and git
revision) into the report, list every NOT audited screen and every surface you did not
audit, and end with one verdict line:

- **PASS** — everything in scope was audited and nothing is at or above `failOn`.
- **PARTIAL PASS — <what was not covered>** — what was audited is clean, but coverage is
  partial (`coverage.partial`, a skipped engine or surface). The gap is part of the label;
  never shorten it to "pass".
- **FAIL** — defects at or above `failOn` (list them).
- **NOT COVERED** — too little was audited to judge (exit 2, most screens not audited).

## 11. Put it in CI (optional, when asked)

The same config runs in CI with the GitHub Action or plain `npx`, with JUnit,
SARIF and GitHub annotations, and `--baseline` + `--only-new` so a legacy app
can adopt it without fixing everything first: [references/ci.md](references/ci.md).

Releasing after the QA (preview sweep against a production baseline, build identity with
`expectRevision`, rollback triggers, post-deploy smoke): [references/release.md](references/release.md).

## 12. Clean up — only your own residue

Stop the servers and mocks you started, remove the worktrees/clones you created
(`git worktree remove ../qa-<branch>`), delete temporary build outputs and any
session file you created for this task. Do not touch other people's servers,
branches, stashes or data.

## Exit codes

`0` clean · `1` findings at or above `failOn` (default `warning`) · `2` usage,
config or setup problem (server not answering, browser missing, invalid config,
styles that did not load, `expectRevision` mismatch, most screens NOT audited) · `3`
internal error (a qa-sweep bug: rerun with `QA_SWEEP_DEBUG=1` and report it) · `130` /
`143` interrupted (SIGINT / SIGTERM: no report is written). Safe to wire into CI as-is.
