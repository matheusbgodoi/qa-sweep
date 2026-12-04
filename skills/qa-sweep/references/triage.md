# Triage — what was not audited, what is noise, what is a defect

A sweep of 10 routes × 15 profiles can print hundreds of findings. Most of the value is in
reading them in the right order and collapsing repeats; most of the risk is in a screen
that was never measured and looks clean.

## 1. First: what was NOT audited

Read these before any defect. Each one means a part of the scope has no result at all, so
it can neither pass nor fail:

| Rule | What was not audited | Usual cause |
|---|---|---|
| `run/not-audited` | The whole screen (the row has no other findings) | Redirected to a login, HTTP ≥ 400, `screen.blockedText` matched, `screen.ready` never appeared, empty page, still rate-limited after `screen.retry` |
| `run/failed` | The whole screen | Timeout, crash, a page that never loads |
| `states/not-triggered`, `states/dialog-not-detected`, `states/expectation-failed` | The state after the steps | A trigger that is not on that profile, a click that opened nothing, an `expect` step that did not hold |
| `layout/not-expanded` | What the disclosure hides | A control that did not open with `--expand` |
| `a11y/probe-failed`, `a11y/axe-failed` | That probe, or axe, on the screen | A probe error; a CSP that blocks axe in a dialog |
| `visual/steps-truncated`, `content/scroll-capped`, `links/crawl-truncated` | The rest of the page or site | Longer than `visual.maxSteps`, infinite scroll, `links.maxPages` |

`run/*` findings cannot be turned off or downgraded, and when more than
`screen.maxNotAuditedRatio` (half) of the screens were not audited the run exits **2**.
Fix the cause (session, ready selector, trigger, limits) and rerun the slice. If it cannot be
fixed, the screen goes in the report's "Not covered" section with its reason, never in the
pass count.

`results.json` → `coverage` says the same at run level: checks run of configured, routes run
of configured, engines, and `partial` with its reasons (sliced routes, a subset of checks,
screens not audited). Copy it into the report.

## 2. Then: collapse repeats

The same defect shows up on every route that uses a component, on every profile and in both
engines. Count defects, not findings:

- Group by **rule + target** (the selector) across routes and profiles. `--summary` prints
  totals per rule; the HTML report filters by rule and text.
- One shared component (a header icon button, a footer link list) is **one** defect with a
  list of where it shows, fixed once in the component.
- A finding in one engine only is real but engine-specific: say so, and check the engine
  notes in [pitfalls.md](pitfalls.md) before blaming the app.

## 3. Tap targets: the commonest source of volume

Two rules, two levels:

- `layout/tap-target` (**warning**): under 24 px (`minTapTargetAA`, WCAG 2.5.8 AA) **and**
  too close to another target for the spacing exception. A real AA failure.
- `layout/tap-target-advisory` (**info**): passes WCAG 2.5.8 but is under 44 px
  (`minTapTarget`, Apple HIG / WCAG 2.5.5 AAA). Advice, not a defect.

qa-sweep already ignores inline links in running text (a link inside a `proseSelectors`
container holding at least 2.5× its text), screen-reader-only and hidden elements, and
gives a checkbox the area of the label that wraps it. What remains and is usually noise or
low priority:

- Dense lists the user scans rather than taps quickly: footer link columns, legal links,
  breadcrumbs. Real but low impact; one component fix or a waiver with a reason.
- Carousel dots and pagination bullets: real on touch, usually one component.
- Desktop-only controls measured on a tablet profile: check the screenshot.

What is a defect worth raising: a primary action (submit, close, back, menu, cart) under
24 px or overlapping its neighbour (`layout/overlapping-targets`), in the main task flow.
Rank by the task, not by the count.

Accept the rest with a `waivers` entry (`rule`, `target`, `reason`, `until`), never with
`rules: { "layout/tap-target": "off" }`: a waiver keeps the finding visible and expires.

## 4. Environment-caused findings

Confirm these on the deployed URL before reporting them as defects:

- `security/local-headers` and the header rules on a local server: hosting platforms add
  headers in production.
- `run/dev-build`: a development server. Performance, security and SEO numbers do not
  represent production; serve the production build.
- `page/third-party-console-error` (info) and console noise from analytics or chat widgets:
  `console.thirdParty` sets their severity; `network.blockThirdParty` (or
  `--block-third-party`) measures the app's own code alone.
- Benign router prefetch cancellations (`net::ERR_ABORTED`, "Load request cancelled"):
  `console.ignore` with a regex for the message.
- `perf/uncompressed`, `perf/cache-policy`, `perf/html-long-cache` on a local server: the CDN
  may compress and cache in production.

## 5. Info findings are notes

`info` never fails the run under the default `failOn: warning`. Report them in a separate
"notes" or "hardening" list with their expected gain: `layout/tiny-text`,
`layout/label-wraps`, `layout/invisible-cover`, `perf/fcp`, `perf/legacy-image-format`,
`seo/h1`, CSP hardening notes and the like.

## 6. Prove the detector, then prove the fix

- **Negative control.** For the rules that decide the verdict, show the detector fires in
  this environment: a route or state known to have the defect, or a planted defect on a
  scratch page, must be reported. A clean result from a rule that could not fail here
  (wrong profile, engine without the signal, probe that did not run) proves nothing.
- **Before/after.** Every fix is re-measured with the exact slice that found it, in both
  engines, with the numbers before and after. `--baseline <old>/results.json` lists what is
  new and what was resolved (only for screens audited in both runs).
