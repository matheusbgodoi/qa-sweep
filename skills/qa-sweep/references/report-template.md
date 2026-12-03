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

Tools: qa-sweep <version> (`layout`, `states`, `redirects`, `content-diff`),
mock backend <yes/no, roles>, static review by cluster (<n> leads).
Raw data: `qa-results/*.json`, screenshots in `qa-results/screenshots/`.

## 2. Findings

### 2.1 <short title> — **<critical | high | medium | low>**

- **Where:** <route> @ <profile> @ <engine>
- **Measured:** <the exact number/selector from the sweep>
- **Impact:** <who is affected, how often, can they recover>
- **Fix:** <what changed, commit/PR>
- **Re-measured:** <sweep slice + result, both engines>

## 3. Leads that did not reproduce

| Lead | Source | Why it is not a defect |
| ---- | ------ | ---------------------- |

## 4. Not covered

<surfaces, devices or states not audited, and why>

## 5. How to repeat

<exact commands: checkout, build, serve, mock, sweeps>
```

## Severity guide

- **Critical** — blocks a core task for a whole platform/segment (e.g. navigation
  unreachable on every phone's first visit; cannot save).
- **High** — blocks a task on some profiles or a secondary flow; data loss risk.
- **Medium** — degrades a task, has a workaround (zoom stuck, clipped label).
- **Low** — cosmetic, no task impact.
