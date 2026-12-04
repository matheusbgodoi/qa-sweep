import {
  assertServerReachable,
  createQaContext,
  createResilientBrowser,
  gotoAndSettle,
  joinUrl,
  loadPlaywright,
  progressLogger,
} from "../lib/browser.js";
import { runCheck } from "../lib/command.js";
import { devBuildRow, failureMessage, notAuditedFinding } from "../lib/findings.js";
import { detectDevBuild } from "../lib/network-ledger.js";
import { preflightStyles } from "../lib/preflight.js";
import { PERF_PROFILES, viewportContextOptions } from "../lib/profiles.js";
import { recordSection } from "../lib/report.js";
import { finding } from "../lib/rules.js";
import { openScreen } from "../lib/screen.js";

/**
 * DevTools "Slow 4G" + 4x CPU — the values Lighthouse uses when it applies
 * throttling for real (devtools mode): 562.5 ms RTT, 1474.56 Kbps down,
 * 675 Kbps up.
 */
export const MOBILE_THROTTLING = { latencyMs: 562.5, downloadKbps: 1474.56, uploadKbps: 675, cpuSlowdown: 4 };
const POOR = { lcpMs: 4000, cls: 0.25, tbtMs: 600, fcpMs: 3000 };

/**
 * Lab performance: LCP, CLS, FCP and TBT (the lab proxy for INP), page weight,
 * oversized images and images without dimensions. Chromium only — throttling
 * uses the Chrome DevTools Protocol. Reports the median of `perf.runs` loads,
 * each in a fresh context (cold cache).
 *
 * Lab numbers are for regressions and budgets, not a substitute for field data
 * (CrUX / RUM), where INP can actually be measured.
 *
 * @param {Record<string, any>} config
 * @param {{ log?: (line: string) => void, run?: import("../lib/report.js").Run }} [io]
 */
export function runPerf(config, io = {}) {
  return runCheck(config, io, async (run, log) => {
    await assertServerReachable(config.baseUrl, fetch, config);
    const { devices } = loadPlaywright();
    const routes = config.perf.routes ?? config.routes;
    const profiles = config.profiles.perf ?? PERF_PROFILES;
    log(`→ perf · chromium · ${routes.length} route(s) × ${profiles.length} profile(s) × ${config.perf.runs} run(s)`);
    const browser = await createResilientBrowser("chromium", { run });
    const rows = [];
    let devEvidence = null;
    try {
      await preflightStyles(run, "chromium", browser, config);
      const onProgress = progressLogger(log, "perf · chromium", routes.length * profiles.length);
      for (const route of routes) {
        for (const profile of profiles) {
          const throttled = config.perf.throttling === "mobile" ? profile.touch : false;
          const samples = [];
          let failure = null;
          let screen = null;
          for (let i = 0; i < config.perf.runs; i++) {
            try {
              // The first sample goes through the wrong-screen guard; a screen that is not the route is not measured again.
              const sample = await measureOnce({ browser, route, profile, throttled, devices, config, guard: i === 0 });
              if (i === 0) screen = sample.screen;
              if (screen && !screen.audited) break;
              devEvidence ??= sample.devEvidence;
              samples.push(sample.metrics);
            } catch (error) {
              failure = failureMessage(error);
              break;
            }
          }
          const notAudited = screen && !screen.audited;
          const metrics = failure || notAudited ? null : summarize(samples);
          rows.push({
            heading: `${route} @ ${profile.name}${throttled ? " (Slow 4G, 4x CPU)" : ""}`,
            route,
            profile: profile.name,
            engine: "chromium",
            url: joinUrl(config.baseUrl, route),
            findings: notAudited
              ? [notAuditedFinding(screen)]
              : failure
                ? [finding("run/failed", failure)]
                : perfFindings(metrics, config.perf.budgets),
            metrics,
            raw: { samples },
          });
          onProgress(rows.length);
        }
      }
    } finally {
      await browser.close();
    }
    if (devEvidence) rows.push(devBuildRow(devEvidence));
    for (const row of rows)
      if (row.metrics)
        log(
          `   ${row.heading}: LCP ${fmtMs(row.metrics.lcpMs)} · CLS ${row.metrics.cls.toFixed(3)} · TBT ${fmtMs(row.metrics.tbtMs)} · FCP ${fmtMs(row.metrics.fcpMs)} · ${Math.round(row.metrics.transferKb)} KB`,
        );
    recordSection(run, { command: "perf", name: "perf", title: "Performance (lab, Chromium)", rows }, log);
  });
}

