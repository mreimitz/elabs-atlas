import assert from "node:assert/strict";
import { test } from "node:test";
import { runnerImport } from "vite";
import { documentBody, revision } from "./helpers/managed-ui-fixtures.mjs";

const {
  followManagedDocument,
  onDocumentRefreshRequest,
  requestDocumentRefresh,
  refreshDelay,
  DOCUMENT_STREAM_DOWN_MS,
  DOCUMENT_RETRY_MS,
  DOCUMENT_REFRESH_MAX_RETRY_MS,
  DOCUMENT_EVENT_COALESCE_MS,
} = (
  await runnerImport("src/managed/document-refresh.ts", {
    configFile: false,
  })
).module;
const { ManagedApiError } = (
  await runnerImport("src/managed/client.ts", {
    configFile: false,
  })
).module;

/** A stand-in for the tab's change stream: its state and events are set by the test. */
function fakeFeed(up = false) {
  const status = new Set();
  const events = new Set();
  return {
    up: () => up,
    onStatus: (l) => (status.add(l), () => status.delete(l)),
    on: (type, l) => {
      assert.equal(type, "document.changed");
      events.add(l);
      return () => events.delete(l);
    },
    set(next, resumed = false) {
      up = next;
      for (const l of [...status]) l({ up: next, resumed, reopened: true });
    },
    emit(documentId) {
      for (const l of [...events])
        l({ type: "document.changed", resourceId: documentId });
    },
    listeners: () => status.size + events.size,
  };
}

function setup(t, { feed, declines = 0 } = {}) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const head = revision();
  let shown = {
    document: documentBody({ headRevisionId: head.id }),
    head,
    etag: '"one"',
    components: new Map(),
  };
  let remote = shown;
  let visible = true;
  const id = shown.document.id;
  const calls = [];
  const applied = [];
  const failures = [];
  const client = {
    getDocument: async () => {
      calls.push("document");
      return { value: remote.document, etag: remote.etag };
    },
    getRevision: async () => {
      calls.push("revision");
      return remote.head;
    },
    getRevisionSnapshot: async () => {
      calls.push("snapshot");
      return { components: [] };
    },
  };
  /** Starts a follower of the page; a later one stands for the page's next address. */
  const follow = () => {
    const follower = followManagedDocument({
      id,
      client,
      current: () => shown,
      visible: () => visible,
      ...(feed ? { feed } : {}),
      apply: (value) => {
        // The page declines what it cannot take yet (DG-552): it shows the previous document.
        if (declines > 0) {
          declines--;
          return false;
        }
        applied.push(value);
        shown = value;
      },
      unavailable: (error) => failures.push(error),
    });
    t.after(() => follower.stop());
    return follower;
  };
  const follower = follow();
  return {
    follower,
    follow,
    client,
    calls,
    applied,
    failures,
    hide: () => {
      visible = false;
    },
    show: () => {
      visible = true;
    },
    shown: () => shown,
    setShown: (value) => {
      shown = value;
    },
    change() {
      const newer = revision({
        documentId: shown.document.id,
        yaml: 'diagram: "1"\ntitle: Changed\n',
      });
      remote = {
        ...shown,
        head: newer,
        etag: '"two"',
        document: { ...shown.document, headRevisionId: newer.id },
      };
      return remote;
    },
  };
}
const drain = () => new Promise((resolve) => setImmediate(resolve));

test("without the stream an external save updates the open head within the next 30-second check", async (t) => {
  const s = setup(t);
  const remote = s.change();
  t.mock.timers.tick(29_999);
  await drain();
  assert.deepEqual(s.calls, [], "no read before thirty seconds");
  t.mock.timers.tick(1);
  await drain();
  assert.equal(s.shown().head.id, remote.head.id);
  assert.deepEqual(s.calls, ["document", "revision", "snapshot"]);
  await s.follower.refresh();
  assert.deepEqual(s.calls, ["document", "revision", "snapshot", "document"]);
  assert.equal(s.applied.length, 1, "unchanged head does not reset the canvas");
});

test("a late read cannot roll back a newer browser save", async (t) => {
  const s = setup(t);
  s.change();
  let release;
  s.client.getRevisionSnapshot = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  const pending = s.follower.refresh();
  await drain();
  const own = { ...s.shown(), head: revision() };
  s.setShown(own);
  release({ components: [] });
  await pending;
  assert.equal(s.shown(), own);
  assert.equal(s.applied.length, 0);
});

