// DG-186: one overlay layer stack. Escape closes the topmost layer only, and leaving edit mode
// with unsaved changes asks first ("Keep editing / Leave"); Leave keeps the draft.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
globalThis.localStorage = {
  getItem: () => null,
  setItem() {},
  removeItem() {},
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({ matches: false }),
};
const { module: api } = await runnerImport(
  `${root}/scripts/tests/helpers/layer-stack-entry.ts`,
  { root, configFile: false, logLevel: "error" },
);
const dom = new JSDOM("<!doctype html><body></body>");
globalThis.Element = dom.window.Element;
globalThis.Node = dom.window.Node;
globalThis.HTMLElement = dom.window.HTMLElement;
globalThis.document = dom.window.document;
const body = dom.window.document.body;

function overlay(html) {
  body.innerHTML = html;
  return () => (body.innerHTML = "");
}
function escape(target = body) {
  const event = {
    key: "Escape",
    target,
    defaultPrevented: false,
    stopped: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    stopPropagation() {
      this.stopped = true;
    },
  };
  return event;
}

test("open dialogs, menus, lists and popover content count as overlays; closed ones do not", () => {
  for (const html of [
    '<div role="dialog" data-state="open"></div>',
    '<div role="alertdialog" data-state="open"></div>',
    '<div role="menu" data-state="open"></div>',
    '<div role="listbox" data-state="open"></div>',
    '<div data-radix-popper-content-wrapper><div data-slot="popover-content" data-state="open"></div></div>',
  ]) {
    const clear = overlay(html);
    assert.equal(api.overlayOpen(), true, html);
    assert.equal(api.escapeOwnedByOverlay(escape()), true, html);
    clear();
  }
  overlay(
    '<div role="dialog" data-state="closed"></div><div data-radix-popper-content-wrapper><div data-state="closed"></div></div>',
  );
  assert.equal(api.overlayOpen(), false, "closing content is not a layer");
  body.innerHTML = "";
  assert.equal(api.escapeOwnedByOverlay(escape()), false);
});

test("DG-665: a person's card is a layer for the keyboard only while it holds the focus", () => {
  const clear = overlay(
    '<div data-radix-popper-content-wrapper><div role="dialog" data-slot="person-pop" data-mode="card" data-state="open"><button>Reply</button></div></div>',
  );
  assert.equal(api.modalOverlayOpen(), false, "a resting pointer opened it");
  assert.equal(api.escapeOwnedByOverlay(escape()), true, "Escape is its own");
  body.querySelector("button").focus();
  assert.equal(api.modalOverlayOpen(), true, "the keyboard is in it");
  clear();
});

test("registered app layers close top first, one per Escape, and never under an overlay", () => {
  const closed = [];
  const offA = api.registerLayer({ id: "a", close: () => closed.push("a") });
  const offB = api.registerLayer({ id: "b", close: () => closed.push("b") });
  const clear = overlay('<div role="menu" data-state="open"></div>');
  assert.equal(api.popTopLayer(escape()), false, "the menu owns this Escape");
  clear();
  const first = escape();
  assert.equal(api.popTopLayer(first), true);
  assert.deepEqual(closed, ["b"]);
  assert.equal(first.defaultPrevented && first.stopped, true);
  offB();
  api.popTopLayer(escape());
  assert.deepEqual(closed, ["b", "a"]);
  offA();
  assert.equal(api.popTopLayer(escape()), false);
});

test("DG-665: a person's name leaves Escape to the app layer beneath it; their card does not", () => {
  const closed = [];
  const off = api.registerLayer({
    id: "details-panel",
    close: () => closed.push("details-panel"),
  });
  const pop = (mode) =>
    `<div data-radix-popper-content-wrapper><div data-slot="person-pop" data-mode="${mode}" data-state="open"></div></div>`;
  for (const [mode, closes] of [
    ["name", true],
    ["card", false],
  ]) {
    const clear = overlay(pop(mode));
    assert.equal(api.popTopLayer(escape()), closes, mode);
    clear();
  }
  assert.deepEqual(closed, ["details-panel"]);
  off();
});

