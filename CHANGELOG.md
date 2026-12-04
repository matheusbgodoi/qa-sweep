# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [1.1.1] — 2026-12-04

Distribution release: the CLI is unchanged.

### Added

- Plugin packaging in `plugins/qa-sweep/` (the skill, its references and a logo; no hooks, MCP
  servers or executables), installable from the repository's marketplaces: Claude Code
  (`.claude-plugin/marketplace.json`), Codex (`.agents/plugins/marketplace.json`,
  `codex plugin marketplace add matheusbgodoi/qa-sweep`) and Cursor
  (`.cursor-plugin/marketplace.json`), and ready for the Anthropic, OpenAI and Cursor plugin
  directories.
- Gemini CLI extension manifest (`gemini-extension.json`):
  `gemini extensions install https://github.com/matheusbgodoi/qa-sweep`.
- `PRIVACY.md`: qa-sweep has no servers and no telemetry; what the CLI requests and where its
  output goes.

### Changed

- The Claude Code marketplace installs from `plugins/qa-sweep` instead of the repository root,
  so the plugin no longer carries the npm `bin/` folder (claude.ai and Cowork refuse plugins
  with one) or the test suite. Existing installs update with `claude plugin marketplace update qa-sweep`
  and `claude plugin update qa-sweep@qa-sweep`.
- `npm run docs` also syncs the plugin's copy of the skill and the version in every manifest;
  `npm run docs:check` (CI) fails when they are stale.
- A release whose version is already on npm skips the publish step instead of failing.

## [1.1.0] — 2026-12-04

1.1 is a trust release: a screen that was not the one requested is never audited as clean,
every run says how much of its scope it covered, and dozens of false positives found by
auditing real projects are gone. Re-create baselines after upgrading.

### Changed (may need action)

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
  imports `"qa-sweep"` needs it as a project devDependency. Its artifact is named
  `qa-sweep-report-<job>-<matrix index>-<attempt>` (unique per matrix job and re-run; it was
  `qa-sweep-report`), and `version` defaults to the exact release (`1.1.0`) instead of the
  `1` range. New inputs: `node-version` and `artifact-name`.
- `layout/tiny-text`, `layout/invisible-cover`, `layout/tap-target-advisory` and the other
  new `info` rules never change the exit code under the default `failOn: warning`.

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
- `results.json` → `coverage` (checks and routes run of configured, engines, `partial` and its
  reasons) and `provenance` (qa-sweep, Node, Playwright and browser versions, git revision,
  auth modes without values, a redacted config hash); the console's last line and the HTML
  report say "partial" with the same reasons.
- Network-boundary states: `states[].network` mocks (canned `status`/`json`/`jsonFile`/`body`,
  `transform: empty | one | many:N | worst`, `delayMs`, `abort`, `method`), an `offline` step,
  `states/skeleton-mismatch`, and `@worst:<kind>` fill values. A canned answer never reaches
  the server, and a transform fetches only the page's own GET/HEAD.
- `redirects` entries take an absolute `url`, `method` (GET/HEAD), `preserveQuery`
  (`redirects/query-dropped`) and `expectHttps` (`redirects/not-https`).
- SEO across pages: `seo/hreflang`, `seo/soft-404`, `seo/sitemap-url-status`,
  `seo/orphan-page`, `seo/missing-from-sitemap`, `seo/duplicate-url`.
- Perf diagnostics: `perf/server-response`, `perf/js-weight`, LCP discovery and priority,
  cache policy, stale HTML cache, compression, render blocking, unused preconnects, legacy
  image formats, scroll and late shifts, `perf/shift-moved-control`.
- `rules` overrides can carry a `reason` and an `until` date.
- `--help` lists the interrupt exit codes (130 / 143) and the checks added in 1.1.
- Docs: `references/release.md` (preview vs production, `expectRevision`, rollback
  triggers, post-deploy smoke, moving the `v1` tag), `references/triage.md` (NOT audited
  rows first, collapsing repeats, tap-target noise, environment-caused findings, negative
  control), `references/security.md` (rules of engagement, what each probe sends, secrets
  found), `examples/mock-api.mjs` (synthetic data only), scripted login and roles in the
  README and `auth.md`, report-template sections (secrets found, caveats, cleanup, security
  severity anchors, PASS / PARTIAL PASS / FAIL / NOT COVERED), a Portuguese quick-start guide
  (`docs/guia-rapido-pt-BR.md`), and README sections for noise controls, coverage and
  provenance, network-boundary states and every action input. The README's per-check
  config defaults and `docs/rules.md` are generated, and `npm run docs:check` fails when
  either is stale.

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
  interrupted run prints one line, not an "internal error … qa-sweep bug" banner; the check in
  progress writes and prints no partial section, and no further check starts.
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
  header, a font reflow) and moves before first contentful paint, but still reports a
  control pushed past its own height on a desktop viewport, where a 120×40 button moved
  76 px scores only 0.0005.
