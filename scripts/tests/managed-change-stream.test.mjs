/**
 * DG-338 (C2, client freshness): the tab's one change stream (`src/managed/change-stream.ts`).
 * A fake opener hands out controllable SSE responses; fake timers and a fake page drive retries
 * and visibility.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const {
  createChangeStream,
  ManagedApiError,
  STREAM_RETRY_MS,
  STREAM_MAX_RETRY_MS,
  STREAM_DISABLED_RETRY_MS,
  STREAM_HIDDEN_CLOSE_MS,
  STREAM_IDLE_CLOSE_MS,
  followNavigation,
  NAV_EVENT_REFRESH_MS,
  NAV_EVENT_MIN_GAP_MS,
  NAV_STREAM_FALLBACK_MS,
} = (
  await runnerImport(`${root}/scripts/tests/helpers/change-stream-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
};
const encoder = new TextEncoder();

function harness({ visibility = "visible" } = {}) {
  const pageListeners = new Set();
  const page = {
    visibilityState: visibility,
    addEventListener: (_t, l) => pageListeners.add(l),
    removeEventListener: (_t, l) => pageListeners.delete(l),
  };
  let clock = 0;
  let n = 0;
  const timeouts = new Map();
  const timers = {
    setTimeout: (run, ms) => {
      timeouts.set(++n, { run, at: clock + ms });
      return n;
    },
    clearTimeout: (h) => timeouts.delete(h),
  };
  const opens = [];
  const open = (lastEventId, signal) =>
    new Promise((resolve, reject) => {
      const attempt = {
        lastEventId,
        signal,
        accept() {
          let control;
          const body = new ReadableStream({
            start(c) {
              control = c;
            },
          });
          resolve(
            new Response(body, {
              status: 200,
              headers: { "Content-Type": "text/event-stream" },
            }),
          );
          return {
            push: (text) => control.enqueue(encoder.encode(text)),
            end: () => control.close(),
            error: () => control.error(new TypeError("network")),
          };
        },
        refuse: (status, code) =>
          reject(new ManagedApiError(status, code, "refused")),
        fail: () => reject(new ManagedApiError(0, "network", "offline")),
      };
      opens.push(attempt);
    });
  const stream = createChangeStream({ open, page: () => page, timers });
  const statuses = [];
  stream.onStatus((s) => statuses.push(s));
  return {
    stream,
    opens,
    statuses,
    timeouts,
    now: () => clock,
    async advance(ms) {
      const until = clock + ms;
      for (;;) {
        const due = [...timeouts.entries()]
          .filter(([, t]) => t.at <= until)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timeouts.delete(due[0]);
        clock = due[1].at;
        due[1].run();
        await settle();
      }
      clock = until;
      await settle();
    },
    async setVisibility(value) {
      page.visibilityState = value;
      for (const l of [...pageListeners]) l();
      await settle();
    },
    pageListeners,
  };
}

/** Opens the stream and accepts it with the server's opening frame. */
async function opened(h, id = "r0") {
  const release = h.stream.acquire();
  await settle();
  const body = h.opens.at(-1).accept();
  body.push(`retry: 3000\nid: ${id}\n: open\n\n`);
  await settle();
  return { release, body };
}
const changed = (id, documentId) =>
  `id: ${id}\nevent: document.changed\ndata: ${JSON.stringify({
    id: `e-${id}`,
    type: "document.changed",
    resourceId: documentId,
    occurredAt: "2026-11-12T10:00:00.000Z",
    requestId: "req-1",
  })}\n\n`;

test("one stream serves every user of the tab and closes two seconds after the last lets go", async () => {
  const h = harness();
  const a = h.stream.acquire();
  const b = h.stream.acquire();
  await settle();
  const c = h.stream.acquire();
  await settle();
  assert.equal(h.opens.length, 1, "one stream for three users");
  assert.equal(h.opens[0].lastEventId, null);
  h.opens[0].accept().push("retry: 3000\nid: r0\n: open\n\n");
  await settle();
  assert.equal(h.stream.up(), true);
  assert.deepEqual(h.statuses.at(-1), {
    up: true,
    resumed: false,
    reopened: false,
  });
  a();
  b();
  assert.equal(h.opens[0].signal.aborted, false);
  c();
  assert.equal(STREAM_IDLE_CLOSE_MS, 2_000);
  await h.advance(STREAM_IDLE_CLOSE_MS - 1);
  assert.equal(h.opens[0].signal.aborted, false, "open during the grace");
  await h.advance(1);
  assert.equal(h.opens[0].signal.aborted, true, "the grace over, it closes");
  assert.equal(h.stream.up(), false);
  assert.equal(h.timeouts.size, 0, "and nothing waits to reopen");
  assert.equal(h.pageListeners.size, 0);
  assert.equal(h.opens.length, 1);
});

