/**
 * DG-536: pasting as sticky notes and the board's quick menu, on the real editor under jsdom.
 *
 * - M4: "Paste as stickies" (menu or Mod+Shift+V) shows the notes pale and writes nothing until
 *   Place or Enter; then they are one step. Cancel or Escape leaves everything as it was.
 * - M5: a browser that keeps the clipboard shut gets the "Paste here" dialog, which takes the
 *   person's own paste, closes, and puts the content where the menu was opened.
 * - M7: every insert of the menu writes what the tool row's own key writes, at the menu's point.
 * - M6: "From link…" asks for the link, shows a refusal under the field, and places the stored copy.
 * - Nothing that was asked of the clipboard arrives after the board was left.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test, before, after, afterEach } from "node:test";
import { fileURLToPath } from "node:url";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ENTRY = "virtual:whiteboard-paste-menu-test";
const NOTE = `title: Note
whiteboard: 1
objects:
  - id: n1
    type: sticky
    box: { x: 0, y: 0, w: 160, h: 160 }
    text: One
`;
const TEN = Array.from({ length: 10 }, (_, i) => `Note ${i + 1}`).join("\n");
const EMPTY = { x: 700, y: 500 };

let window;
let React;
let client;
let m;
let server;

before(async () => {
  window = installEditorDom();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  globalThis.DOMRect ??= window.DOMRect;
  globalThis.HTMLInputElement ??= window.HTMLInputElement;
  globalThis.HTMLTextAreaElement ??= window.HTMLTextAreaElement;
  React = await import("react");
  client = await import("react-dom/client");
  server = await ssrTestServer(root, {
    plugins: [
      {
        name: "entry",
        resolveId: (id) => (id === ENTRY ? `\0${ENTRY}` : null),
        load: (id) =>
          id === `\0${ENTRY}`
            ? `export { WhiteboardEditor } from "${root}src/whiteboard/editor/whiteboard-editor.tsx";
               export { PictureUploadError } from "${root}src/managed/authoring/images.ts";`
            : null,
      },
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
  m = await server.ssrLoadModule(ENTRY);
});

let mounted = null;
afterEach(async () => {
  await mounted?.unmount();
  mounted = null;
  delete window.navigator.clipboard;
});
after(async () => {
  await server?.close();
  window?.close();
});

const wait = (ms = 20) =>
  React.act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const $ = (slot) => document.querySelector(`[data-slot="${slot}"]`);
const ghosts = () => [...document.querySelectorAll("[data-ghost]")];
const menu = () => $("whiteboard-context-menu");

/** The board's Media: every file is stored at once. */
const IMAGES = {
  measure: async () => ({ width: 800, height: 400 }),
  upload: async () => uuid(700),
  stored: async () => ({
    bytes: new Map([[uuid(700), 10]]),
    source: { media: [] },
  }),
};

/** `clipboard`: what the page may read; a function that throws is a browser that says no. */
function allow(read) {
  Object.defineProperty(window.navigator, "clipboard", {
    configurable: true,
    value: { read },
  });
}
const denied = () =>
  Promise.reject(new DOMException("Not allowed", "NotAllowedError"));
const words = (text) => async () => [
  { types: ["text/plain"], getType: async () => new Blob([text]) },
];

async function mount(text = NOTE, images = IMAGES) {
  const host = document.createElement("div");
  document.getElementById("root").replaceChildren(host);
  const page = { changes: [] };
  function Page() {
    const [value, setValue] = React.useState(text);
    return React.createElement(m.WhiteboardEditor, {
      text: value,
      title: "Board",
      images,
      onChange: (next) => {
        page.changes.push(next);
        setValue(next);
      },
      onReady: (made) => {
        page.controller = made;
      },
    });
  }
  const reactRoot = client.createRoot(host);
  await React.act(async () => reactRoot.render(React.createElement(Page)));
  page.canvas = $("whiteboard-editor");
  page.canvas.getBoundingClientRect = () => new window.DOMRect(0, 0, 1200, 800);
  for (const [name, value] of [
    ["clientWidth", 1200],
    ["clientHeight", 800],
  ])
    Object.defineProperty(page.canvas, name, { value });
  page.canvas.focus();
  page.objects = () => page.controller.store.board.objects;
  page.text = () => page.controller.store.text;
  page.status = () => page.controller.store.status ?? "";
  let up = true;
  page.unmount = async () => {
    if (up) await React.act(async () => reactRoot.unmount());
    up = false;
  };
  mounted = page;
  return page;
}

