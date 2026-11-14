/**
 * DG-153: the sidebar sash. Its arithmetic (bounds, what a drag shows and leaves: live, no
 * jumps, owner decision 2026-10-17), the sash markup and where the shell mounts it, and the
 * explorer's state (closed at start, never stored open). DG-284 (owner decision 2026-10-31,
 * "Auto-collapse to rail") made the library 280 px by default. GitHub #33 (owner 2026-11-10):
 * the sash only resizes, from 240 px to half the window (at least 360 px); a drag past the
 * widest opens nothing, and a page load starts at 280 px whatever was stored before.
 * Static markup and in-memory storage; no server, no DOM.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
  key: (index) => [...storage.keys()][index] ?? null,
  get length() {
    return storage.size;
  },
};
globalThis.window = {
  innerWidth: 1024,
  location: { hash: "#home", pathname: "/", search: "" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};
// A width stored by an earlier release: a page load ignores it and removes it (GitHub #33).
// What the explorer keeps is in storage before the modules load too: none of it may open anything.
storage.set("atlas.shell.sidebar-width", "600");
storage.set("atlas.explorer.layout.v1", JSON.stringify("list"));
storage.set(
  "atlas.explorer.panels.v1",
  JSON.stringify({ detailWidth: 400, detailHidden: true }),
);

const ui = (
  await runnerImport(`${root}/scripts/tests/helpers/sidebar-sash-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

test("the width is held between 240 px and half the window, at least 360 px (GitHub #33)", () => {
  assert.equal(ui.SIDEBAR_MIN_WIDTH, 240);
  assert.equal(ui.SIDEBAR_DEFAULT_WIDTH, 280);
  assert.equal(ui.SIDEBAR_KEY_STEP, 16);
  assert.equal(ui.sidebarMaxWidth(1874), 937);
  assert.equal(ui.sidebarMaxWidth(1440), 720);
  assert.equal(ui.sidebarMaxWidth(1024), 512);
  // A narrow window still allows the library's 360 px.
  assert.equal(ui.sidebarMaxWidth(600), 360);
  assert.equal(ui.sidebarMaxWidth(Number.NaN), 360);
  assert.equal(ui.clampSidebarWidth(100, 720), 240);
  assert.equal(ui.clampSidebarWidth(300, 720), 300);
  assert.equal(ui.clampSidebarWidth(700, 720), 700);
  assert.equal(ui.clampSidebarWidth(900, 720), 720);
  assert.equal("EXPLORER_THRESHOLD" in ui, false);
});

const MAX = 720;
const FROM_WORKSPACE = { width: 300, max: MAX };
const view = (open, width) => ({ open, width });

test("below the least the rail shows, else the width up to half the window; never the explorer (GitHub #33)", () => {
  assert.deepEqual(ui.sashView(150, FROM_WORKSPACE), view(false, 300));
  assert.deepEqual(ui.sashView(239, FROM_WORKSPACE), view(false, 300));
  assert.deepEqual(ui.sashView(240, FROM_WORKSPACE), view(true, 240));
  assert.deepEqual(ui.sashView(359, FROM_WORKSPACE), view(true, 359));
  // Where 392 px used to open the explorer, the sidebar just widens.
  assert.deepEqual(ui.sashView(392, FROM_WORKSPACE), view(true, 392));
  assert.deepEqual(ui.sashView(700, FROM_WORKSPACE), view(true, 700));
  // Past half the window the edge stays at half the window.
  assert.deepEqual(ui.sashView(900, FROM_WORKSPACE), view(true, 720));
  for (const px of [392, 500, 720, 2000])
    assert.equal("explorer" in ui.sashView(px, FROM_WORKSPACE), false);
});

test("the sash keys: arrows step 16 px inside the bounds, Home collapses, End makes it its widest", () => {
  const at = (width, max = MAX) => ({ width, max });
  assert.deepEqual(ui.sashKey("ArrowRight", at(280)), view(true, 296));
  assert.deepEqual(ui.sashKey("ArrowLeft", at(280)), view(true, 264));
  // Arrows stop at the bounds: they never collapse.
  assert.equal(ui.sashKey("ArrowLeft", at(240)), null);
  assert.equal(ui.sashKey("ArrowLeft", at(250))?.width, 240);
  assert.equal(ui.sashKey("ArrowRight", at(720)), null);
  assert.equal(ui.sashKey("ArrowRight", at(710))?.width, 720);
  // Past the old 360 px widest the arrows keep going.
  assert.equal(ui.sashKey("ArrowRight", at(360))?.width, 376);
  assert.deepEqual(ui.sashKey("Home", at(300)), view(false, 300));
  assert.deepEqual(ui.sashKey("End", at(300)), view(true, 720));
  assert.equal(ui.sashKey("End", at(720)), null);
  assert.equal(ui.sashKey("Enter", at(300)), null);
});

test("a page load starts at 280 px and removes a width stored by an earlier release (GitHub #33)", () => {
  // The mode store, loaded above with 600 stored.
  assert.equal(ui.modeStore.get().sidebarWidth, 280);
  assert.equal(storage.has("atlas.shell.sidebar-width"), false);
  assert.equal(ui.explorerStore.get().open, false);
  assert.equal(ui.restoreSidebarWidth(600, 720), 600);
  assert.equal(ui.restoreSidebarWidth(900, 720), 720);
  assert.equal(ui.restoreSidebarWidth(100, 720), 240);
  assert.equal(ui.restoreSidebarWidth(300.4, 720), 300);
  assert.equal(ui.restoreSidebarWidth("wide", 720), 280);
  assert.equal(ui.restoreSidebarWidth(Number.NaN, 720), 280);
});

test("a committed width is held to half the window and kept for the page load only", () => {
  // The window here is 1024 wide: half of it is 512.
  ui.modeActions.setSidebarWidth(300);
  assert.equal(ui.modeStore.get().sidebarWidth, 300);
  ui.modeActions.setSidebarWidth(500);
  assert.equal(ui.modeStore.get().sidebarWidth, 500);
  ui.modeActions.setSidebarWidth(900);
  assert.equal(ui.modeStore.get().sidebarWidth, 512);
  ui.modeActions.setSidebarWidth(10);
  assert.equal(ui.modeStore.get().sidebarWidth, 240);
  ui.modeActions.setSidebarWidth(256);
  assert.equal(ui.modeStore.get().sidebarWidth, 256);
  // Nothing is written for a reload to find.
  assert.equal(storage.has("atlas.shell.sidebar-width"), false);
});

test("the sash is a labelled, focusable vertical separator with its bounds", () => {
  const markup = renderToStaticMarkup(
    h(ui.SidebarSash, {
      width: 256,
      max: 512,
      onFrame() {},
      onRelease() {},
      onCancel() {},
    }),
  );
  assert.match(markup, /role="separator"/);
  assert.match(markup, /aria-orientation="vertical"/);
  assert.match(markup, /aria-label="Resize sidebar"/);
  assert.match(markup, /aria-valuenow="256"/);
  assert.match(markup, /aria-valuemin="240"/);
  // Half the window (it is 1024 wide here).
  assert.match(markup, /aria-valuemax="512"/);
  assert.match(markup, /tabindex="0"/);
  // What a drag does shows itself: the sash carries no "Release to" hint.
  assert.doesNotMatch(markup, /Release to/);
});

test("the sash says its width in pixels and what its keys do (M4)", () => {
  const markup = renderToStaticMarkup(
    h(ui.SidebarSash, {
      width: 256,
      max: 512,
      onFrame() {},
      onRelease() {},
      onCancel() {},
    }),
  );
  assert.match(markup, /aria-valuetext="256 pixels"/);
  const described = markup.match(/aria-describedby="([^"]+)"/);
  assert.ok(described, "the sash has a description");
  const id = described[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  assert.match(
    markup,
    new RegExp(
      `<span id="${id}" class="sr-only">Left and Right arrows resize\\. Home collapses the sidebar\\. End makes it its widest\\.</span>`,
    ),
  );
});

test("the shell mounts the sash on an expanded sidebar and not on the icon rail", () => {
  const edge = (open) =>
    renderToStaticMarkup(h(ui.SidebarProvider, { open }, h(ui.SidebarEdge)));
  assert.match(edge(true), /role="separator"/);
  assert.doesNotMatch(edge(false), /role="separator"/);
  // Mounted by the shell, its widest is half the window (1024 here).
  assert.match(edge(true), /aria-valuemax="512"/);
});

test("a fractional width is decided on the whole pixel it is stored at", () => {
  assert.deepEqual(ui.sashView(391.6, FROM_WORKSPACE), view(true, 392));
  assert.deepEqual(ui.sashView(391.4, FROM_WORKSPACE), view(true, 391));
  assert.deepEqual(ui.sashView(239.6, FROM_WORKSPACE), view(true, 240));
  assert.deepEqual(ui.sashView(239.4, FROM_WORKSPACE), view(false, 300));
});

/** A drag with a hand-run frame loop and a record of what it told the shell. */
function scriptedDrag() {
  const calls = [];
  let pending = null;
  const drag = ui.createSashDrag({
    onFrame: (shown) => calls.push(["frame", shown]),
    onRelease: (shown) => calls.push(["release", shown]),
    onCancel: (start) => calls.push(["cancel", start.width]),
    raf: (callback) => {
      pending = callback;
      return 1;
    },
    caf: () => {
      pending = null;
    },
  });
  return {
    drag,
    calls,
    frame() {
      const callback = pending;
      pending = null;
      callback?.();
    },
    hasFrame: () => pending !== null,
  };
}

