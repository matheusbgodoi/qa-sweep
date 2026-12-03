# Serving the build like production

Goal: the exact artifact users get, on a port and output folder nobody else uses.

## General rules

- **Production build, not dev mode.** Dev servers skip minification, CSP, static
  export and caching — the bugs QA is meant to catch.
- **Free port.** Pick one nobody uses (e.g. 3100 for baseline, 3200 for candidate).
  Check first: `lsof -nP -iTCP:<port> -sTCP:LISTEN`.
- **Separate build output** when sharing a checkout with someone else's running
  server, so your build never overwrites theirs.
- **Bind to 127.0.0.1** unless a device on the network must reach it.
- Record the command, port and commit SHA in the report.

## Baseline + candidate side by side

```bash
git worktree add ../qa-main main
# reuse node_modules via hard links — fast and does not touch the original
cp -Rl node_modules ../qa-main/node_modules
(cd ../qa-main && <build> && <start on :3100>)
<build> && <start on :3200>
npx qa-sweep content-diff http://127.0.0.1:3100 http://127.0.0.1:3200
```

When done: `git worktree remove --force ../qa-main`.

## Recipes

| Stack                           | Build                                | Serve                                                                                            |
| ------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------ |
| Next.js (default)               | `NEXT_DIST_DIR=.next-qa next build`* | `NEXT_DIST_DIR=.next-qa next start -p 3200`                                                      |
| Next.js `output: "standalone"`  | `next build`                         | see below — `next start` refuses to run                                                          |
| Next.js `output: "export"`      | `next build`                         | `npx serve out -l 3200`                                                                          |
| Vite / SvelteKit static / Astro | `npm run build`                      | `npx vite preview --port 3200` / `npx serve dist -l 3200`                                        |
| Create React App                | `npm run build`                      | `npx serve -s build -l 3200`                                                                     |
| Remix / React Router            | `npm run build`                      | `npm start` with `PORT=3200`                                                                     |
| Nuxt                            | `nuxt build`                         | `PORT=3200 node .output/server/index.mjs`                                                        |
| Angular                         | `ng build`                           | `npx serve dist/<app>/browser -l 3200`                                                           |
| Rails / Django / Laravel        | asset precompile                     | the production server command with `RAILS_ENV=production` / `DEBUG=False` / `APP_ENV=production` |
| Docker                          | `docker build -t qa .`               | `docker run --rm -p 3200:3000 qa` — closest to production                                        |

\* only if the project's `next.config` reads `distDir` from an env var; otherwise
use a separate worktree.

### Next.js standalone: copy the static files

`next build` with `output: "standalone"` does **not** copy static assets into the
standalone folder (the Dockerfile usually does, which is why nobody notices).
Without this the page loads with no CSS and every finding is false:

```bash
npm run build
rm -rf .next/standalone/.next/static .next/standalone/public
mkdir -p .next/standalone/.next
cp -R .next/static .next/standalone/.next/static
cp -R public       .next/standalone/public
PORT=3200 HOSTNAME=127.0.0.1 node .next/standalone/server.js
```

Point the server-side API URL at your mock or staging backend with the project's
own env var (e.g. `BACKEND_INTERNAL_URL=http://127.0.0.1:8010`).

## Sanity check before sweeping

1. `npx qa-sweep doctor http://127.0.0.1:3200`
2. Open the home page in both engines — fonts and styles present?
3. Browser console clean of 404s for `/_next/static`, `/assets`, fonts?
