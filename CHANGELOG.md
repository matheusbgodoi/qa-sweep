# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [1.1.0] — unreleased

### Breaking-ish changes

- **Re-create baselines**: finding fingerprints are now stable across runs (normalised
  targets), so a `--baseline` recorded with 1.0 marks every finding as new once.
- `layout/redirected` is gone: a route that lands elsewhere is `run/not-audited` (the old
  id is still accepted in `rules` and `waivers`, with a warning). `run/*` findings can never be
  turned off or downgraded, and a run where most screens were not audited exits **2**.
- Tap targets: WCAG 2.5.8 AA (24 px, with the spacing exception) is the warning
  (`layout/tap-target`); 44 px is advisory info (`layout/tap-target-advisory`).
- Security header findings on a local or private host are info (`security/local-headers`);
  `security.expectHeadersLocally: true` restores 1.0 behaviour.
- Routes the 1.0 slug could not tell apart (query strings, nested paths, non-ASCII) get a
  hashed file-name suffix: their visual baselines are created again.
- Relative paths in the config (`auth.storageState`, `baseline`, `outDir`, …) resolve from
  the config file's directory, not the current directory.
- Exit code **3** is reserved for internal errors (a qa-sweep bug).
- The GitHub Action installs qa-sweep in an isolated prefix: a `.mjs`/`.js` config that
  imports `"qa-sweep"` needs it as a project devDependency.

### Added

- The **wrong-screen guard** in every check (`screen.*`: ready selectors, blocked text,
  expected statuses, allowed redirects, rate-limit retry), `run/dev-build`, run coverage and
  provenance in `results.json`, `expectRevision`.
- `qa-sweep merge` for sliced runs (warns when a screen appears in two inputs; `--label`
  keeps one run per role apart); `--summary`/`--full` console output; waivers with a
  reason and an expiry; `--clock`, `seedRandom`, `cookies`, `network.block` /
  `--block-third-party`, `--page-delay`, `--extended-profiles`, `--screenshot-format`,
  unattended `login --scripted / --until-url / --until-cookie`.
- Layout: scroll stops, hit-tests, `--expand`, `--widths`, worst-case data
  (`--pseudo-locale worst`), classic scrollbars.
- States: real layer detection (including a menu positioned absolute inside a fixed nav),
  iOS keyboard simulation, focus rules, network mocks and `expect` steps.