async function press(target, key, init = {}) {
  const event = new window.KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  await React.act(async () => target.dispatchEvent(event));
  await wait();
  return event.defaultPrevented;
}
const MOD = { metaKey: true, ctrlKey: true };
const undo = (page) => press(page.canvas, "z", MOD);

async function paste(target, text, files = []) {
  const event = new window.Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: { files, getData: (type) => (type === "text/plain" ? text : "") },
  });
  await React.act(async () => target.dispatchEvent(event));
  await wait();
  return event.defaultPrevented;
}

async function openMenu(page, at = EMPTY) {
  await React.act(async () =>
    page.canvas.dispatchEvent(
      new window.MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: at.x,
        clientY: at.y,
      }),
    ),
  );
  await wait(30);
  assert.ok(menu(), "the menu opens");
}
async function choose(id, submenu) {
  if (submenu) {
    const row = menu().querySelector(`[data-menu-entry="${submenu}"]`);
    assert.ok(row, `the menu offers ${submenu}`);
    row.focus();
    await press(row, "ArrowRight");
    await wait(30);
  }
  const scope = submenu
    ? document.querySelector(`[data-menu-submenu="${submenu}"]`)
    : menu();
  const item = scope?.querySelector(`[data-menu-entry="${id}"]`);
  assert.ok(item, `the menu offers ${id}`);
  await React.act(async () => item.click());
  await wait(40);
}
const middle = ({ x, y, w, h }) => ({ x: x + w / 2, y: y + h / 2 });
const click = async (slot) => {
  await React.act(async () => $(slot).click());
  await wait();
};

// ── The preview ────────────────────────────────────────────────────────────

test("M4: Mod+Shift+V shows ten pale notes and writes nothing; Enter places them where they were shown, as one step", async () => {
  const page = await mount();
  await React.act(async () => page.controller.select(["n1"]));
  await press(page.canvas, "v", { ...MOD, shiftKey: true });
  assert.equal(await paste(document.body, TEN), true);
  assert.equal(ghosts().length, 10);
  assert.equal($("whiteboard-pending-bar").firstChild.textContent, "10 notes");
  assert.equal(
    $("whiteboard-pending-news").textContent,
    "10 notes to place. Press Enter to place, Escape to cancel.",
  );
  assert.equal(page.changes.length, 0, "nothing is written yet");
  assert.equal(page.text(), NOTE);
  const shown = page.controller.pending.get().items.map((item) => item.box);

  assert.equal(await press(page.canvas, "Enter"), true);
  assert.equal(page.changes.length, 1, "one step");
  const added = page.objects().slice(1);
  assert.deepEqual(
    added.map((object) => object.text),
    TEN.split("\n"),
  );
  assert.deepEqual(
    added.map((object) => object.box),
    shown,
    "where they were shown",
  );
  assert.deepEqual(
    page.controller.store.getSelection(),
    added.map((object) => object.id),
  );
  assert.equal(ghosts().length, 0);
  assert.ok($("whiteboard-pending-bar") === null);
  await undo(page);
  assert.equal(page.text(), NOTE, "one undo takes all ten");
  // The key was used up: the next plain paste is a text again.
  await paste(document.body, "a\nb");
  assert.equal(page.objects().at(-1).type, "text");
});

test("Escape and Cancel write nothing and bring the selection back; other keys leave the preview alone", async () => {
  const page = await mount();
  for (const end of ["key", "button", "bar"]) {
    await React.act(async () => page.controller.select(["n1"]));
    await press(page.canvas, "v", { ...MOD, shiftKey: true });
    await paste(document.body, "a\nb");
    assert.equal(ghosts().length, 2, end);
    assert.deepEqual(page.controller.store.getSelection(), []);
    await press(page.canvas, "Delete");
    await press(page.canvas, "d", MOD);
    assert.equal(ghosts().length, 2, `${end}: still there`);
    if (end === "key") await press(page.canvas, "Escape");
    else if (end === "button") await click("whiteboard-pending-cancel");
    else {
      await press(page.canvas, "Tab");
      assert.ok(document.activeElement === $("whiteboard-pending-cancel"));
      await press(document.activeElement, "Escape");
    }
    assert.equal(ghosts().length, 0, end);
    assert.deepEqual(page.controller.store.getSelection(), ["n1"], end);
    assert.ok(document.activeElement === page.canvas, `${end}: the canvas`);
  }
  assert.equal(page.text(), NOTE);
  assert.equal(page.changes.length, 0);
});

