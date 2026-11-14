/**
 * DG-339 (C2 carry-over): the inline re-read hook (`useDocumentChanges`, product and project
 * pages). Rendered for real (jsdom) over the tab's change stream with a fake opener: a
 * `document.changed` event naming one of the shown ids runs the latest callback once, another
 * id or another type runs nothing, a changed id list listens to the new ids, no ids open no
 * stream, and unmounting stops listening and lets go of the stream.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
for (const key of Object.getOwnPropertyNames(window)) {
  if (key in globalThis) continue;
  try {
    globalThis[key] = window[key];
  } catch {
    // A read-only global Node already owns.
  }
}
globalThis.window = window;
globalThis.document = window.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { runnerImport } = await import("vite");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");

const root = fileURLToPath(new URL("../../", import.meta.url));
const { useDocumentChanges, tabChangeStream, configureManaged } = (
  await runnerImport(
    `${root}/scripts/tests/helpers/document-changes-entry.ts`,
    {
      root,
      configFile: false,
      logLevel: "error",
    },
  )
).module;

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";

const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
};
const encoder = new TextEncoder();
const opens = [];
configureManaged({
  client: {
    openEvents: async (_lastEventId, signal) => {
      let push = null;
      const response = new Response(
        new ReadableStream({
          start(c) {
            push = (text) => c.enqueue(encoder.encode(text));
          },
        }),
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      );
      opens.push({ push: (text) => push(text), signal });
      return response;
    },
  },
});
const frame = (n, type, resourceId) =>
  `id: r${n}\nevent: ${type}\ndata: ${JSON.stringify({
    id: `e${n}`,
    type,
    resourceId,
    occurredAt: "2026-11-12T10:00:00.000Z",
    requestId: `req-${n}`,
  })}\n\n`;
let n = 0;
const send = async (type, resourceId) => {
  opens.at(-1).push(frame(++n, type, resourceId));
  await settle();
};

function Inline({ ids, onChange }) {
  useDocumentChanges(ids, onChange);
  return null;
}

const host = document.createElement("div");
document.body.append(host);
const tree = createRoot(host);
after(() => {
  tabChangeStream.stop();
});

const render = (props) =>
  act(async () => {
    tree.render(h(Inline, props));
  });

test("no shown ids open no stream", async () => {
  await render({ ids: [null, undefined, ""], onChange: () => assert.fail() });
  await settle();
  assert.equal(opens.length, 0);
});

test("an event naming a shown document runs the latest callback once; other ids and types do not", async () => {
  const heard = [];
  await render({ ids: [A, null, B], onChange: () => heard.push("first") });
  await settle();
  assert.equal(opens.length, 1, "the hook keeps the tab's one stream open");
  opens[0].push("retry: 3000\nid: r0\n: open\n\n");
  await settle();
  assert.equal(tabChangeStream.up(), true);
  await send("document.changed", A);
  await send("document.changed", C);
  await send("comment.changed", B);
  assert.deepEqual(heard, ["first"]);
  // A new callback with the same ids: no new subscription, the latest one runs.
  await render({ ids: [A, null, B], onChange: () => heard.push("second") });
  await send("document.changed", B);
  assert.deepEqual(heard, ["first", "second"]);
  assert.equal(opens.length, 1);
});

test("a changed id list listens to the new ids only", async () => {
  const heard = [];
  await render({ ids: [C], onChange: () => heard.push("c") });
  await send("document.changed", A);
  await send("document.changed", C);
  assert.deepEqual(heard, ["c"]);
  assert.equal(opens.length, 1, "the same stream");
});

test("unmounting stops listening and lets go of the stream", async () => {
  const heard = [];
  await render({ ids: [A], onChange: () => heard.push("a") });
  await act(async () => tree.unmount());
  await send("document.changed", A);
  assert.deepEqual(heard, []);
  // The last user let go: the stream closes after its two-second grace.
  await new Promise((r) => setTimeout(r, 2_100));
  assert.equal(opens[0].signal.aborted, true);
  assert.equal(tabChangeStream.up(), false);
});
