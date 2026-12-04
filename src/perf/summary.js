/**
 * Pure perf math and findings: TBT, the LCP breakdown, the median of the runs
 * and the findings of one row.
 */
import { finding } from "../lib/rules.js";
import { isFirstParty } from "../lib/urls.js";
import { formatBytes } from "./images.js";
import { windowSources, windowSummary } from "./shifts.js";

const POOR = { lcpMs: 4000, cls: 0.25, tbtMs: 600, fcpMs: 3000 };
/** Without a budget, page weight is an advisory above these (KB). */
export const ADVISORY_PAGE_WEIGHT_KB = { mobile: 3000, desktop: 5000 };
const SMALL_STYLESHEET_BYTES = 20 * 1024;
const MAX_RENDER_BLOCKING = 5;

export const fmtMs = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`);

/**
 * Total Blocking Time as Lighthouse computes it: every long task that ends
 * after FCP is clipped at FCP, and its part beyond 50 ms counts. A hydration
 * task that starts a few ms before FCP (Chromium reports FCP at presentation
 * time) is therefore counted, not dropped.
 *
 * @param {Array<{ start: number, duration: number }>} longTasks
 * @param {number} fcpMs
 */
export function totalBlockingTime(longTasks, fcpMs) {
  return longTasks.reduce((sum, task) => {
    const end = task.start + task.duration;
    if (end <= fcpMs) return sum;
    return sum + Math.max(0, end - Math.max(task.start, fcpMs) - 50);
  }, 0);
}

/**
 * Where the LCP time went. Text LCP: TTFB and render delay only. An image
 * whose resource timing is missing or opaque (cross-origin without
 * Timing-Allow-Origin: requestStart 0) has no breakdown: "unavailable".
 *
 * @param {{ timeMs: number, kind: string, resource: { requestStart: number, responseEnd: number } | null } | null} lcp
 * @param {{ startTime: number, responseStart: number } | null} navigation
 */
export function lcpBreakdown(lcp, navigation) {
  if (!lcp || !navigation) return null;
  const ttfbMs = Math.max(0, navigation.responseStart - navigation.startTime);
  if (lcp.kind === "text") return { ttfbMs, renderDelayMs: Math.max(0, lcp.timeMs - ttfbMs) };
  const { resource } = lcp;
  if (!resource?.requestStart) return "unavailable";
  return {
    ttfbMs,
    loadDelayMs: Math.max(0, resource.requestStart - ttfbMs),
    loadDurationMs: Math.max(0, resource.responseEnd - resource.requestStart),
    renderDelayMs: Math.max(0, lcp.timeMs - resource.responseEnd),
  };
}

/** Navigation timing metrics; null on throttled profiles, where the emulated latency lands inside responseStart. */
export function serverTiming(navigation, throttled) {
  if (!navigation || throttled) return { ttfbMs: null, serverMs: null };
  return {
    ttfbMs: Math.max(0, navigation.responseStart - navigation.startTime),
    serverMs: Math.max(0, navigation.responseStart - navigation.requestStart),
  };
}

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/** The sample at the (lower) median of a metric: the run whose details describe the reported number. */
export function medianSample(samples, key) {
  const sorted = [...samples].sort((a, b) => (a[key] ?? 0) - (b[key] ?? 0));
  return sorted[Math.floor((sorted.length - 1) / 2)];
}

/**
 * Median of each metric across runs. LCP details come from the median-LCP run,
 * shift sources from the median-CLS run, image lists from the last run.
 */
export function summarize(samples) {
  const pick = (key) => median(samples.map((s) => s[key] ?? 0));
  const pickNullable = (key) => {
    const values = samples.map((s) => s[key]).filter((v) => v !== null && v !== undefined);
    return values.length ? median(values) : null;
  };
  return {
    lcpMs: pick("lcpMs"),
    fcpMs: pick("fcpMs"),
    cls: pick("cls"),
    tbtMs: pick("tbtMs"),
    transferKb: pick("transferKb"),
    ttfbMs: pickNullable("ttfbMs"),
    serverMs: pickNullable("serverMs"),
    lcp: medianSample(samples, "lcpMs")?.lcp ?? null,
    clsWindow: medianSample(samples, "cls")?.clsWindow ?? null,
    images: samples.at(-1)?.images ?? { oversized: [], withoutDimensions: [] },
    runs: samples.length,
  };
}

function lcpDetail(m) {
  const lcp = m.lcp;
  if (!lcp?.element) return "";
  const b = lcp.breakdown;
  const breakdown =
    b === "unavailable"
      ? "breakdown unavailable (cross-origin image without Timing-Allow-Origin)"
      : b
        ? [
            `TTFB ${fmtMs(b.ttfbMs)}`,
            b.loadDelayMs !== undefined ? `load delay ${fmtMs(b.loadDelayMs)}` : null,
            b.loadDurationMs !== undefined ? `load ${fmtMs(b.loadDurationMs)}` : null,
            `render delay ${fmtMs(b.renderDelayMs)}`,
          ]
            .filter(Boolean)
            .join(" · ")
        : "";
  return ` — ${lcp.element}${breakdown ? `: ${breakdown}` : ""}`;
}

/**
 * Budget findings. Above "poor" (Core Web Vitals) the severity is raised to error.
 *
 * @param {ReturnType<typeof summarize>} m
 * @param {{ lcpMs: number, cls: number, tbtMs: number, fcpMs: number, pageWeightKb: number | null,
 *   serverResponseMs?: number }} budgets
 * @param {{ touch?: boolean }} [profile]
 */
export function perfFindings(m, budgets, { touch = false } = {}) {
  const out = [];
  const over = (rule, value, budget, poor, text) => {
    const target = rule.slice("perf/".length);
    if (value > budget) out.push(finding(rule, text, value > poor ? { severity: "error", target } : { target }));
  };
  over(
    "perf/lcp",
    m.lcpMs,
    budgets.lcpMs,
    POOR.lcpMs,
    `LCP ${fmtMs(m.lcpMs)} > budget ${fmtMs(budgets.lcpMs)}${lcpDetail(m)}`,
  );
  over(
    "perf/cls",
    m.cls,
    budgets.cls,
    POOR.cls,
    `CLS ${m.cls.toFixed(3)} > budget ${budgets.cls}${m.clsWindow ? windowSummary(m.clsWindow) : ""}`,
  );
  over("perf/tbt", m.tbtMs, budgets.tbtMs, POOR.tbtMs, `TBT ${fmtMs(m.tbtMs)} > budget ${fmtMs(budgets.tbtMs)}`);
  over(
    "perf/fcp",
    m.fcpMs,
    budgets.fcpMs,
    Number.POSITIVE_INFINITY,
    `FCP ${fmtMs(m.fcpMs)} > budget ${fmtMs(budgets.fcpMs)}`,
  );
  if (m.serverMs !== null && m.serverMs !== undefined && m.serverMs > (budgets.serverResponseMs ?? Infinity))
    out.push(
      finding(
        "perf/server-response",
        `server took ${fmtMs(m.serverMs)} from request to first byte > budget ${fmtMs(budgets.serverResponseMs)}`,
        { target: "server-response" },
      ),
    );
  out.push(...pageWeightFindings(m.transferKb, budgets.pageWeightKb, touch));
  for (const img of m.images.oversized)
    out.push(
      finding(
        "perf/oversized-image",
        `${img.target}: ${img.natural}px wide, displayed at ${img.displayed}px (×${img.dpr} DPR)${img.bytes ? `, ${formatBytes(img.bytes)}` : ""}`,
        { target: img.target },
      ),
    );
  for (const img of m.images.withoutDimensions)
    out.push(
      finding("perf/image-without-dimensions", `${img.target} has no width/height or aspect-ratio`, {
        target: img.target,
      }),
    );
  return out;
}

function pageWeightFindings(transferKb, budgetKb, touch) {
  const kb = Math.round(transferKb);
  if (budgetKb !== null && budgetKb !== undefined)
    return transferKb > budgetKb
      ? [finding("perf/page-weight", `transferred ${kb} KB > budget ${budgetKb} KB`, { target: "page-weight" })]
      : [];
  const advisory = touch ? ADVISORY_PAGE_WEIGHT_KB.mobile : ADVISORY_PAGE_WEIGHT_KB.desktop;
  if (transferKb <= advisory) return [];
  return [
    finding(
      "perf/page-weight",
      `transferred ${kb} KB, above the ${advisory} KB advisory for ${touch ? "mobile" : "desktop"} (no budgets.pageWeightKb set)`,
      { target: "page-weight" },
    ),
  ];
}

/**
 * LCP element diagnostics. lcp-lazy-loaded always; the info ones only when LCP
 * is over budget (they would fire on most fast pages too).
 *
 * @param {ReturnType<typeof summarize>["lcp"]} lcp
 * @param {{ overBudget: boolean, html: string | null }} options html: the initial document body, when captured
 */
export function lcpFindings(lcp, { overBudget, html }) {
  if (!lcp || lcp.kind === "text") return [];
  const target = lcp.file ?? lcp.element ?? "lcp";
  if (lcp.kind === "image" && lcp.loading === "lazy")
    return [
      finding("perf/lcp-lazy-loaded", `LCP image ${target} has loading=lazy: it is fetched only after layout`, {
        target,
      }),
    ];
  if (!overBudget) return [];
  const out = [];
  if (lcp.kind === "background")
    out.push(
      finding(
        "perf/lcp-not-discoverable",
        `LCP image ${target} is a CSS background: the browser finds it only after the stylesheet loads`,
        { target },
      ),
    );
  else if (html !== null && !lcp.preloaded && !inInitialHtml(lcp, html))
    out.push(
      finding(
        "perf/lcp-not-discoverable",
        `LCP image ${target} is not in the initial HTML (inserted by script): the preload scanner cannot find it`,
        { target },
      ),
    );
  if (lcp.kind === "image" && lcp.fetchPriority !== "high" && !lcp.preloaded)
    out.push(
      finding("perf/lcp-no-priority", `LCP image ${target} has no fetchpriority="high" and no preload`, { target }),
    );
  return out;
}

/** Does the document HTML reference the LCP image (src or a srcset candidate, raw or &amp;-escaped)? */
function inInitialHtml(lcp, html) {
  const candidates = [
    lcp.srcAttribute,
    ...(lcp.srcsetAttribute ?? "").split(",").map((c) => c.trim().split(/\s+/)[0]),
  ].filter((value) => value && !value.startsWith("data:"));
  return candidates.some((value) => html.includes(value) || html.includes(value.replaceAll("&", "&amp;")));
}

/**
 * Render-blocking resources, only when perf/fcp or perf/lcp fired for the row,
 * ignoring one first-party stylesheet of at most 20 KB (the app's own CSS has
 * to block the first render).
 *
 * @param {Array<{ url: string, type: string, bytes: number, endMs: number }>} resources
 * @param {{ fired: boolean, baseUrl: string, firstPartyOrigins?: string[] }} options
 */
export function renderBlockingFindings(resources, { fired, baseUrl, firstPartyOrigins = [] }) {
  if (!fired || !resources?.length) return [];
  const smallOwnCss = resources.findIndex(
    (r) =>
      /\.css(?:$|\?)/i.test(r.url) &&
      isFirstParty(r.url, baseUrl, firstPartyOrigins) &&
      r.bytes > 0 &&
      r.bytes <= SMALL_STYLESHEET_BYTES,
  );
  return resources
    .filter((_, index) => index !== smallOwnCss)
    .slice(0, MAX_RENDER_BLOCKING)
    .map((r) => {
      const target = r.url.split(/[?#]/)[0];
      const size = r.bytes ? `, ${formatBytes(r.bytes)}` : "";
      return finding(
        "perf/render-blocking",
        `${target} blocked the first render (loaded at ${fmtMs(r.endMs)}${size})`,
        { target },
      );
    });
}

/** Up to five shift sources of the worst CLS window, for raw/results.json. */
export const clsSources = (clsWindow) => (clsWindow ? windowSources(clsWindow) : []);
