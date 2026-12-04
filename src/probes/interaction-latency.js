/**
 * Lab interaction latency for scripted steps: an Event Timing observer
 * (`event` entries, durationThreshold 16 ms) records every interaction the
 * steps perform; each click/press step gets the worst duration among the
 * interactions that started while it ran. One unthrottled sample on a lab
 * machine — not field INP.
 */

/** Warning above this many ms, error above ERROR_MS (web.dev INP thresholds). */
export const WARNING_MS = 200;
export const ERROR_MS = 500;

/** Runs inside the page (init script). Collects Event Timing entries in window.__qaSweepInteractions. */
export function installInteractionObserver() {
  if (window.__qaSweepInteractions || typeof PerformanceObserver !== "function") return;
  if (!PerformanceObserver.supportedEntryTypes?.includes("event")) return;
  const entries = [];
  Object.defineProperty(window, "__qaSweepInteractions", { value: entries, enumerable: false });
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      if (!e.interactionId) continue;
      entries.push({
        id: e.interactionId,
        name: e.name,
        start: e.startTime,
        duration: e.duration,
        processing: e.processingEnd - e.processingStart,
      });
    }
  }).observe({ type: "event", durationThreshold: 16, buffered: true });
}

/**
 * The page's clock (performance.now()), or null when the observer is not there.
 *
 * @param {import("playwright").Page} page
 * @returns {Promise<number | null>}
 */
export function pageNow(page) {
  return page.evaluate(() => (window.__qaSweepInteractions ? performance.now() : null)).catch(() => null);
}

/**
 * Event Timing entries recorded so far.
 *
 * @param {import("playwright").Page} page
 * @returns {Promise<Array<{ id: number, name: string, start: number, duration: number, processing: number }>>}
 */
export function readInteractionEntries(page) {
  return page.evaluate(() => [...(window.__qaSweepInteractions ?? [])]).catch(() => []);
}

/**
 * The worst interaction that started inside [from, to): its duration and
 * processing time (both rounded ms), or null when none was recorded.
 *
 * @param {Array<{ id: number, start: number, duration: number, processing: number }>} entries
 * @param {number} from
 * @param {number} to
 * @returns {{ durationMs: number, processingMs: number } | null}
 */
export function worstInteraction(entries, from, to) {
  const byInteraction = new Map();
  for (const e of entries) {
    if (e.start < from || e.start >= to) continue;
    const current = byInteraction.get(e.id) ?? { durationMs: 0, processingMs: 0 };
    byInteraction.set(e.id, {
      durationMs: Math.max(current.durationMs, e.duration),
      processingMs: current.processingMs + e.processing,
    });
  }
  let worst = null;
  for (const value of byInteraction.values()) if (!worst || value.durationMs > worst.durationMs) worst = value;
  return worst && { durationMs: Math.round(worst.durationMs), processingMs: Math.round(worst.processingMs) };
}