test("a drag shows one frame per animation frame, and only when the view changes", () => {
  const { drag, calls, frame, hasFrame } = scriptedDrag();
  drag.begin(100, FROM_WORKSPACE);
  drag.move(150);
  drag.move(160);
  assert.equal(hasFrame(), true);
  frame();
  // Both moves batched into one frame at the latest position.
  assert.deepEqual(calls, [["frame", view(true, 360)]]);
  drag.move(160);
  frame();
  assert.equal(calls.length, 1);
});

test("the rail shows while the pointer is there and goes when it leaves; far right only widens (GitHub #33)", () => {
  const { drag, calls, frame } = scriptedDrag();
  drag.begin(100, FROM_WORKSPACE);
  const at = (x) => {
    drag.move(x);
    frame();
    return calls.at(-1)[1];
  };
  // Under 240 px: the rail, now; back out: the sidebar again, at the pointer.
  assert.deepEqual(at(-50), view(false, 300));
  assert.deepEqual(at(50), view(true, 250));
  // Past where the explorer used to open: the sidebar follows the pointer to half the window.
  assert.deepEqual(at(290), view(true, 490));
  assert.deepEqual(at(600), view(true, 720));
  assert.deepEqual(at(150), view(true, 350));
  drag.finish(600);
  assert.deepEqual(calls.at(-1), ["release", view(true, 720)]);
});