test("the title's trail card leaves Escape to the app layer beneath it; a menu beside it does not", () => {
  const closed = [];
  const off = api.registerLayer({
    id: "details-panel",
    close: () => closed.push("details-panel"),
  });
  const card =
    '<div data-radix-popper-content-wrapper><div data-slot="breadcrumb-trail-card" data-state="open"></div></div>';
  // Radix closes the card on the key and marks it used; by the time the shell sees the same
  // Escape the card may still show or already be closing.
  for (const html of [card, card.replace('"open"', '"closed"')]) {
    const clear = overlay(html);
    const used = escape();
    api.passEscapeThrough(used);
    used.preventDefault();
    assert.equal(api.popTopLayer(used), true, html);
    clear();
  }
  // The shell's keymap is where the key arrives (the hosted walk's History panel).
  let clear = overlay(card);
  const shell = escape(body);
  api.passEscapeThrough(shell);
  shell.preventDefault();
  api.onShellKeyDown(shell);
  clear();
  assert.deepEqual(closed, ["details-panel", "details-panel", "details-panel"]);
  // A key some other handler used is still used.
  const other = escape();
  other.preventDefault();
  assert.equal(api.popTopLayer(other), false, "a used key stays used");
  clear = overlay(`<div role="menu" data-state="open"></div>${card}`);
  assert.equal(api.popTopLayer(escape()), false, "the menu owns this Escape");
  assert.equal(closed.length, 3);
  clear();
  off();
});

test("an Escape pressed while a chosen menu still fades out closes the app layer it opened", () => {
  const closed = [];
  const off = api.registerLayer({
    id: "details-panel",
    close: () => closed.push("details-panel"),
  });
  const page = new JSDOM("<!doctype html><body></body>").window;
  const untrack = api.trackOverlayInput(page);
  // Radix's dismissable layer: it hears Escape on the document, capture phase, and marks it
  // used, also while its menu fades out after an item was picked.
  page.document.addEventListener(
    "keydown",
    (event) => event.key === "Escape" && event.preventDefault(),
    true,
  );
  let shell = null;
  page.document.body.addEventListener("keydown", (event) => {
    shell = event;
    api.popTopLayer(event, page.document);
  });
  const press = () =>
    page.document.body.dispatchEvent(
      new page.KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    );
  page.document.body.innerHTML = '<div role="menu" data-state="closed"></div>';
  press();
  assert.equal(shell.defaultPrevented, true, "the fading menu marked the key");
  assert.deepEqual(closed, ["details-panel"], "one Escape closes the panel");
  // An open menu still owns its Escape, and a key used with nothing fading stays used.
  page.document.body.innerHTML = '<div role="menu" data-state="open"></div>';
  press();
  page.document.body.innerHTML = "";
  press();
  assert.deepEqual(closed, ["details-panel"]);
  untrack();
  off();
});

function openManaged(id, text) {
  const path = api.managedPath(id);
  api.setManagedRoutes(true);
  window.location.hash = `#m/doc/${id}`;
  api.diagramActions.load(text, path);
  api.modeStore.set({
    locks: {},
    modes: { [path]: "edit" },
    pendingLeave: null,
    pendingEscape: null,
  });
  api.updateExternalDocument(path, {
    dirty: false,
    failed: false,
    conflict: false,
  });
  return path;
}