test("a user that lets go and another that acquires within the grace keep the one open stream", async () => {
  const h = harness();
  const { release } = await opened(h);
  assert.equal(h.stream.up(), true);
  // React's double-mounted effects, or one route's follower unmounting before the next mounts.
  release();
  await h.advance(STREAM_IDLE_CLOSE_MS - 1);
  const again = h.stream.acquire();
  await settle();
  assert.equal(h.opens.length, 1, "no second stream");
  assert.equal(h.opens[0].signal.aborted, false);
  assert.equal(h.stream.up(), true);
  await h.advance(STREAM_IDLE_CLOSE_MS * 10);
  assert.equal(
    h.opens[0].signal.aborted,
    false,
    "the cancelled close never runs",
  );
  assert.equal(h.stream.up(), true);
  assert.equal(h.pageListeners.size, 1, "one visibility listener");
  again();
  await h.advance(STREAM_IDLE_CLOSE_MS);
  assert.equal(h.opens[0].signal.aborted, true);
  assert.equal(h.opens.length, 1);
});

test("stop closes at once, even within the grace", async () => {
  const h = harness();
  const { release } = await opened(h);
  release();
  h.stream.stop();
  assert.equal(h.opens[0].signal.aborted, true);
  assert.equal(h.timeouts.size, 0);
  assert.equal(h.pageListeners.size, 0);
});

test("a document.changed event reaches its listeners; unknown types and bad frames are ignored", async () => {
  const h = harness();
  const heard = [];
  const off = h.stream.on("document.changed", (e) => heard.push(e.resourceId));
  const { body } = await opened(h);
  body.push(changed("r1", "doc-1"));
  body.push(
    `id: r2\nevent: comment.changed\ndata: {"type":"comment.changed","resourceId":"doc-2"}\n\n`,
  );
  body.push(`id: r3\nevent: document.changed\ndata: {not json\n\n`);
  body.push(`id: r4\nevent: document.changed\ndata: {"type":"other"}\n\n`);
  // A frame split across two chunks.
  const split = changed("r5", "doc-5");
  body.push(split.slice(0, 20));
  body.push(split.slice(20));
  await settle();
  assert.deepEqual(heard, ["doc-1", "doc-5"]);
  off();
  body.push(changed("r6", "doc-6"));
  await settle();
  assert.deepEqual(
    heard,
    ["doc-1", "doc-5"],
    "a released listener hears nothing",
  );
});

test("frames with CRLF line ends, split anywhere, are read like LF frames, and keep their resume id", async () => {
  const h = harness();
  const heard = [];
  h.stream.on("document.changed", (e) => heard.push(e.resourceId));
  const { body, release } = await opened(h);
  const crlf = changed("r1", "doc-1").replaceAll("\n", "\r\n");
  // Split between the CR and the LF of a line end, and between the two of the blank line.
  const cut = crlf.indexOf("\r\n") + 1;
  body.push(crlf.slice(0, cut));
  body.push(crlf.slice(cut, -1));
  body.push(crlf.slice(-1));
  body.push(`: heartbeat\r\nid: r2\r\n\r\n`);
  await settle();
  assert.deepEqual(heard, ["doc-1"]);
  // The last id (from the heartbeat) is what a reopen resumes from, without a trailing CR.
  body.end();
  await settle();
  await h.advance(STREAM_RETRY_MS);
  assert.equal(h.opens.at(-1).lastEventId, "r2");
  release();
});

test("a data field over several lines is one JSON value joined with line feeds", async () => {
  const h = harness();
  const heard = [];
  h.stream.on("document.changed", (e) =>
    heard.push([e.resourceId, e.requestId]),
  );
  const { body } = await opened(h);
  body.push(
    [
      "id: r1",
      "event: document.changed",
      'data: {"id":"e-1",',
      'data:"type":"document.changed",',
      'data: "resourceId":"doc-1",',
      'data: "occurredAt":"2026-11-12T10:00:00.000Z",',
      'data: "requestId":"req-9"}',
      "",
      "",
    ].join("\n"),
  );
  // Without the line feeds between data lines this value would not be one string.
  body.push(
    'id: r2\nevent: document.changed\ndata: {"type":"document.changed","resourceId":"doc-\ndata: 2"}\n\n',
  );
  await settle();
  assert.deepEqual(
    heard,
    [["doc-1", "req-9"]],
    "a line feed inside a JSON string does not parse",
  );
});