const fmtMs = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`);

async function measureOnce({ browser, route, profile, throttled, devices, config, guard }) {
  const context = await createQaContext(await browser.get(), viewportContextOptions(profile, devices), config, {
    intercept: false,
  });
  try {
    await context.addInitScript(installVitalsObserver);
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    let transferBytes = 0;
    cdp.on("Network.loadingFinished", (event) => {
      transferBytes += event.encodedDataLength ?? 0;
    });
    if (throttled) {
      await cdp.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: MOBILE_THROTTLING.latencyMs,
        downloadThroughput: (MOBILE_THROTTLING.downloadKbps * 1024) / 8,
        uploadThroughput: (MOBILE_THROTTLING.uploadKbps * 1024) / 8,
      });
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: MOBILE_THROTTLING.cpuSlowdown });
    }
    const requested = [];
    page.on("request", (request) => requested.push({ url: request.url() }));
    const loadConfig = {
      ...config,
      navigationTimeoutMs: Math.max(config.navigationTimeoutMs, throttled ? 90000 : 0),
      networkIdleTimeoutMs: Math.max(config.networkIdleTimeoutMs, 10000),
    };
    let screen = null;
    if (guard) screen = await openScreen(page, { route, config: loadConfig });
    else await gotoAndSettle(page, joinUrl(config.baseUrl, route), loadConfig);
    if (screen && !screen.audited) return { screen, metrics: null, devEvidence: null };
    // Quiet period so late long tasks and layout shifts are counted.
    await page.waitForTimeout(throttled ? 3000 : 1500);
    const vitals = await page.evaluate(() => window.__qaSweepVitals.snapshot());
    const images = await page.evaluate(inspectImages);
    const dev = detectDevBuild(requested, screen?.devMarkers ?? {});
    return { screen, metrics: { ...vitals, transferKb: transferBytes / 1024, images }, devEvidence: dev.evidence };
  } finally {
    await context.close().catch(() => {});
  }
}

/**
 * Installed before any page script. Uses the same entry types as the
 * web-vitals library: largest-contentful-paint, layout-shift (session
 * windows: gap < 1 s, window ≤ 5 s), paint and longtask.
 */
function installVitalsObserver() {
  const state = { lcp: 0, fcp: 0, cls: 0, window: 0, windowStart: 0, lastShift: 0, longTasks: [] };
  const observe = (type, callback) => {
    try {
      new PerformanceObserver((list) => list.getEntries().forEach(callback)).observe({ type, buffered: true });
    } catch {
      /* entry type not supported by this engine */
    }
  };
  observe("largest-contentful-paint", (e) => {
    state.lcp = e.renderTime || e.loadTime || e.startTime;
  });
  observe("paint", (e) => {
    if (e.name === "first-contentful-paint") state.fcp = e.startTime;
  });
  observe("layout-shift", (e) => {
    if (e.hadRecentInput) return;
    if (state.window && e.startTime - state.lastShift < 1000 && e.startTime - state.windowStart < 5000) {
      state.window += e.value;
    } else {
      state.window = e.value;
      state.windowStart = e.startTime;
    }
    state.lastShift = e.startTime;
    state.cls = Math.max(state.cls, state.window);
  });
  observe("longtask", (e) => state.longTasks.push({ start: e.startTime, duration: e.duration }));
  Object.defineProperty(window, "__qaSweepVitals", {
    value: {
      snapshot: () => ({
        lcpMs: state.lcp,
        fcpMs: state.fcp,
        cls: state.cls,
        // TBT: blocking portion (> 50 ms) of long tasks after first contentful paint.
        tbtMs: state.longTasks
          .filter((t) => t.start >= state.fcp)
          .reduce((sum, t) => sum + Math.max(0, t.duration - 50), 0),
      }),
    },
  });
}

/** Runs inside the page: images much larger than displayed, and images without dimensions. */
function inspectImages() {
  const dpr = window.devicePixelRatio || 1;
  const label = (img) => (img.currentSrc || img.src || "").split("?")[0].split("/").slice(-1)[0].slice(0, 60) || "img";
  const oversized = [];
  const withoutDimensions = [];
  for (const img of document.images) {
    const rect = img.getBoundingClientRect();
    if (!img.complete || rect.width < 2 || rect.height < 2 || !img.naturalWidth) continue;
    const needed = rect.width * dpr;
    if (img.naturalWidth > needed * 1.5 && img.naturalWidth - needed > 200)
      oversized.push({ target: label(img), natural: img.naturalWidth, displayed: Math.round(rect.width), dpr });
    const style = getComputedStyle(img);
    const hasAttributes = img.hasAttribute("width") && img.hasAttribute("height");
    const hasAspect = style.aspectRatio && style.aspectRatio !== "auto";
    const sizedByCss = style.position === "absolute" || style.objectFit !== "fill";
    if (!hasAttributes && !hasAspect && !sizedByCss) withoutDimensions.push({ target: label(img) });
  }
  return { oversized: oversized.slice(0, 5), withoutDimensions: withoutDimensions.slice(0, 5) };
}

/** Median of each metric across runs; image lists come from the last run. */
export function summarize(samples) {
  const median = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  };
  const pick = (key) => median(samples.map((s) => s[key] ?? 0));
  return {
    lcpMs: pick("lcpMs"),
    fcpMs: pick("fcpMs"),
    cls: pick("cls"),
    tbtMs: pick("tbtMs"),
    transferKb: pick("transferKb"),
    images: samples.at(-1)?.images ?? { oversized: [], withoutDimensions: [] },
    runs: samples.length,
  };
}

/**
 * Budget findings. Above "poor" (Core Web Vitals) the severity is raised to error.
 *
 * @param {ReturnType<typeof summarize>} m
 * @param {{ lcpMs: number, cls: number, tbtMs: number, fcpMs: number, pageWeightKb: number | null }} budgets
 */
export function perfFindings(m, budgets) {
  const out = [];
  const over = (rule, value, budget, poor, text) => {
    const target = rule.slice("perf/".length);
    if (value > budget) out.push(finding(rule, text, value > poor ? { severity: "error", target } : { target }));
  };
  over("perf/lcp", m.lcpMs, budgets.lcpMs, POOR.lcpMs, `LCP ${fmtMs(m.lcpMs)} > budget ${fmtMs(budgets.lcpMs)}`);
  over("perf/cls", m.cls, budgets.cls, POOR.cls, `CLS ${m.cls.toFixed(3)} > budget ${budgets.cls}`);
  over("perf/tbt", m.tbtMs, budgets.tbtMs, POOR.tbtMs, `TBT ${fmtMs(m.tbtMs)} > budget ${fmtMs(budgets.tbtMs)}`);
  over(
    "perf/fcp",
    m.fcpMs,
    budgets.fcpMs,
    Number.POSITIVE_INFINITY,
    `FCP ${fmtMs(m.fcpMs)} > budget ${fmtMs(budgets.fcpMs)}`,
  );
  if (budgets.pageWeightKb !== null && m.transferKb > budgets.pageWeightKb)
    out.push(
      finding("perf/page-weight", `transferred ${Math.round(m.transferKb)} KB > budget ${budgets.pageWeightKb} KB`, {
        target: "page-weight",
      }),
    );
  for (const img of m.images.oversized)
    out.push(
      finding(
        "perf/oversized-image",
        `${img.target}: ${img.natural}px wide, displayed at ${img.displayed}px (×${img.dpr} DPR)`,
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