- A11y: a keyboard walk that reaches links in WebKit, frames and shadow roots, focus
  obscured, indicator contrast (the browser's own ring is exempt), change on focus, text
  resize, label and duplicate-id checks, non-semantic controls, autoplay.
- Perf: correct TBT, LCP breakdown and attribution, CLS attribution, network diagnostics.
- SEO and links: sitemap discovery, base paths, origin aliases, cross-page SEO, link
  redirects and chains.
- Security: parsed CSP, CSP violations, first-party cookies, secrets in bundles (redacted),
  supply-chain rules, error disclosure, HTTP→HTTPS, static nonces, opt-in exposed-file and
  CORS probes. See the README's rules of engagement.
- Visual: `visual.stepped` (settled captures, diffs name the step), blank-capture warning;
  a diff made only of edges moved by about 1 px says so instead of suggesting a mask.
- `states/focus-escapes-overlay` (warning): with a menu or dialog covering most of the screen
  open, Tab moves focus to an element hidden under it (WCAG 2.4.11, 2.4.3) (D70).
- `layout.expand: true` in the config means `{}` (every default), like `--expand`; its keys
  (`inFlow`, `overlays`, `max`) are documented.
- `layout/tiny-text` (info): visible text below `minTextFontPx` (12 px) on touch profiles,
  anywhere on the page (not only in the scroll-stop viewports).
- Docs: `references/release.md` (preview vs production, `expectRevision`, rollback
  triggers, post-deploy smoke, moving the `v1` tag), `examples/mock-api.mjs` (synthetic
  data only), scripted login in the README and `auth.md`, report-template sections
  (secrets found, caveats, cleanup, security severity anchors), rules of engagement in
  `pitfalls.md`. The README's per-check config defaults are generated from the schema.

### Fixed

- WebKit no longer hangs on redirects that qa-sweep intercepts (local hosts, `auth.headers`);
  same-origin redirect chains keep `auth.headers`, chains that leave the origin never get
  them.
- `perf` with `auth.headers` measures through the throttled network (it measured at
  localhost speed before), without requesting the document twice.
- In Chromium a redirect reaches the server once, so one-time links (`?token=`) still work.
  In WebKit a form post answered with a redirect lands on its target, and a `fetch`/XHR POST
  answered 303 or 307 with `auth.headers` reaches its Location once, with the right method.
  WebKit still requests a redirecting local document twice while
  `stripUpgradeInsecureRequests` is on (documented).
- SIGINT / SIGTERM stop a run (exit 130 / 143). Before, Playwright closed the browser,
  qa-sweep relaunched it and kept sweeping, so `timeout` and agent cancels could not stop it. The
  interrupted run prints one line, not an "internal error … qa-sweep bug" banner.
- A rule that hits its per-row cap notes how many it left out on its last finding; it no longer
  adds a `… +N more` finding with target `more` that counted in totals, fingerprints and the
  by-rule summary.
- An unwritable `merge --out` is a setup error (exit 2), and `discover --write` names the
  right option when its file cannot be written.
- A first route that does not load no longer aborts the run as an internal error; a broken
  `.mjs` config is a config error (exit 2).
- `states/tap-target` applies the same WCAG 2.5.8 spacing and in-sentence exceptions as
  layout, and measures nothing when the steps opened no layer.
- `perf/shift-moved-control` ignores shift windows worth almost nothing (an animated
  header, a font reflow) and moves before first contentful paint.
- No false positives from: scroll-driven sticky scenes, including pinned horizontal galleries
  judged from stops where the scene is not pinned (`clipped-by-parent`,
  `fixed-layers-too-tall`), wide decorative panels whose content is fully shown and carousels
  that show part of the next slide (`clipped-by-parent` judges the cut text, controls and
  pictures, not the box), web-component apps (shadow DOM text), SPAs writing state into the
  query string, requests qa-sweep blocked itself, date/time inputs, video controls and
  closed shadow roots in the keyboard walk, invisible (opacity 0) layers, links scrolled
  under a fixed header, scaled hero images, labels split on purpose, a CSP violation
  reported twice, a stylesheet redirected to a CDN, tenants of shared hosting suffixes
  (`*.vercel.app`, `*.github.io`, Codespaces, dev tunnels, Cloud Run, Lovable, CodeSandbox,
  localhost.run, …) treated as first party, CSP violations inside a
  third-party embed (a video, map, payment or chat widget runs under its vendor's policy),
  WebKit's "Blocked by Content Security Policy." and report-only notices as console errors,
  text spacing cutting an `aria-hidden` decorative mockup.
- `a11y` keeps the page's CSP (it bypassed it): a script the policy forbids is no longer
  fetched (analytics hits from a QA run) and the audited page is the one users get. Text
  spacing applies its CSS as a constructed stylesheet, so it still runs under a strict CSP.

### Security

- Page-controlled text in findings is kept on one line, so a page under test cannot inject
  GitHub Actions workflow commands into the CI log.
- A credential the scanner recognises is redacted in every finding and raw value, not only
  in `security/secret-in-bundle`. An AWS secret access key printed under its name
  (`AWS_SECRET_ACCESS_KEY=…`, `"secretAccessKey":"…"`) is redacted without a key id nearby.
- `auth.headers` and credentials never follow a redirect to another origin (Node probes and
  browser, every hop, every check including `perf`). In Chromium with `auth.headers`, the
  app's session cookies no longer follow a redirected local document to another origin, and
  the page's own headers to other origins (its `Authorization` to its API) are left alone.
- The GitHub Action no longer interpolates inputs into shell scripts and pins its release.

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