test("reads are serialized and cancelled when the document leaves", async (t) => {
  const s = setup(t);
  let release;
  let signal;
  s.client.getDocument = async (_id, inputSignal) => {
    s.calls.push("document");
    signal = inputSignal;
    return new Promise((resolve) => {
      release = resolve;
    });
  };
  const pending = s.follower.refresh();
  await s.follower.refresh();
  assert.equal(s.calls.length, 1);
  s.follower.stop();
  assert.equal(signal.aborted, true);
  release({ value: s.shown().document, etag: '"one"' });
  await pending;
  t.mock.timers.tick(30000);
  assert.equal(s.calls.length, 1);
});

test("hidden tabs pause; returning to the tab catches up", async (t) => {
  const s = setup(t);
  s.hide();
  s.change();
  t.mock.timers.tick(DOCUMENT_STREAM_DOWN_MS * 3);
  await drain();
  assert.equal(s.calls.length, 0);
  s.show();
  await s.follower.refresh();
  assert.equal(s.applied.length, 1);
});

test("without the stream a transient failure retries at the next 30-second check; refused access stops polling", async (t) => {
  const s = setup(t);
  const get = s.client.getDocument;
  s.client.getDocument = async () => {
    s.calls.push("offline");
    throw new Error("offline");
  };
  await s.follower.refresh();
  t.mock.timers.tick(29_999);
  await drain();
  assert.equal(s.calls.length, 1);
  s.client.getDocument = get;
  s.change();
  t.mock.timers.tick(1);
  await drain();
  assert.equal(s.applied.length, 1);
  s.client.getDocument = async () => {
    throw new ManagedApiError(404, "not-found", "Gone");
  };
  await s.follower.refresh();
  assert.equal(s.failures.length, 1);
  s.client.getDocument = get;
  t.mock.timers.tick(30000);
  await drain();
  assert.equal(s.calls.length, 4);
});

test("own saves refresh dependency pins even when the document etag already matches", async (t) => {
  const s = setup(t);
  const oldRevision = s.shown().head.id;
  const remote = s.change();
  s.setShown({ ...remote, snapshotRevisionId: oldRevision });
  s.client.getRevisionSnapshot = async () => {
    s.calls.push("snapshot");
    return {
      components: [],
      catalog: [
        {
          reference: "catalog/generic/https",
          requestedReferences: [],
          catalogEntry: {
            name: "generic/https",
            vendor: "generic",
            label: "Pinned HTTPS",
            icon: "lucide/lock",
          },
        },
      ],
    };
  };
  await s.follower.refresh();
  assert.deepEqual(s.calls, ["document", "snapshot"]);
  assert.equal(s.shown().catalog.get("generic/https").label, "Pinned HTTPS");
  assert.equal(s.shown().snapshotRevisionId, remote.head.id);
  await s.follower.refresh();
  assert.deepEqual(s.calls, ["document", "snapshot", "document"]);
});

/** Advances the fake clock in one-second steps, letting each check finish. */
async function advance(t, ms) {
  for (let left = ms; left > 0; left -= 1000) {
    t.mock.timers.tick(Math.min(1000, left));
    await drain();
  }
}
const reads = (s) => s.calls.filter((call) => call === "document").length;

test("the schedule: no timer while the stream is up, thirty seconds while it is down", () => {
  assert.equal(DOCUMENT_STREAM_DOWN_MS, 30_000);
  assert.equal(DOCUMENT_RETRY_MS, 2_000);
  assert.equal(DOCUMENT_REFRESH_MAX_RETRY_MS, 30_000);
  assert.equal(refreshDelay(true), null);
  assert.equal(refreshDelay(false), 30_000);
});

test("stream down: a document nobody changes is checked every thirty seconds, never every second", async (t) => {
  const s = setup(t, { feed: fakeFeed(false) });
  await advance(t, 29_000);
  assert.equal(reads(s), 0);
  await advance(t, 1_000);
  assert.equal(reads(s), 1);
  await advance(t, 90_000);
  assert.equal(reads(s), 4);
  assert.equal(s.applied.length, 0);
});

test("stream up: an idle document is never read on a timer", async (t) => {
  const s = setup(t, { feed: fakeFeed(true) });
  await advance(t, 10 * 60_000);
  assert.equal(reads(s), 0);
});

