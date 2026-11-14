// DG-284 (owner decision 2026-10-31, "Auto-collapse to rail"; RS-24 §"Pane policy"): the
// library the person has open collapses by itself to the 48 px rail when the open panes do not
// fit beside it, and comes back once they do with 32 px to spare. Nothing of it is stored; the
// person's own collapse wins, and opening the railed library is the latest request, so it stays
// open until the workspace asks for something else. Synthetic widths; no server.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/#home",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
globalThis.localStorage = window.localStorage;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const m = (
  await runnerImport(
    `${root}scripts/tests/helpers/workspace-library-rail-entry.ts`,
    { server: { fs: { strict: false } } },
  )
).module;
const { act, createElement: h } = m;

const compare = { surface: "document", mode: "compare", support: null };
const compareComments = { ...compare, support: "comments" };
const state = (demand, width, libraryWidth = 280, previous) =>
  m.libraryArrangement(demand, width, libraryWidth, previous)?.library.state;

test("the library rails only when the requested panes do not fit beside it (RS-24 table)", () => {
  // 1718: 280 library + 558 + 557 + 320 comments: the library stays.
  assert.equal(state(compareComments, 1718), "expanded");
  assert.equal(state(compare, 1718), "expanded");
  // 1280 Compare: the 48 px rail and two 615 px panes.
  assert.equal(state(compare, 1280), "rail");
  const at1280 = m.libraryArrangement(compare, 1280, 280);
  assert.equal(at1280.second.state, "docked");
  assert.equal(at1280.primary.width + at1280.second.width, 1230);
  // 1280 Compare + Comments: the rail and the editor beside comments, the preview hidden (the
  // specification's 1280 row: 56 rail + 902 editor + 320 comments).
  const comments1280 = m.libraryArrangement(compareComments, 1280, 280);
  assert.equal(comments1280.library.state, "rail");
  assert.equal(comments1280.second.state, "alternate");
  assert.equal(comments1280.support.width, 320);
  // 1024 Compare: the rail, and Preview an alternate.
  assert.equal(state(compare, 1024), "rail");
  // Writing alone fits beside the library at 1024 (a 743 px editor).
  assert.equal(
    state({ surface: "document", mode: "write", support: null }, 1024),
    "expanded",
  );
  // Comments beside the reader at 1024: 1024 − 281 − 321 = 422 px, under 540: the rail.
  assert.equal(
    state({ surface: "document", mode: "preview", support: "comments" }, 1024),
    "rail",
  );
  // A diagram: Source (360) and a 640 px canvas beside the 280 px library need 1282 px.
  const source = { surface: "diagram", source: true, support: null };
  assert.equal(state(source, 1282), "expanded");
  assert.equal(state(source, 1280), "rail");
  // Nothing asks for room (Home, a collection): no arrangement, the library stays.
  assert.equal(m.libraryArrangement(null, 900, 280), null);
  // The person's own wider library rails sooner.
  assert.equal(state(compare, 1400, 280), "expanded");
  assert.equal(state(compare, 1400, 360), "rail");
});

test("a rail taken for width comes back only with 32 px to spare", () => {
  // Compare beside 280 px: two 540 px panes need 280 + 1 + 540 + 1 + 540 = 1362.
  assert.equal(state(compare, 1362), "expanded");
  const railed = m.libraryArrangement(compare, 1361, 280);
  assert.equal(railed.library.state, "rail");
  assert.equal(state(compare, 1380, 280, railed), "rail");
  assert.equal(state(compare, 1393, 280, railed), "rail");
  assert.equal(state(compare, 1394, 280, railed), "expanded");
});

let windowWidth = 1718;
Object.defineProperty(window, "innerWidth", {
  get: () => windowWidth,
  configurable: true,
});

/** The workspace publishing its demand and the shell's library reading it, side by side. */
function Harness({ demand, requestedOpen }) {
  m.usePublishLibraryDemand(demand);
  const library = m.useLibraryAutoRail(requestedOpen, 280);
  return h("button", {
    "data-railed": String(library.railed),
    onClick: () => library.keepOpen(library.railed),
  });
}

test("the shell's library rails and returns with the window; the person's open is kept", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const view = m.createRoot(host);
  const railed = () => host.querySelector("button").dataset.railed;
  const render = (props) => act(async () => view.render(h(Harness, props)));
  const resize = async (width) => {
    windowWidth = width;
    await act(async () => window.dispatchEvent(new window.Event("resize")));
  };
  try {
    await render({ demand: compare, requestedOpen: true });
    assert.equal(railed(), "false", "1718: the library stays open");
    await resize(1280);
    assert.equal(railed(), "true", "1280: Compare needs the room, the rail");
    await resize(1380);
    assert.equal(railed(), "true", "back only with 32 px spare");
    await resize(1400);
    assert.equal(railed(), "false", "the library returns with the room");

    // The person collapsed it themselves: no automatic arrangement over theirs.
    await resize(1280);
    await render({ demand: compare, requestedOpen: false });
    assert.equal(
      railed(),
      "false",
      "the person's own rail, not an automatic one",
    );

    // Opening the railed library is the latest request: it stays open...
    await render({ demand: compare, requestedOpen: true });
    assert.equal(railed(), "true");
    await act(async () => host.querySelector("button").click());
    assert.equal(railed(), "false", "opened by the person while railed: open");
    await resize(1200);
    assert.equal(
      railed(),
      "false",
      "and it stays open while the request is the same",
    );
    // ...until the workspace asks for something else.
    await render({ demand: compareComments, requestedOpen: true });
    assert.equal(railed(), "true", "Comments opened: the panes ask again");

    // The workspace goes (Home): nothing asks, the library is as the person left it.
    await render({ demand: null, requestedOpen: true });
    assert.equal(m.libraryDemandStore.get().demand, null);
    assert.equal(railed(), "false");
  } finally {
    await act(async () => view.unmount());
    host.remove();
  }
  assert.equal(m.libraryDemandStore.get().demand, null, "unmounted: no demand");
});

test("the automatic rail stores nothing", async () => {
  const before = { ...window.localStorage };
  const cookie = document.cookie;
  const host = document.createElement("div");
  document.body.append(host);
  const view = m.createRoot(host);
  try {
    windowWidth = 1024;
    await act(async () =>
      view.render(h(Harness, { demand: compare, requestedOpen: true })),
    );
    assert.equal(host.querySelector("button").dataset.railed, "true");
    assert.deepEqual({ ...window.localStorage }, before);
    assert.equal(document.cookie, cookie);
  } finally {
    await act(async () => view.unmount());
    host.remove();
  }
});
