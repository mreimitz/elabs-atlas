/**
 * DG-539: the whiteboard scene (`src/story-player/adapters/whiteboard-scene.tsx`), mounted alone
 * and through the real scene runtime and navigation controller. One beat per walkthrough step of
 * the board, the step's words under the board without a second set of step buttons, the scene's
 * reset and its capture, the static fallback, what an unreadable board does, and the Story PDF's
 * sheet with the board and its steps in words.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/story-whiteboard-adapter.test.mjs
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const SIZE = { width: 1000, height: 600 };
const BOARD = readFileSync(
  new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
const STILL = BOARD.slice(0, BOARD.indexOf("\nsteps:") + 1);
const STEPS = ["st-1", "st-2", "st-3"];

let window;
let server;
let React;
let client;
let adapters;
let runtimeModule;
let navigation;
let print;

before(async () => {
  // An origin of its own: the print sheet's theme provider reads the page's storage.
  window = installEditorDom({ url: "http://localhost/" });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  globalThis.DOMRect ??= window.DOMRect;
  window.HTMLElement.prototype.getBoundingClientRect = () => ({
    ...SIZE,
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: SIZE.width,
    bottom: SIZE.height,
    toJSON() {},
  });
  for (const [name, size] of [
    ["clientWidth", SIZE.width],
    ["clientHeight", SIZE.height],
  ])
    Object.defineProperty(window.HTMLElement.prototype, name, {
      configurable: true,
      get: () => size,
    });
  // Motion is reduced: the camera cuts.
  window.matchMedia = (query) => ({
    matches: query.includes("prefers-reduced-motion"),
    media: query,
    addEventListener() {},
    removeEventListener() {},
  });
  globalThis.matchMedia = window.matchMedia;
  React = await import("react");
  client = await import("react-dom/client");
  server = await ssrTestServer(root, {
    plugins: [
      {
        name: "no-chart-renderer",
        enforce: "pre",
        resolveId: (id) =>
          /chart-spec-view(\.tsx)?$/.test(id) ? "\0no-renderer" : null,
        load: (id) =>
          id === "\0no-renderer"
            ? "export default function ChartSpecView() { return null; }"
            : null,
      },
      {
        name: "no-css",
        enforce: "pre",
        resolveId: (id) => (id.endsWith(".css") ? "\0no-css" : null),
        load: (id) => (id === "\0no-css" ? "export default {}" : null),
      },
    ],
  });
  const load = (file) => server.ssrLoadModule(`${root}${file}`);
  adapters = await load("src/story-player/adapters/whiteboard-scene.tsx");
  runtimeModule = await load("src/story-player/adapter.ts");
  navigation = await load("src/story-player/navigation.ts");
  print = await load("src/story-player/print/print-whiteboard.tsx");
});

after(async () => {
  await server?.close();
  window?.close();
});

const act = (work) => React.act(work);
const scene = (id, more = {}) => ({
  id,
  status: "ok",
  type: "whiteboard",
  title: "Ingest tour",
  capabilities: ["show"],
  documentId: "11111111-1111-4111-8111-111111111111",
  revisionId: "22222222-2222-4222-8222-222222222222",
  beats: 3,
  ...more,
});
// A printed page reads nothing placed; these tests do the same, so no request leaves the test.
const adapterOf = (source, of = scene("board"), more = {}) =>
  adapters.createWhiteboardAdapter(of, {
    ...more,
    load: async () => ({
      source,
      path: "managed/whiteboard",
      contentTheme: null,
      placed: "none",
    }),
    providers: (children) => children,
  });
const stage = () => {
  const box = document.createElement("section");
  document.body.append(box);
  return box;
};
const stepOf = (box) =>
  box
    .querySelector('[data-slot="whiteboard-walk"]')
    ?.getAttribute("data-step") ?? null;
const titleOf = (box) =>
  box.querySelector('[data-slot="whiteboard-walk-title"]')?.textContent ?? null;

/** An adapter loaded and mounted in its own box, disposed after `check`. */
async function mounted(source, check, of, more) {
  const adapter = adapterOf(source, of, more);
  const box = stage();
  await act(() => adapter.load(new AbortController().signal));
  await act(async () => adapter.render(box));
  try {
    await check(adapter, box);
  } finally {
    await act(async () => adapter.dispose());
    box.remove();
  }
}

