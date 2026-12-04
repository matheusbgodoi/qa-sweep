# Security during QA — rules of engagement, probes and secrets

`qa-sweep security` is external hygiene, not a penetration test. It is black-box and
non-destructive by design, and so is everything you do by hand during a QA pass.

## Rules of engagement

- **GET and HEAD only**, to the audited app's own origin. No payloads, no fuzzing, no
  crafted `Host` or `X-Forwarded-*` headers, no parameter tampering.
- **No load tests, no brute force**, no credential stuffing, no rate-limit hammering: one
  request that shows a missing limit is the evidence.
- **Stop at the minimum evidence.** Once a request proves an authorization or exposure
  problem, stop: do not page through other users' data, download it or change it.
- **Only hosts you are authorised to test.** A preview or staging URL the team owns, or
  production with the owner's consent. Never a third party's host.
- **Credentials stay on their origin.** `auth.headers` and basic-auth credentials are sent
  only to the app's own origin and are re-checked on every redirect hop; a hop to another
  origin never gets them.

## What each probe sends

| Probe (`security.probes.*`) | Default | Requests |
|---|---|---|
| `staticNonce` | on | When the page's CSP uses a nonce: the document fetched twice more, to compare nonces. |
| `httpsRedirect` | on | For an https `baseUrl` on a public host: one `GET http://<host>/` without credentials. |
| (error pages, soft 404) | on | One `GET /qa-sweep-404-<random>`: the soft-404 baseline and the error-page scan. |
| `exposedFiles` | **off** | Sequential GETs with `Range: bytes=0-4095` to `/.git/HEAD`, `/.git/config`, `/.env`, `/.env.local`, `/.env.production`. Content is format-checked and never stored. |
| `cors` | **off** | Two GETs of the page with an `Origin` header on an unregistrable `.invalid` host. |

Turn the opt-in probes on for a **production** host only after warning whoever owns its WAF
and alerting: they look like reconnaissance, and a WAF may block the CI runner.

Response bodies are matched against signatures and dropped. `security/error-disclosure`
names the signature (a framework debug page, a stack trace), never the content.

## Secrets found during QA

A credential the scanner recognises (Stripe, AWS, GitHub, Slack, OpenAI, Anthropic,
SendGrid, npm, private keys, a Supabase `service_role` JWT) is printed **redacted**: first
and last four characters and its length, in every finding, raw value and console line that
copied it.

1. **Do not copy the value anywhere**: not the report, a ticket, chat, a commit or a
   screenshot. Refer to it by its redacted fingerprint and where it was found.
2. **Tell the owner and ask them to rotate it first**, then remove it from client code.
   Removing it from the bundle without rotating leaves the leaked value valid.
3. Record it in the report's "Secrets found" table, with who was told and whether rotation
   is confirmed.

Limits of the redaction:

- **Route URLs** are stored as they are. A token in a query string (a magic link in
  `routes`) ends up in `results.json` (`row.url`) and the HTML report. Keep tokens out of
  routes.
- **Screenshots** show whatever the page shows.
- A secret the detector does not recognise is not redacted.

## Severity anchors

The report template lists which security rule ids are blocking, which are defects to plan
and which are hardening notes: [report-template.md](report-template.md#security-severity-anchors).

## Local vs deployed

Dev and local production servers rarely send the headers a hosting platform adds. On a
local or private host the header rules are downgraded to info (`security/local-headers`);
rerun `security` on the deployed URL (preview or production) before calling a header
missing. `security.expectHeadersLocally: true` keeps them at full severity when the app sets
its headers itself.

## What it deliberately does not do

Authorization between accounts, injection, business-logic flaws, session expiry, rate
limits and uploads. Check those by hand with the team's own test accounts
(SKILL.md, step 8), within the rules above, and ask before anything that writes data.