- States findings call a full-screen layer without dialog semantics an overlay everywhere
  (axe findings inside it, overflow, height and unreachable-control messages).
- No false positives from: scroll-driven sticky scenes, including pinned horizontal galleries
  judged from stops where the scene is not pinned (`clipped-by-parent`,
  `fixed-layers-too-tall`), wide decorative panels whose content is fully shown and carousels
  that show part of the next slide (`clipped-by-parent` judges the cut text, controls and
  pictures, not the box, and a picture at least as wide as its window is a cropped backdrop), web-component apps (shadow DOM text), SPAs writing state into the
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
  (`AWS_SECRET_ACCESS_KEY=…`, `"secretAccessKey":"…"`) is redacted without a key id nearby,
  and in a shipped bundle it is a `security/secret-in-bundle` error of its own.
- `auth.headers` and credentials never follow a redirect to another origin (Node probes and
  browser, every hop, every check including `perf`). In Chromium with `auth.headers`, the
  app's session cookies no longer follow a redirected local document to another origin, and
  the page's own headers to other origins (its `Authorization` to its API) are left alone.
- The GitHub Action no longer interpolates inputs into shell scripts, pins the actions it
  uses by commit and installs an exact qa-sweep version.
- The security probes stay black-box and non-destructive: GET and HEAD only, to the app's
  own origin, no payloads, no crafted `Host`/`X-Forwarded-*` headers; `exposedFiles` and
  `cors` are opt-in, response bodies are matched against signatures and never stored.

### Known limitations

- **WebKit request interception.** With `auth.headers`, every document of a same-origin
  redirect chain, its final page included, reaches the server twice in WebKit (qa-sweep
  fetches the whole chain once to see where it ends); on a local `http` server while
  `stripUpgradeInsecureRequests` is on, the redirecting GET does. One-time links fail there; set `stripUpgradeInsecureRequests: false` for a local WebKit run without
  `auth.headers`, or use Chromium for those routes. A WebKit form post is sent without
  `auth.headers`. A WebKit `fetch`/XHR POST answered with a redirect is followed by qa-sweep:
  the page sees the final answer under the original URL (`response.redirected` is false).
  Chromium has none of these costs.
- **WebKit redirected documents keep `upgrade-insecure-requests`**: WebKit replays a
  redirect itself, so the final document of a local redirect is not intercepted again and
  its CSP directive is not stripped.
- **Chromium request interception and preflighted CORS redirects.** While qa-sweep
  intercepts requests in Chromium (`auth.headers`, or a local `http` server while
  `stripUpgradeInsecureRequests` is on), a cross-origin request of the page that needs a
  CORS preflight and is answered with a redirect fails (`TypeError: Failed to fetch`).
  Chromium's interception breaks it even when qa-sweep leaves the request untouched; plain
  CORS GETs and redirected images across origins work. Point the app at the API's final URL
  for the QA run, or run that route without interception.
- A popup the page opens itself (Chromium, `auth.headers`) may load its first document
  without the headers; it never gets them on another origin.
- `layout/clipped-by-parent` judges the cut text, controls and pictures, not the box: a
  transformed track of equal-width cards cut while one card is fully shown can be missed.
- Inside an opened mobile menu, a non-semantic close control is not probed (`a11y` still
  reports non-semantic controls on the page). `states/focus-escapes-overlay` only judges
  layers covering at least half of the viewport, with up to five Tab presses.
- axe does not run on the `--expand` state; use a `states` entry that opens the disclosure.
- axe findings are passed through as axe-core reports them. In WebKit,
  `a11y/axe/label-content-name-mismatch` can count visually hidden copies of a link's text
  (a hover animation that repeats "Instagram" three times) as visible text; waive it for
  those targets.
- Several roles need one labelled run per role and `qa-sweep merge`; there is no per-role
  report yet.
- `perf/scroll-shift`, `perf/late-shift`, `perf/shift-moved-control` on states rows and
  `a11y/text-resize` are Chromium-only (WebKit has no layout-shift entries or default
  font-size setting).
- Redaction covers recognised credentials in findings, raw values and console text, not
  route URLs (`results.json` `row.url`) or screenshots.
- The Claude Code plugin's copy of the repository cannot run `bin/qa-sweep.js` (no
  `node_modules`); the skill uses `npx qa-sweep`. `defineConfig` has no TypeScript types yet.
- Not in 1.1: consent and PII-to-analytics checks, a no-JavaScript / resilience mode, axe
  on hover/active states, TLS checks, real-Safari and iOS Simulator automation.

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

[1.1.1]: https://github.com/matheusbgodoi/qa-sweep/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/matheusbgodoi/qa-sweep/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/matheusbgodoi/qa-sweep/compare/v0.1.0...v1.0.0
[0.1.0]: https://github.com/matheusbgodoi/qa-sweep/releases/tag/v0.1.0
