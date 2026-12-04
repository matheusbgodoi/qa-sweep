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
import { detectDevBuild, recordNetwork } from "../lib/network-ledger.js";
import { preflightStyles } from "../lib/preflight.js";
import { PERF_PROFILES, viewportContextOptions } from "../lib/profiles.js";
import { recordSection } from "../lib/report.js";
import { finding } from "../lib/rules.js";
import { openScreen } from "../lib/screen.js";
import { inspectImages, withoutVectorImages } from "../perf/images.js";
import { gateLocal, isLocalBaseUrl, networkFindings } from "../perf/network-rules.js";
import { movedControlFindings, worstWindow } from "../perf/shifts.js";
import {
  clsSources,
  fmtMs,
  lcpBreakdown,
  lcpFindings,
  medianSample,
  perfFindings,
  renderBlockingFindings,
  serverTiming,
  summarize,
  totalBlockingTime,
} from "../perf/summary.js";
import { installVitalsObserver } from "../perf/vitals-observer.js";

export { perfFindings, summarize };

/**
 * DevTools "Slow 4G" + 4x CPU — the values Lighthouse uses when it applies
 * throttling for real (devtools mode): 562.5 ms RTT, 1474.56 Kbps down,
 * 675 Kbps up.
 */
export const MOBILE_THROTTLING = { latencyMs: 562.5, downloadKbps: 1474.56, uploadKbps: 675, cpuSlowdown: 4 };

/**
 * Lab performance: LCP (with its element and breakdown), CLS (with what
 * moved), FCP, TBT (the lab proxy for INP), server response, page weight,
 * image heuristics and, with `perf.diagnostics`, network diagnostics (cache
 * policy, compression, script weight, legacy formats, preconnects,
 * render-blocking). Chromium only — throttling uses the Chrome DevTools
 * Protocol. Reports the median of `perf.runs` loads, each in a fresh context
 * (cold cache).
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
    const reported = new Set();
    let devEvidence = null;
    try {
      await preflightStyles(run, "chromium", browser, config);
      const onProgress = progressLogger(log, "perf · chromium", routes.length * profiles.length);
      for (const route of routes) {
        for (const profile of profiles) {
          const throttled = config.perf.throttling === "mobile" ? profile.touch : false;
          const measured = await measureRow({ browser, route, profile, throttled, devices, config });
          devEvidence ??= measured.devEvidence;
          rows.push(perfRow({ route, profile, throttled, config, measured, reported }));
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
    if (isLocalBaseUrl(config.baseUrl) && rows.some((row) => row.findings.some((f) => f.rule === "perf/uncompressed")))
      log("   ! the local server sends no compression: transfer sizes are pessimistic");
    recordSection(run, { command: "perf", name: "perf", title: "Performance (lab, Chromium)", rows }, log);
  });
}

/** Loads one route × profile `perf.runs` times; the first load goes through the wrong-screen guard. */
async function measureRow({ browser, route, profile, throttled, devices, config }) {
  const samples = [];
  const pages = [];
  let screen = null;
  let devEvidence = null;
  for (let i = 0; i < config.perf.runs; i++) {
    try {
      const result = await measureOnce({ browser, route, profile, throttled, devices, config, guard: i === 0 });
      if (i === 0) screen = result.screen;
      // A screen that is not the route is not measured again.
      if (screen && !screen.audited) break;
      devEvidence ??= result.devEvidence;
      samples.push(result.sample);
      pages.push(result.page);
    } catch (error) {
      return { failure: failureMessage(error), screen, samples, pages, devEvidence };
    }
  }
  return { failure: null, screen, samples, pages, devEvidence };
}

function perfRow({ route, profile, throttled, config, measured, reported }) {
  const { failure, screen, samples, pages } = measured;
  const row = {
    heading: `${route} @ ${profile.name}${throttled ? " (Slow 4G, 4x CPU)" : ""}`,
    route,
    profile: profile.name,
    engine: "chromium",
    url: joinUrl(config.baseUrl, route),
  };
  if (screen && !screen.audited) return { ...row, findings: [notAuditedFinding(screen)], metrics: null, raw: {} };
  if (failure) return { ...row, findings: [finding("run/failed", failure)], metrics: null, raw: { samples } };
  const metrics = summarize(samples);
  const representative = pages[samples.indexOf(medianSample(samples, "lcpMs"))];
  const findings = rowFindings({ metrics, profile, config, page: representative, reported });
  const { lcp, clsWindow, images, ...numbers } = metrics;
  return {
    ...row,
    findings,
    metrics: { ...numbers, lcpBreakdown: lcp?.breakdown ?? null },
    raw: {
      samples: samples.map(({ lcp: _lcp, clsWindow: _w, images: _i, ...sample }) => sample),
      lcp,
      clsSources: clsSources(clsWindow),
      images,
    },
  };
}