test("a second paste takes the preview's place; too many notes are refused with the number", async () => {
  const page = await mount();
  const stickies = async (text) => {
    await press(page.canvas, "v", { ...MOD, shiftKey: true });
    await paste(document.body, text);
  };
  await stickies("a\nb");
  await stickies("a\tb\tc\nd\te\tf");
  assert.equal(ghosts().length, 6);
  const many = Array.from({ length: 101 }, (_, i) => `${i}`).join("\n");
  await stickies(many);
  assert.equal(ghosts().length, 0);
  assert.match(page.status(), /at most 100 notes and this text has 101/);
  await stickies("  \n\n");
  assert.equal(ghosts().length, 0);
  assert.equal(page.changes.length, 0);
});

// Safari sends no paste for Mod+Shift+V.
test("without a paste event Mod+Shift+V reads the clipboard itself, once", async () => {
  const page = await mount();
  let reads = 0;
  allow(() => {
    reads += 1;
    return words("a\nb\nc")();
  });
  await press(page.canvas, "v", { ...MOD, shiftKey: true });
  assert.equal(reads, 0, "it waits for the browser's paste first");
  await wait(250);
  assert.equal(reads, 1);
  assert.equal(ghosts().length, 3);
  await press(page.canvas, "v", { ...MOD, shiftKey: true });
  await paste(document.body, "x\ny");
  await wait(250);
  assert.equal(reads, 1, "a paste that came is not read again");
  assert.equal(ghosts().length, 2);
});

// ── The menu ───────────────────────────────────────────────────────────────

test("M4: the menu's Paste and Paste as stickies put the clipboard's text where the menu was opened", async () => {
  const page = await mount();
  allow(words("a\nb"));
  await openMenu(page);
  await choose("board-paste");
  const text = page.objects().at(-1);
  assert.equal(text.type, "text");
  assert.equal(text.text, "a\nb");
  assert.deepEqual(middle(text.box), EMPTY);
  await undo(page);

  allow(words("only"));
  await openMenu(page);
  await choose("board-paste-stickies");
  assert.equal(ghosts().length, 1);
  await click("whiteboard-pending-place");
  assert.equal(page.objects().at(-1).type, "sticky");
  assert.deepEqual(middle(page.objects().at(-1).box), EMPTY);
  assert.ok(document.activeElement === page.canvas);

  allow(async () => []);
  await openMenu(page, { x: 900, y: 100 });
  await choose("board-paste");
  assert.equal(page.status(), "There is nothing to paste here.");
});

test("M4: a picture on the clipboard becomes an image at the menu's point", async () => {
  const page = await mount();
  allow(async () => [
    {
      types: ["text/html", "image/png"],
      getType: async (type) => new Blob(["x"], { type }),
    },
  ]);
  await openMenu(page);
  await choose("board-paste");
  await wait(60);
  const image = page.objects().at(-1);
  assert.equal(image.type, "image");
  assert.deepEqual(middle(image.box), EMPTY);
});

