# Performance — `qa-sweep perf`

Lab measurements in Chromium for **regressions and budgets**. They do not replace field
data (Chrome UX Report / RUM), which is what Core Web Vitals assessments use.

## What is measured

Per route × profile (default: a mobile 412×823 touch profile and a 1350×940 desktop), each
load in a fresh context (cold cache), `perf.runs` times (default 3), **median** reported:

| Metric | Source | Default budget | Raised to error above |
|---|---|---|---|
| LCP — Largest Contentful Paint | `largest-contentful-paint` entries | 2500 ms | 4000 ms |
| CLS — Cumulative Layout Shift | `layout-shift` session windows (gap < 1 s, ≤ 5 s), excluding input | 0.1 | 0.25 |
| TBT — Total Blocking Time | long tasks after FCP, time beyond 50 ms each | 200 ms | 600 ms |
| FCP — First Contentful Paint | `paint` entries | 1800 ms | — |
| Page weight | encoded bytes of every response (CDP) | off (`pageWeightKb: null`) | — |

TBT is the lab proxy for **INP** (Interaction to Next Paint), which needs real users to
measure. Also reported: images served much larger than displayed (`perf/oversized-image`)
and images without `width`/`height` or `aspect-ratio` (`perf/image-without-dimensions`,
a common CLS cause).

## Throttling

`perf.throttling: "mobile"` (default) applies to touch profiles: DevTools **Slow 4G**
(562.5 ms RTT, 1474.56 Kbps down, 675 Kbps up) and **4× CPU slowdown**, via the Chrome
DevTools Protocol. Desktop profiles run unthrottled. `"none"` turns it off.

## Pitfalls

- Measure the **production build**. Dev servers ship unminified code and HMR clients.
- Close other heavy apps; laptops on battery throttle the CPU. Compare runs on the same machine.
- Variance is normal: use `runs: 5` for decisions, and budgets with headroom.
- Third-party scripts (chat, analytics, A/B tools) often dominate TBT — measure with and
  without them (a `?no3p` flag or request blocking in your app) before blaming your code.
- Lighthouse scores and these numbers differ by design (Lighthouse simulates throttling by
  default). Use one tool consistently for trends.

## Choosing the fix from the LCP breakdown

With `perf.diagnostics` (default on), each slow LCP is split into its four parts. Fix the
largest part first: the others cannot help it.

| Largest part | What it means | Fixes that move it |
|---|---|---|
| **TTFB** (time to first byte) | The HTML itself is slow | Cache the HTML at the CDN or render statically; fewer redirects; a closer region; faster server-side data fetching (no waterfalls, no cold starts). |
| **Load delay** (TTFB → the LCP resource starts) | The browser discovers the image late | Put the image in the HTML (not set by JS or CSS background); `fetchpriority="high"` and no `loading="lazy"` on it; `<link rel="preload">` for a CSS background or a font that is the LCP; fewer render-blocking requests ahead of it. |
| **Load duration** (the resource downloads) | The file is too big or too far | Right-size it (`srcset`/`sizes`; `perf/oversized-image`), AVIF/WebP, compression, a CDN, the same origin as the HTML (no extra connection). |
| **Render delay** (loaded → painted) | Something holds the paint | Render-blocking CSS/JS (`perf/render-blocking`), long tasks from hydration or third parties, a client-side render that waits for data, web fonts hiding text, a fade-in animation on the hero. |

A text LCP has no load parts: its delay is TTFB plus render delay (usually fonts or
render-blocking CSS). Re-measure after each change; a fix that moves the wrong part leaves
LCP where it was.
