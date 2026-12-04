# QA report template

Copy into `docs/qa/QA-<scope>-<yyyy-mm-dd>.md` (or wherever the project keeps
reports). No opinions: every claim links to a measurement.

```markdown
# QA — <product/area> (<yyyy-mm-dd>)

**Target:** <repo>@<branch> (<commit SHA>) · served as <command> on <url>
**Baseline:** <ref or "none">
**Why:** <the report/request that triggered this QA>

## 1. How it was measured

| Surface              | Routes | Profiles | Engines           |
| -------------------- | ------ | -------- | ----------------- |
| Public               | n      | n        | Chromium + WebKit |
| Signed-in (customer) | n      | n        | Chromium + WebKit |
| Admin                | n      | n        | Chromium          |

Tools: qa-sweep <version> (the checks actually run, e.g. `all` = redirects, seo, security,
layout, states, a11y, links, perf; `visual` and `content-diff` only if run), browsers
<from `results.json` → `provenance.browsers`>, git <provenance.git.sha, dirty?>,
signed in as <roles, one labelled run each>, mock backend <yes/no, roles>, static review by
cluster (<n> leads).
Raw data: `qa-results/results.json`, screenshots in `qa-results/screenshots/`.

Negative control: <the rule(s) the verdict rests on, and the known-bad route/state or planted
defect that proved they fire here>.

## 2. Findings

### 2.1 <short title> — **<critical | high | medium | low>**

- **Where:** <route> @ <profile> @ <engine>
- **Measured:** <the exact number/selector from the sweep; how many routes/profiles share it>
- **Impact:** <who is affected, how often, can they recover>
- **Seen failing first:** <the slice that reported it before the fix>
- **Fix:** <what changed, commit/PR, files changed>
- **Regression test:** <the test or CI slice, seen red before the fix and green after>
- **Re-measured:** <sweep slice + result, both engines, before → after numbers>

### Secrets found

| Where (file / URL / console) | Kind | Redacted fingerprint | Owner told | Rotated? |
| ---------------------------- | ---- | -------------------- | ---------- | -------- |
| <file or URL> | <provider and kind> | <first 4>…<last 4> (<length> chars), as printed by qa-sweep | <who, date> | <yes / pending> |

Never the value itself, not even partially beyond what qa-sweep printed.

### Hardening notes (not defects)

<missing optional headers, info findings, advice with its expected gain; and what is
already good>

## 3. Leads that did not reproduce

| Lead | Source | Why it is not a defect |
| ---- | ------ | ---------------------- |

## 4. Not covered

<surfaces, devices or states not audited, and why>

Coverage (from `results.json` → `coverage`): checks <run of configured>, engines <…>,
routes <run of configured>, partial: <yes/no — reasons>.
NOT audited screens: <every run/not-audited and run/failed row, with its reason>.
NOT VERIFIED: <claims you could not measure and why>.

## Gates run

<each command with its exit code and totals: errors / warnings / info>
<a gate that was interrupted, timed out or ran on a slice is listed as such: it is not a pass>

## Manual evidence

| Check | How (device, screen reader, account) | Result | Evidence |
| ----- | ------------------------------------ | ------ | -------- |

## Caveats

<what the environment changes about the numbers: e.g. headless Chromium has no dynamic
toolbar, so `dvh` = `vh` there and a real phone differs; local server without the
production CDN, compression or headers; lab perf on one machine>

## Cleanup

<synthetic accounts, test data, API keys and sessions created for this QA: each removed or
revoked, with how it was proven (e.g. the revoked key now answers 401); servers and
worktrees stopped and removed>

**Verdict:** PASS | PARTIAL PASS — <what was not covered> | FAIL | NOT COVERED (<why>)

## 5. How to repeat

<exact commands: checkout, build, serve, mock, sweeps>
```

## Honesty practices

- A detector criterion that turned out wrong is corrected in the report, not silently
  dropped: say what was wrong and what changed.
- Name every pending item; never let "everything else is fine" cover what was not run.
- Label coverage honestly. **PASS** only when everything in scope was audited and is clean.
  When what was audited is clean but coverage is partial (`coverage.partial`, a skipped
  engine, role or surface), the verdict is **PARTIAL PASS — <the gap>**, with the gap in the
  same line, and it is never shortened to "pass" in a summary. When too little was audited
  to judge (exit 2, most screens NOT audited), the verdict is **NOT COVERED**.
- Every NOT audited screen is listed with its reason, and so is every surface, role, state
  or device that was out of scope.
- Run a negative control for the rules the verdict rests on: a clean result from a detector
  that was never seen to fire in this environment proves nothing.
- Give before/after numbers for every fix and every claim of improvement.
- Hardening notes (missing optional headers, info findings) are not defects: keep them in
  their own list, and say what is already good.
- Each fix names the files it changed and the regression test, seen red before the fix and
  green after. A test that was never red proves nothing about the fix.
- Name the environment caveats that could change a verdict (e.g. `dvh` = `vh` in headless
  browsers, local vs production headers).
- An interrupted, timed-out or sliced gate is not counted as a pass.
- Synthetic identities, keys and sessions created for the QA are cleaned up, and a key's
  revocation is proven, not assumed.
- Quantify advice ("−180 KB of JS, LCP −0.4 s on the mobile profile"), not "improve performance".

## Security severity anchors

- **Blocking (error by default)**: `security/secret-in-bundle`, `security/exposed-file`,
  `security/cors-reflection`, `security/http-not-redirected`, `security/insecure-form-action`,
  `security/error-disclosure`, `security/csp-static-nonce`, `security/csp-blocked`,
  `security/compromised-script-host`. Fix before release.
- **Defects to plan (warning)**: `security/hsts`, `security/csp`,
  `security/csp-no-script-restriction`, `security/content-type-options`,
  `security/frame-options`, `security/cookie-flags`, `security/unpinned-cdn-script`,
  `security/csp-report-only`.
- **Hardening notes (info)**: `security/csp-hardening`, `security/csp-unsafe-inline`,
  `security/csp-wildcard-script`, `security/csp-meta-only`, `security/referrer-policy`,
  `security/version-disclosure`, `security/source-map`, `security/sri-missing`, and
  `security/local-headers` (headers judged on a local server). Report them in the
  hardening list, not as defects.

The exact ids and their default severities: `npx qa-sweep rules` (or `docs/rules.md`).

## Severity guide

- **Critical** — blocks a core task for a whole platform/segment (e.g. navigation
  unreachable on every phone's first visit; cannot save).
- **High** — blocks a task on some profiles or a secondary flow; data loss risk.
- **Medium** — degrades a task, has a workaround (zoom stuck, clipped label).
- **Low** — cosmetic, no task impact.