test("stream up: an event naming the open document reads it once; another document's event reads nothing", async (t) => {
  const feed = fakeFeed(true);
  const s = setup(t, { feed });
  const remote = s.change();
  feed.emit("another-document");
  await advance(t, 5_000);
  assert.equal(reads(s), 0, "another document: no read");
  // A burst of events (a colleague's save, its rename) is one read.
  feed.emit(s.shown().document.id);
  feed.emit(s.shown().document.id);
  feed.emit(s.shown().document.id);
  t.mock.timers.tick(DOCUMENT_EVENT_COALESCE_MS);
  await drain();
  await drain();
  assert.deepEqual(s.calls, ["document", "revision", "snapshot"]);
  assert.equal(s.shown().head.id, remote.head.id, "the colleague's save shows");
  await advance(t, 5 * 60_000);
  assert.equal(reads(s), 1, "and no timer after it");
});

test("stream up: the person's own save is not re-applied: its event reads the document once and finds the save's own version", async (t) => {
  const feed = fakeFeed(true);
  const s = setup(t, { feed });
  // The save answered: the page already shows its head, ETag and pins.
  const own = s.change();
  s.setShown({ ...own, snapshotRevisionId: own.head.id });
  const shown = s.shown();
  feed.emit(shown.document.id);
  t.mock.timers.tick(DOCUMENT_EVENT_COALESCE_MS);
  await drain();
  await drain();
  assert.deepEqual(s.calls, ["document"], "no revision or snapshot download");
  assert.equal(s.applied.length, 0, "nothing applied");
  assert.equal(s.shown(), shown);
});

test("stream up: an own save's event that arrives before the save's answer cannot replace what the save then shows", async (t) => {
  const feed = fakeFeed(true);
  const s = setup(t, { feed });
  const own = s.change();
  let release;
  s.client.getRevisionSnapshot = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  // The event comes first: the read starts against the head the page still shows.
  feed.emit(s.shown().document.id);
  t.mock.timers.tick(DOCUMENT_EVENT_COALESCE_MS);
  await drain();
  assert.equal(typeof release, "function", "the read is under way");
  // Then the save answers and the page shows its own head.
  const answered = { ...own, snapshotRevisionId: own.head.id };
  s.setShown(answered);
  release({ components: [] });
  await drain();
  await drain();
  assert.equal(s.applied.length, 0);
  assert.equal(s.shown(), answered);
});

for (const up of [true, false])
  test(`stream ${up ? "up" : "down"}: a head the page could not take yet is read again from two seconds, not dropped (DG-552)`, async (t) => {
    const feed = fakeFeed(up);
    // A tab shown again from memory: its one check returns before the remembered copy is
    // shown, and the event naming the change came while the tab was away. Twice: the doubling.
    const s = setup(t, { feed, declines: 2 });
    const remote = s.change();
    await s.follower.refresh();
    assert.equal(reads(s), 1);
    assert.equal(s.applied.length, 0, "declined");
    await advance(t, 2_000);
    assert.equal(reads(s), 2, "read again after 2 s");
    await advance(t, 3_000);
    assert.equal(reads(s), 2, "the second wait is 4 s");
    await advance(t, 1_000);
    assert.equal(reads(s), 3);
    assert.equal(s.shown().head.id, remote.head.id, "the newer head shows");
    if (up) {
      await advance(t, 5 * 60_000);
      assert.equal(reads(s), 3, "and no timer once it is taken");
    }
  });

test("stream up: an event arriving during a read reads once more after it", async (t) => {
  const feed = fakeFeed(true);
  const s = setup(t, { feed });
  let release;
  const get = s.client.getDocument;
  s.client.getDocument = () => {
    s.calls.push("document");
    return new Promise((resolve) => {
      release = () => resolve({ value: s.shown().document, etag: '"one"' });
    });
  };
  feed.emit(s.shown().document.id);
  t.mock.timers.tick(DOCUMENT_EVENT_COALESCE_MS);
  await drain();
  assert.equal(reads(s), 1);
  s.client.getDocument = get;
  const remote = s.change();
  feed.emit(s.shown().document.id);
  t.mock.timers.tick(DOCUMENT_EVENT_COALESCE_MS);
  await drain();
  release();
  for (let i = 0; i < 5; i++) {
    t.mock.timers.tick(0);
    await drain();
  }
  assert.equal(reads(s), 2);
  assert.equal(s.shown().head.id, remote.head.id);
});