test("letting go keeps exactly what the last frame showed: no size change on release", () => {
  for (const x of [-50, 50, 250, 290, 600]) {
    const { drag, calls, frame } = scriptedDrag();
    drag.begin(100, FROM_WORKSPACE);
    drag.move(x);
    frame();
    const shown = calls.at(-1)[1];
    drag.finish(x);
    assert.deepEqual(calls.at(-1), ["release", shown], `released at ${x}`);
    assert.equal(drag.active(), false);
    // Nothing more happens after the release (a lost capture is not a second ending).
    const count = calls.length;
    drag.cancel();
    drag.finish(x);
    assert.equal(calls.length, count);
  }
});

test("a drag with no move, a lost pointer, or a removed sash goes back to where it began", () => {
  // 360 is the widest library; a click on the edge there must not cover the workspace.
  let run = scriptedDrag();
  run.drag.begin(100, { width: 720, max: MAX });
  run.drag.finish(102);
  assert.deepEqual(run.calls, [["cancel", 720]]);

  run = scriptedDrag();
  run.drag.begin(100, FROM_WORKSPACE);
  run.drag.move(260);
  run.drag.cancel(); // pointercancel or a lost capture
  assert.deepEqual(run.calls, [["cancel", 300]]);
  // The frame that was waiting does not draw after the drag is over.
  assert.equal(run.hasFrame(), false);

  run = scriptedDrag();
  run.drag.begin(100, FROM_WORKSPACE);
  run.drag.move(50);
  run.frame();
  run.drag.cancel(); // the sash unmounts mid-drag
  assert.deepEqual(run.calls.at(-1), ["cancel", 300]);
  assert.equal(run.drag.active(), false);
});

