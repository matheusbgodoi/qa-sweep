# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [1.0.0] — 2026-12-03

### Added

- **New checks**: `a11y` (axe-core WCAG 2.0–2.2 A/AA with target size enabled, plus text
  spacing, reflow at 320 px, focus visible, focus not obscured, keyboard traps, reduced
  motion and dark-mode contrast), `perf` (LCP, CLS, TBT, FCP with Slow 4G + 4× CPU on mobile,
  median of runs, oversized images, images without dimensions, page weight), `seo`,
  `security`, `links` (browser crawl, sitemap, broken links, failed requests, mixed
  content), `visual` (pixelmatch baselines per engine and OS, masks, `--update`).
- `qa-sweep all` runs the configured `checks` into one run; `discover` lists routes from the
  sitemap and a crawl; `login` saves a signed-in session; `rules` lists the rule catalog.
- **Structured findings** with rule ids and severities (error / warning / info), `rules`
  overrides with `prefix/*` wildcards, `failOn`, and baselines (`--baseline`, `--only-new`).
- **Reports**: self-contained HTML report with filters and screenshots, `results.json`,
  JUnit, SARIF 2.1.0, GitHub annotations and job summary.
- **Config**: JSON Schema (`$schema` autocomplete), strict validation with readable paths,
  `.mjs`/`.js` configs with `defineConfig`, `${ENV}` / `${ENV:-fallback}` interpolation.
- Authentication: `auth.storageState`, `auth.httpCredentials`, `auth.headers` (same origin only).
- `--workers`, `--orientation landscape|both`, `--pseudo-locale accented|rtl`, `goto` steps,
  axe inside dialogs during `states`.
- GitHub Action (`uses: matheusbgodoi/qa-sweep@v1`), Claude Code plugin marketplace, release
  workflow with npm provenance, `docs/rules.md` generated from the catalog.
- Skill: login, triage, accessibility, performance, auth and CI references.

### Changed

- **Node.js 22.12+ is required** (axe-core for Playwright needs it).
- The installer writes one copy to `~/.agents/skills` for the agents that read it (Codex,
  Gemini CLI, Cursor, Copilot, OpenCode…) instead of one per agent, which showed the skill
  twice; it adds Antigravity's current `~/.gemini/config/skills`, Windsurf, Goose, Kiro and
  Amp. `--all-agents` restores per-agent copies; `uninstall` removes copies from every folder.
- Exit code 1 now follows `failOn` (default `warning`) instead of "any finding".

## [0.1.0] — 2026-12-03

- First release: `layout`, `states`, `redirects`, `content-diff`, `doctor`, `browsers`,
  `init`, the agent skill and its installer.

[1.0.0]: https://github.com/matheusbgodoi/qa-sweep/compare/v0.1.0...v1.0.0
[0.1.0]: https://github.com/matheusbgodoi/qa-sweep/releases/tag/v0.1.0
