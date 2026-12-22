#!/usr/bin/env node
/**
 * DG-585: measures how smoothly the table grid scrolls at 100,000 rows. It serves the acceptance
 * row of planning/Roadmap/DG-585-table-editor/item.md: "At 100,000 rows the grid scrolls at 60
 * frames a second on the reference machine with rows fetched in pages."
 *
 * `--ephemeral` (required): starts its own throwaway hosted Atlas exactly as
 * scripts/table-api-bench.mjs does (its own PostgreSQL container, state directory and random
 * loopback ports), and stops it afterwards, also on failure or interrupt. It never names a running
 * server, never uses port 6181 and never sets a database port.
 *
 * Steps: signs in through the API, makes one table (the bench's `tableYaml`: text, number, choice,
 * date, person, check and formula columns) and adds `--rows` rows (default 100,000) through the
 * API in calls of 500 (`loadByApi`). Then opens Chromium (Playwright), signs in through the
 * development sign-in page as the same person, opens `${origin}/#m/doc/${tableId}` and waits for
 * the grid (`[data-slot="table-asset-view"][data-state="ready"]` and `[data-slot="table-grid"]`).
 *
 * Measure: a requestAnimationFrame loop in the page records every frame's timestamp while the
 * grid's scrolling body is scrolled down at `--speed` pixels a second (default 3000) for
 * `--seconds` (default 20). The scrolling is done by mouse wheel events sent from Playwright every
 * few milliseconds, each as long as the time since the last one allows (not by setting scrollTop
 * each frame): the wheel is the path a person's hand takes, through the browser's own scroll
 * handling. The scrolling body is found as the nearest ancestor of the grid's `table` that scrolls
 * (the library's virtualized scroll region); no fixed class name is relied on. The grid fetches a
 * page when its end comes into view, so the run counts the GET requests to
 * `/api/v1/tables/{id}/rows` (`rowsRequests`) and reports the furthest row drawn (`rowsReached`,
 * the highest `data-index` of a drawn row plus one) and the footer's count.
 *
 * Result: frames, median fps, frame time p50/p95/p99/max (ms), the share of frames over
 * 1.5 x 16.7 ms ("long frames"), rows requests, rows reached, the commit and the machine. `verdict`
 * passes when median fps >= 58, p95 frame time <= 20 ms and long frames <= 5 %; a run with fewer
 * than 60 frames is refused, not passed. A JSON summary goes to the output and to `--json <file>`.
 * Exits 0 on pass, 1 on a miss, 2 on a usage or setup problem.
 *
 * Headless Chromium's frame timing is an approximation (no display, no compositor vsync of its
 * own). The night run on the reference machine should use `--headed`.
 *
 * `--build <folder>`: a finished managed build (`buildManaged({ outDir })`) whose page files the
 * browser gets in place of the development server's. The development server hands out React's
 * development build, several times slower per draw than what a release ships; with this option the
 * released page is measured, against the same server and under the same limits. The summary's
 * `client` says which of the two a reading is of ("development" or "released").
 *
 * Usage: node scripts/table-scroll-measure.mjs --ephemeral [--rows 100000] [--speed 3000]
 *   [--seconds 20] [--headed] [--build <folder>] [--json <file>]
 *
 * Night run: node scripts/table-scroll-measure.mjs --ephemeral --headed --json .local/scroll-100k.json
 *
 * A supervisor or night run: it starts Docker, loads 100,000 rows and drives a real browser for
 * minutes, so it is never part of `pnpm gate`. The pure parts (`frameIntervals`, `frameStats`,
 * `verdict`) load without Playwright or a server and are tested by
 * scripts/tests/table-scroll-measure.test.mjs.
 */
