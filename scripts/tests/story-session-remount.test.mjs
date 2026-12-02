/**
 * DG-289 carry-over: a recheck that applies a re-read manifest while the active scene is still
 * rendering bumps the runtime's generation, so the runtime drops that render and the stage stayed
 * empty until the reader's next step. The session now enters the active scene again once the
 * manifest is applied (`remountActive` in `src/story-player/page/story-session.ts`), on open and
 * after a step.
 */
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
globalThis.Element = window.Element;
globalThis.Node = window.Node;
globalThis.KeyboardEvent = window.KeyboardEvent;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
globalThis.matchMedia ??= window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});

const { runnerImport } = await import("vite");
const root = fileURLToPath(new URL("../../", import.meta.url));
const noCss = {
  name: "story-session-no-css",
  enforce: "pre",
  resolveId: (id) => (id.endsWith(".css") ? "\0story-session-css" : null),
  load: (id) => (id === "\0story-session-css" ? "export default '';" : null),
};
const { createStorySession } = (
  await runnerImport(`${root}src/story-player/page/story-session.ts`, {
    root,
    configFile: false,
    logLevel: "error",
    plugins: [noCss],
  })
).module;
const { MANIFEST_RECHECK_MS } = (
  await runnerImport(`${root}src/story-player/navigation.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const scene = (id) => ({
  id,
  status: "ok",
  type: "slide",
  title: id,
  capabilities: [],
  documentId: "d",
  revisionId: "r",
});
const MANIFEST = {
  story: "11111111-1111-4111-8111-111111111111",
  title: "A story",
  revisionId: "rev-1",
  scenes: [scene("s-a"), scene("s-b"), scene("s-c")],
  routes: [
    {
      id: "rt-main",
      title: "Main",
      default: true,
      stops: ["s-a", "s-b", "s-c"],
    },
  ],
  connections: [],
  sections: [],
};
const REVOKED_C = {
  ...MANIFEST,
  scenes: [
    MANIFEST.scenes[0],
    MANIFEST.scenes[1],
    { id: "s-c", status: "restricted", fallback: "gone" },
  ],
};

/** A scene adapter whose `load` waits for `gates[id]` when one is set. */
function adapters(gates) {
  return () => (readable) => {
    let container = null;
    return {
      capabilities: {
        beats: false,
        capture: false,
        native: false,
        frame: false,
        media: false,
      },
      async load() {
        await gates[readable.id];
      },
      render(el) {
        container = el;
        el.textContent = `drawn ${readable.id}`;
      },
      focus() {},
      pause() {},
      dispose() {
        if (container) container.textContent = "";
      },
      staticFallback: () => null,
      accessibleDescription: () => readable.id,
    };
  };
}

const settle = async () => {
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
};
const shown = (stage) =>
  [...stage.querySelectorAll("section[data-story-stage]")].filter(
    (el) => !el.hidden,
  );

async function recheckDuring(session) {
  mock.timers.tick(MANIFEST_RECHECK_MS);
  await settle();
  void session;
}

test("a recheck during the first render leaves the opened scene on the stage", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const stage = document.createElement("div");
  document.body.append(stage);
  let release;
  const gates = { "s-a": new Promise((r) => (release = r)) };
  const session = createStorySession({
    manifest: MANIFEST,
    mode: "explore",
    stage,
    adapters: adapters(gates),
    hash: "#story/x/s-a",
    reread: async () => REVOKED_C,
    writeHash: () => {},
  });
  try {
    const opening = session.open();
    await settle();
    await recheckDuring(session);
    release();
    await opening;
    await session.idle();
    assert.deepEqual(session.runtime().mounted(), ["s-a"]);
    assert.equal(shown(stage).length, 1);
    assert.equal(shown(stage)[0].textContent, "drawn s-a");
  } finally {
    session.dispose();
    stage.remove();
    mock.timers.reset();
  }
});

test("a recheck while a step renders its scene leaves the new scene on the stage", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const stage = document.createElement("div");
  document.body.append(stage);
  let release;
  const gates = { "s-b": new Promise((r) => (release = r)) };
  const session = createStorySession({
    manifest: MANIFEST,
    mode: "explore",
    stage,
    adapters: adapters(gates),
    hash: "#story/x/s-a",
    reread: async () => REVOKED_C,
    writeHash: () => {},
  });
  try {
    await session.open();
    const continueOp = session
      .snapshot()
      .nav.available(session.snapshot().state)
      .find((o) => o.op === "continue");
    const stepping = session.run(continueOp);
    await settle();
    await recheckDuring(session);
    release();
    await stepping;
    await session.idle();
    assert.equal(session.snapshot().state.node, "s-b");
    assert.ok(session.runtime().mounted().includes("s-b"));
    assert.equal(shown(stage).length, 1);
    assert.equal(shown(stage)[0].textContent, "drawn s-b");
  } finally {
    session.dispose();
    stage.remove();
    mock.timers.reset();
  }
});

// DG-520: the page writes its address on every step. A search's `&find=` part stays through
// it, so the marks' words remain in the address until the marks are cleared.
test("a step keeps a search's find words in the address the page writes", async () => {
  window.history.replaceState(null, "", "#story/x/s-a&find=ledger");
  const stage = document.createElement("div");
  document.body.append(stage);
  const written = [];
  const session = createStorySession({
    manifest: MANIFEST,
    mode: "explore",
    stage,
    adapters: adapters({}),
    hash: "#story/x/s-a",
    writeHash: (hash) => written.push(hash),
  });
  try {
    await session.open();
    const continueOp = session
      .snapshot()
      .nav.available(session.snapshot().state)
      .find((o) => o.op === "continue");
    await session.run(continueOp);
    await session.idle();
    assert.equal(session.snapshot().state.node, "s-b");
    assert.equal(written.at(-1), `#story/${MANIFEST.story}/s-b&find=ledger`);
  } finally {
    session.dispose();
    stage.remove();
    window.history.replaceState(null, "", "#");
  }
});
