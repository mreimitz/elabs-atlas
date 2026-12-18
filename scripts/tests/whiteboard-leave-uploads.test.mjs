/**
 * DG-536: leaving a whiteboard while an image is on its way never loses it silently. The hosted
 * page's body (`ManagedWhiteboard`) in the shell's own edit mode, the browser's one editing session
 * and a stand-in server; each upload waits in `uploads` until the test answers it.
 *
 * - Done (and Escape) wait for an image being sent and for the save of it, then leave.
 * - One that fails meanwhile keeps the person in the editor, without a question.
 * - Pressed again, or with nothing heard of the image for 15 s, they ask instead of waiting on. An
 *   image added meanwhile is waited for too.
 * - One that waits for a connection asks: "Leave" goes without it and keeps the text.
 * - One that had already failed holds nothing up.
 * - Edit access that goes meanwhile stops them, and the read-only board says so.
 * - Another page, the tab's × and the browser's own close ask first.
 * - The page's dialog and the tab's say what the answer drops: images, unsaved text, or both.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import {
  CSRF,
  documentBody,
  errorBody,
  respond,
  revision,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const NOTE = `title: Note
whiteboard: 1
objects:
  - id: n1
    type: sticky
    box: { x: 0, y: 0, w: 160, h: 160 }
    text: One
`;

const window = installEditorDom({ url: "http://localhost/" });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.matchMedia ??= () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
let online = true;
Object.defineProperty(window.navigator, "onLine", {
  configurable: true,
  get: () => online,
});
// jsdom loads no picture: every file measures 200 by 100, once `measured` lets it.
let measured = Promise.resolve();
// The tab's preview card, which opens when the tab takes the focus, needs both.
globalThis.NodeFilter = window.NodeFilter;
globalThis.IntersectionObserver = class {
  observe() {}
  disconnect() {}
};
globalThis.Image = class {
  naturalWidth = 200;
  naturalHeight = 100;
  set src(_url) {
    void measured.then(() => this.onload());
  }
};
URL.createObjectURL = () => "blob:test";
URL.revokeObjectURL = () => {};

const { runnerImport } = await import("vite");
// The board's tiles import their stylesheet (src/whiteboard/tiles/tiles.css); since DG-542 the
// board's clip code reaches it, and Vite's module runner cannot load CSS without a config.
const noCss = {
  name: "no-css",
  enforce: "pre",
  resolveId: (id) => (id.endsWith(".css") ? "\0no-css" : null),
  load: (id) => (id === "\0no-css" ? "export default {}" : null),
};
const ui = (
  await runnerImport(`${root}scripts/tests/helpers/whiteboard-save-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
    plugins: [noCss],
  })
).module;
const { createElement: h, act, useSyncExternalStore } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const Shell = ({ children }) =>
  h(
    ThemeProvider,
    { themes: ui.appThemes, defaultTheme: ui.LIGHT_THEME },
    h(ui.SidebarProvider, null, children),
  );
ui.setManagedRoutes(true);

const wait = (ms = 10) =>
  act(() => new Promise((resolve) => setTimeout(resolve, ms)));
/** Until `done()`, for what takes the Done loop's 100 ms steps. */
async function until(done, what) {
  for (let i = 0; i < 100; i += 1) {
    if (done()) return;
    await wait(20);
  }
  assert.fail(`never: ${what}`);
}
const $ = (slot) => document.querySelector(`[data-slot="${slot}"]`);
const tiles = () => [
  ...document.querySelectorAll('[data-slot="whiteboard-upload"]'),
];
const states = () => tiles().map((tile) => tile.dataset.state);
const editing = () => $("whiteboard-editor") !== null;
const images = (yaml) =>
  parse(yaml).objects.filter(({ type }) => type === "image");