test("Escape with a dialog open while focus is outside it keeps edit mode and the inspector", () => {
  const path = openManaged(
    "00000000-0000-4000-8000-0000000000a1",
    'diagram: "1"\nnodes: []\n',
  );
  api.editActions.setInspectorOpen(true);
  const clear = overlay('<div role="dialog" data-state="open"></div>');
  api.onShellKeyDown(escape(body));
  assert.equal(api.diagramStore.get().inspectorOpen, true, "inspector stays");
  api.editActions.setInspectorOpen(false);
  api.onShellKeyDown(escape(body));
  assert.equal(api.modeStore.get().modes[path], "edit", "edit mode stays");
  clear();
  api.setManagedRoutes(false);
  window.location.hash = "#home";
});

test("the drill-down view leaves its Escape to a popover open anywhere", () => {
  const clear = overlay(
    '<div data-radix-popper-content-wrapper><div data-state="open"></div></div><button id="out"></button>',
  );
  const event = escape(body.querySelector("#out"));
  api.onDrillEscape(event);
  assert.equal(event.defaultPrevented || event.stopped, false);
  clear();
});

test("Escape in edit mode with unsaved changes asks; Leave returns to view and keeps the draft", async () => {
  const saved = 'diagram: "1"\nnodes: []\n';
  const path = openManaged("00000000-0000-4000-8000-0000000000a2", saved);
  const draft = `${saved}# draft\n`;
  api.diagramStore.set({ text: draft });
  api.updateExternalDocument(path, { dirty: false, failed: true });
  api.onShellKeyDown(escape(body));
  await Promise.resolve();
  assert.equal(api.modeStore.get().pendingEscape, path, "asks first");
  assert.equal(api.modeStore.get().modes[path], "edit");
  api.modeActions.keepEditing();
  assert.equal(api.modeStore.get().pendingEscape, null);
  assert.equal(api.modeStore.get().modes[path], "edit", "Keep editing stays");
  api.onShellKeyDown(escape(body));
  await Promise.resolve();
  api.modeActions.leaveKeepingDraft();
  assert.equal(api.modeStore.get().modes[path], "view", "Leave leaves");
  assert.equal(api.modeStore.get().pendingLeave, null, "no discard question");
  assert.equal(api.diagramStore.get().text, draft, "the draft is kept");
  api.modeActions.setMode("edit");
  assert.equal(api.modeStore.get().modes[path], "edit");
  assert.equal(api.diagramStore.get().text, draft, "the next Edit shows it");
  api.setManagedRoutes(false);
  window.location.hash = "#home";
});

test("Escape in edit mode without changes leaves directly", async () => {
  const path = openManaged(
    "00000000-0000-4000-8000-0000000000a3",
    'diagram: "1"\nnodes: []\n',
  );
  api.onShellKeyDown(escape(body));
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
  assert.equal(api.modeStore.get().pendingEscape, null);
  assert.equal(api.modeStore.get().modes[path], "view");
  api.setManagedRoutes(false);
  window.location.hash = "#home";
});

test("Escape on a whiteboard's canvas or Outline never ends edit mode; elsewhere on the page it does", async () => {
  const path = openManaged(
    "00000000-0000-4000-8000-0000000000b1",
    'whiteboard: "1"\nobjects: []\n',
  );
  const clear = overlay(
    '<div data-slot="whiteboard-editor-pane"><div data-slot="whiteboard-editor" tabindex="0"></div><aside><button id="entry"></button></aside></div>',
  );
  for (const inside of ['[data-slot="whiteboard-editor"]', "#entry"]) {
    const event = escape(body.querySelector(inside));
    api.onShellKeyDown(event);
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    assert.equal(api.modeStore.get().modes[path], "edit", inside);
    assert.equal(api.modeStore.get().pendingEscape, null, inside);
  }
  api.onShellKeyDown(escape(body));
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
  assert.equal(api.modeStore.get().modes[path], "view", "outside the board");
  clear();
  api.setManagedRoutes(false);
  window.location.hash = "#home";
});