import { existsSync, statSync, writeFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import {
  SetupError,
  commit,
  loadByApi,
  machine,
  makeTable,
  percentile,
  session,
  startEphemeral,
} from "./table-api-bench.mjs";

const USAGE =
  "usage: node scripts/table-scroll-measure.mjs --ephemeral [--rows 100000] [--speed 3000] [--seconds 20] [--headed] [--build <folder>] [--json <file>]";

/** The pass rule: median fps, p95 frame time and the share of long frames. */
export const LIMITS = Object.freeze({
  minMedianFps: 58,
  maxP95Ms: 20,
  maxLongShare: 0.05,
  /** A frame longer than this is "long": 1.5 x one 60 Hz frame (16.7 ms). */
  longFrameMs: 1.5 * 16.7,
  /** Fewer frames than this (one second at 60 a second) prove nothing. */
  minFrames: 60,
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const round = (x, places = 2) => {
  const m = 10 ** places;
  return Math.round(x * m) / m;
};

/** The time between each frame and the one before it (ms), from frame timestamps (ms). */
export function frameIntervals(timestamps) {
  const out = [];
  for (let i = 1; i < timestamps.length; i++)
    out.push(timestamps[i] - timestamps[i - 1]);
  return out;
}

/**
 * Frame statistics of `intervals` (ms between frames): frame count, median fps, frame time
 * p50/p95/p99/max and the share of long frames. Null when there are no intervals.
 */
export function frameStats(intervals) {
  if (!intervals.length) return null;
  const p50 = percentile(intervals, 0.5);
  const long = intervals.filter((ms) => ms > LIMITS.longFrameMs).length;
  return {
    frames: intervals.length,
    medianFps: round(1000 / p50),
    p50Ms: p50,
    p95Ms: percentile(intervals, 0.95),
    p99Ms: percentile(intervals, 0.99),
    maxMs: round(Math.max(...intervals)),
    longFrames: long,
    longShare: round(long / intervals.length, 4),
  };
}

/**
 * The verdict on frame times (ms between frames). Returns `{pass, stats, checks, reason?}`.
 * A stream with fewer than `LIMITS.minFrames` frames is refused (`pass` false, `refused` true):
 * nothing was measured.
 */
export function verdict(frameTimesMs) {
  const times = Array.isArray(frameTimesMs)
    ? frameTimesMs.filter((ms) => Number.isFinite(ms) && ms > 0)
    : [];
  if (times.length < LIMITS.minFrames)
    return {
      pass: false,
      refused: true,
      stats: frameStats(times),
      checks: { medianFps: false, p95: false, longFrames: false },
      reason: `${times.length} frames measured, at least ${LIMITS.minFrames} needed`,
    };
  const stats = frameStats(times);
  const checks = {
    medianFps: stats.medianFps >= LIMITS.minMedianFps,
    p95: stats.p95Ms <= LIMITS.maxP95Ms,
    longFrames: stats.longShare <= LIMITS.maxLongShare,
  };
  return {
    pass: checks.medianFps && checks.p95 && checks.longFrames,
    refused: false,
    stats,
    checks,
  };
}

function options(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      ephemeral: { type: "boolean", default: false },
      rows: { type: "string", default: "100000" },
      speed: { type: "string", default: "3000" },
      seconds: { type: "string", default: "20" },
      headed: { type: "boolean", default: false },
      json: { type: "string" },
      build: { type: "string" },
    },
    strict: true,
  });
  if (!values.ephemeral)
    throw new Error(
      "--ephemeral is required: the measurement starts its own throwaway server and never writes into a running one",
    );
  const build = values.build === undefined ? undefined : resolve(values.build);
  if (build && !existsSync(resolve(build, ".atlas-managed-build.json")))
    throw new Error(`--build: ${values.build} holds no finished managed build`);
  const int = (name, min, max) => {
    const n = Number(values[name]);
    if (!Number.isInteger(n) || n < min || n > max)
      throw new Error(`--${name} must be a whole number from ${min} to ${max}`);
    return n;
  };
  return {
    rows: int("rows", 1000, 1_000_000),
    speed: int("speed", 100, 100_000),
    seconds: int("seconds", 2, 600),
    headed: values.headed,
    json: values.json,
    build,
  };
}

/**
 * The file of the finished build in `build` that answers `url`, or null when the server answers it:
 * another origin, the API, a sign-in page, or a path the build has no file for.
 */
export function builtFile(build, origin, url) {
  const at = new URL(url);
  if (at.origin !== origin || at.pathname.startsWith("/api/")) return null;
  const path = at.pathname === "/" ? "/index.html" : at.pathname;
  const file = resolve(build, `.${decodeURIComponent(path)}`);
  if (!file.startsWith(build + sep)) return null;
  return existsSync(file) && statSync(file).isFile() ? file : null;
}

/** Signs the browser in through the development sign-in page as the person `name`. */
async function browserSignIn(page, origin, name) {
  await page.goto(`${origin}/api/auth/login?returnPath=%2F`, {
    waitUntil: "domcontentloaded",
  });
  await page.waitForURL(/\/api\/auth\/dev\/sign-in/, { timeout: 30_000 });
  await Promise.all([
    page.waitForURL((url) => !url.pathname.startsWith("/api/"), {
      timeout: 30_000,
    }),
    page.getByRole("button", { name: new RegExp(name, "i") }).click(),
  ]);
}