/** The question on screen: its title, its text and its buttons, or null. */
function question() {
  const all = [...document.querySelectorAll('[role="alertdialog"]')];
  assert.ok(all.length < 2, "one question at a time");
  const [dialog] = all;
  if (!dialog) return null;
  const words = (attribute) =>
    document.getElementById(dialog.getAttribute(attribute))?.textContent;
  return {
    title: words("aria-labelledby"),
    text: words("aria-describedby"),
    buttons: [...dialog.querySelectorAll("button")]
      .map((button) => button.textContent)
      .sort(),
  };
}
async function answer(name) {
  const button = [
    ...document.querySelectorAll('[role="alertdialog"] button'),
  ].find(({ textContent }) => textContent === name);
  assert.ok(button, `the button ${name}`);
  await act(async () => button.click());
  await wait();
}
const LEAVE_ONE = {
  title: "Leave without the image?",
  text: "1 image is still being added to this whiteboard. If you leave now, it will not be added. Nothing else is dropped.",
  buttons: ["Keep editing", "Leave"],
};
const LEAVE_THREE = {
  title: "Leave without the images?",
  text: "3 images are still being added to this whiteboard. If you leave now, they will not be added. Nothing else is dropped.",
  buttons: ["Keep editing", "Leave"],
};
const CLOSE_ONE = {
  title: "Close without the image?",
  text: "1 image is still being added to this whiteboard. If you close now, it will not be added. Nothing else is dropped.",
  buttons: ["Close", "Keep it open"],
};

let shown = null;
afterEach(async () => {
  online = true;
  measured = Promise.resolve();
  // One failed test leaves no question and no waiting Done to the next.
  await act(async () =>
    ui.modeStore.set({
      pendingLeave: null,
      pendingLeaveTo: null,
      pendingClose: null,
      pendingEscape: null,
      finishing: null,
      modes: {},
    }),
  );
  await shown?.close();
  shown = null;
});
after(() => window.close());

/** An author's board, open in edit mode at its own address. */
async function open() {
  const head = revision({ yaml: NOTE });
  const board = documentBody({
    kind: "whiteboard",
    title: "Board",
    headRevisionId: head.id,
  });
  head.documentId = board.id;
  const page = { stored: [], uploads: [], refuseSaves: false, saves: 201 };
  let tag = 1;
  const client = ui.createManagedClient(async (input, init = {}) => {
    const method = init.method ?? "GET";
    const url = String(input);
    if (url === "/api/auth/csrf") return respond(200, { token: CSRF });
    if (method === "GET" && url === `/api/v1/documents/${board.id}`)
      return respond(200, board, { ETag: `"wb-${tag}"` });
    if (
      method === "POST" &&
      url === `/api/v1/documents/${board.id}/revisions`
    ) {
      await page.held;
      if (page.refuseSaves) return respond(403, errorBody("forbidden"));
      if (page.saves !== 201) return respond(page.saves, errorBody("internal"));
      const saved = revision({
        documentId: board.id,
        parentRevisionId: board.headRevisionId,
        yaml: JSON.parse(init.body).yaml,
      });
      board.headRevisionId = saved.id;
      page.stored.push(saved.yaml);
      return respond(201, saved, { ETag: `"wb-${++tag}"` });
    }
    throw new Error(`unexpected request ${method} ${url}`);
  });
  const items = [];
  ui.configureManaged({
    client: {
      ...client,
      listDocumentMedia: async () => ({
        documentId: board.id,
        revisionId: board.headRevisionId,
        canWrite: true,
        folders: [],
        items,
      }),
      uploadMediaPicture: (_id, { file }, { signal, onProgress }) =>
        new Promise((resolve, reject) => {
          signal.addEventListener("abort", () =>
            reject(new DOMException("stopped", "AbortError")),
          );
          page.uploads.push({
            signal,
            progress: (part) => act(async () => onProgress(part * 10, 10)),
            answer: () =>
              act(async () => {
                const assetId = uuid(700 + items.length);
                items.push({ assetId, byteLength: file.size });
                resolve({ value: { assetId }, etag: '"m-1"' });
              }),
            fail: () => act(async () => reject(new Error("Not stored"))),
          });
        }),
    },
  });
  const path = ui.managedPath(board.id);
  page.path = path;
  page.here = `#m/doc/${board.id}`;
  window.location.hash = page.here;
  const session = ui.managedEditing();
  session.open({ document: board, etag: '"wb-1"', head });
  ui.modeStore.set({
    openPaths: [path],
    modes: { [path]: "edit" },
    locks: {},
    finishing: null,
    pendingLeave: null,
    pendingClose: null,
    pendingEscape: null,
  });
  function Page() {
    const { modes } = useSyncExternalStore(
      ui.modeStore.subscribe,
      ui.modeStore.get,
    );
    return h(
      Shell,
      null,
      h(ui.DocTabs),
      h(
        "main",
        { id: "diagram-workspace", tabIndex: -1 },
        h(ui.ManagedWhiteboard, {
          path,
          savedText: NOTE,
          editing: modes[path] === "edit",
          title: "Board",
        }),
      ),
      h(ui.LeaveDialog, {
        path,
        labels: ui.documentLabels("whiteboard"),
        onDiscarded: () => {
          page.discarded = true;
        },
      }),
    );
  }
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  await act(async () => view.render(h(Page)));
  assert.ok(editing(), "the board is open for editing");
  page.done = () => {
    let finished = false;
    void ui.modeActions.finishEditing().then(() => {
      finished = true;
    });
    return () => finished;
  };
  page.type = (word) =>
    act(async () =>
      ui.markdownTextStore.set({ text: NOTE.replace("One", word) }),
    );
  page.drop = async (count = 1) => {
    await page.send(count);
    await wait();
  };
  page.send = async (count, { tile = true } = {}) => {
    const before = tiles().length;
    const event = new window.MouseEvent("drop", {
      bubbles: true,
      cancelable: true,
      clientX: 500,
      clientY: 300,
    });
    Object.defineProperty(event, "dataTransfer", {
      value: {
        dropEffect: "none",
        types: ["Files"],
        getData: () => "",
        files: Array.from(
          { length: count },
          (_, i) =>
            new File([`picture ${before + i}`], "a.png", { type: "image/png" }),
        ),
      },
    });
    await act(async () => $("whiteboard-editor").dispatchEvent(event));
    if (tile) await until(() => tiles().length === before + count, "the tiles");
  };
  page.close = async () => {
    await act(async () => view.unmount());
    host.remove();
    session.discard();
  };
  shown = page;
  return page;
}

