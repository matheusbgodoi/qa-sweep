# Worst-case data: what real values do to a screen

A screen designed against "Jane Doe, jane@example.com, 12 items" breaks the day a
real customer signs up. Demo data hides the problems that real data exposes:
overflowing rows, squeezed avatars and menu buttons pushed off-screen.

Run the stress pass on any page, without changing the app:

```bash
qa-sweep layout --pseudo-locale worst
```

Text that looks like data is replaced by a realistic worst-case value. Then the
usual layout rules (`layout/overflow`, `layout/horizontal-scroll`,
`layout/clipped-text`, …) measure what happens. Rows get `variant: "worst"` and
their own report section (`layout-<engine>-worst`), so they never mix with the
plain run.

For forms, type the same values with `@worst:<kind>` in a `states` step:
`{ "fill": { "css": "#email" }, "value": "@worst:email" }`. Kinds: `email`,
`name-long`, `name-short`, `emoji`, `rtl`, `long-2000`, `number-big`, `url-long`.

## At the network boundary (`states[].network`)

The pseudo-locale rewrites text already on the page. To see what the app does with the data
itself (an empty list, one row, thousands of rows, an error, a slow or failed request), mock
the response in a `states` entry. The rest of the app stays real:

```json
{
  "states": [
    { "name": "orders-empty", "route": "/orders", "network": [{ "url": "**/api/orders*", "transform": "empty" }] },
    { "name": "orders-5000", "route": "/orders", "network": [{ "url": "**/api/orders*", "transform": "many:5000" }] },
    { "name": "orders-worst", "route": "/orders", "network": [{ "url": "**/api/orders*", "transform": "worst" }] },
    { "name": "orders-500", "route": "/orders", "network": [{ "url": "**/api/orders*", "status": 500, "json": { "error": "synthetic" } }] },
    { "name": "orders-slow", "route": "/orders", "network": [{ "url": "**/api/orders*", "delayMs": 3000 }] },
    { "name": "orders-failed", "route": "/orders", "network": [{ "url": "**/api/orders*", "abort": true }] },
    { "name": "orders-offline", "route": "/orders", "steps": [{ "offline": true }, { "click": { "text": "Refresh" } }] }
  ]
}
```

- `transform` rewrites the JSON of the real (or canned) response: `empty` and `one` cut every
  outermost array, `many:<1..5000>` repeats its items with unique ids, `worst` gives names,
  e-mails, URLs, titles, descriptions and counters worst-case values by key. For a real
  response, only the page's own GET or HEAD is fetched; a write is never sent on the mock's
  behalf.
- A canned answer (`status`, `json`, `jsonFile`, `body`) never reaches the server. `method`
  narrows what is matched.
- `delayMs` holds the response: the loading layout is measured, and a skeleton whose height
  differs from the loaded screen by more than 4 px is `states/skeleton-mismatch`.
- A failure the mock caused (≥ 400, `abort`) is expected: it is not reported as a failed
  request of the app.
- Mocks act in the browser only: server-rendered data is not affected.

## What gets rewritten

Only leaves that look like data, so navigation and headings that never hold
user data stay quiet:

| Leaf looks like                                                    | Becomes                                                               | Breaks                                                    |
| ------------------------------------------------------------------ | --------------------------------------------------------------------- | --------------------------------------------------------- |
| an email                                                           | a 60+ character address **without hyphens** (Chromium wraps at a hyphen, so a hyphenated address hides the bug), and a one-letter one | rows with `min-width: auto` flex items, truncation that was never set up |
| a URL or a UUID                                                    | a long token with no natural break point                              | cards, table cells, toasts                                |
| a number (digits, no letters)                                      | `1,284,567` or `-12,345,678.90` (only the digit run; `R$` and `%` stay) | badges, counters, fixed-width columns, sign handling      |
| text in an element whose class, id, `itemprop` or `data-testid` says name, user, author, customer, contact, member or owner | rotates: a very long double-barrelled name, a one-letter name, an emoji-led name, a stacked-diacritic name and an RTL name | avatars computed from `.charAt(0)`, bidi mixing, line-height clipping |
| a one-word label in a button, link, tab, badge, chip or table header | a German compound noun (`Benachrichtigungseinstellungen`)             | buttons with a fixed width, tab strips, nav bars          |

Values rotate across the page, so sibling rows each get a different failure:
one dataset, many failures. `code`, `pre`, `kbd`, `samp`, form fields,
editable content and SVG are never touched. Lazy content is rewritten after each
scroll step.

## The catalog, by family

Use these families when you mock a backend for `states`
([mock-backend.md](mock-backend.md)) or seed a fixture. Every value must be
synthetic: `example.com`/`example.org` domains and invented names, never a
customer's data.

- **People.** A long name with a hyphenated surname, a one-letter name, a name that starts with
  an emoji (an initial taken with `.charAt(0)` becomes half a surrogate pair, which shows as
  `�`), stacked diacritics (Vietnamese), right-to-left scripts (Arabic, Hebrew), and a missing
  name with no fallback.
- **Emails and URLs.** Long local parts, deep subdomains, query strings, no hyphens.
- **Numbers.** Seven digits and more, negatives, decimals, zero, and currency in another locale
  (`1.284.567,90`).
- **Collections.** Zero items (empty state), one item (singular copy: "1 members"), and thousands
  of items (pagination, virtualisation).
- **Time.** Relative times far in the past and in the future, time zones that change the date,
  and `Invalid Date` from a parse error.
- **Media.** A missing avatar, a 1×1 image, very tall and very wide images, and slow images.
- **Text.** A 2,000-character comment, a single unbreakable word, markup typed as text
  (`<b>hi</b>`), and newlines in a one-line field.

The `content/raw-value` rule catches what the data layer leaks into the page.
That covers `undefined`, `NaN`, `[object Object]`, template leftovers, mojibake
and untranslated i18n keys, on every layout and states run.

Credit: this approach and the families above are paraphrased from the
worst-case catalog of the `break-ui` agent skill. The values in qa-sweep are its
own synthetic examples (`src/lib/worst-case-data.js`).