test("a pending save is not unsaved: Escape asks nothing, sends it, and leaves once it is stored", async () => {
  const saved = 'diagram: "1"\nnodes: []\n';
  const path = openManaged("00000000-0000-4000-8000-0000000000a4", saved);
  const calls = [];
  const draft = `${saved}# pending\n`;
  api.registerExternalDocuments({
    saveNow: () => {
      calls.push("saveNow");
      setTimeout(() => api.diagramStore.set({ loadedText: draft }), 150);
    },
    discard: (at) => calls.push(`discard ${at}`),
  });
  // Typed, its autosave not yet acknowledged: a save is pending, nothing has failed.
  api.diagramStore.set({ text: draft });
  api.onShellKeyDown(escape(body));
  await Promise.resolve();
  assert.equal(api.modeStore.get().pendingEscape, null, "no question");
  assert.equal(api.modeStore.get().modes[path], "edit", "waits for the save");
  await new Promise((done) => setTimeout(done, 400));
  assert.deepEqual(calls, ["saveNow"], "the save is sent now, nothing dropped");
  assert.equal(api.modeStore.get().pendingEscape, null, "still no question");
  assert.equal(api.modeStore.get().modes[path], "view", "left once stored");
  assert.equal(api.diagramStore.get().text, draft);
  api.registerExternalDocuments(null);
  api.setManagedRoutes(false);
  window.location.hash = "#home";
});

test("a pending save that then fails asks Keep editing / Leave instead of leaving", async () => {
  const saved = 'diagram: "1"\nnodes: []\n';
  const path = openManaged("00000000-0000-4000-8000-0000000000a6", saved);
  const calls = [];
  api.registerExternalDocuments({
    saveNow: () => {
      calls.push("saveNow");
      setTimeout(() => api.updateExternalDocument(path, { failed: true }), 50);
    },
    discard: (at) => calls.push(`discard ${at}`),
  });
  const draft = `${saved}# fails\n`;
  api.diagramStore.set({ text: draft });
  api.onShellKeyDown(escape(body));
  await new Promise((done) => setTimeout(done, 300));
  assert.equal(api.modeStore.get().pendingEscape, path, "asks once it failed");
  assert.equal(api.modeStore.get().modes[path], "edit");
  assert.equal(api.modeStore.get().pendingLeave, null, "no discard question");
  assert.equal(api.modeActions.leaveKeepingDraft(), true);
  assert.equal(api.modeStore.get().modes[path], "view", "Leave leaves");
  assert.equal(api.diagramStore.get().text, draft, "the draft is kept");
  // The draft is still only in memory: closing the tab asks first.
  api.modeStore.set({ openPaths: [path], pendingClose: null });
  api.modeActions.requestClose(path);
  assert.equal(api.modeStore.get().pendingClose, path, "the close guard asks");
  assert.deepEqual(calls, ["saveNow"], "nothing discarded");
  api.modeStore.set({ pendingClose: null });
  api.registerExternalDocuments(null);
  api.setManagedRoutes(false);
  window.location.hash = "#home";
});

test("Leave, then Edit shows the change made before Leave", async () => {
  const saved = 'diagram: "1"\nnodes: []\n';
  const path = openManaged("00000000-0000-4000-8000-0000000000a5", saved);
  const draft = `${saved}# shown again\n`;
  api.diagramStore.set({ text: draft });
  api.updateExternalDocument(path, { conflict: true });
  api.onShellKeyDown(escape(body));
  await Promise.resolve();
  assert.equal(api.modeStore.get().pendingEscape, path, "a conflict asks");
  api.modeActions.leaveKeepingDraft();
  assert.equal(api.modeStore.get().modes[path], "view");
  api.modeActions.setMode("edit");
  assert.equal(api.modeStore.get().modes[path], "edit");
  assert.equal(api.diagramStore.get().text, draft);
  api.setManagedRoutes(false);
  window.location.hash = "#home";
});

