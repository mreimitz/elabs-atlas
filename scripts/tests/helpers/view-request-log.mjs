/**
 * DG-625: what a timed view of the walk asked for, printed when it misses its
 * limit. `watchViewRequests` records the page's requests as they happen (no
 * awaited work), `pageTiming` asks the page when its code had loaded (after the
 * clock has stopped), and `formatViewLog` writes both, in ms from the clock's
 * start. Method and path only: no headers, no bodies, and no query value but
 * the ones below.
 */

/** Query values that say which read it was and carry nothing of anyone's. */
const SHOWN = new Set(["include", "limit", "view"]);

function pathOf(address) {
  const url = new URL(address);
  if (!/^https?:$/.test(url.protocol)) return url.protocol;
  const query = [...url.searchParams].map(([key, value]) =>
    SHOWN.has(key) ? `${key}=${value}` : key,
  );
  return query.length ? `${url.pathname}?${query.join("&")}` : url.pathname;
}

/** Records `page`'s requests until `stop()`, which takes the listeners off. */
export function watchViewRequests(page, now = Date.now) {
  const seen = new Map();
  const listeners = {
    request: (request) =>
      seen.set(request, {
        method: request.method(),
        path: pathOf(request.url()),
        type: request.resourceType(),
        started: now(),
        ended: null,
        status: null,
        failure: null,
      }),
    response: (response) => {
      const entry = seen.get(response.request());
      if (entry) entry.status = response.status();
    },
    requestfinished: (request) => {
      const entry = seen.get(request);
      if (entry) entry.ended = now();
    },
    requestfailed: (request) => {
      const entry = seen.get(request);
      if (!entry) return;
      entry.ended = now();
      entry.failure = request.failure()?.errorText ?? "failed";
    },
  };
  for (const [event, listener] of Object.entries(listeners))
    page.on(event, listener);
  return {
    /** The requests as they stand now; later events do not change the answer. */
    snapshot: () => [...seen.values()].map((entry) => ({ ...entry })),
    stop() {
      for (const [event, listener] of Object.entries(listeners))
        page.off(event, listener);
    },
  };
}

/** The document's own timing, in ms from its `timeOrigin`. */
export function pageTiming(page) {
  return page.evaluate(() => {
    const [navigation] = performance.getEntriesByType("navigation");
    const scripts = performance
      .getEntriesByType("resource")
      .filter(
        (entry) =>
          entry.initiatorType === "script" || /\.m?js(\?|$)/.test(entry.name),
      );
    return {
      timeOrigin: performance.timeOrigin,
      responseEnd: navigation?.responseEnd ?? 0,
      domContentLoaded: navigation?.domContentLoadedEventEnd ?? 0,
      load: navigation?.loadEventEnd ?? 0,
      lastScript: Math.max(0, ...scripts.map((entry) => entry.responseEnd)),
    };
  });
}

/**
 * The view's log. `opening` is the clock's start, `opened` what it measured;
 * `requests` is a snapshot taken when the view was ready, `timing` what
 * `pageTiming` answered (null when the page could not be asked). A request that
 * had ended before the clock started is left out; one still running then is
 * marked as from before it.
 */
export function formatViewLog({ where, opening, opened, requests, timing }) {
  const at = (time) => {
    const ms = Math.round(time - opening);
    return ms < 0 ? `${ms}` : `+${ms}`;
  };
  const shown = requests
    .filter((entry) => entry.ended === null || entry.ended >= opening)
    .sort((a, b) => a.started - b.started);

  let loaded;
  if (!timing) loaded = "page load: not read";
  // A document older than the clock was not loaded by this view.
  else if (timing.timeOrigin < opening) {
    const scripts = shown.filter(
      (entry) =>
        entry.type === "script" &&
        entry.ended !== null &&
        entry.started >= opening,
    );
    loaded = `no page load (same document)${
      scripts.length
        ? `; last script requested by this view ended ${at(Math.max(...scripts.map((entry) => entry.ended)))}`
        : ""
    }`;
  } else {
    const mark = (ms) => (ms ? at(timing.timeOrigin + ms) : "not yet");
    loaded = `page load: response end ${mark(timing.responseEnd)}, DOMContentLoaded ${mark(timing.domContentLoaded)}, load ${mark(timing.load)}, last script end ${mark(timing.lastScript)}`;
  }

  return [
    `  view ${where}: ready at +${opened} ms; ${loaded}`,
    "    start     end  status  request (ms from the clock's start)",
    ...shown.map((entry) => {
      const end = entry.ended === null ? "open" : at(entry.ended);
      const status = entry.failure ?? entry.status ?? "-";
      const before = entry.started < opening ? "  [from before the clock]" : "";
      return `  ${at(entry.started).padStart(7)} ${end.padStart(7)}  ${String(status).padEnd(6)}  ${entry.method} ${entry.path}${before}`;
    }),
  ].join("\n");
}
