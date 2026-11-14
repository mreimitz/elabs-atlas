/**
 * DG-339 (pollers retired): the page's shared poll cadence follows the tab's one change stream.
 * Through the real modules (`tab-change-stream.ts` wires them): with the stream open, an
 * `inbox.changed` frame runs the task registered for it, and a task registered for another
 * type does not run.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));

// A visible page: the cadence and the stream look for `document`.
globalThis.document ??= {
  visibilityState: "visible",
  addEventListener() {},
  removeEventListener() {},
};

const {
  tabChangeStream,
  sharedPollCadence,
  POLL_EVENT_COALESCE_MS,
  configureManaged,
} = (
  await runnerImport(
    `${root}/scripts/tests/helpers/tab-change-stream-entry.ts`,
    {
      root,
      configFile: false,
      logLevel: "error",
    },
  )
).module;

const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test("an inbox.changed frame on the tab's stream runs the shared cadence's inbox task", async (t) => {
  let push = null;
  const encoder = new TextEncoder();
  configureManaged({
    client: {
      openEvents: async () =>
        new Response(
          new ReadableStream({
            start(c) {
              push = (text) => c.enqueue(encoder.encode(text));
            },
          }),
          { status: 200, headers: { "Content-Type": "text/event-stream" } },
        ),
    },
  });
  const release = tabChangeStream.acquire();
  const stops = [];
  // Even a failed assertion lets go of the stream and the cadence's timer.
  t.after(() => {
    for (const stop of stops) stop();
    tabChangeStream.stop();
    release();
  });
  await settle();
  push("retry: 3000\nid: r0\n: open\n\n");
  await settle();
  assert.equal(tabChangeStream.up(), true);
  let inbox = 0;
  let catalog = 0;
  stops.push(
    sharedPollCadence.register(() => inbox++, {
      wake: [{ type: "inbox.changed" }],
    }),
    sharedPollCadence.register(() => catalog++, {
      wake: [{ type: "catalog.changed" }],
    }),
  );
  push(
    `id: r1\nevent: inbox.changed\ndata: ${JSON.stringify({
      id: "e1",
      type: "inbox.changed",
      resourceId: "33333333-3333-4333-8333-333333333333",
      occurredAt: "2026-11-12T10:00:00.000Z",
      requestId: "req-1",
    })}\n\n`,
  );
  await settle();
  await wait(POLL_EVENT_COALESCE_MS + 50);
  assert.equal(inbox, 1, "the event woke the inbox task");
  assert.equal(catalog, 0, "and no other");
});
