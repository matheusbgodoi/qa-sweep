# Privacy policy

qa-sweep is an open-source command-line tool and agent skill. It has no servers, no accounts
and no telemetry: the maintainer receives nothing about you, your machine or the sites you
test.

## What it runs and where data goes

- **On your machine.** The CLI (from npm, `npx qa-sweep` or a project dependency) starts
  Chromium and WebKit through Playwright and opens the URLs you give it. Reports, screenshots
  and `results.json` are written to your disk (`qa-results/` by default) and go nowhere else.
- **The site under test.** The browser and qa-sweep's own probes request the base URL and the
  pages, assets and links of that site, as a visitor would. Security probes send only GET and
  HEAD requests, and the exposed-file and CORS probes run only when you turn them on. Third-party
  requests the pages make themselves (analytics, fonts, embeds) happen as they would for any
  visitor; `--block-third-party` or `network.block` stops them.
- **Downloads.** `npx` fetches the package from the npm registry, and `qa-sweep browsers` downloads
  Playwright's browser builds from Playwright's CDN. Nothing is uploaded.
- **Credentials you configure.** Session files from `qa-sweep login` and auth headers stay on
  your machine. Headers and credentials are sent only to the configured origin, never to
  another origin or a redirect target on another origin. Secrets the scanner recognises are
  redacted in every report.
- **GitHub Action.** In CI, the report is uploaded as an artifact of your own workflow run, under
  your repository's retention settings.
- **Agent skill and plugins.** The skill is a set of instructions for your coding agent. It
  tells the agent to run the CLI above; it does not send data anywhere by itself. What your
  agent sends to its own model provider is governed by that provider's terms.

## Personal data

qa-sweep does not collect personal data. Screenshots and reports contain whatever the tested
pages show, so test with synthetic data and review `qa-results/` before you share it.

## Contact

Questions: [open an issue](https://github.com/matheusbgodoi/qa-sweep/issues). Security
reports: see [SECURITY.md](SECURITY.md).