const mode = (page) => ui.modeStore.get().modes[page.path] ?? "view";
const asked = () => ui.modeStore.get().pendingLeave;

const WAYS = [
  ["Done", (page) => page.done()],
  [
    "Escape",
    () => {
      let finished = false;
      void ui.modeActions.escapeEditing().then(() => {
        finished = true;
      });
      return () => finished;
    },
  ],
];
for (const [name, leave] of WAYS)
  test(`${name} while an image is sent waits for it, saves it once and leaves`, async () => {
    const page = await open();
    await page.drop();
    assert.deepEqual(states(), ["uploading"]);
    const finished = leave(page);
    await wait(350);
    assert.equal(finished(), false, "still waiting");
    assert.ok(editing(), "the editor stays meanwhile");
    assert.equal(page.uploads[0].signal.aborted, false);

    await page.uploads[0].answer();
    await until(() => finished(), "the end");
    assert.equal(mode(page), "view");
    assert.equal(editing(), false);
    assert.equal(asked(), null, "nothing to ask");
    assert.equal(page.stored.length, 1, "one save");
    assert.equal(images(page.stored[0]).length, 1, "with the one image");
    assert.equal(page.uploads.length, 1);
  });

test("Done waits for every image being sent", async () => {
  const page = await open();
  await page.drop();
  await page.drop();
  const finished = page.done();
  await page.uploads[0].answer();
  await wait(350);
  assert.ok(editing() && !finished());
  await page.uploads[1].answer();
  await until(() => finished(), "the end");
  assert.equal(editing(), false);
  assert.equal(images(page.stored.at(-1)).length, 2);
});

for (const [name, leave] of WAYS)
  test(`${name} pressed again while an image is sent asks at once, and Keep editing stays`, async () => {
    const page = await open();
    await page.drop();
    const first = leave(page);
    await wait(150);
    assert.equal(question(), null);
    const second = leave(page);
    await until(() => second(), "the second end");
    assert.deepEqual(question(), LEAVE_ONE);
    await answer("Keep editing");
    await until(() => first(), "the first wait has ended too");
    assert.equal(ui.modeStore.get().finishing, null);
    assert.equal(page.uploads[0].signal.aborted, false, "it is still sent");
    await page.uploads[0].answer();
    await wait(350);
    assert.ok(editing(), "nothing leaves later by itself");
    assert.equal(tiles().length, 0);

    await page.drop();
    leave(page);
    await wait(150);
    leave(page);
    await until(() => question() !== null, "the question");
    await answer("Leave");
    assert.equal(mode(page), "view");
    assert.equal(page.uploads[1].signal.aborted, true);
  });

