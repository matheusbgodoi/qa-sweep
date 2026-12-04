# Contributing to qa-sweep

Thanks for helping. The most useful contributions are **real defects qa-sweep missed** and
**false positives it reported**, each with a minimal page that reproduces it.

## Setup

```bash
git clone https://github.com/matheusbgodoi/qa-sweep && cd qa-sweep
npm ci
npx playwright install chromium webkit
npm run test:all        # lint, docs check, unit tests, integration tests in real browsers
```

Node.js 22.12+ is required.

## Project layout

| Path | What lives there |
|---|---|
| `src/cli.js` | Argument parsing and command routing (thin). |
| `src/commands/` | One file per command: `layout`, `states`, `a11y`, `perf`, `seo`, `security`, `links`, `visual`, … |
| `src/probes/` | Functions that run **inside the page** (serialized by Playwright — keep them self-contained). |
| `src/lib/rules.js` | The rule catalog: every rule id, default severity and help text. |
| `src/lib/report.js`, `html-report.js` | Runs, sections, baselines and every reporter. |
| `src/lib/config.js`, `schema/` | Config loading, JSON Schema validation and defaults. |
| `skills/qa-sweep/` | The agent skill (`SKILL.md` + references). |
| `test/unit/` | Fast tests without a browser. |
| `test/integration/`, `test/fixtures/` | Real-browser tests against fixture pages with planted defects. |

## Adding or changing a rule

1. Add the rule to `src/lib/rules.js` with a severity and a one-line help text.
2. Emit it with `finding("<group>/<name>", message, { target })`. The `target` (selector,
   URL, cookie name…) makes the finding's baseline fingerprint stable — prefer it over
   putting numbers in the identity.
3. Add a fixture page with the defect **and** a clean counterpart, and an integration test
   that proves both: the rule fires on the defect and stays silent on the clean page.
4. Run `npm run docs` to regenerate `docs/rules.md`.
5. Document it in the README table for its check, and in the skill's references if it
   changes how an agent should triage.

## Principles

- **Measure, do not guess.** Every finding must come from the rendered page.
- **Noise is a bug.** A rule that cries wolf gets turned off and hides real defects. Explain
  in a comment why each exclusion exists.
- **Never report "clean" for something that was not checked.** Use `run/failed`,
  `states/not-triggered` and friends.
- Never weaken an assertion to make a test pass; fix the code or the fixture.

## Commits and pull requests

- Conventional commit prefixes (`feat:`, `fix:`, `docs:`, `test:`, `chore:`).
- Fill in the pull-request checklist. CI must be green on Node 22 and 24.
- Add a line to `CHANGELOG.md` under an "Unreleased" heading.

## Releasing (maintainers)

1. Update `version` in `package.json` and `action.yml` (`version` input default), run
   `npm run docs` (it copies the version into every plugin manifest, `gemini-extension.json`
   and the skill's metadata, and refreshes `plugins/qa-sweep/skills`), and move the changelog
   entries under the new version.
2. Commit, tag `vX.Y.Z`, move the major tag (`git tag -f v1 && git push -f origin v1`) so
   `uses: matheusbgodoi/qa-sweep@v1` follows it.
3. Publish a GitHub release for the tag: `.github/workflows/release.yml` runs the full test
   suite and publishes to npm with provenance (trusted publishing).

## Code of conduct

This project follows the [Contributor Covenant](CODE_OF_CONDUCT.md).