/** Budget findings, shift attribution and (with perf.diagnostics) the diagnostics of the representative load. */
function rowFindings({ metrics, profile, config, page, reported }) {
  const local = isLocalBaseUrl(config.baseUrl);
  const budgets = config.perf.budgets;
  const findings = [
    ...perfFindings(metrics, budgets, { touch: profile.touch }),
    ...movedControlFindings(metrics.clsWindow?.shifts ?? [], "during load", { notBefore: metrics.fcpMs ?? 0 }),
  ];
  if (!config.perf.diagnostics) return gateLocal(findings, local);
  const fired = (rule) => findings.some((f) => f.rule === rule);
  const firstPartyOrigins = config.network?.allowOrigins ?? [];
  findings.push(
    ...lcpFindings(metrics.lcp, { overBudget: fired("perf/lcp"), html: page.html }),
    ...renderBlockingFindings(page.renderBlocking, {
      fired: fired("perf/fcp") || fired("perf/lcp"),
      baseUrl: config.baseUrl,
      firstPartyOrigins,
    }),
  );
  // Network findings describe a file, not a screen: each is reported once per section.
  for (const f of networkFindings(page.ledger, {
    baseUrl: config.baseUrl,
    jsKb: budgets.jsKb,
    preconnects: page.preconnects,
  })) {
    const key = `${f.rule}|${f.target}`;
    if (f.rule !== "perf/js-weight" && reported.has(key)) continue;
    reported.add(key);
    findings.push(f);
  }
  return gateLocal(findings, local);
}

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
    const ledger = recordNetwork(page, {
      baseUrl: config.baseUrl,
      firstPartyOrigins: config.network?.allowOrigins ?? [],
      captureBody: (entry) => entry.resourceType === "document" && entry.firstParty,
    });
    const loadConfig = {
      ...config,
      navigationTimeoutMs: Math.max(config.navigationTimeoutMs, throttled ? 90000 : 0),
      networkIdleTimeoutMs: Math.max(config.networkIdleTimeoutMs, 10000),
    };
    let screen = null;
    if (guard) screen = await openScreen(page, { route, config: loadConfig });
    else await gotoAndSettle(page, joinUrl(config.baseUrl, route), loadConfig);
    if (screen && !screen.audited) return { screen, sample: null, page: null, devEvidence: null };
    // Quiet period so late long tasks and layout shifts are counted.
    await page.waitForTimeout(throttled ? 3000 : 1500);
    const vitals = await page.evaluate(() => window.__qaSweepVitals.snapshot());
    const images = await page.evaluate(inspectImages);
    const entries = await ledger.entries();
    const dev = detectDevBuild(entries, screen?.devMarkers ?? {});
    return {
      screen,
      sample: toSample(vitals, { images: withoutVectorImages(images, entries), transferBytes, throttled }),
      page: {
        ledger: entries,
        html: documentHtml(entries, page.url()),
        renderBlocking: vitals.renderBlocking,
        preconnects: vitals.preconnects,
      },
      devEvidence: dev.evidence,
    };
  } finally {
    await context.close().catch(() => {});
  }
}

/** One run's metrics and the details summarize() picks from the median runs. */
function toSample(vitals, { images, transferBytes, throttled }) {
  const clsWindow = worstWindow(vitals.shifts);
  const lcp = vitals.lcp ? describeLcp(vitals.lcp, vitals.navigation) : null;
  return {
    lcpMs: vitals.lcp?.timeMs ?? 0,
    fcpMs: vitals.fcpMs,
    cls: clsWindow?.value ?? 0,
    tbtMs: totalBlockingTime(vitals.longTasks, vitals.fcpMs),
    transferKb: transferBytes / 1024,
    ...serverTiming(vitals.navigation, throttled),
    lcp,
    clsWindow,
    images,
  };
}

function describeLcp(lcp, navigation) {
  const file = lcp.url ? lcp.url.split(/[?#]/)[0].split("/").at(-1).slice(0, 60) || null : null;
  return {
    ...lcp,
    file,
    element: lcp.kind === "text" || !file ? (lcp.selector ?? lcp.tag) : `${lcp.tag ?? "element"} ${file}`,
    breakdown: lcpBreakdown(lcp, navigation),
  };
}

/** The main document's HTML as the server sent it (null when not captured). */
function documentHtml(entries, finalUrl) {
  const document = entries.find((entry) => entry.resourceType === "document" && entry.url === finalUrl && entry.body);
  return document?.body ?? null;
}
