# Security policy

## Supported versions

Security fixes are released for the latest minor version of the current major (1.x).

## Reporting a vulnerability

Please **do not open a public issue**. Use GitHub's private reporting:
<https://github.com/matheusbgodoi/qa-sweep/security/advisories/new>.

Include the version (`npx qa-sweep --version`), what an attacker could do, and steps to
reproduce. You will get an acknowledgement within a few days and a fix or mitigation plan as
soon as the issue is confirmed. Credit is given in the release notes unless you prefer otherwise.

## Scope and handling notes

qa-sweep runs a real browser against URLs you give it and can hold secrets you configure:

- **Session files** from `qa-sweep login` (`.auth/*.json`) contain live cookies. Keep them out
  of version control and CI artifacts, and delete them when done.
- **Auth headers and basic-auth credentials** are sent only to the configured `baseUrl`
  origin, never to third-party requests. Pass them through environment variables
  (`${NAME}` in the config), not literal values.
- **Reports and screenshots** show whatever the pages showed. Do not sweep with real
  customer data, and review `qa-results/` before sharing it.
- The `links` crawler follows same-origin links. Add destructive URLs (logout, delete,
  unsubscribe) to `links.ignore`, especially when sweeping a signed-in session.
- `qa-sweep install` only writes inside agent skill folders and only removes folders that
  carry its own marker file.