test("one beat per step: the scene opens on the first and shows each step's words", async () => {
  await mounted(BOARD, async (adapter, box) => {
    assert.equal(
      adapter.capabilities,
      runtimeModule.SCENE_CAPABILITIES.whiteboard,
    );
    assert.equal(adapter.beats.count(), 3);
    assert.ok(box.querySelector('[data-slot="whiteboard-scene"]'));
    assert.equal(stepOf(box), STEPS[0]);
    assert.equal(titleOf(box), "Where requests enter");
    // The Story's own controls move the steps: the board shows no second set.
    for (const move of ["previous", "next"])
      assert.equal(
        box.querySelector(`[data-slot="whiteboard-walk-${move}"]`),
        null,
        move,
      );
    assert.equal(box.querySelector('[data-slot="whiteboard-walk-end"]'), null);

    await act(async () => adapter.beats.next());
    assert.equal(stepOf(box), STEPS[1]);
    await act(async () => adapter.beats.goTo(2));
    assert.equal(stepOf(box), STEPS[2]);
    await act(async () => adapter.beats.next());
    assert.equal(stepOf(box), STEPS[2], "nothing is after the last step");
    await act(async () => adapter.beats.previous());
    assert.equal(stepOf(box), STEPS[1]);
  });
});

test("the audience window's board is a projection: no zoom controls there, the presenter's keeps them", async () => {
  const zoom = (box) => box.querySelector('[data-slot="whiteboard-zoom"]');
  await mounted(BOARD, async (_adapter, box) => {
    assert.equal(
      Boolean(zoom(box)),
      true,
      "the presenter's and the reader's board can zoom",
    );
    assert.equal(
      Boolean(box.querySelector('[data-slot="whiteboard-zoom-fit"]')),
      true,
    );
  });
  await mounted(
    BOARD,
    async (adapter, box) => {
      assert.equal(
        Boolean(box.querySelector('[data-slot="whiteboard-scene"]')),
        true,
      );
      for (const at of [0, 1, 2]) {
        await act(async () => adapter.beats.goTo(at));
        assert.equal(stepOf(box), STEPS[at]);
        // Booleans, not elements: a failed check must not print a whole DOM node.
        assert.equal(Boolean(zoom(box)), false, `step ${STEPS[at]}`);
        assert.equal(
          Boolean(box.querySelector('[data-slot^="whiteboard-zoom-"]')),
          false,
          `no fit, zoom out, zoom in or zoom level at ${STEPS[at]}`,
        );
      }
    },
    undefined,
    { projection: true },
  );
});

test("a board without steps stands there whole, with one beat and no step words", async () => {
  await mounted(STILL, async (adapter, box) => {
    assert.equal(adapter.beats.count(), 1);
    assert.ok(box.querySelector('[data-slot="whiteboard-scene"]'));
    assert.equal(stepOf(box), null);
  });
});

test("a scene left and entered again opens on its first step unless told otherwise", async () => {
  await mounted(BOARD, async (adapter, box) => {
    await act(async () => adapter.beats.goTo(2));
    const capture = adapter.capture();
    assert.deepEqual(capture, { kind: "whiteboard", scene: "board", beat: 2 });

    adapter.pause();
    await act(async () => adapter.focus());
    assert.equal(stepOf(box), STEPS[0], "entered again");

    adapter.pause();
    await act(async () => adapter.restore(capture));
    await act(async () => adapter.focus());
    assert.equal(stepOf(box), STEPS[2], "returned to where it was left");

    await act(async () =>
      adapter.restore({ ...capture, scene: "other", beat: 0 }),
    );
    assert.equal(stepOf(box), STEPS[2], "another scene's capture is not ours");
  });
});

test("the fallback says the board and its steps in words; an authored one wins", async () => {
  const adapter = adapterOf(BOARD);
  await adapter.load(new AbortController().signal);
  assert.match(adapter.accessibleDescription(), /Ingest tour/);
  const { text } = adapter.staticFallback();
  assert.match(text, /Ingest tour\./);
  assert.match(text, /Steps: 1\. Where requests enter; 2\. [^;]+; 3\. [^.]+\./);
  const authored = adapterOf(BOARD, scene("board", { fallback: "In short." }));
  await authored.load(new AbortController().signal);
  assert.equal(authored.staticFallback().text, "In short.");
});