test("M7: each insert of the menu writes one object at the menu's point", async () => {
  const page = await mount();
  for (const [id, submenu, check] of [
    ["board-add-sticky", null, (o) => o.type === "sticky"],
    ["board-add-text", null, (o) => o.type === "text"],
    ["board-add-frame", null, (o) => o.type === "frame"],
    ...["rect", "ellipse", "diamond"].map((kind) => [
      `board-add-shape-${kind}`,
      "board-shape",
      (o) => o.type === "shape" && (o.shape ?? "rect") === kind,
    ]),
  ]) {
    const before = page.objects().length;
    await openMenu(page);
    await choose(id, submenu);
    const field = $("whiteboard-text-field");
    if (field) {
      await React.act(async () => {
        field.value = "Word";
        field.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
      await press(field, "Escape");
    }
    assert.equal(page.objects().length, before + 1, id);
    // A frame goes behind what it stands around, so it is not the last one.
    const added = page.objects().find((object) => object.id !== "n1");
    assert.ok(check(added), `${id}: ${JSON.stringify(added)}`);
    const { x, y, w, h } = added.box;
    assert.ok(
      x <= EMPTY.x && x + w >= EMPTY.x && y <= EMPTY.y && y + h >= EMPTY.y,
      `${id} covers the point`,
    );
    while (page.text() !== NOTE) await undo(page);
  }
});

// ── A shut clipboard ───────────────────────────────────────────────────────

test("M5: with the clipboard shut, Paste asks for the person's own paste and puts it at the menu's point", async () => {
  const page = await mount();
  allow(denied);
  await openMenu(page);
  await choose("board-paste");
  const dialog = $("whiteboard-paste-dialog");
  assert.ok(dialog, "the dialog opens");
  assert.match(dialog.textContent, /Paste here/);
  assert.match(dialog.textContent, /place the content where you opened/);
  const field = $("whiteboard-paste-field");
  assert.ok(document.activeElement === field, "ready for the paste");
  assert.equal(await paste(field, "a\nb"), true);
  await wait(60);
  assert.ok($("whiteboard-paste-dialog") === null, "it closes by itself");
  assert.equal(page.objects().at(-1).text, "a\nb");
  assert.deepEqual(middle(page.objects().at(-1).box), EMPTY);
  assert.equal(page.status(), "Text placed");
  assert.ok(document.activeElement === page.canvas);

  await openMenu(page, { x: 300, y: 600 });
  await choose("board-paste");
  await paste($("whiteboard-paste-field"), "", [
    new File(["x"], "x.png", { type: "image/png" }),
  ]);
  await wait(100);
  assert.equal(page.objects().at(-1).type, "image");
  assert.equal(page.status(), "1 image placed");
});

test("M5: the dialog also serves Paste as stickies, says when there is nothing, and closing it does nothing", async () => {
  const page = await mount();
  allow(denied);
  const open = async (id = "board-paste") => {
    await openMenu(page);
    await choose(id);
    return $("whiteboard-paste-field");
  };
  await paste(await open("board-paste-stickies"), "a\nb\nc");
  await wait(60);
  assert.equal(ghosts().length, 3);
  await press(page.canvas, "Escape");

  await paste(await open(), "");
  await wait(60);
  assert.equal(page.status(), "There is nothing to paste here.");

  await press(await open(), "Escape");
  await wait(60);
  assert.ok($("whiteboard-paste-dialog") === null);
  assert.ok(document.activeElement === page.canvas);
  assert.equal(page.text(), NOTE);
  assert.equal(page.changes.length, 0);
});

test("the dialog says where the content will go: from the keys at the pointer, from the bar in the view", async () => {
  const page = await mount();
  allow(denied);
  const said = async (start, words) => {
    await start();
    await wait(200);
    const dialog = $("whiteboard-paste-dialog");
    assert.ok(dialog, words);
    assert.ok(dialog.textContent.includes(`place the content ${words}.`));
    await press($("whiteboard-paste-field"), "Escape");
    await wait(60);
    assert.ok($("whiteboard-paste-dialog") === null);
  };
  const keys = () => press(page.canvas, "v", { ...MOD, shiftKey: true });
  await said(async () => page.controller.paste(), "in the middle of the view");
  await said(keys, "in the middle of the view");
  await React.act(async () =>
    page.canvas.dispatchEvent(
      new window.MouseEvent("pointermove", {
        bubbles: true,
        clientX: EMPTY.x,
        clientY: EMPTY.y,
      }),
    ),
  );
  await said(keys, "where your pointer was");
});

test("a clipboard that answers after the board was left places nothing and opens nothing", async () => {
  for (const settle of ["answer", "refuse"]) {
    const page = await mount();
    let end;
    allow(
      () =>
        new Promise((resolve, reject) => {
          end = () =>
            settle === "answer"
              ? words("late")().then(resolve)
              : reject(new DOMException("No", "NotAllowedError"));
        }),
    );
    await openMenu(page);
    await choose("board-paste");
    await page.unmount();
    await React.act(async () => end());
    await wait(40);
    assert.equal(page.text(), NOTE, settle);
    assert.ok($("whiteboard-paste-dialog") === null, settle);
  }
});

// ── An image from a link ────────────────────────────────────────────────────

/** The board's Media; each link waits in `asked` until the test answers it. */
function linked() {
  const asked = [];
  const bytes = new Map([[uuid(700), 10]]);
  return {
    asked,
    bytes,
    images: {
      ...IMAGES,
      stored: async () => ({ bytes, source: { media: [] } }),
      fromLink: (url, signal) =>
        new Promise((resolve, reject) => {
          signal.addEventListener("abort", () =>
            reject(new DOMException("stopped", "AbortError")),
          );
          asked.push({
            url,
            signal,
            give: (byteLength = 10) =>
              resolve({
                mediaId: uuid(700),
                size: { width: 800, height: 400 },
                byteLength,
                alt: "Overview",
              }),
            refuse: (message) =>
              reject(new m.PictureUploadError("server", true, message)),
          });
        }),
      guard: (uploads) => {
        bytes.uploads = uploads;
        return () => {};
      },
    },
  };
}
const linkDialog = () => $("whiteboard-image-link-dialog");
const add = () => $("dialog-shell-primary");
async function send(link) {
  const field = $("whiteboard-image-link");
  await React.act(async () => {
    Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set.call(field, link);
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await React.act(async () => field.form.requestSubmit());
  await wait();
}
const answer = async (run) => {
  await React.act(async () => run());
  await wait(40);
};

test("M6: a link is asked for in a dialog; a refusal stays under the field, the stored copy goes where the menu was opened", async () => {
  const media = linked();
  const page = await mount(NOTE, media.images);
  const at = page.controller.toBoard(EMPTY);
  await openMenu(page);
  await choose("board-add-image-link", "board-image");
  assert.ok(linkDialog());
  const field = $("whiteboard-image-link");
  assert.ok(document.activeElement === field, "the field has the focus");

  await send(" https://pics.example/a.png ");
  assert.equal(media.asked[0].url, "https://pics.example/a.png");
  assert.equal(add().getAttribute("aria-busy"), "true");
  assert.equal(media.bytes.uploads.count(), 1, "leaving now would lose it");
  await send("https://pics.example/a.png");
  assert.equal(media.asked.length, 1, "one request at a time");

  const REFUSED = "The image could not be fetched. Try again.";
  await answer(() => media.asked[0].refuse(REFUSED));
  const told = document.getElementById(field.getAttribute("aria-describedby"));
  assert.equal(told.textContent, REFUSED);
  assert.equal(told.getAttribute("role"), "alert");
  assert.equal(field.value.trim(), "https://pics.example/a.png");
  assert.equal(media.bytes.uploads.count(), 0);
  assert.equal(page.changes.length, 0);

  await send("https://pics.example/a.png");
  await answer(() => media.asked[1].give());
  assert.ok(linkDialog() === null);
  assert.equal(page.changes.length, 1, "one step");
  const image = page.objects().at(-1);
  assert.deepEqual(
    [image.type, image.media, image.alt],
    ["image", uuid(700), "Overview"],
  );
  assert.deepEqual(middle(image.box), at);
  assert.deepEqual(page.controller.store.getSelection(), [image.id]);
  assert.ok(document.activeElement === page.canvas);
  await undo(page);
  assert.equal(page.text(), NOTE);
});

test("Cancel and Escape stop a link that is being fetched, and nothing arrives", async () => {
  const media = linked();
  const page = await mount(NOTE, media.images);
  for (const end of ["Cancel", "Escape", "board"]) {
    await openMenu(page);
    await choose("board-add-image-link", "board-image");
    await send("https://pics.example/a.png");
    const asked = media.asked.at(-1);
    if (end === "Cancel")
      await React.act(async () =>
        [...linkDialog().querySelectorAll("button")]
          .find((button) => button.textContent === "Cancel")
          .click(),
      );
    else if (end === "Escape") await press(document.activeElement, "Escape");
    else await page.unmount();
    assert.equal(asked.signal.aborted, true, end);
    await answer(() => asked.give());
    assert.ok(linkDialog() === null, end);
    assert.equal(media.bytes.uploads.count(), 0, end);
    assert.equal(page.changes.length, 0, end);
  }
});

test("a linked picture that takes the board over its limit is refused in the dialog; without links there is no entry", async () => {
  const media = linked();
  const page = await mount(NOTE, media.images);
  await openMenu(page);
  await choose("board-add-image-link", "board-image");
  await send("https://pics.example/a.png");
  media.bytes.clear();
  await answer(() => media.asked[0].give(70_000_000));
  assert.match(
    linkDialog().querySelector('[role="alert"]').textContent,
    /^This board's images are larger than /,
  );
  assert.equal(page.changes.length, 0);
  await page.unmount();

  const plain = await mount();
  const target = { kind: "board-canvas", ids: [], point: { x: 0, y: 0 } };
  assert.equal(plain.controller.menuApplies("add-image-link", target), false);
  assert.equal(plain.controller.menuApplies("add-image", target), true);
});
