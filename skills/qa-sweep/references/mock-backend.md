# Mock backend for signed-in screens

Without a session, `/auth/me` (or equivalent) returns 401, the app shell sends
everyone to `/login`, and **no private screen enters the audit**. Running the
real backend often needs databases, queues and secrets — expensive just to check
layout. A small mock solves it.

## Shape

- Plain Node `http` server, no dependencies, one file. Start it per role:
  `PORT=8010 MOCK_ROLE=customer node mock-api.mjs`.
- A route table: `route("GET", "/automations/:id", handler)`.
- Unmatched routes return `200 {}` **and log** `NO_MOCK <METHOD> <path>` to stderr
  — that log is the to-do list for completing the mock.
- Type-check fixtures against the frontend's API types (`tsc` on a small file that
  imports both) so the mock cannot drift from the contract.

## Fixtures that break layouts on purpose

Happy-path fixtures hide layout bugs. Include:

- 90-character names, long unbroken handles/emails/URLs, long button labels.
- 5-digit counts, negative and zero values, currency with many digits.
- Empty lists **and** lists of 200 rows.
- Dates in the far past/future; right-to-left text if the product supports it.
- Images that are missing, tiny, huge and extreme aspect ratios.

## Error paths are layout too

A red error message pushes content; a screen only seen on the happy path was not
audited. Let routes return 4xx/5xx on demand:

```js
route("POST", "/images/from-link", ({ body }) => {
  if (body.url.includes("no-image"))
    return respond(422, { detail: { code: "no_image", message: "No image found at that link." } });
  return { image_base64: SAMPLE, width: 800, height: 800 };
});
```

Pitfall that costs an afternoon: keep two helpers distinct —
`ok(value)` is a **handler factory** used at registration
(`route("GET", path, ok({...}))`); `respond(status, body)` returns a **value**
used inside a handler. Mixing them serializes a function → empty body → the
browser's `fetch` fails with `Unexpected end of JSON input` and no hint why.

## One mock per role

Many shells redirect an admin straight to `/admin` and never show them customer
screens (and vice versa). Run a mock + app pair per role on different ports:

```bash
PORT=8010 MOCK_ROLE=customer node mock-api.mjs &   # app on :3310 → customer screens
PORT=8011 MOCK_ROLE=admin    node mock-api.mjs &   # app on :3311 → admin screens
```

Add env switches for gated states (e.g. `MOCK_LEGAL_PENDING=1` opens the
legal-acceptance gate) so those screens get audited too.

## Never

- Real customer data in fixtures. Synthetic only.
- Real secrets/tokens in the mock or its env files.
- Claiming a backend behaviour works because the mock does: the mock proves
  layout, not integration. Integration needs staging or production evidence.