test("DG-339: the comment, design, catalog, inbox, publication and lock notices reach their listeners", async () => {
  const h = harness();
  const heard = [];
  for (const type of [
    "comment.changed",
    "design.changed",
    "catalog.changed",
    "inbox.changed",
    "publication.created",
    "lock.changed",
  ])
    h.stream.on(type, (e) => heard.push([e.type, e.resourceId]));
  const { body } = await opened(h);
  const frame = (id, type, resourceId) =>
    `id: ${id}\nevent: ${type}\ndata: ${JSON.stringify({
      id: `e-${id}`,
      type,
      resourceId,
      occurredAt: "2026-11-12T10:00:00.000Z",
      requestId: "req-1",
    })}\n\n`;
  body.push(frame("r1", "comment.changed", "doc-1"));
  body.push(frame("r2", "design.changed", "design-1"));
  body.push(frame("r3", "catalog.changed", null));
  body.push(frame("r4", "inbox.changed", "subject-1"));
  body.push(frame("r5", "publication.created", "doc-2"));
  body.push(frame("r5b", "lock.changed", "doc-4"));
  // A frame whose data names another type than its event, and one without a resource field.
  body.push(
    `id: r6\nevent: inbox.changed\ndata: {"type":"catalog.changed","resourceId":null}\n\n`,
  );
  body.push(
    `id: r7\nevent: comment.changed\ndata: {"type":"comment.changed"}\n\n`,
  );
  // Withheld types are never sent; the page ignores them all the same.
  body.push(frame("r8", "access.revoked", "doc-3"));
  await settle();
  assert.deepEqual(heard, [
    ["comment.changed", "doc-1"],
    ["design.changed", "design-1"],
    ["catalog.changed", null],
    ["inbox.changed", "subject-1"],
    ["publication.created", "doc-2"],
    ["lock.changed", "doc-4"],
  ]);
});

test("503 events-disabled is down and is asked again only after ten minutes", async () => {
  const h = harness();
  h.stream.acquire();
  await settle();
  h.opens[0].refuse(503, "events-disabled");
  await settle();
  assert.equal(h.stream.up(), false);
  assert.deepEqual(h.statuses, [], "never up");
  await h.advance(STREAM_DISABLED_RETRY_MS - 1);
  assert.equal(h.opens.length, 1, "no retry loop");
  await h.advance(1);
  assert.equal(h.opens.length, 2);
  assert.equal(STREAM_DISABLED_RETRY_MS, 600_000);
});

test("a failure to open backs off, doubling up to five minutes", async () => {
  const h = harness();
  h.stream.acquire();
  await settle();
  const waits = [];
  for (let i = 0; i < 9; i++) {
    h.opens.at(-1).fail();
    await settle();
    const [timer] = [...h.timeouts.values()];
    waits.push(timer.at - h.now());
    await h.advance(timer.at - h.now());
  }
  assert.deepEqual(
    waits,
    [3_000, 6_000, 12_000, 24_000, 48_000, 96_000, 192_000, 300_000, 300_000],
  );
  assert.equal(STREAM_MAX_RETRY_MS, 300_000);
  assert.equal(h.opens.length, 10);
});

test("a 401 is the session ending: the stream does not reopen", async () => {
  const h = harness();
  h.stream.acquire();
  await settle();
  h.opens[0].refuse(401, "authentication-required");
  await settle();
  assert.equal(h.timeouts.size, 0);
  await h.advance(STREAM_DISABLED_RETRY_MS * 2);
  await h.setVisibility("hidden");
  await h.setVisibility("visible");
  assert.equal(h.opens.length, 1);
});

test("after a clean end the stream reopens after the server's retry, resuming from the last id", async () => {
  const h = harness();
  const { body } = await opened(h, "r0");
  body.push(changed("r1", "doc-1"));
  body.push(": heartbeat\nid: r2\n\n");
  body.push("retry: 500\n\n");
  await settle();
  body.end();
  await settle();
  assert.equal(h.stream.up(), false);
  assert.deepEqual(h.statuses.at(-1), {
    up: false,
    resumed: false,
    reopened: false,
  });
  await h.advance(499);
  assert.equal(h.opens.length, 1);
  await h.advance(1);
  assert.equal(h.opens.length, 2);
  assert.equal(h.opens[1].lastEventId, "r2", "the heartbeat's id is the last");
  h.opens[1].accept().push("id: r3\n\n");
  await settle();
  assert.deepEqual(h.statuses.at(-1), {
    up: true,
    resumed: true,
    reopened: true,
  });
});