/** In the page: the grid's scrolling body, the nearest scrolling ancestor of its table. */
const FIND_SCROLLER = `(() => {
  const grid = document.querySelector('[data-slot="table-grid"]');
  let el = grid?.querySelector("table")?.parentElement ?? null;
  while (el && el !== grid) {
    const overflow = getComputedStyle(el).overflowY;
    if (overflow === "auto" || overflow === "scroll") return el;
    el = el.parentElement;
  }
  return null;
})`;

/** Scrolls the grid at `speed` px/s for `seconds` and returns the raw measurements. */
async function scrollRun(page, tableId, o) {
  const scroller = `(${FIND_SCROLLER})()`;
  const box = await page.evaluate(`(() => {
    const el = ${scroller};
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2,
             scrollHeight: el.scrollHeight, clientHeight: el.clientHeight };
  })()`);
  if (!box)
    throw new SetupError(
      "the grid has no scrolling body (no scrolling ancestor)",
    );
  if (box.scrollHeight <= box.clientHeight)
    throw new SetupError("the grid's body does not scroll: too few rows drawn");
  const requests = [];
  const onRequest = (request) => {
    const url = new URL(request.url());
    if (
      request.method() === "GET" &&
      url.pathname === `/api/v1/tables/${tableId}/rows`
    )
      requests.push(performance.now());
  };
  page.on("request", onRequest);
  await page.mouse.move(box.x, box.y);
  await page.evaluate(() => {
    window.__frames = [];
    window.__running = true;
    const tick = (t) => {
      if (!window.__running) return;
      window.__frames.push(t);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const startTop = await page.evaluate(`${scroller}.scrollTop`);
  const started = performance.now();
  let last = started;
  let sent = 0;
  while (performance.now() - started < o.seconds * 1000) {
    const now = performance.now();
    const dy = (o.speed * (now - last)) / 1000;
    if (dy >= 1) {
      last = now;
      sent += dy;
      await page.mouse.wheel(0, dy);
    }
    await sleep(8);
  }
  const frames = await page.evaluate(() => {
    window.__running = false;
    return window.__frames;
  });
  page.off("request", onRequest);
  const end = await page.evaluate(`(() => {
    const el = ${scroller};
    const drawn = [...document.querySelectorAll('[data-slot="table-grid"] tr[data-index]')]
      .map((tr) => Number(tr.getAttribute("data-index")));
    return {
      scrollTop: el.scrollTop,
      scrollHeight: el.scrollHeight,
      highestIndex: drawn.length ? Math.max(...drawn) : -1,
      footer: document.querySelector('[data-slot="table-row-count"]')?.textContent ?? null,
    };
  })()`);
  return {
    frames,
    rowsRequests: requests.length,
    scrolledPx: Math.round(end.scrollTop - startTop),
    wheelPxSent: Math.round(sent),
    rowsReached: end.highestIndex + 1,
    scrollHeightPx: end.scrollHeight,
    footer: end.footer,
  };
}

async function run(o, server, summary) {
  const { origin, apiOrigin } = server.ready;
  const owner = session({ origin, apiOrigin, person: "bea" });
  await owner.signIn();
  const loaders = [owner];
  for (let i = 1; i < 4; i++) {
    const s = session({ origin, apiOrigin, person: "bea" });
    await s.signIn();
    loaders.push(s);
  }
  const personal = await owner.call("GET", "/api/v1/personal");
  if (personal.status !== 200)
    throw new SetupError(`Personal answered ${personal.status}`);
  const folder = await owner.call("POST", "/api/v1/folders", {
    parentId: personal.json.root.id,
    name: "Table scroll",
    accessMode: "inherited",
    grants: [],
  });
  if (folder.status !== 201)
    throw new SetupError(`creating the folder answered ${folder.status}`);
  const tableId = await makeTable(owner, folder.json.id, "Scroll table");
  console.error(`Adding ${o.rows} rows through the API...`);
  const loadErrors = {};
  const loadMs = await loadByApi(loaders, tableId, 1, o.rows, loadErrors);
  summary.load = {
    rows: o.rows,
    loadedBy: "api",
    seconds: round(loadMs / 1000, 1),
    errors: loadErrors,
  };

  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch({ headless: !o.headed });
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    if (o.build)
      await page.route(
        (url) => builtFile(o.build, origin, url.href) !== null,
        (route) =>
          route.fulfill({
            path: builtFile(o.build, origin, route.request().url()),
          }),
      );
    await browserSignIn(page, origin, "bea");
    // The sign-in's redirect is answered by the server itself, so its page is not the build's, and
    // the next address differs only after the "#", which loads nothing: leave the page first.
    await page.goto("about:blank");
    await page.goto(`${origin}/#m/doc/${tableId}`, {
      waitUntil: "domcontentloaded",
    });
    await page
      .locator('[data-slot="table-asset-view"][data-state="ready"]')
      .waitFor({ timeout: 120_000 });
    await page.locator('[data-slot="table-grid"]').waitFor({ timeout: 60_000 });
    await page
      .locator('[data-slot="table-grid"] tr[data-index]')
      .first()
      .waitFor({
        timeout: 60_000,
      });
    const development = await page.evaluate(
      () => document.querySelector('script[src^="/@vite/"]') !== null,
    );
    if (development !== !o.build)
      throw new SetupError(
        "the page did not come from the build asked for: nothing measured",
      );
    summary.client = development ? "development" : "released";
    // Let the first page settle before the clock starts.
    await sleep(1500);
    console.error(
      `Scrolling at ${o.speed} px a second for ${o.seconds} s (${o.headed ? "headed" : "headless"})...`,
    );
    const raw = await scrollRun(page, tableId, o);
    summary.browser = {
      name: "chromium",
      version: browser.version(),
      headed: o.headed,
      viewport: { width: 1440, height: 900 },
      pageErrors,
    };
    summary.scroll = {
      method: "mouse.wheel from Playwright, paced by elapsed time",
      speedPxPerSecond: o.speed,
      seconds: o.seconds,
      wheelPxSent: raw.wheelPxSent,
      scrolledPx: raw.scrolledPx,
    };
    summary.rowsRequests = raw.rowsRequests;
    summary.rowsReached = raw.rowsReached;
    summary.footer = raw.footer;
    summary.result = verdict(frameIntervals(raw.frames));
    if (raw.scrolledPx <= 0)
      throw new SetupError(
        "the grid did not scroll: the wheel events moved nothing",
      );
  } finally {
    await browser.close().catch(() => {});
  }
}

async function main() {
  let o;
  try {
    o = options(process.argv.slice(2));
  } catch (error) {
    console.error(`${error.message}\n${USAGE}`);
    return 2;
  }
  const summary = {
    kind: "table-scroll-measure",
    startedAt: new Date().toISOString(),
    commit: commit(),
    machine: machine(),
    options: o,
    limits: LIMITS,
  };
  console.error(
    "Starting a throwaway hosted Atlas (its own database and ports)...",
  );
  let server;
  try {
    server = await startEphemeral();
  } catch (error) {
    console.error(`Could not start: ${error.message}`);
    return 2;
  }
  // A Ctrl+C reaches this process only (the server runs in its own group): stop it too.
  const interrupt = () => {
    console.error("Interrupted: stopping the throwaway hosted Atlas...");
    server.stop().finally(() => process.exit(130));
  };
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  let code;
  try {
    await run(o, server, summary);
    code = summary.result?.pass ? 0 : 1;
  } catch (error) {
    summary.setupError = error.message;
    summary.serverProblems = server.serverLog.problems;
    console.error(`Setup problem: ${error.message}`);
    code = 2;
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
    console.error("Stopping the throwaway hosted Atlas...");
    summary.serverStopped = await server.stop();
  }
  summary.finishedAt = new Date().toISOString();
  summary.exitCode = code;
  const json = JSON.stringify(summary, null, 2);
  console.log(json);
  if (o.json) writeFileSync(o.json, `${json}\n`);
  const r = summary.result;
  if (r)
    console.log(
      `${r.pass ? "pass" : "FAIL"}  scroll at ${o.rows} rows: ${r.stats?.medianFps ?? "no"} fps median, p95 ${r.stats?.p95Ms ?? "-"} ms, long frames ${r.stats ? round(r.stats.longShare * 100, 1) : "-"} %, ${summary.rowsRequests} rows requests, ${summary.rowsReached} rows reached${r.reason ? ` (${r.reason})` : ""}`,
    );
  return code;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  process.exitCode = await main();
