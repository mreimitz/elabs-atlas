import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import {
  formatViewLog,
  watchViewRequests,
} from "./helpers/view-request-log.mjs";

const request = (url, { method = "GET", type = "fetch", error } = {}) => ({
  method: () => method,
  url: () => url,
  resourceType: () => type,
  failure: () => (error ? { errorText: error } : null),
});

test("records method and path only, keeps open requests open and lets go of the page", () => {
  const page = new EventEmitter();
  let time = 0;
  const watch = watchViewRequests(page, () => time);
  const done = request(
    "http://127.0.0.1:1/api/v1/design?include=designs&token=secret#hash",
  );
  const failed = request("http://127.0.0.1:1/b", { error: "net::ERR_ABORTED" });
  const open = request("data:text/plain,secret");
  time = 10;
  page.emit("request", done);
  page.emit("request", failed);
  page.emit("request", open);
  time = 20;
  page.emit("response", { request: () => done, status: () => 200 });
  page.emit("requestfinished", done);
  page.emit("requestfailed", failed);
  const snapshot = watch.snapshot();
  time = 30;
  page.emit("requestfinished", open);

  assert.deepEqual(
    snapshot.map(({ path, started, ended, status, failure }) => ({
      path,
      started,
      ended,
      status,
      failure,
    })),
    [
      {
        path: "/api/v1/design?include=designs&token",
        started: 10,
        ended: 20,
        status: 200,
        failure: null,
      },
      {
        path: "/b",
        started: 10,
        ended: 20,
        status: null,
        failure: "net::ERR_ABORTED",
      },
      {
        path: "data:",
        started: 10,
        ended: null,
        status: null,
        failure: null,
      },
    ],
  );
  watch.stop();
  assert.deepEqual(page.eventNames(), []);
});

const entry = (path, started, ended, more = {}) => ({
  method: "GET",
  path,
  type: "fetch",
  started,
  ended,
  status: 200,
  failure: null,
  ...more,
});

test("a view that loaded no page says so, sorts by start and marks the page before", () => {
  const log = formatViewLog({
    where: "themes",
    opening: 1000,
    opened: 1900,
    timing: {
      timeOrigin: 100,
      responseEnd: 5,
      domContentLoaded: 6,
      load: 7,
      lastScript: 8,
    },
    requests: [
      entry("/open", 1200, null, { status: null }),
      entry("/chunk.js", 1010, 1100, { type: "script" }),
      entry("/over", 900, 950),
      entry("/late", 960, 1500, { type: "script" }),
    ],
  });
  const lines = log.split("\n");
  assert.equal(
    lines[0],
    "  view themes: ready at +1900 ms; no page load (same document); last script requested by this view ended +100",
  );
  assert.deepEqual(
    lines.slice(2).map((line) => line.trim().split(/\s+/)),
    [
      [
        "-40",
        "+500",
        "200",
        "GET",
        "/late",
        "[from",
        "before",
        "the",
        "clock]",
      ],
      ["+10", "+100", "200", "GET", "/chunk.js"],
      ["+200", "open", "-", "GET", "/open"],
    ],
  );
});

test("a page that could not be asked still gives its requests", () => {
  const log = formatViewLog({
    where: "themes",
    opening: 1000,
    opened: 1900,
    timing: null,
    requests: [entry("/open", 1200, null, { status: null })],
  });
  assert.match(log, /page load: not read/);
  assert.match(log, /GET \/open/);
});

test("a view that loaded a page gives its marks from the clock's start", () => {
  const log = formatViewLog({
    where: "overview",
    opening: 1000,
    opened: 1200,
    timing: {
      timeOrigin: 1020,
      responseEnd: 30,
      domContentLoaded: 80,
      load: 0,
      lastScript: 70,
    },
    requests: [],
  });
  assert.match(
    log,
    /page load: response end \+50, DOMContentLoaded \+100, load not yet, last script end \+90/,
  );
});