test("Done waits while an image moves, and asks when nothing is heard of it for 15 s", async () => {
  const page = await open();
  await page.drop();
  const clock = Date.now;
  let ahead = 0;
  Date.now = () => clock() + ahead;
  try {
    const finished = page.done();
    for (const part of [0.1, 0.5, 1]) {
      ahead += 14_000;
      await page.uploads[0].progress(part);
      await wait(250);
      assert.equal(finished(), false, "it moves");
      assert.equal(question(), null);
    }
    ahead += 15_000;
    await until(() => finished(), "the end");
    assert.deepEqual(question(), LEAVE_ONE);
    assert.ok(editing());
    assert.equal(page.uploads[0].signal.aborted, false);
    await answer("Leave");
    assert.equal(mode(page), "view");
    assert.equal(page.uploads[0].signal.aborted, true);
  } finally {
    Date.now = clock;
  }
});

test("an image added while Done waits for the text's save is waited for as well", async () => {
  const page = await open();
  let store;
  page.held = new Promise((resolve) => {
    store = resolve;
  });
  await page.type("Two");
  const finished = page.done();
  await wait(150);
  await page.drop();
  const clock = Date.now;
  let ahead = 0;
  Date.now = () => clock() + ahead;
  try {
    ahead += 14_000;
    await page.uploads[0].progress(0.5);
    await wait(250);
    ahead += 14_000;
    await wait(250);
    assert.equal(finished(), false, "the wait began again with the image");
    store();
    page.held = null;
    await wait(250);
    assert.ok(editing() && !finished(), "the text is stored, the image not");
    await page.uploads[0].answer();
    await until(() => finished(), "the end");
  } finally {
    Date.now = clock;
  }
  assert.equal(mode(page), "view");
  assert.equal(question(), null);
  assert.match(page.stored.at(-1), /Two/);
  assert.equal(images(page.stored.at(-1)).length, 1);
});

test("Done while an image fails stays in the editor, with its tile; a second Done leaves", async () => {
  const page = await open();
  await page.drop();
  const finished = page.done();
  await wait(150);
  await page.uploads[0].fail();
  await until(() => finished(), "the end");
  await wait(150);
  assert.ok(editing(), "still in the editor");
  assert.deepEqual(states(), ["failed"]);
  assert.equal(question(), null, "its tile says what happened");
  assert.equal(ui.modeStore.get().finishing, null, "Done can be pressed again");

  // Now it has been seen, and nothing is on its way.
  assert.equal(ui.managedEditsUnsaved(), false);
  const again = page.done();
  await until(() => again(), "the second end");
  assert.equal(editing(), false);
  assert.equal(asked(), null);
  assert.equal(page.stored.length, 0);
});

for (const [name, leave] of WAYS) {
  test(`${name} while an image waits for a connection asks; Keep editing changes nothing`, async () => {
    const page = await open();
    online = false;
    await page.drop();
    assert.deepEqual(states(), ["waiting"]);
    const finished = leave(page);
    await until(() => finished(), "the end");
    assert.deepEqual(question(), LEAVE_ONE);
    await answer("Keep editing");
    assert.equal(question(), null);
    assert.ok(editing(), "still in the editor");
    assert.deepEqual(states(), ["waiting"]);

    online = true;
    await act(async () => window.dispatchEvent(new window.Event("online")));
    await wait();
    const again = leave(page);
    await page.uploads[0].answer();
    await until(() => again(), "the second end");
    assert.equal(editing(), false);
    assert.equal(images(page.stored.at(-1)).length, 1, "added after all");
  });

  test(`${name}, then Leave: edit mode ends without the waiting image, and the text is kept`, async () => {
    const page = await open();
    online = false;
    page.saves = 503;
    await page.drop();
    // The text waits for the same connection.
    await page.type("Two");
    const started = Date.now();
    const finished = leave(page);
    await until(() => finished(), "the end");
    assert.ok(Date.now() - started < 1000, "asked at once, not after the save");
    assert.deepEqual(question(), LEAVE_ONE);

    await answer("Leave");
    assert.equal(question(), null);
    assert.equal(mode(page), "view");
    assert.equal(editing(), false);
    assert.ok(!page.discarded, "the page does not read the saved board again");
    assert.match(ui.markdownTextStore.get().text, /Two/);
    assert.equal(ui.managedEditsUnsaved(), true, "still to be saved");

    online = true;
    page.saves = 201;
    await act(async () => window.dispatchEvent(new window.Event("online")));
    await act(async () => ui.managedEditing().saveNow());
    await until(() => page.stored.length > 0, "the save");
    assert.deepEqual(page.stored, [NOTE.replace("One", "Two")]);
    assert.equal(page.uploads.length, 0, "the image is not sent later");
  });
}