test("Leave that cannot end edit mode closes the question and keeps edit mode", async () => {
  const saved = 'diagram: "1"\nnodes: []\n';
  const path = openManaged("00000000-0000-4000-8000-0000000000a7", saved);
  api.diagramStore.set({ text: `${saved}# held\n` });
  api.updateExternalDocument(path, { failed: true });
  api.onShellKeyDown(escape(body));
  await Promise.resolve();
  assert.equal(api.modeStore.get().pendingEscape, path);
  // Something holds the document in edit mode: setMode("view") returns early.
  api.modeStore.set({ locks: { [path]: { mode: "edit", reason: "test" } } });
  assert.equal(api.modeActions.leaveKeepingDraft(), false, "did not leave");
  assert.equal(api.modeStore.get().pendingEscape, null, "the question closes");
  assert.equal(api.modeStore.get().modes[path], "edit", "edit mode stays");
  api.modeStore.set({ locks: {} });
  api.setManagedRoutes(false);
  window.location.hash = "#home";
});

test("a hosted document's failed save or conflict is unsaved; pending is not; a path without a hosted document never is", () => {
  const managed = api.managedPath("00000000-0000-4000-8000-0000000000a8");
  for (const [external, unsaved] of [
    [{ failed: true, conflict: false }, true],
    [{ failed: false, conflict: true }, true],
    [{ failed: false, conflict: false }, false],
  ])
    assert.equal(
      api.isUnsaved({ path: managed, external }),
      unsaved,
      JSON.stringify(external),
    );
  assert.equal(
    api.isUnsaved({
      path: "examples/a.yaml",
      external: { failed: true, conflict: true },
    }),
    false,
    "DG-113 slice 7: only hosted documents save",
  );
});

test("Escape while pictures are edited ends picture editing only: the inspector and edit mode stay", () => {
  const path = openManaged(
    "00000000-0000-4000-8000-0000000000a9",
    'diagram: "1"\nnodes: []\n',
  );
  api.editActions.setInspectorOpen(true);
  let editing = true;
  const off = api.registerLayer({
    id: "picture-editing",
    close: () => (editing = false),
  });
  const event = escape(body);
  api.onShellKeyDown(event);
  assert.equal(editing, false, "picture editing ends");
  assert.equal(event.defaultPrevented, true, "the key is used up");
  // The picture layer's own window listener then hears a used key and leaves it alone.
  assert.equal(api.designEditKey(event, true), null);
  assert.equal(api.diagramStore.get().inspectorOpen, true, "inspector stays");
  assert.equal(api.modeStore.get().modes[path], "edit", "edit mode stays");
  off();
  api.editActions.setInspectorOpen(false);
  api.setManagedRoutes(false);
  window.location.hash = "#home";
});

test("picture-editing keys: none while an overlay is open or the key was used", () => {
  const key = (k, over = {}) => ({
    key: k,
    shiftKey: false,
    defaultPrevented: false,
    target: body,
    ...over,
  });
  assert.deepEqual(api.designEditKey(key("Escape"), false), { kind: "end" });
  assert.deepEqual(api.designEditKey(key("Delete"), true), { kind: "remove" });
  assert.deepEqual(api.designEditKey(key("Backspace"), true), {
    kind: "remove",
  });
  assert.deepEqual(api.designEditKey(key("ArrowLeft"), true), {
    kind: "nudge",
    dx: -0.01,
    dy: 0,
  });
  assert.equal(api.designEditKey(key("Delete"), false), null, "no selection");
  for (const html of [
    '<div role="dialog" data-state="open"></div>',
    '<div role="menu" data-state="open"></div>',
    '<div data-radix-popper-content-wrapper><div data-state="open"></div></div>',
  ]) {
    const clear = overlay(html);
    for (const k of ["Escape", "Delete", "Backspace", "ArrowUp"])
      assert.equal(api.designEditKey(key(k), true), null, `${k} under ${html}`);
    clear();
  }
  for (const k of ["Escape", "Delete", "ArrowDown"])
    assert.equal(
      api.designEditKey(key(k, { defaultPrevented: true }), true),
      null,
      `${k} already used`,
    );
});

