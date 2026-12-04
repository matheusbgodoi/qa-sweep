# Static code review — leads, not findings

Run this in parallel with the sweeps (ideally one reviewer/sub-agent per
cluster). Every item it raises must be **reproduced in the browser** before it
becomes a finding. Keep a list of leads that did not reproduce and why.

## Clusters

1. **App shell** — navigation, sidebars, tab bars, headers, safe areas
   (`env(safe-area-inset-*)`), z-index stacking of fixed layers.
2. **Design-system primitives** — buttons, inputs, selects, dialogs, sheets,
   toasts, tables: sizes per pointer type, focus rings, disabled states.
3. **Each feature area** — forms, editors, dashboards, lists, empty states.
4. **Auth, legal, errors** — login, sign-up, reset, consent gates, 404/500.
5. **Admin / back-office** — dense tables, filters, bulk actions.

## What to look for

- Fixed widths (`w-[600px]`, `min-width` on flex children without `min-w-0`),
  `white-space: nowrap` on user content, missing `overflow-wrap: anywhere`.
- Multiple fixed bottom layers that do not know each other's height (cookie
  banner + tab bar + sticky save bar). Fix pattern: each layer publishes its
  height as a CSS variable (`--bottom-bar`, `--cookie-banner`) and the others stack
  on top by reading it.
- Dialogs without `max-height` + internal scroll; primary action placed after
  long content.
- `font-size` below 16px on inputs; icons-only buttons without `aria-label`.
- Hover-only affordances; `:focus { outline: none }` without a replacement.
- Media queries keyed to width when the real question is pointer type
  (`@media (pointer: coarse)`).
- Error messages that push layout; loading skeletons with different dimensions.
- Hard-coded copy that differs between viewport variants (content parity).
- `display: inline-flex` (or `inline-block`) with a `min-height` on links inside prose:
  every line of the paragraph grows to the link's height, and the tap-target rules treat
  the link as a button. Keep in-text links `inline`.
- A composition mounted twice (a desktop and a mobile copy, both in the DOM, one hidden
  with CSS): duplicate `id`s break `aria-labelledby`, `<label for>` and anchors, and the
  hidden copy still runs effects and requests.
- State flags that can stick: a "verifying…" or "saving…" flag set before an `await` and
  cleared only on success leaves the button disabled forever after an error. Clear it in
  `finally`.
- Container width vs window width: a component that reads `window.innerWidth` (or a
  viewport media query) to decide its own layout breaks inside a narrow column, a sidebar
  or a dialog. Container queries (`@container`) or `ResizeObserver` on the component fix it.

## Security leads

Leads for the browser (or a manual check with a test account), never exploits:

- Secrets in client code: `NEXT_PUBLIC_*`/`VITE_*` variables holding server keys, keys in
  committed `.env*` files, tokens in source maps. `qa-sweep security` finds the ones that
  reach the bundle; the repo may hold more.
- Authorization done only in the UI (a hidden button, a route guard) with the API trusting
  the client: check that the API itself checks the role and the owner of the record.
- Ids in URLs and API paths (`/orders/123`): note them for the two-account check.
- `dangerouslySetInnerHTML`, `v-html`, `innerHTML` with user content; Markdown rendered
  without sanitising.
- Redirect parameters (`?next=`, `?redirect=`) used without an allow-list (open redirect).
- Cookies set from JavaScript for sessions (no `HttpOnly` possible); CORS with `*` plus
  credentials; CSP with `unsafe-inline` added "temporarily".

## Performance leads

- Above-the-fold images without `priority`/`fetchpriority="high"`, or lazy-loaded (the LCP
  image must not be `loading="lazy"`); images without `width`/`height`.
- Fonts without `font-display` or preloading of the one used above the fold.
- Large client bundles: a whole date/chart/icon library imported for one function;
  components marked client-side that could render on the server.
- Third-party scripts loaded synchronously in `<head>`; analytics before consent.
- Data fetched in a waterfall (component → effect → fetch → child → effect → fetch).