test("the question gives focus back to the canvas, or to the workspace after Leave", async () => {
  const page = await open();
  online = false;
  await page.drop();
  const canvas = $("whiteboard-editor");
  const ask = async () => {
    await act(async () => void ui.modeActions.escapeEditing());
    await until(() => question() !== null, "the question");
    assert.ok(
      document.activeElement.closest('[role="alertdialog"]'),
      "focus is in the question",
    );
  };
  await act(async () => canvas.focus());
  await ask();
  await answer("Keep editing");
  await until(() => document.activeElement === canvas, "focus on the canvas");

  await ask();
  await answer("Leave");
  await until(
    () =>
      document.activeElement === document.getElementById("diagram-workspace"),
    "focus on the workspace",
  );
});

test("the connection goes while Done waits: the question comes then", async () => {
  const page = await open();
  await page.drop(3);
  const finished = page.done();
  await wait(150);
  assert.equal(question(), null, "nothing to ask while they are sent");
  online = false;
  await act(async () => window.dispatchEvent(new window.Event("offline")));
  await until(() => finished(), "the end");
  assert.ok(editing());
  assert.deepEqual(states(), ["waiting", "waiting", "waiting"]);
  assert.deepEqual(question(), LEAVE_THREE);
  await answer("Leave");
  assert.equal(mode(page), "view");
});

test("a save that fails while the question is open does not make Leave drop the text", async () => {
  const page = await open();
  online = false;
  await page.drop();
  await act(async () => void page.done());
  await until(() => question() !== null, "the question");
  page.saves = 422;
  await page.type("Three");
  await act(async () => ui.managedEditing().saveNow());
  assert.equal(ui.managedEditing().store.get().status.kind, "invalid");
  assert.deepEqual(question(), LEAVE_ONE, "the words stay");
  await answer("Leave");
  assert.equal(mode(page), "view");
  assert.ok(!page.discarded);
  assert.match(ui.markdownTextStore.get().text, /Three/);
  assert.equal(ui.managedEditsUnsaved(), true);
});

test("text that cannot be saved and an image on its way: the question names both", async () => {
  const page = await open();
  await page.drop();
  await page.drop();
  page.saves = 422;
  await page.type("Two");
  await act(async () => ui.managedEditing().saveNow());
  assert.equal(ui.managedEditing().store.get().status.kind, "invalid");

  await act(async () => ui.modeActions.requestClose(page.path));
  assert.match(question().title, /^Close “.*”\?$/);
  assert.match(
    question().text,
    /Closing drops the newer text.* 2 images are still being added and will also be lost\.$/s,
  );
  assert.deepEqual(question().buttons, [
    "Close without saving",
    "Keep it open",
  ]);
  await answer("Keep it open");

  await page.uploads[0].fail();
  // Being sent, then waiting for a connection: Done and Escape say the same.
  for (const state of ["uploading", "waiting"]) {
    if (state === "waiting") {
      online = false;
      await act(async () => window.dispatchEvent(new window.Event("offline")));
    }
    assert.deepEqual(states(), ["failed", state]);
    for (const [name, leave] of WAYS) {
      const finished = leave(page);
      await until(() => finished(), "the end");
      const { title, text, buttons } = question();
      assert.equal(title, "Leave editing and lose your latest changes?", name);
      assert.match(
        text,
        /^Your latest changes are not saved.* 1 image is still being added and will also be lost\.$/s,
        name,
      );
      assert.deepEqual(buttons, ["Discard changes", "Keep editing"]);
      await answer("Keep editing");
      assert.deepEqual(states(), ["failed", state]);
    }
  }
  await act(async () => void page.done());
  await answer("Discard changes");
  assert.equal(page.discarded, true);
  assert.equal(mode(page), "view");
  assert.equal(ui.managedEditsUnsaved(), false, "nothing is left behind");
});

