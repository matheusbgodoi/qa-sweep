/**
 * Data states at the network boundary: a scenario's `network` mocks change
 * what the BROWSER receives (error, empty, one, many, worst-case, slow,
 * failed) so error and empty screens get the same layout and axe rules as the
 * happy path. Client-side only: server-rendered data is not affected, and
 * nothing is ever sent to the server on the mock's behalf except the page's
 * own GET when a `transform` needs the real response.
 */
import { readFileSync } from "node:fs";
import { requestTemplate } from "../signals/failed-requests.js";
import { ConfigError } from "./config.js";
import { safeOrigin } from "./urls.js";
import { WORST_CASE } from "./worst-case-data.js";

const READ_ONLY = new Set(["GET", "HEAD"]);
const ID_KEY = /^(id|_id|uuid)$/i;
const COUNT_KEY = /(count|total|amount|price|qty|quantity|balance|score|views|likes|followers)$/i;
const IMAGE_KEY = /(avatar|image|img|photo|picture|icon|logo|src|thumb)/i;
const IMAGE_VALUE = /\.(png|jpe?g|gif|webp|avif|svg)(\?|$)/i;

/** Worst-case values per field kind, rotated across rows (one dataset, many failures). */
const WORST_BY_KIND = Object.freeze({
  email: WORST_CASE.email,
  url: WORST_CASE.url,
  name: [
    WORST_CASE.nameLong[0],
    WORST_CASE.nameShort[0],
    WORST_CASE.emoji[0],
    WORST_CASE.rtl[0],
    WORST_CASE.nameLong[1],
  ],
  title: [WORST_CASE.compound[0], WORST_CASE.nameLong[1], WORST_CASE.emoji[1], WORST_CASE.compound[1]],
  description: [WORST_CASE.long2000(), WORST_CASE.compound[1], WORST_CASE.rtl[1]],
  number: [1_000_000, 0, 1284, 1],
});

/** The worst-case kind of a field, from its key (and value, for URLs), or null to keep it. */
function fieldKind(key, value) {
  if (typeof value === "number") return COUNT_KEY.test(key) && !ID_KEY.test(key) ? "number" : null;
  if (typeof value !== "string") return null;
  const lower = key.toLowerCase();
  if (lower.includes("email")) return "email";
  if (/(url|link|website|homepage)$/.test(lower))
    return IMAGE_KEY.test(lower) || IMAGE_VALUE.test(value) ? null : "url";
  if (lower.endsWith("name")) return "name";
  if (/(title|label)$/.test(lower)) return "title";
  if (/(description|bio|summary)$/.test(lower)) return "description";
  return null;
}

const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** Applies `rewrite` to every outermost array in `value` (the top level when it is one). */
function mapOutermostArrays(value, rewrite) {
  if (Array.isArray(value)) return rewrite(value);
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapOutermostArrays(item, rewrite)]));
}

const syntheticUuid = (n) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

/** A copy of `item` whose id/_id/uuid fields are unique for copy number `n` (1-based). */
function withUniqueIds(item, n) {
  if (!isPlainObject(item)) return item;
  return Object.fromEntries(
    Object.entries(item).map(([key, value]) => {
      if (!ID_KEY.test(key)) return [key, value];
      if (typeof value === "number") return [key, n];
      if (key.toLowerCase() === "uuid" || /^[0-9a-f-]{36}$/i.test(String(value))) return [key, syntheticUuid(n)];
      return [key, `${value}-${n}`];
    }),
  );
}

/** Replaces strings and counters by key with worst-case values; `row` rotates the choice. */
function worstValues(value, row) {
  if (Array.isArray(value)) return value.map((item, index) => worstValues(item, index));
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => {
      const kind = fieldKind(key, item);
      if (kind) return [key, WORST_BY_KIND[kind][row % WORST_BY_KIND[kind].length]];
      return [key, worstValues(item, row)];
    }),
  );
}

/**
 * Rewrites a JSON response generically.
 * - `empty`: every outermost array becomes [];
 * - `one`: every outermost array keeps its first item;
 * - `many:N`: every outermost array becomes N copies of its items with unique id/_id/uuid;
 * - `worst`: names, emails, URLs, titles, labels, descriptions and counters (by key) get worst-case values.
 *
 * @param {unknown} value parsed JSON
 * @param {string} kind
 * @returns {unknown}
 */
export function transformJson(value, kind) {
  if (kind === "worst") return worstValues(value, 0);
  if (kind === "empty") return mapOutermostArrays(value, () => []);
  if (kind === "one") return mapOutermostArrays(value, (items) => items.slice(0, 1));
  const many = /^many:(\d+)$/.exec(kind);
  if (!many) throw new TypeError(`Unknown transform: ${kind}`);
  const count = Number(many[1]);
  return mapOutermostArrays(value, (items) =>
    items.length ? Array.from({ length: count }, (_, i) => withUniqueIds(items[i % items.length], i + 1)) : items,
  );
}

