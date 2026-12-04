# Running qa-sweep in CI

## GitHub Action

```yaml
name: QA
on: [pull_request]
jobs:
  qa:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22, cache: npm }
      - run: npm ci && npm run build
      - run: npm run start -- --port 3000 &        # production server
      - run: npx wait-on http://127.0.0.1:3000
      - uses: matheusbgodoi/qa-sweep@v1
        with:
          url: http://127.0.0.1:3000
          command: all
          fail-on: error
```

The action installs qa-sweep in an isolated prefix (never in your project) with the matching
browsers (cached by Playwright version), runs the command, prints GitHub annotations and a
job summary, and uploads the output directory as an artifact named
`qa-sweep-report-<job>-<matrix index>-<attempt>` (HTML report, JSON, JUnit, SARIF,
screenshots). Its inputs and outputs are listed in the README ("CI and the GitHub Action").
A `.mjs`/`.js` config that imports `"qa-sweep"` needs qa-sweep in the project's
`devDependencies`; a JSON config needs nothing.

Signed-in CI runs: create the session in a setup step with `qa-sweep login --scripted`
(credentials from secrets as `${ENV}` placeholders) and pass `--storage-state`; never commit
`.auth/`. Preview deployments behind protection: `auth.headers` from a secret.

## Plain npx (any CI)

```bash
npx qa-sweep browsers chromium webkit --with-deps
npx qa-sweep all http://127.0.0.1:3000 --reporter html,junit,sarif --fail-on error
```

- `junit.xml`: GitLab (`artifacts:reports:junit`), Jenkins, CircleCI, Azure DevOps test tabs.
- `qa-sweep.sarif`: SARIF viewers and dashboards. Web findings have no source file, so
  GitHub code scanning shows them without line annotations; prefer the GitHub reporter there.
- On GitHub, annotations are capped by GitHub at 10 per type per step; the job summary and
  the HTML report have everything.

## Adopting on an existing app: baselines

Fixing every finding before turning CI on is rarely possible. Record today's state and fail
only on **new** findings:

```bash
npx qa-sweep all --out qa-baseline          # once, on main; commit qa-baseline/results.json
npx qa-sweep all --baseline qa-baseline/results.json --only-new
```

A finding is "the same" when command, route, profile, engine, rule and target match —
changing pixel counts do not make it new. Refresh the baseline when you fix things.

## Visual baselines in CI

Screenshots differ between macOS and Linux (font rendering). Create baselines **on CI**
(`npx qa-sweep visual --update` in a manual workflow, then commit `qa-baselines/`), or run
locally in the same Docker image CI uses. Baseline names include the engine and OS.

## Test the build you meant to test

`expectRevision` makes the run exit 2 unless the server reports the expected build, e.g.
`{ "url": "/version.json", "json": "commit", "equals": "${GITHUB_SHA}" }` (or `header`
instead of `json`). `results.json` → `provenance` records qa-sweep, Node, Playwright and
browser versions, the git revision of the working directory and a hash of the config with
secrets redacted.

## Exit codes

`0` clean · `1` findings at or above `failOn` · `2` usage, config or setup problem,
including a run where more than `screen.maxNotAuditedRatio` of the screens were NOT audited
(usually an expired session) and an `expectRevision` mismatch · `3` internal error (a
qa-sweep bug) · `130` / `143` interrupted by SIGINT / SIGTERM (a job timeout or cancel; no
report is written). A `2` in CI almost always means the server was not up yet, browsers were
not installed, or the session expired.