// A guard: it fails when `uploadsLostToo` has words for no image at all.
test("text that cannot be saved without an image: the question names no image", async () => {
  const page = await open();
  page.saves = 422;
  await page.type("Two");
  await act(async () => ui.managedEditing().saveNow());
  await act(async () => void page.done());
  assert.doesNotMatch(question().text, /image/);
  await answer("Keep editing");
  await act(async () => ui.modeActions.requestClose(page.path));
  assert.doesNotMatch(question().text, /image/);
  await answer("Close without saving");
  assert.equal(ui.managedEditsUnsaved(), false);
});

/** The page's link to `hash`, clicked; whether the guard held the click. */
async function follow(hash) {
  const link = document.createElement("a");
  link.setAttribute("href", hash);
  document.body.append(link);
  const event = new window.MouseEvent("click", {
    bubbles: true,
    cancelable: true,
    button: 0,
  });
  await act(async () => link.dispatchEvent(event));
  await wait();
  link.remove();
  return event.defaultPrevented;
}

test("another page asks first: Keep editing keeps the image, Leave goes on without it", async () => {
  const page = await open();
  await page.drop();
  assert.equal(await follow("#home"), true, "held");
  assert.equal(window.location.hash, page.here);
  assert.deepEqual(question(), LEAVE_ONE);

  await answer("Keep editing");
  assert.equal(question(), null);
  assert.ok(editing());
  assert.equal(page.uploads[0].signal.aborted, false);

  // A move that is no click (the browser's Back, a tab of the strip), with text not saved yet.
  await page.type("Two");
  await act(async () => {
    window.location.hash = "#home";
  });
  await until(() => asked() === page.path, "the question");
  assert.equal(window.location.hash, page.here, "the address is put back");
  assert.ok(editing());
  await answer("Leave");
  assert.ok(!page.discarded, "the text is not discarded");
  assert.equal(window.location.hash, "#home");
  assert.equal(page.uploads[0].signal.aborted, true);
  assert.equal(tiles().length, 0);
  await act(async () => ui.managedEditing().saveNow());
  assert.deepEqual(page.stored, [NOTE.replace("One", "Two")]);
});

test("another page with text that cannot be saved: Leave drops the image only", async () => {
  const page = await open();
  await page.drop();
  page.saves = 422;
  await page.type("Two");
  await act(async () => ui.managedEditing().saveNow());
  await follow("#home");
  assert.deepEqual(question(), LEAVE_ONE);
  await answer("Leave");
  assert.equal(window.location.hash, "#home");
  // What the next document's page reads before it opens: it holds back and names this board.
  const held = await ui.managedEditing().settle();
  assert.equal(ui.managedPath(held.documentId), page.path);
  assert.match(ui.managedEditing().unsaved().text, /Two/);
});

test("the question counts files still being measured, never 0", async () => {
  const page = await open();
  let go;
  measured = new Promise((resolve) => {
    go = resolve;
  });
  await page.send(1, { tile: false });
  assert.equal(tiles().length, 0);
  await follow("#home");
  assert.deepEqual(question(), LEAVE_ONE);
  await answer("Keep editing");
  await page.send(2, { tile: false });
  await follow("#home");
  assert.deepEqual(question(), LEAVE_THREE);
  await answer("Keep editing");
  go();
  await until(() => tiles().length === 3, "the tiles");
  await follow("#home");
  assert.deepEqual(question(), LEAVE_THREE, "each counted once");
});

test("another page asks nothing once the image has arrived, or has failed", async () => {
  const page = await open();
  await page.drop();
  await page.drop();
  await page.uploads[0].answer();
  await page.uploads[1].fail();
  await until(() => states().join() === "failed", "one in, one failed");
  await follow("#home");
  assert.equal(asked(), null);
});