test("a refused resume id is dropped and the stream reopens at once without it", async () => {
  const h = harness();
  const { body } = await opened(h, "r0");
  body.error();
  await settle();
  await h.advance(STREAM_RETRY_MS);
  assert.equal(h.opens[1].lastEventId, "r0");
  h.opens[1].refuse(400, "invalid-cursor");
  await settle();
  await h.advance(0);
  assert.equal(h.opens.length, 3);
  assert.equal(h.opens[2].lastEventId, null);
  h.opens[2].accept().push("id: fresh\n\n");
  await settle();
  assert.deepEqual(h.statuses.at(-1), {
    up: true,
    resumed: false,
    reopened: true,
  });
});

test("a tab hidden for a minute closes its stream and reopens it with the last id when shown", async () => {
  const h = harness();
  const { body } = await opened(h, "r0");
  body.push(changed("r1", "doc-1"));
  await settle();
  // Hidden briefly: the stream stays.
  await h.setVisibility("hidden");
  await h.advance(STREAM_HIDDEN_CLOSE_MS - 1);
  await h.setVisibility("visible");
  await h.advance(STREAM_HIDDEN_CLOSE_MS * 2);
  assert.equal(h.opens[0].signal.aborted, false);
  assert.equal(h.stream.up(), true);
  // Hidden for a minute: closed, and nothing opens while hidden.
  await h.setVisibility("hidden");
  await h.advance(STREAM_HIDDEN_CLOSE_MS);
  assert.equal(h.opens[0].signal.aborted, true);
  assert.equal(h.stream.up(), false);
  await h.advance(STREAM_DISABLED_RETRY_MS);
  assert.equal(h.opens.length, 1, "no stream while hidden");
  await h.setVisibility("visible");
  assert.equal(h.opens.length, 2, "shown: reopens at once");
  assert.equal(h.opens[1].lastEventId, "r1");
  assert.equal(STREAM_HIDDEN_CLOSE_MS, 60_000);
});

test("a reopen that comes due while the tab is hidden waits for it to show", async () => {
  const h = harness();
  h.stream.acquire();
  await settle();
  h.opens[0].fail();
  await settle();
  await h.setVisibility("hidden");
  await h.advance(STREAM_RETRY_MS * 4);
  assert.equal(h.opens.length, 1);
  await h.setVisibility("visible");
  assert.equal(h.opens.length, 2);
});

test("events-disabled keeps its wait across a hidden tab", async () => {
  const h = harness();
  h.stream.acquire();
  await settle();
  h.opens[0].refuse(503, "events-disabled");
  await settle();
  await h.setVisibility("hidden");
  await h.advance(STREAM_HIDDEN_CLOSE_MS * 2);
  await h.setVisibility("visible");
  assert.equal(h.opens.length, 1, "showing the tab does not skip the wait");
});

// --- The navigation's re-reads of its expanded folders (`navigation-freshness.ts`).

/** A stand-in stream: its state and events are set by the test. */
function fakeFeed() {
  let up = false;
  const status = new Set();
  const events = new Set();
  return {
    feed: {
      up: () => up,
      onStatus: (l) => (status.add(l), () => status.delete(l)),
      on: (_type, l) => (events.add(l), () => events.delete(l)),
    },
    set(next, extra = {}) {
      up = next;
      for (const l of [...status])
        l({ up: next, resumed: false, reopened: false, ...extra });
    },
    emit(documentId) {
      for (const l of [...events])
        l({ type: "document.changed", resourceId: documentId });
    },
    listeners: () => status.size + events.size,
  };
}

function navHarness() {
  const f = fakeFeed();
  const page = { visibilityState: "visible", l: new Set() };
  page.addEventListener = (_t, l) => page.l.add(l);
  page.removeEventListener = (_t, l) => page.l.delete(l);
  let reads = 0;
  // The mocked global timers (`t.mock.timers`).
  const timers = {
    setTimeout: (run, ms) => setTimeout(run, ms),
    clearTimeout: (handle) => clearTimeout(handle),
  };
  const nav = followNavigation({
    feed: f.feed,
    revalidate: () => reads++,
    page: () => page,
    now: () => Date.now(),
    timers,
  });
  return {
    nav,
    f,
    reads: () => reads,
    setVisibility(value) {
      page.visibilityState = value;
      for (const l of [...page.l]) l();
    },
    page,
  };
}

test("while the stream is down every route change re-reads the expanded folders", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const n = navHarness();
  n.nav.routeChanged();
  n.nav.routeChanged();
  assert.equal(n.reads(), 2);
});

