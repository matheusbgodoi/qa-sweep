# Signed-in screens

Most of a product lives behind a login. A sweep that silently audits the login
page 40 times (because every route redirected there) is worse than no sweep:
watch for `run/not-audited` findings (`redirected to /login`) — they mean the screen was
**not** audited; when most screens bounce the run exits 2.

## Option 1 — a saved session (`qa-sweep login`)

```bash
npx qa-sweep login https://staging.example.com --route /login
# a visible browser opens → sign in with a TEST account (SSO, 2FA and captchas work)
# → press Enter in the terminal → .auth/qa-sweep.json
npx qa-sweep all --storage-state .auth/qa-sweep.json
```

or in the config: `"auth": { "storageState": ".auth/qa-sweep.json" }`.

The plain `login` waits for Enter on a terminal and refuses to run without one (exit 2).
**Agents and CI** use one of these instead:

- `--until-url <regex>` or `--until-cookie <name>`: a person still signs in in the visible
  window, and the session is saved as soon as the URL matches (e.g. `'/dashboard'`) or
  the cookie exists. No Enter needed, so it works from an agent's shell.
- `--scripted`: no person at all. The config describes the sign-in, credentials only as
  `${ENV}` placeholders (a literal in a password field is a config error):

  ```json
  {
    "auth": {
      "login": {
        "route": "/login",
        "steps": [
          { "fill": { "css": "form#sign-in input[type=email]" }, "value": "${QA_EMAIL}" },
          { "fill": { "css": "form#sign-in input[type=password]" }, "value": "${QA_PASSWORD}" },
          { "click": { "role": "button", "name": "Sign in" } }
        ],
        "success": { "notPath": "/login" }
      }
    }
  }
  ```

  `npx qa-sweep login --scripted` saves `.auth/qa-sweep-login.json` (`auth.login.stateFile`).
  A step that fails or a `success` that never shows is a setup error (exit 2), never an
  audit of the login page. When `auth.login` is set and there is no TTY, `login` runs it
  without the flag.
- **Two forms on one page** (a header "quick login" and the main form, or sign-in next to
  sign-up): `{ "css": "input[type=email]" }` fills the first one in the DOM, often the
  wrong one, and the click submits the other. Scope every target to its form
  (`form#sign-in input[type=email]`) or use `role` + `name`.

- The file holds live session cookies and localStorage. **Git-ignore `.auth/`**, never
  attach it to a report, delete it when the QA task ends.
- Sessions expire. When routes start redirecting to the login again, run `login` again.
- One file per role (`.auth/admin.json`, `.auth/customer.json`) with one run per role:
  many apps redirect each role away from the other's screens. Give each run a label so a
  merged report keeps both (without it, the later run replaces the earlier one's rows):

  ```bash
  npx qa-sweep all --storage-state .auth/admin.json --label admin --out qa-results/admin
  npx qa-sweep all --storage-state .auth/customer.json --label customer --out qa-results/customer
  npx qa-sweep merge qa-results/admin qa-results/customer --out qa-results/roles
  ```
- **sessionStorage is not saved** (Playwright's storageState covers cookies and
  localStorage only). Apps that keep the token in sessionStorage need a mock backend or a
  test-only login route.
- In CI, generate the session in a setup step from secrets (a test login API), never by
  committing the file.

## Option 2 — headers or HTTP basic auth

Preview deployments are often protected by a header or basic auth:

```json
{
  "auth": {
    "headers": { "x-vercel-protection-bypass": "${VERCEL_BYPASS}" },
    "httpCredentials": { "username": "qa", "password": "${PREVIEW_PASSWORD}" }
  }
}
```

- Secrets go in environment variables; `${NAME}` and `${NAME:-fallback}` are replaced at
  load time. A missing variable without a fallback is a config error, not an empty string.
- Headers are added **only to requests to the app's own origin**, so a token is never sent
  to analytics, fonts or CDNs, and are checked again on every redirect hop. Basic-auth
  credentials are also scoped to the origin.
- WebKit cost: a same-origin redirect is requested once by qa-sweep (to see where the chain
  ends) and again by the browser, and form posts go without `auth.headers`. Chromium has
  neither cost.

## Option 3 — mock backend

When the real backend is expensive or impossible to run, serve the frontend against a mock
that returns typed fixtures with layout-breaking extremes: [mock-backend.md](mock-backend.md).
For one screen or one state, try the scenario's `network` mocks first (a `states` entry can
answer `GET /api/items` with an empty list, a 500 or `transform: "worst"`): no server to
run, and the rest of the app stays real.

## Option 4 — seeded dev backend + third-party stub + measurement account

When the app's real backend runs locally but depends on paid or external services (payment,
e-mail, social APIs), run the real backend on a seeded database, stub only the third-party
service (a small local server answering its API with synthetic data), and create one
**measurement account** in the seed with known, synthetic data. This audits the real API
and permissions, which a pure mock cannot, at the cost of setting up the backend once.
Reset the seed between runs so numbers and lists are reproducible.

## Never

- Use a real customer's account or data.
- Create real orders, payments, messages or account changes while sweeping production.
- Put passwords or tokens in `qa-sweep.config.json` literally.