test("the tab's close asks first; closing anyway stops the image and still saves the text", async () => {
  const page = await open();
  await page.drop();
  await act(async () => ui.modeActions.requestClose(page.path));
  assert.deepEqual(question(), CLOSE_ONE);
  assert.ok(editing());

  await answer("Keep it open");
  assert.equal(page.uploads[0].signal.aborted, false);

  // A typed change that is not saved yet: the question is about the image, not about this.
  await page.type("Two");
  await act(async () => ui.modeActions.requestClose(page.path));
  await answer("Close");
  await until(() => page.stored.length > 0, "the save");
  assert.deepEqual(page.stored, [NOTE.replace("One", "Two")]);
  assert.equal(page.uploads[0].signal.aborted, true);
  assert.deepEqual(ui.modeStore.get().openPaths.includes(page.path), false);
});

test("closing the tab without a connection keeps the text until it can be saved", async () => {
  const page = await open();
  online = false;
  page.saves = 503;
  await page.drop();
  await page.type("Two");
  await act(async () => ui.modeActions.requestClose(page.path));
  assert.deepEqual(question(), CLOSE_ONE);
  await answer("Close");
  await wait(50);
  assert.deepEqual(ui.modeStore.get().openPaths, []);
  assert.deepEqual(page.stored, []);
  assert.equal(
    ui.managedEditsUnsaved(),
    true,
    "the browser's close still asks",
  );
  const held = await ui.managedEditing().settle();
  assert.equal(ui.managedPath(held.documentId), page.path);

  page.saves = 201;
  await act(async () => ui.managedEditing().saveNow());
  assert.deepEqual(page.stored, [NOTE.replace("One", "Two")]);
});

/** The two questions that another way out asks while Done still waits. */
const OTHER_WAYS = [
  ["another page", () => follow("#home"), LEAVE_ONE, "Keep editing"],
  [
    "the tab's close",
    (page) => act(async () => ui.modeActions.requestClose(page.path)),
    CLOSE_ONE,
    "Keep it open",
  ],
];
for (const [name, go, words, stay] of OTHER_WAYS) {
  test(`${name} while Done waits: "${stay}" ends that wait too`, async () => {
    const page = await open();
    await page.drop();
    const finished = page.done();
    await wait(150);
    assert.equal(ui.modeStore.get().finishing, page.path, "Done waits");
    await go(page);
    assert.deepEqual(question(), words);
    await answer(stay);
    await until(() => finished(), "the wait has ended");
    assert.equal(ui.modeStore.get().finishing, null);
    await page.uploads[0].answer();
    await wait(350);
    assert.ok(editing(), "nothing leaves later by itself");
    assert.equal(mode(page), "edit");
    assert.equal(question(), null);
  });

  test(`${name} while Done waits: a save that fails meanwhile keeps this question alone`, async () => {
    const page = await open();
    await page.drop();
    await act(async () => void page.done());
    await wait(150);
    await go(page);
    assert.deepEqual(question(), words);
    page.saves = 422;
    await page.type("Two");
    await act(async () => ui.managedEditing().saveNow());
    assert.equal(ui.managedEditing().store.get().status.kind, "invalid");
    await page.uploads[0].answer();
    await wait(350);
    assert.deepEqual(question(), words, "the same question");
    await answer(words.buttons.find((button) => button !== stay));
    assert.ok(!page.discarded, "the text is not discarded");
    assert.match(
      ui.managedEditing().unsaved()?.text ?? ui.markdownTextStore.get().text,
      /Two/,
    );
    if (words === LEAVE_ONE)
      assert.equal(window.location.hash, "#home", "the address it asked about");
    else assert.equal(ui.modeStore.get().openPaths.includes(page.path), false);
  });
}

test("another document opened for editing is held before its tab exists; Leave opens it", async () => {
  const page = await open();
  await page.drop();
  const other = ui.managedPath(uuid(950));
  const go = () => act(async () => ui.openDoc(other, { mode: "edit" }));
  await go();
  assert.deepEqual(question(), LEAVE_ONE);
  await answer("Keep editing");
  assert.equal(window.location.hash, page.here);
  assert.deepEqual(ui.modeStore.get().openPaths, [page.path], "no new tab");
  assert.equal(ui.modeStore.get().modes[other], undefined, "and no mode");
  assert.equal(ui.documentOpenIntent(other), null);
  assert.equal(page.uploads[0].signal.aborted, false);

  // An answered question leaves nothing to a later one.
  await follow("#home");
  await answer("Leave");
  assert.equal(window.location.hash, "#home");
  assert.equal(ui.modeStore.get().openPaths.includes(other), false);
});