test("while the stream is up a route change reads nothing; an event re-reads once per burst", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const n = navHarness();
  n.f.set(true);
  n.nav.routeChanged();
  n.nav.routeChanged();
  // DG-339: until the 60 s fallback (its own test below), an idle page reads nothing.
  t.mock.timers.tick(NAV_STREAM_FALLBACK_MS - 1);
  assert.equal(n.reads(), 0, "an idle page reads nothing");
  n.f.emit("doc-1");
  n.f.emit("doc-2");
  t.mock.timers.tick(NAV_EVENT_REFRESH_MS - 1);
  assert.equal(n.reads(), 0);
  t.mock.timers.tick(1);
  assert.equal(n.reads(), 1, "a burst is one re-read");
  // A colleague's autosaves: at most one re-read every ten seconds.
  for (let i = 0; i < 20; i++) {
    n.f.emit("doc-1");
    t.mock.timers.tick(1_000);
  }
  assert.equal(n.reads(), 3);
  assert.equal(NAV_EVENT_MIN_GAP_MS, 10_000);
  n.f.set(false);
  n.nav.routeChanged();
  assert.equal(n.reads(), 4, "down again: the route change reads");
});

test("a reopened stream that did not resume re-reads once; a resumed one or the first open does not", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const n = navHarness();
  n.f.set(true);
  t.mock.timers.tick(5_000);
  assert.equal(n.reads(), 0, "the first open");
  n.f.set(false);
  n.f.set(true, { reopened: true, resumed: true });
  t.mock.timers.tick(5_000);
  assert.equal(n.reads(), 0, "resumed: the events were replayed");
  n.f.set(false);
  n.f.set(true, { reopened: true, resumed: false });
  t.mock.timers.tick(5_000);
  assert.equal(n.reads(), 1);
});

test("events heard while the tab is hidden re-read once it shows; stop releases everything", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const n = navHarness();
  n.f.set(true);
  n.setVisibility("hidden");
  n.f.emit("doc-1");
  t.mock.timers.tick(30_000);
  assert.equal(n.reads(), 0);
  n.setVisibility("visible");
  t.mock.timers.tick(NAV_EVENT_REFRESH_MS);
  assert.equal(n.reads(), 1);
  n.f.emit("doc-1");
  n.nav.stop();
  t.mock.timers.tick(60_000);
  assert.equal(n.reads(), 1);
  assert.equal(n.f.listeners(), 0);
  assert.equal(n.page.l.size, 0);
});

test("DG-339: while the stream is up an idle navigation re-reads every 60 s, never while it is down", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const n = navHarness();
  assert.equal(NAV_STREAM_FALLBACK_MS, 60_000);
  t.mock.timers.tick(5 * 60_000);
  assert.equal(n.reads(), 0, "down: no timer reads, only route changes");
  n.f.set(true);
  t.mock.timers.tick(NAV_STREAM_FALLBACK_MS - 1);
  assert.equal(n.reads(), 0);
  t.mock.timers.tick(1);
  assert.equal(n.reads(), 1, "a folder-only change is seen within 60 s");
  t.mock.timers.tick(NAV_STREAM_FALLBACK_MS);
  assert.equal(n.reads(), 2, "and again 60 s later");
  // An event-driven re-read restarts the 60 s.
  t.mock.timers.tick(30_000);
  n.f.emit("doc-1");
  t.mock.timers.tick(NAV_EVENT_REFRESH_MS);
  assert.equal(n.reads(), 3);
  t.mock.timers.tick(NAV_STREAM_FALLBACK_MS - 1);
  assert.equal(n.reads(), 3, "no fallback within 60 s of the last re-read");
  t.mock.timers.tick(1);
  assert.equal(n.reads(), 4);
  n.f.set(false);
  t.mock.timers.tick(5 * 60_000);
  assert.equal(n.reads(), 4, "down again: the fallback stops");
});

test("DG-339: a hidden tab runs no fallback re-read; it re-reads once when shown", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const n = navHarness();
  n.f.set(true);
  n.setVisibility("hidden");
  t.mock.timers.tick(5 * NAV_STREAM_FALLBACK_MS);
  assert.equal(n.reads(), 0);
  n.setVisibility("visible");
  t.mock.timers.tick(NAV_EVENT_REFRESH_MS);
  assert.equal(n.reads(), 1, "one catch-up re-read");
  t.mock.timers.tick(NAV_STREAM_FALLBACK_MS - 1);
  assert.equal(n.reads(), 1);
  t.mock.timers.tick(1);
  assert.equal(n.reads(), 2, "and the fallback resumes");
  n.nav.stop();
  t.mock.timers.tick(5 * NAV_STREAM_FALLBACK_MS);
  assert.equal(n.reads(), 2, "stop ends the fallback");
});
