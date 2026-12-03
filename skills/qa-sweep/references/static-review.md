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