test("tab cycling waits while a dialog is open, not while the explorer is", () => {
  const cycleTab = api.modeActions.cycleTab;
  const cycled = [];
  api.modeActions.cycleTab = (by) => cycled.push(by);
  const press = () => ({
    ...escape(body),
    key: "}",
    code: "BracketRight",
    shiftKey: true,
    altKey: true,
    metaKey: false,
    ctrlKey: false,
    isComposing: false,
    repeat: false,
  });
  try {
    let clear = overlay(
      '<div role="alertdialog" data-state="open" data-slot="confirm-dialog"></div>',
    );
    api.onShellKeyDown(press());
    assert.deepEqual(cycled, [], "the question stays with its document");
    clear();
    clear = overlay(
      '<div role="dialog" data-state="open" data-slot="explorer"></div>',
    );
    api.onShellKeyDown(press());
    assert.deepEqual(cycled, [1], "the explorer lets tabs cycle as before");
    clear();
  } finally {
    api.modeActions.cycleTab = cycleTab;
  }
});

test("Leave's focus lands after the closing dialog has gone, not before", async () => {
  body.innerHTML =
    '<div data-slot="confirm-dialog" role="alertdialog"><button id="in">x</button></div><div id="ws" tabindex="-1"></div>';
  const ws = body.querySelector("#ws");
  api.focusAfterClose('[data-slot="confirm-dialog"]', () => ws);
  await new Promise((done) => setTimeout(done, 80));
  assert.notEqual(document.activeElement, ws, "not while the dialog fades");
  body.querySelector('[data-slot="confirm-dialog"]').remove();
  await new Promise((done) => setTimeout(done, 80));
  assert.equal(document.activeElement, ws, "then on the workspace");
  body.innerHTML = "";
});

test("a playing story leaves Escape and its arrows to an open popover or list", () => {
  const step = { id: "s1" };
  api.storyStore.set({
    story: { explicit: true, steps: [step, { id: "s2" }], issues: [] },
    index: 0,
  });
  for (const html of [
    // A Radix popover's content is a dialog.
    '<div data-radix-popper-content-wrapper><div role="dialog" data-state="open"></div></div><button id="out"></button>',
    '<div role="listbox" data-state="open"></div><button id="out"></button>',
  ]) {
    const clear = overlay(html);
    for (const key of ["Escape", "ArrowRight"]) {
      const event = { ...escape(body.querySelector("#out")), key };
      assert.equal(api.handleStoryKey(event), false, `${key} under ${html}`);
      assert.equal(event.defaultPrevented, false);
      assert.equal(
        api.storyStore.get().index,
        0,
        "the story stays on its step",
      );
    }
    clear();
  }
  api.storyStore.set({ index: null });
});

test("a node's details card under the pointer leaves the story's keys working; a menu does not", () => {
  api.storyStore.set({
    story: { explicit: true, steps: [{ id: "s1" }, { id: "s2" }], issues: [] },
    index: 0,
    playing: false,
  });
  let clear = overlay(
    '<div data-radix-popper-content-wrapper><div role="dialog" data-slot="details-card" data-state="open"></div></div><button id="out"></button>',
  );
  const next = { ...escape(body.querySelector("#out")), key: "ArrowRight" };
  assert.equal(api.handleStoryKey(next), true, "the arrow steps on");
  assert.equal(api.storyStore.get().index, 1);
  clear();
  clear = overlay(
    '<div role="menu" data-state="open"></div><button id="out"></button>',
  );
  const blocked = { ...escape(body.querySelector("#out")), key: "ArrowLeft" };
  assert.equal(api.handleStoryKey(blocked), false, "the menu keeps the key");
  assert.equal(api.storyStore.get().index, 1, "the story stays on its step");
  clear();
  api.storyStore.set({ index: null });
});
