# Releasing after QA

The QA verdict is about one build. A release is safe only when the build that ships is the
build that was measured, the preview was compared with production, and everyone knows
beforehand what makes you roll back.

## 1. Sweep the preview against production

Measure production first (it is the baseline), then the preview deploy of the release
candidate with that baseline. Preview deploys are usually protected: pass the bypass as a
header from an environment variable, sent only to the preview's origin.

```bash
# production (read-only): the baseline
npx qa-sweep all https://www.example.com --out qa-results/prod

# the preview, compared with it
VERCEL_BYPASS=… npx qa-sweep all https://preview-123.example.dev \
  --baseline qa-results/prod/results.json --out qa-results/preview
```

with `"auth": { "headers": { "x-vercel-protection-bypass": "${VERCEL_BYPASS}" } }` in the
config. Read the new findings first (`--only-new` makes only those fail the run). Findings
gone from the preview are the release's fixes; check they are the ones you expected.

## 2. Prove which build you measured

A preview URL can serve a stale build (a cache, a failed deploy that kept the old one).
Expose the build identity (a `/version.json` with the commit, or a response header) and
make the run refuse anything else:

```json
{ "expectRevision": { "url": "/version.json", "json": "commit", "equals": "${GIT_SHA}" } }
```

A mismatch exits 2 before any check runs. Put the measured commit SHA in the report.

## 3. Declare the rollback triggers before deploying

Write them in the release note, with numbers, before the deploy, so the decision is not
argued afterwards. For example:

- any `run/not-audited` on a top route after the deploy (the page does not render);
- a new `error` finding on the post-deploy smoke run;
- 5xx rate or client errors above the normal level in monitoring for 15 minutes;
- LCP on the top route over budget in two consecutive smoke runs.

Say who decides and how to roll back (redeploy the previous build, flip the flag).

## 4. Post-deploy smoke

Right after the deploy, on production, a fast read-only run on the top routes:

```bash
npx qa-sweep all https://www.example.com --routes /,/pricing,/login,/signup,/blog \
  --summary --out qa-results/smoke
```

with `expectRevision` set to the deployed commit. It must exit 0, or the triggers above
apply. Repeat it once caches have expired.

## 5. Cache sanity

Stale HTML that references chunks a deploy deleted shows a blank page or a chunk-load
error to returning users. `perf/html-long-cache` flags HTML cached for an hour or more;
after a deploy, reload a page that was open before it and check the console for
chunk-load errors.

## Maintainers: moving the `v1` tag of the GitHub Action

Workflows pin `matheusbgodoi/qa-sweep@v1`, a moving major tag. After publishing a release
`v1.x.y` (and only then), the maintainer moves it by hand:

```bash
git tag -f v1 v1.x.y
git push origin v1 --force
```

This rewrites a public tag: do it only for a release that passed CI, and never move `v1`
to a breaking change (that is `v2`).