test("the stream going down starts the thirty-second poll; coming up stops it and catches up once unless it resumed", async (t) => {
  const feed = fakeFeed(true);
  const s = setup(t, { feed });
  feed.set(false);
  await advance(t, 30_000);
  assert.equal(reads(s), 1, "down: polled at thirty seconds");
  feed.set(true, true);
  await advance(t, 120_000);
  assert.equal(reads(s), 1, "up and resumed: nothing missed, no read, no poll");
  feed.set(false);
  feed.set(true, false);
  await drain();
  assert.equal(reads(s), 2, "up without resuming: one catch-up read");
  await advance(t, 120_000);
  assert.equal(reads(s), 2);
});

test("a check that failed while the stream was down is made once when the stream returns resumed", async (t) => {
  const feed = fakeFeed(false);
  const s = setup(t, { feed });
  const get = s.client.getDocument;
  s.client.getDocument = async () => {
    s.calls.push("offline");
    throw new Error("offline");
  };
  const remote = s.change();
  await advance(t, 30_000);
  assert.deepEqual(s.calls, ["offline"], "the check fails");
  s.client.getDocument = get;
  // Resumed: the stream sends no event again for the change the failed check was after.
  feed.set(true, true);
  await advance(t, 1_000);
  assert.equal(reads(s), 1, "checked when the stream returned");
  assert.equal(s.shown().head.id, remote.head.id, "the change shows");
  await advance(t, 5 * 60_000);
  assert.equal(reads(s), 1, "exactly one check");
});

test("a stream that returns resumed with nothing missed checks nothing", async (t) => {
  const feed = fakeFeed(false);
  const s = setup(t, { feed });
  await advance(t, 30_000);
  assert.equal(reads(s), 1, "the check while down succeeds");
  feed.set(true, true);
  await advance(t, 5 * 60_000);
  assert.equal(reads(s), 1);
});

test("stream up: a failed read retries from two seconds, doubling up to thirty, then stops once it succeeds", async (t) => {
  const feed = fakeFeed(true);
  const s = setup(t, { feed });
  const get = s.client.getDocument;
  s.client.getDocument = async () => {
    s.calls.push("offline");
    throw new Error("offline");
  };
  const failed = () => s.calls.filter((call) => call === "offline").length;
  await s.follower.refresh();
  assert.equal(failed(), 1);
  const at = [];
  for (let second = 1; second <= 120 && failed() < 7; second++) {
    const before = failed();
    await advance(t, 1_000);
    if (failed() > before) at.push(second);
  }
  // Waits of 2, 4, 8, 16, 30, 30 seconds.
  assert.deepEqual(at, [2, 6, 14, 30, 60, 90]);
  s.client.getDocument = get;
  await advance(t, 30_000);
  const back = reads(s);
  assert.equal(back, 1, "recovered");
  await advance(t, 5 * 60_000);
  assert.equal(reads(s), back, "and no timer once it succeeded");
});

test("resume checks only when the stream is down or something was missed", async (t) => {
  const feed = fakeFeed(true);
  const s = setup(t, { feed });
  s.follower.resume();
  await drain();
  assert.equal(
    reads(s),
    0,
    "up and nothing missed: the window's focus reads nothing",
  );
  // An event while hidden is not read then, but on return.
  s.hide();
  feed.emit(s.shown().document.id);
  t.mock.timers.tick(DOCUMENT_EVENT_COALESCE_MS);
  await drain();
  assert.equal(reads(s), 0);
  s.show();
  s.follower.resume();
  await drain();
  assert.equal(reads(s), 1);
  s.follower.resume();
  await drain();
  assert.equal(reads(s), 1);
  feed.set(false);
  s.follower.resume();
  await drain();
  assert.equal(
    reads(s),
    2,
    "down: returning checks at once, as before the stream",
  );
});

test("stop releases the stream's listeners", async (t) => {
  const feed = fakeFeed(true);
  const s = setup(t, { feed });
  assert.equal(feed.listeners(), 2);
  s.follower.stop();
  assert.equal(feed.listeners(), 0);
  feed.emit(s.shown().document.id);
  await advance(t, 5_000);
  assert.equal(reads(s), 0);
});