/**
 * Reads every `jsonFile` once, before any browser starts.
 *
 * @param {Array<Record<string, any>>} mocks
 * @returns {Array<Record<string, any>>} the mocks, with `jsonFile` replaced by its parsed `json`
 * @throws {ConfigError} when a file is missing or not JSON
 */
export function loadNetworkMocks(mocks = []) {
  return mocks.map((mock) => {
    if (!mock.jsonFile) return mock;
    let json;
    try {
      json = JSON.parse(readFileSync(mock.jsonFile, "utf8"));
    } catch (error) {
      throw new ConfigError(`network mock ${mock.url}: cannot read jsonFile ${mock.jsonFile} (${error.message})`);
    }
    const { jsonFile, ...rest } = mock;
    return { ...rest, json };
  });
}

const hasCannedBody = (mock) => mock.status !== undefined || "json" in mock || "body" in mock;

function cannedResponse(mock) {
  if ("json" in mock)
    return {
      status: mock.status ?? 200,
      contentType: mock.contentType ?? "application/json",
      body: JSON.stringify(mock.json),
    };
  return { status: mock.status ?? 200, contentType: mock.contentType ?? "text/plain", body: mock.body ?? "" };
}

/**
 * Installs the mocks on the page (the first matching mock wins; a `method`
 * only narrows what is matched). Returns a controller that knows how many
 * delayed responses are held and which requests the mocks made fail.
 *
 * @param {import("playwright").Page} page
 * @param {Array<Record<string, any>>} mocks loaded with loadNetworkMocks
 * @param {Record<string, any>} config
 */
export async function applyNetworkMocks(page, mocks, config) {
  let held = 0;
  const waiters = [];
  /** Request templates ("GET /api/x") answered ≥ 400 or aborted by a mock: expected failures, not app bugs. */
  const mockedFailures = new Set();
  /** Full URLs of those requests (the browser logs "Failed to load resource" for each). */
  const failedUrls = new Set();
  const release = () => {
    held--;
    if (held === 0) for (const resolve of waiters.splice(0)) resolve();
  };
  const markFailure = (request) => {
    mockedFailures.add(requestTemplate(request.method(), request.url(), config.baseUrl));
    failedUrls.add(request.url());
  };

  const handle = async (route, mock) => {
    const request = route.request();
    if (mock.method && request.method() !== mock.method) return route.fallback();
    if (mock.delayMs) {
      held++;
      try {
        await new Promise((resolve) => setTimeout(resolve, mock.delayMs));
      } finally {
        release();
      }
    }
    if (mock.abort) {
      markFailure(request);
      return route.abort("failed");
    }
    if (mock.transform) return fulfilTransformed(route, mock);
    if (!hasCannedBody(mock)) return route.fallback();
    const response = cannedResponse(mock);
    if (response.status >= 400) markFailure(request);
    return route.fulfill(response);
  };

  const fulfilTransformed = async (route, mock) => {
    const request = route.request();
    if (hasCannedBody(mock)) {
      const canned = cannedResponse(mock);
      const json = "json" in mock ? mock.json : JSON.parse(canned.body);
      if (canned.status >= 400) markFailure(request);
      return route.fulfill({
        ...canned,
        contentType: "application/json",
        body: JSON.stringify(transformJson(json, mock.transform)),
      });
    }
    // Only the page's own read is ever fetched; a write goes to the app untouched.
    if (!READ_ONLY.has(request.method())) return route.fallback();
    const sameOrigin = safeOrigin(request.url()) === safeOrigin(config.baseUrl);
    const headers = { ...request.headers(), ...(sameOrigin ? (config.auth?.headers ?? {}) : {}) };
    const response = await route.fetch({ headers, maxRedirects: 0 });
    let json;
    try {
      json = await response.json();
    } catch {
      return route.fulfill({ response });
    }
    const responseHeaders = { ...response.headers() };
    delete responseHeaders["content-length"];
    delete responseHeaders["content-encoding"];
    return route.fulfill({
      status: response.status(),
      headers: { ...responseHeaders, "content-type": "application/json" },
      body: JSON.stringify(transformJson(json, mock.transform)),
    });
  };

  // Playwright runs the LAST registered matching route first: register in reverse so config order wins.
  for (const mock of [...mocks].reverse())
    await page.route(mock.url, (route) => handle(route, mock).catch(() => route.fallback().catch(() => {})));

  return {
    /** Delayed responses currently held. */
    held: () => held,
    /** Resolves when no delayed response is held (or after timeoutMs). */
    settled(timeoutMs) {
      if (held === 0) return Promise.resolve();
      return new Promise((resolve) => {
        const timer = setTimeout(resolve, timeoutMs);
        waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    },
    mockedFailures,
    failedUrls,
  };
}