test("Leave goes on with the held opening: its tab, its mode and its address", async () => {
  const page = await open();
  await page.drop();
  const other = ui.managedPath(uuid(950));
  await act(async () => ui.openDoc(other, { mode: "edit" }));
  assert.deepEqual(question(), LEAVE_ONE);
  await answer("Leave");
  assert.equal(question(), null);
  assert.equal(page.uploads[0].signal.aborted, true);
  assert.equal(window.location.hash, `#m/doc/${uuid(950)}`);
  assert.deepEqual(ui.modeStore.get().openPaths, [page.path, other]);
  assert.equal(ui.modeStore.get().modes[other], "edit");
  assert.equal(ui.documentOpenIntent(other)?.mode, "edit");
});

test("a second way out replaces the question of the first", async () => {
  const page = await open();
  await page.drop();
  const close = () => act(async () => ui.modeActions.requestClose(page.path));
  await close();
  assert.deepEqual(question(), CLOSE_ONE);
  // The browser's Back.
  await act(async () => ui.modeActions.askLeave(page.path, "#home"));
  assert.deepEqual(question(), LEAVE_ONE);
  await close();
  assert.deepEqual(question(), CLOSE_ONE);
  await answer("Keep it open");
  assert.equal(question(), null);
  assert.ok(editing());
});

test("the close shortcut does nothing while a question is open", async () => {
  const page = await open();
  await page.drop();
  await follow("#home");
  assert.deepEqual(question(), LEAVE_ONE);
  const press = () => {
    const event = new window.KeyboardEvent("keydown", {
      code: "KeyW",
      key: "w",
      altKey: true,
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(event, "target", { value: document.body });
    return act(async () => ui.onShellKeyDown(event));
  };
  await press();
  assert.equal(ui.modeStore.get().pendingClose, null);
  assert.deepEqual(question(), LEAVE_ONE);
  await answer("Keep editing");
  await press();
  assert.deepEqual(question(), CLOSE_ONE, "and asks again afterwards");
});

test("the browser's own close asks while an image is sent or waits", async () => {
  const page = await open();
  assert.equal(ui.managedEditsUnsaved(), false);
  await page.drop();
  assert.equal(ui.managedEditsUnsaved(), true, "sending");
  online = false;
  await act(async () => window.dispatchEvent(new window.Event("offline")));
  assert.deepEqual(states(), ["waiting"]);
  assert.equal(ui.managedEditsUnsaved(), true, "waiting");
  await page.close();
  shown = null;
  assert.equal(ui.managedEditsUnsaved(), false, "gone with its editor");
});

test("lost edit access stops the images at once, and the board says they were not added", async () => {
  const page = await open();
  await page.drop(2);
  page.refuseSaves = true;
  await act(async () =>
    ui.markdownTextStore.set({ text: NOTE.replace("One", "Two") }),
  );
  await act(async () => ui.managedEditing().saveNow());
  await until(() => !editing(), "the read-only board");
  assert.equal(page.uploads[0].signal.aborted, true);
  assert.equal(
    $("whiteboard-images-lost").textContent,
    "2 images were not added.",
  );
  assert.equal(
    images(ui.markdownTextStore.get().text).length,
    0,
    "nothing is inserted",
  );
});

test("an editor that goes without asking says which images were not added", async () => {
  const page = await open();
  await page.drop(2);
  const show = (next) =>
    act(async () => ui.modeStore.set({ modes: { [page.path]: next } }));
  // The window became too narrow to edit, or a refresh brought reader access.
  await show("view");
  assert.equal(editing(), false);
  assert.equal(page.uploads[0].signal.aborted, true);
  assert.equal(
    $("whiteboard-images-lost").textContent,
    "2 images were not added.",
  );
  await show("edit");
  await show("view");
  assert.equal($("whiteboard-images-lost"), null, "said once");

  // After "Leave" the person knows.
  await show("edit");
  await page.drop();
  page.done();
  await wait(150);
  page.done();
  await until(() => question() !== null, "the question");
  await answer("Leave");
  assert.equal(editing(), false);
  assert.equal($("whiteboard-images-lost"), null);
});