test("a check asked for during a read reads again once that read ends (DG-257)", async (t) => {
  // A product's own Move out… rewrites its children on the server; a check asked for while an
  // older read is still out must not be dropped, or the next edit is based on the old head.
  const s = setup(t);
  await advance(t, 65_000);
  let release;
  const get = s.client.getDocument;
  s.client.getDocument = () => {
    s.calls.push("document");
    return new Promise((resolve) => {
      release = () => resolve({ value: s.shown().document, etag: '"one"' });
    });
  };
  const pending = s.follower.refresh();
  await drain();
  const remote = s.change();
  s.client.getDocument = get;
  await s.follower.refresh();
  release();
  await pending;
  // The read asked for meanwhile starts at once, not a second later.
  t.mock.timers.tick(0);
  for (let at = 0; at < 5; at++) await drain();
  assert.equal(s.shown().head.id, remote.head.id, "the newer head is shown");
  assert.equal(s.applied.length, 1);
});

test("requestDocumentRefresh checks every listening document at once (DG-257)", async (t) => {
  const s = setup(t);
  await advance(t, 65_000);
  const before = reads(s);
  const release = onDocumentRefreshRequest(() => void s.follower.refresh());
  t.after(release);
  const remote = s.change();
  requestDocumentRefresh();
  await drain();
  await drain();
  assert.equal(reads(s), before + 1, "checked at once, not at the next poll");
  assert.equal(s.shown().head.id, remote.head.id);
  release();
  requestDocumentRefresh();
  await drain();
  assert.equal(reads(s), before + 1, "a released listener is not called");
});

test("a follower stopped with nothing asked for owes no check", async (t) => {
  const feed = fakeFeed(true);
  const s = setup(t, { feed });
  assert.equal(s.follower.stop(), false, "never asked");
  const next = s.follow();
  s.change();
  feed.emit("another-document");
  feed.emit(s.shown().document.id);
  t.mock.timers.tick(DOCUMENT_EVENT_COALESCE_MS);
  await drain();
  await drain();
  assert.equal(s.applied.length, 1);
  assert.equal(next.stop(), false, "its check succeeded");
});

test("a follower stopped before its event's check starts, or while it reads, owes it until one succeeds", async (t) => {
  const feed = fakeFeed(true);
  const s = setup(t, { feed });
  const remote = s.change();
  feed.emit(s.shown().document.id);
  assert.equal(s.follower.stop(), true, "the event's check had not started");
  t.mock.timers.tick(DOCUMENT_EVENT_COALESCE_MS);
  await drain();
  assert.equal(reads(s), 0);
  const second = s.follow();
  void second.refresh();
  assert.equal(second.stop(), true, "its check was under way");
  await drain();
  assert.equal(s.applied.length, 0, "the stopped read changes nothing");
  const third = s.follow();
  await third.refresh();
  assert.equal(s.shown().head.id, remote.head.id);
  assert.equal(third.stop(), false, "paid");
});

test("a follower owes the check that was to follow the last one", async (t) => {
  const feed = fakeFeed(true);
  const s = setup(t, { feed });
  const reading = s.follower.refresh();
  // Asked for during the read: it is due right after it, and has not started yet.
  void s.follower.refresh();
  await reading;
  assert.equal(reads(s), 1);
  assert.equal(s.follower.stop(), true);
});

test("a failed, declined or hidden check is owed; a refused document owes none", async (t) => {
  const feed = fakeFeed(true);
  const s = setup(t, { feed, declines: 1 });
  s.change();
  await s.follower.refresh();
  assert.equal(s.follower.stop(), true, "declined");

  const get = s.client.getDocument;
  s.client.getDocument = async () => {
    throw new Error("offline");
  };
  const failing = s.follow();
  await failing.refresh();
  assert.equal(failing.stop(), true, "failed");
  s.client.getDocument = get;

  s.hide();
  const hidden = s.follow();
  await hidden.refresh();
  assert.equal(hidden.stop(), true, "asked for while hidden");
  s.show();

  const shown = s.shown();
  s.setShown(null);
  const empty = s.follow();
  await empty.refresh();
  assert.equal(empty.stop(), true, "the page showed no document yet");
  s.setShown(shown);

  s.client.getDocument = async () => {
    throw new ManagedApiError(404, "not-found", "Gone");
  };
  const refused = s.follow();
  await refused.refresh();
  assert.equal(s.failures.length, 1);
  assert.equal(refused.stop(), false, "refused");
});