test("a text that holds no board fails to load; a scene that may not be shown is the placeholder", async () => {
  await assert.rejects(
    adapterOf("chart: 1\nform: [").load(new AbortController().signal),
    /no board/,
  );
  const box = stage();
  const hidden = adapterOf(BOARD, scene("board", { capabilities: [] }));
  await hidden.load(new AbortController().signal);
  await act(async () => hidden.render(box));
  assert.match(box.textContent, /unavailable|Nothing to show/i);
  assert.doesNotMatch(box.textContent, /Where requests enter/);
  await act(async () => hidden.dispose());
  box.remove();
});

test("in a story: Continue walks the steps, then leaves; Back comes in on the last step", async () => {
  const manifest = {
    story: "33333333-3333-4333-8333-333333333333",
    title: "Story",
    revisionId: "rev",
    resolvedAt: "2026-12-17T00:00:00.000Z",
    scenes: [scene("first"), scene("second", { beats: 1 })],
    sections: [],
    routes: [
      { id: "default", title: "", default: true, stops: ["first", "second"] },
    ],
    connections: [],
    diagnostics: [],
  };
  const boxes = new Map();
  const container = (id) => {
    if (!boxes.has(id)) boxes.set(id, stage());
    return boxes.get(id);
  };
  const runtime = runtimeModule.createSceneRuntime({
    manifest,
    container,
    cacheSize: 2,
    adapterFor: (of) => adapterOf(of.id === "first" ? BOARD : STILL, of),
  });
  const nav = navigation.createNavigator(manifest);
  let state = nav.start();
  await act(() => runtime.enter(state, nav.adjacent(state)));
  const go = async (how) => {
    state = await act(() =>
      runtimeModule.navigate(runtime, nav, state, (capture) =>
        nav[how](state, { capture }),
      ),
    );
  };
  assert.equal(stepOf(container("first")), STEPS[0]);
  for (const step of STEPS.slice(1)) {
    await go("next");
    assert.equal(state.node, "first");
    assert.equal(stepOf(container("first")), step);
  }
  await go("next");
  assert.equal(state.node, "second");
  await go("back");
  assert.equal(state.node, "first");
  assert.equal(stepOf(container("first")), STEPS[2]);
  await act(async () => runtime.dispose());
  for (const box of boxes.values()) box.remove();
});

test("the PDF's sheet draws the board and lists its steps in words; nothing placed is read", async () => {
  const drawn = async (source, check) => {
    const box = stage();
    const view = client.createRoot(box);
    const sheet = print.printWhiteboard({
      source,
      path: "x",
      contentTheme: null,
    });
    await act(async () => view.render(sheet));
    await act(() => new Promise((done) => setTimeout(done, 0)));
    check(box);
    await act(async () => view.unmount());
    box.remove();
  };
  const requests = [];
  const fetched = globalThis.fetch;
  globalThis.fetch = async (url) => {
    requests.push(String(url));
    throw new Error("no request in a print sheet");
  };
  try {
    await drawn(BOARD, (box) => {
      assert.ok(box.querySelector('[data-slot="print-whiteboard-board"] svg'));
      const items = [
        ...box.querySelectorAll('[data-slot="print-whiteboard-steps"] > li'),
      ];
      assert.equal(items.length, 3);
      assert.match(
        items[0].textContent,
        /^Where requests enter The ingest API/,
      );
      assert.match(items[2].textContent, /Storage keeps events for 30 days\./);
    });
    await drawn(STILL, (box) => {
      assert.ok(box.querySelector('[data-slot="print-whiteboard"]'));
      assert.equal(
        box.querySelector('[data-slot="print-whiteboard-steps"]'),
        null,
      );
    });
  } finally {
    globalThis.fetch = fetched;
  }
  assert.deepEqual(requests, []);
  assert.equal(
    print.printWhiteboard({
      source: "nodes: [",
      path: "x",
      contentTheme: null,
    }),
    null,
  );
});