test("a kept view changes the shell: the width is kept, the rail follows it, the explorer never opens", () => {
  const opened = [];
  const shell = { setOpen: (open) => opened.push(open), open: true };
  ui.modeActions.setSidebarWidth(256);
  ui.explorerActions.close();

  ui.keepSashView(view(true, 300), shell);
  assert.equal(ui.modeStore.get().sidebarWidth, 300);
  assert.equal(ui.explorerStore.get().open, false);
  assert.deepEqual(opened, []);

  // The widest: the sidebar is wide and the explorer stays shut.
  ui.keepSashView(view(true, 512), shell);
  assert.equal(ui.modeStore.get().sidebarWidth, 512);
  assert.equal(ui.explorerStore.get().open, false);
  assert.deepEqual(opened, []);

  // The rail: the sidebar closes, keeps its width, and opens nothing.
  ui.keepSashView(view(false, 300), shell);
  assert.deepEqual(opened, [false]);
  assert.equal(ui.modeStore.get().sidebarWidth, 300);
  assert.equal(ui.explorerStore.get().open, false);
  assert.equal(storage.has("atlas.shell.sidebar-width"), false);

  // A drag back out of the rail opens the sidebar again.
  ui.showSashView(view(true, 300), { ...shell, open: false });
  assert.deepEqual(opened, [false, true]);
  // Showing a view leaves an explorer the person opened as it is.
  ui.explorerActions.open();
  ui.showSashView(view(true, 300), shell);
  assert.equal(ui.explorerStore.get().open, true);
  ui.explorerActions.close();
  ui.modeActions.setSidebarWidth(256);
});

test("the explorer starts closed even when its layout and panels are stored", () => {
  const state = ui.explorerStore.get();
  assert.equal(state.open, false);
  assert.equal(state.layout, "list");
  assert.equal(state.detailWidth, 400);
  assert.equal(state.detailHidden, true);
  assert.equal(state.selection, null);
});

test("opening and closing the explorer is never stored; layout and panels are", () => {
  ui.explorerActions.open();
  assert.equal(ui.explorerStore.get().open, true);
  ui.explorerActions.toggle();
  assert.equal(ui.explorerStore.get().open, false);
  ui.explorerActions.toggle();
  assert.equal(ui.explorerStore.get().open, true);
  ui.explorerActions.close();
  assert.equal(ui.explorerStore.get().open, false);
  assert.equal(
    [...storage.keys()].some((key) => key.includes("open")),
    false,
  );
  ui.explorerActions.setLayout("grid");
  assert.equal(storage.get("atlas.explorer.layout.v1"), '"grid"');
  ui.explorerActions.setDetailWidth(100);
  // Below the detail panel's least width (16rem) it is held at it.
  assert.equal(ui.explorerStore.get().detailWidth, 256);
  ui.explorerActions.setDetailWidth(280);
  assert.equal(ui.explorerStore.get().detailWidth, 280);
  ui.explorerActions.setDetailHidden(false);
  assert.deepEqual(JSON.parse(storage.get("atlas.explorer.panels.v1")), {
    detailWidth: 280,
    detailHidden: false,
  });
});

test("the folder is kept for the signed-in account only", () => {
  ui.explorerActions.setFolder("folder-before-sign-in");
  assert.equal(
    [...storage.keys()].some((key) => key.includes("explorer.folder")),
    false,
  );
  ui.setStorageAccount({ tenantId: "t1", id: "u1" });
  assert.equal(ui.explorerStore.get().folderId, null);
  ui.explorerActions.open("folder-a");
  assert.equal(ui.explorerStore.get().folderId, "folder-a");
  assert.equal(ui.explorerStore.get().open, true);
  assert.equal(
    storage.get("atlas.managed.explorer.folder.v1:t1:u1"),
    '"folder-a"',
  );
  // Another account on this browser starts with its own folder, and coming back finds ours.
  ui.setStorageAccount({ tenantId: "t1", id: "u2" });
  assert.equal(ui.explorerStore.get().folderId, null);
  ui.setStorageAccount({ tenantId: "t1", id: "u1" });
  assert.equal(ui.explorerStore.get().folderId, "folder-a");
  // Garbage in storage is no folder.
  storage.set("atlas.managed.explorer.folder.v1:t1:u2", "{not json");
  ui.setStorageAccount({ tenantId: "t1", id: "u2" });
  assert.equal(ui.explorerStore.get().folderId, null);
  ui.setStorageAccount(null);
});
