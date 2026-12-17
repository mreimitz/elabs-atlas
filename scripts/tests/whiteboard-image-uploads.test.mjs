/**
 * DG-536: image files on the real editor under jsdom, with a stand-in for the board's Media
 * (`BoardImages`) that knows a picture by its bytes, as the server does.
 *
 * - Drop, paste and "From file…": where the tiles land, and what stays as it was.
 * - M4: pasted words and spreadsheet cells become one text object, as one step.
 * - M2: the tile is there at once; editing goes on; the image takes the tile's own box.
 * - M3: a failed upload and a lost answer, tried again, give one object and one stored picture.
 * - M10 and every other end: an answer that comes after it inserts nothing.
 * - Nothing of an unfinished upload is in the text or the history; one undo, one redo, no upload.
 * - The board never gets pictures it cannot be saved with.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, before, after, afterEach } from "node:test";
import { fileURLToPath } from "node:url";
import { contrastRatio } from "../../src/spec/colour-contrast.mjs";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ENTRY = "virtual:whiteboard-image-uploads-test";
const EMPTY = "title: Empty\nwhiteboard: 1\nobjects: []\n";
const NOTE = `title: Note
whiteboard: 1
objects:
  - id: n1
    type: sticky
    box: { x: 0, y: 0, w: 160, h: 160 }
    text: One
`;
const FAILED = "This image was not added.";
const TOGETHER =
  "This board's images are larger than 60 MB together. Remove an image or use a smaller one.";
/** One file. */
const LIMIT = 12_000_000;
/** All pictures of a board. */
const BOARD_LIMIT = 60_000_000;

let window;
let React;
let client;
let m;
let server;
let online = true;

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
  Object.defineProperty(window.navigator, "onLine", {
    configurable: true,
    get: () => online,
  });
  React = await import("react");
  client = await import("react-dom/client");
  server = await ssrTestServer(root, {
    plugins: [
      {
        name: "entry",
        resolveId: (id) => (id === ENTRY ? `\0${ENTRY}` : null),
        load: (id) =>
          id === `\0${ENTRY}`
            ? [
                `export { WhiteboardEditor, AssetBarSlot } from "${root}src/whiteboard/editor/whiteboard-editor.tsx";`,
                `export { ImageUploads } from "${root}src/whiteboard/editor/image-uploads.ts";`,
                `export { fileSize } from "${root}src/whiteboard/editor/placement.ts";`,
                `export { PictureUploadError } from "${root}src/managed/authoring/images.ts";`,
                `export { editorRenderProbe } from "${root}src/whiteboard/editor/render-probe.ts";`,
                `export { MANAGED_DRAG_TYPE, encodeDrag, setDragging } from "${root}src/managed/drop-move.ts";`,
              ].join("\n")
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
  online = true;
  await mounted?.unmount();
  mounted = null;
});

after(async () => {
  await server?.close();
  window?.close();
});

const wait = (ms = 10) =>
  React.act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const $ = (slot) => document.querySelector(`[data-slot="${slot}"]`);
const $$ = (slot) => [...document.querySelectorAll(`[data-slot="${slot}"]`)];
const tiles = () => $$("whiteboard-upload");
const states = () => tiles().map((tile) => tile.dataset.state);
const action = (name, tile = tiles()[0]) =>
  [...tile.querySelectorAll("button")].find(
    (b) => (b.getAttribute("aria-label") ?? b.textContent) === name,
  );
const news = () => $("whiteboard-upload-news").textContent;

/** A file whose content is its name's, unless `content` says otherwise; `size` is only claimed. */
function picture(
  name = "plan.png",
  { type = "image/png", content, size, w = 800, h = 400 } = {},
) {
  const file = new File([content ?? name], name, { type });
  if (size !== undefined) Object.defineProperty(file, "size", { value: size });
  file.natural = { width: w, height: h };
  return file;
}

/**
 * The board's Media. Each upload waits in `calls` until the test lets it go: `answer()` stores the
 * picture and answers, `lose()` stores it and loses the answer, `refuse(reason, retryable)` does
 * not store it.
 */
function media({ sizes = {}, source } = {}) {
  const rows = new Map();
  const bytes = new Map(Object.entries(sizes));
  const made = { calls: [], rows, asked: [], unread: null };
  made.images = {
    measure: async (file) => file.natural,
    upload: (file, { size, signal, onProgress }) =>
      new Promise((resolve, reject) => {
        signal.addEventListener("abort", () =>
          reject(new DOMException("stopped", "AbortError")),
        );
        const store = async () => {
          const content = await file.text();
          if (!rows.has(content)) rows.set(content, uuid(700 + rows.size));
          bytes.set(rows.get(content), file.size);
          return rows.get(content);
        };
        made.calls.push({
          file,
          size,
          signal,
          progress: (part) => React.act(async () => onProgress(part * 10, 10)),
          answer: async () => {
            const id = await store();
            await React.act(async () => resolve(id));
            await wait();
          },
          lose: async () => {
            await store();
            await React.act(async () =>
              reject(new m.PictureUploadError("network", true, "No answer.")),
            );
            await wait();
          },
          refuse: async (
            reason = "server",
            retryable = true,
            words = "No.",
          ) => {
            await React.act(async () =>
              reject(new m.PictureUploadError(reason, retryable, words)),
            );
            await wait();
          },
        });
      }),
    stored: async (ids, signal) => {
      made.asked.push([...ids]);
      await made.unread?.(signal);
      return {
        bytes: new Map([...bytes].filter(([, size]) => size !== undefined)),
        source: source ?? { media: [] },
      };
    },
  };
  return made;
}

async function mount(text = EMPTY, shelf = media(), props = {}) {
  const host = document.createElement("div");
  document.getElementById("root").replaceChildren(host);
  const page = { changes: [], shelf };
  function Page({ images }) {
    const [value, setValue] = React.useState(text);
    page.setText = setValue;
    return React.createElement(m.WhiteboardEditor, {
      text: value,
      title: "Board",
      images,
      ...props,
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
  page.render = (images) =>
    React.act(async () =>
      reactRoot.render(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(m.AssetBarSlot, { name: "views" }),
          React.createElement(Page, { images }),
        ),
      ),
    );
  await page.render(shelf?.images);
  // A text that cannot be read has no canvas, only the view that says so.
  page.canvas = $("whiteboard-editor") ?? $("whiteboard-view");
  assert.ok(page.canvas && page.controller, "the editor mounts");
  page.objects = () => page.controller.store.board.objects;
  page.text = () => page.controller.store.text;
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
const redo = (page) => press(page.canvas, "z", { ...MOD, shiftKey: true });

async function dragEvent(page, type, transfer, x, y) {
  const event = new window.MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
  });
  Object.defineProperty(event, "dataTransfer", {
    value: { dropEffect: "none", getData: () => "", files: [], ...transfer },
  });
  await React.act(async () => page.canvas.dispatchEvent(event));
  await wait();
  return event;
}

async function drop(page, files, x = 500, y = 300) {
  // Until the drop, a browser says only that there are files.
  await dragEvent(page, "dragover", { types: ["Files"] }, x, y);
  return dragEvent(page, "drop", { types: ["Files"], files }, x, y);
}

async function paste(target, files, text = "", html = "") {
  const event = new window.Event("paste", { bubbles: true, cancelable: true });
  const data = { "text/plain": text, "text/html": html };
  Object.defineProperty(event, "clipboardData", {
    value: { files, getData: (type) => data[type] ?? "" },
  });
  await React.act(async () => target.dispatchEvent(event));
  await wait();
  return event.defaultPrevented;
}

async function pointer(page, type, x, y, init = {}) {
  const event = new window.MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    button: 0,
    buttons: type === "pointerup" ? 0 : 1,
    ...init,
  });
  Object.defineProperties(event, {
    pointerId: { value: 1 },
    pointerType: { value: "mouse" },
    isPrimary: { value: true },
  });
  await React.act(async () => page.canvas.dispatchEvent(event));
  await wait();
}

// ── Where the files land ───────────────────────────────────────────────────

test("dragged files frame the whole canvas with the hint; the drop takes it away", async () => {
  const page = await mount();
  const over = await dragEvent(
    page,
    "dragover",
    { types: ["Files"] },
    500,
    300,
  );
  assert.equal(over.defaultPrevented, true);
  assert.equal(over.dataTransfer.dropEffect, "copy");
  assert.equal(
    $("whiteboard-drop-pane").textContent,
    "Drop to place the image here",
  );
  await dragEvent(
    page,
    "drop",
    { types: ["Files"], files: [picture()] },
    500,
    300,
  );
  assert.ok($("whiteboard-drop-pane") === null);
  assert.equal(tiles().length, 1);
});

test("M2: the tile stands at the drop point at once, editing goes on, and the image takes its box", async () => {
  const page = await mount(NOTE);
  await drop(page, [picture("plan.v2.png")]);
  const [call] = page.shelf.calls;
  assert.deepEqual(states(), ["uploading"]);
  assert.deepEqual(call.size, { width: 800, height: 400 });
  const ring = tiles()[0].querySelector('[role="progressbar"]');
  assert.equal(ring.getAttribute("aria-valuenow"), "0");
  assert.equal(ring.getAttribute("aria-label"), "Adding the image");
  await call.progress(0.5);
  assert.equal(ring.getAttribute("aria-valuenow"), "50");
  const at = tiles()[0].style.cssText;

  // Nothing of it is in the text or the history.
  assert.deepEqual(page.changes, []);
  assert.equal(page.controller.history.undo.length, 0);

  // A sticky is edited meanwhile, in one step of its own.
  await React.act(async () => page.controller.select(["n1"]));
  await press(page.canvas, "Enter");
  const field = $("whiteboard-text-field");
  field.value = "Typed";
  await React.act(async () =>
    field.dispatchEvent(new window.Event("input", { bubbles: true })),
  );
  await press(field, "Escape");
  assert.equal(page.objects()[0].text, "Typed");
  assert.equal(page.changes.length, 1);
  assert.equal(tiles()[0].style.cssText, at, "the tile has not moved");

  await call.answer();
  assert.equal(tiles().length, 0);
  assert.equal(page.changes.length, 2, "one change for the image");
  const image = page.objects().at(-1);
  assert.equal(image.type, "image");
  assert.equal(image.media, page.shelf.rows.get("plan.v2.png"));
  assert.deepEqual(image.box, { x: 260, y: 180, w: 480, h: 240 });
  assert.equal(image.alt, "plan.v2");
});

test("several files lie in a row with 16 between them, centred on the drop", async () => {
  const page = await mount();
  await drop(page, [
    picture("a.png"),
    picture("b.jpg", { type: "image/jpeg", w: 300, h: 600 }),
    picture("c.webp", { type: "image/webp", w: 100, h: 100 }),
    picture("d.svg", { type: "image/svg+xml", w: 10, h: 10 }),
  ]);
  assert.equal(tiles().length, 4);
  assert.equal(page.shelf.calls.length, 3, "three at once");
  for (let i = 0; i < 4; i += 1) await page.shelf.calls[i].answer();
  const boxes = page.objects().map(({ box }) => box);
  assert.deepEqual(
    boxes.map(({ w, h }) => [w, h]),
    [
      [480, 240],
      [180, 360],
      [100, 100],
      [16, 16],
    ],
  );
  for (let i = 1; i < 4; i += 1)
    assert.equal(boxes[i].x - (boxes[i - 1].x + boxes[i - 1].w), 16);
  const last = boxes.at(-1);
  assert.equal((boxes[0].x + last.x + last.w) / 2, 500);
  // Each is its own step.
  await undo(page);
  assert.equal(page.objects().length, 3);
});

test("an image file keeps its own size: made smaller to fit, never larger", () => {
  for (const [natural, w, h] of [
    [{ width: 4000, height: 2000 }, 480, 240],
    [{ width: 481, height: 100 }, 480, 99.79],
    [{ width: 480, height: 360 }, 480, 360],
    [{ width: 120, height: 48 }, 120, 48],
    // Up to what a person can take hold of, in its own shape where that still fits.
    [{ width: 8, height: 4 }, 32, 16],
    [{ width: 1, height: 1 }, 16, 16],
    [{ width: 10_000, height: 10 }, 480, 16],
    [{ width: 1, height: 2000 }, 16, 360],
    // Not measured.
    [null, 480, 360],
    [{ width: 0, height: 0 }, 480, 360],
  ])
    assert.deepEqual(m.fileSize(natural), { w, h }, JSON.stringify(natural));
});

test("a file of another type is left out with the reason; the others are added", async () => {
  const page = await mount();
  await drop(page, [
    picture("move.gif", { type: "image/gif" }),
    picture("a.png"),
  ]);
  assert.equal(tiles().length, 1);
  assert.match(
    page.canvas.textContent,
    /This file type is not supported\. Use PNG, JPEG, WebP or SVG\./,
  );
  await drop(page, [picture("notes.pdf", { type: "application/pdf" })]);
  assert.equal(tiles().length, 1);
});

test("files dropped while the board's text cannot be read: the board says why nothing was added", async () => {
  const page = await mount("title: [Note");
  assert.ok($("whiteboard-editor") === null, "there is no canvas");
  const over = await dragEvent(page, "dragover", { types: ["Files"] }, 5, 5);
  assert.equal(over.defaultPrevented, true);
  assert.equal($("whiteboard-status").textContent, "");
  const dropped = await drop(page, [picture()]);
  assert.equal(dropped.defaultPrevented, true, "the browser does not open it");
  assert.equal(
    $("whiteboard-status").textContent,
    "No image was added, because this whiteboard's text cannot be read.",
  );
  assert.equal(page.shelf.calls.length, 0, "nothing was sent");
  assert.equal(page.changes.length, 0);
});

// A guard: it fails when `placeImage` takes a refused insertion for a placed image.
test("the board's text breaks while an image is sent: its tile says why it was not added", async () => {
  const page = await mount(NOTE);
  await drop(page, [picture()]);
  await React.act(async () => page.setText("title: [Note"));
  await page.shelf.calls[0].answer();
  assert.deepEqual(states(), ["failed"]);
  assert.match(news(), /^plan\.png: This image was not added\. \S/);
  assert.equal(page.changes.length, 0);
});

// A guard: it fails when the board's drop target takes files without `atlasPayload` beside them.
test("an Explorer row still places its document, also where the board takes files", async () => {
  const shelf = media();
  const page = await mount(EMPTY, shelf, {
    assets: {
      selfId: uuid(900),
      aspectOf: () => null,
      prepareAspect: () => {},
      Picker: () => null,
    },
  });
  const row = {
    kind: "document",
    id: uuid(901),
    name: "Row",
    currentFolderId: null,
    documentKind: "diagram",
  };
  m.setDragging(row, null);
  const transfer = {
    types: [m.MANAGED_DRAG_TYPE],
    getData: (type) => (type === m.MANAGED_DRAG_TYPE ? m.encodeDrag(row) : ""),
  };
  await dragEvent(page, "dragover", transfer, 500, 300);
  assert.ok($("whiteboard-drop-pane") === null, "its own outline");
  assert.equal($$("whiteboard-drop-tile").length, 1);
  await dragEvent(page, "drop", transfer, 500, 300);
  m.setDragging(null);
  assert.equal(page.objects()[0].asset, row.id);
  assert.equal(shelf.calls.length, 0);
});

test("a board without images (a Reader, a phone) takes no file by any way", async () => {
  const page = await mount(EMPTY, null);
  const over = await dragEvent(page, "dragover", { types: ["Files"] }, 5, 5);
  assert.equal(over.defaultPrevented, false);
  page.canvas.focus();
  assert.equal(await paste(page.canvas, [picture()]), false);
  assert.equal(tiles().length, 0);
  assert.equal(
    page.controller.menuApplies("add-image", {
      kind: "board-canvas",
      point: { x: 0, y: 0 },
    }),
    false,
  );
});

// ── Paste ──────────────────────────────────────────────────────────────────

/** A canvas with a size, so that the view has a centre and the pointer can be over it. */
function sized(page) {
  page.canvas.getBoundingClientRect = () => new window.DOMRect(0, 0, 1200, 800);
  for (const [name, value] of [
    ["clientWidth", 1200],
    ["clientHeight", 800],
  ])
    Object.defineProperty(page.canvas, name, { value });
  page.canvas.focus();
}
const middle = ({ x, y, w, h }) => ({ x: x + w / 2, y: y + h / 2 });

test("M4: a pasted image goes to the last pointer position, else to the view's centre", async () => {
  const page = await mount();
  sized(page);
  // Browsers aim the event at the body when the focused element holds no text.
  assert.equal(await paste(document.body, [picture("a.png")]), true);
  await page.shelf.calls[0].answer();
  const centre = page.controller.viewCentre();
  const first = page.objects()[0].box;
  assert.deepEqual(
    { x: first.x + first.w / 2, y: first.y + first.h / 2 },
    centre,
  );
  await pointer(page, "pointermove", 700, 500, { buttons: 0 });
  assert.equal(await paste(document.body, [picture("b.png")]), true);
  await page.shelf.calls[1].answer();
  const second = page.objects()[1].box;
  assert.deepEqual(second, { x: 460, y: 380, w: 480, h: 240 });
  // The same place again: the next one steps aside.
  await paste(document.body, [picture("c.png")]);
  await page.shelf.calls[2].answer();
  assert.notDeepEqual(page.objects()[2].box, second);
});

test("M4: pasted text is one text object at the last pointer position, else at the view's centre", async () => {
  const page = await mount(NOTE);
  sized(page);
  assert.equal(await paste(document.body, [], "First"), true);
  const near = (a, b) => Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1;
  const first = page.objects()[1];
  assert.equal(first.type, "text");
  assert.equal(first.text, "First");
  assert.ok(near(middle(first.box), page.controller.viewCentre()));
  assert.equal(page.changes.length, 1, "one change of the text");
  assert.deepEqual([...page.controller.store.selection], [first.id]);
  assert.ok($("whiteboard-text-field") === null, "selected, not open");

  await pointer(page, "pointermove", 700, 600, { buttons: 0 });
  await paste(document.body, [], "Second");
  const second = page.objects()[2];
  assert.ok(near(middle(second.box), { x: 700, y: 600 }));
  const both = page.text();
  await undo(page);
  assert.deepEqual(
    page.objects().map((object) => object.text),
    ["One", "First"],
    "one undo takes back one paste",
  );
  await undo(page);
  assert.equal(page.text(), NOTE);
  await redo(page);
  await redo(page);
  assert.equal(page.text(), both);
  // It is a text like any other: Enter opens it.
  await React.act(async () => page.controller.select([second.id]));
  await press(page.canvas, "Enter");
  assert.equal($("whiteboard-text-field").value, "Second");
});

test("M4: pasted text keeps its tabs and line breaks, and its markup is words", async () => {
  const page = await mount();
  sized(page);
  for (const [pasted, kept] of [
    [
      "Name\tCount\r\nApples\t3\rPears\t4\n",
      "Name\tCount\nApples\t3\nPears\t4\n",
    ],
    [
      "  - id: x\n    type: 'image' # \"no\"",
      "  - id: x\n    type: 'image' # \"no\"",
    ],
    [
      "<img src=x onerror=alert(1)><b>Bold</b>",
      "<img src=x onerror=alert(1)><b>Bold</b>",
    ],
    [
      "\u2028\ufeffa\u0007b\u0085c\u0000d 😀",
      "\u2028\ufeffa\u0007b\u0085c\u0000d 😀",
    ],
  ]) {
    const before = page.objects().length;
    await paste(document.body, [], pasted, "<p><i>not this</i></p>");
    assert.equal(page.objects().length, before + 1, JSON.stringify(pasted));
    assert.equal(page.objects().at(-1).text, kept);
  }
  assert.ok(page.canvas.querySelector("img, b, i") === null);
});

test("M4: a pasted text has room for all of its lines, and a long line wraps", async () => {
  const page = await mount();
  sized(page);
  await paste(document.body, [], "Word");
  await paste(document.body, [], Array(20).fill("Line").join("\n"));
  await paste(document.body, [], "many words ".repeat(40));
  const [short, high, wide] = page.objects().map((object) => object.box);
  assert.deepEqual([short.w, short.h], [240, 48], "as the Text tool's");
  assert.equal(high.w, 240);
  assert.ok(high.h >= 20 * 16 * 1.3 + 24, `${high.h} high`);
  assert.equal(wide.w, 480);
  assert.ok(wide.h > 48);
  // A whole log file: every line is kept, the box stops at 500 of them.
  const log = Array(3000).fill("Line").join("\n");
  await paste(document.body, [], log);
  assert.equal(page.objects()[3].text, log);
  assert.equal(page.objects()[3].box.h, 500 * 16 * 1.3 + 24);
});

test("M4: spreadsheet cells become text, any other picture wins over its words", async () => {
  const page = await mount();
  sized(page);
  const cells = [picture("image.png")];
  await paste(document.body, cells, "a\tb\r\nc\td\r\n");
  await paste(document.body, cells, "one cell", "<table><tr><td>one cell");
  assert.deepEqual(
    page.objects().map((object) => object.text),
    ["a\tb\nc\td\n", "one cell"],
  );
  assert.equal(tiles().length, 0, "the picture of the cells is not added");
  // A picture copied from a page carries its address or its description.
  await paste(document.body, cells, "A cat", '<img src="cat.png" alt="A cat">');
  // A file copied from a folder carries its own name.
  await paste(document.body, [picture("x\ty.png")], "x\ty.png");
  assert.equal(tiles().length, 2);
  assert.equal(page.objects().length, 2);
});

test("M4: text of spaces alone adds nothing; too much of it is refused whole, with the reason", async () => {
  const page = await mount(NOTE);
  sized(page);
  await paste(document.body, [], " \t\r\n\u00a0 ");
  assert.equal(page.controller.store.status ?? "", "");
  // Too long by itself; then one that only the rest of the board makes too long.
  for (const length of [2_000_001, 1_999_950]) {
    await paste(document.body, [], "é".repeat(length / 2) + "e");
    assert.equal(
      page.controller.store.status,
      "The text was not added: a whiteboard holds at most 2 MB of text.",
    );
    await React.act(async () => page.controller.store.setStatus(""));
  }
  assert.equal(page.text(), NOTE);
  assert.equal(page.changes.length, 0);
});

test("M4: a board without images still takes pasted text", async () => {
  const page = await mount(EMPTY, null);
  sized(page);
  await paste(document.body, [], "words");
  assert.equal(page.objects()[0].text, "words");
  assert.equal(await paste(document.body, [picture("x.png")], "x.png"), false);
  assert.equal(page.objects().length, 1, "a file's name is not its words");
});

// A guard: it fails when the board takes every paste on the page, also one meant for a field.
test("M4: a paste in a field or away from the board is not the board's", async () => {
  const page = await mount(NOTE);
  page.canvas.focus();
  // A file copied from a folder carries its own name.
  assert.equal(await paste(document.body, [picture("x.png")], "x.png"), true);
  assert.equal(tiles().length, 1);

  await React.act(async () => page.controller.select(["n1"]));
  await press(page.canvas, "Enter");
  const field = $("whiteboard-text-field");
  field.focus();
  await paste(field, [picture("y.png")]);
  assert.equal(tiles().length, 1, "a paste in a field stays there");
  assert.equal(await paste(field, [], "words"), false);
  await press(field, "Escape");

  const outside = document.createElement("button");
  document.body.append(outside);
  outside.focus();
  assert.equal(await paste(outside, [picture("z.png")]), false);
  assert.equal(await paste(outside, [], "words"), false);
  outside.remove();
  assert.equal(tiles().length, 1);
  assert.equal(page.text(), NOTE);
});

// ── The menu ───────────────────────────────────────────────────────────────

test('"From file…" asks for image files and puts them at the menu\'s point', async () => {
  const page = await mount();
  const input = $("whiteboard-image-files");
  let asked = 0;
  input.click = () => void (asked += 1);
  assert.equal(input.accept, "image/png,image/jpeg,image/webp,image/svg+xml");
  assert.equal(input.multiple, true);
  const canvas = { kind: "board-canvas", point: { x: 900, y: 700 } };
  assert.equal(page.controller.menuApplies("add-image", canvas), true);
  await React.act(async () => page.controller.menuRun("add-image", canvas));
  assert.equal(asked, 1);
  Object.defineProperty(input, "files", {
    configurable: true,
    value: [picture()],
  });
  await React.act(async () =>
    input.dispatchEvent(new window.Event("change", { bubbles: true })),
  );
  await wait();
  await page.shelf.calls[0].answer();
  assert.deepEqual(page.objects()[0].box, { x: 660, y: 580, w: 480, h: 240 });
});

// ── History ────────────────────────────────────────────────────────────────

test("one undo takes the image away, and redo brings it back without an upload", async () => {
  const page = await mount(NOTE);
  await drop(page, [picture()]);
  assert.equal(await undo(page).then(page.text), NOTE, "nothing to undo yet");
  await page.shelf.calls[0].answer();
  const withImage = page.text();
  await undo(page);
  assert.equal(page.text(), NOTE);
  await redo(page);
  assert.equal(page.text(), withImage);
  assert.equal(page.shelf.calls.length, 1);
});

test("text being typed when the image arrives is its own step, and the field goes on", async () => {
  const page = await mount(NOTE);
  await drop(page, [picture()]);
  await React.act(async () => page.controller.select(["n1"]));
  await press(page.canvas, "Enter");
  const field = $("whiteboard-text-field");
  const type = (value) =>
    React.act(async () => {
      field.value = value;
      field.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
  await type("Half a");
  await page.shelf.calls[0].answer();
  assert.equal(page.objects().length, 2);
  assert.ok($("whiteboard-text-field") === field, "the same field stays open");
  assert.equal(field.value, "Half a");
  assert.equal(page.objects()[0].text, "Half a");
  await type("Half a sentence");
  await press(field, "Escape");
  assert.equal(page.objects()[0].text, "Half a sentence");
  // Back through: the rest of the text, the image, the first half.
  await undo(page);
  assert.equal(page.objects()[0].text, "Half a");
  assert.equal(page.objects().length, 2);
  await undo(page);
  assert.equal(page.objects().length, 1);
  assert.equal(page.objects()[0].text, "Half a");
  await undo(page);
  assert.equal(page.text(), NOTE);
});

test("an asset placed while a text is open: the first undo takes back the asset, not the text", async () => {
  const page = await mount(NOTE);
  await React.act(async () => page.controller.select(["n1"]));
  await press(page.canvas, "Enter");
  const field = $("whiteboard-text-field");
  await React.act(async () => {
    field.value = "Typed";
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await React.act(async () => {
    page.controller.placeAssets([{ assetId: uuid(902), kind: "diagram" }], {
      x: 900,
      y: 600,
    });
  });
  await wait();
  assert.ok($("whiteboard-text-field") === null);
  assert.equal(page.objects().length, 2);
  await undo(page);
  assert.equal(page.objects().length, 1, "the asset went");
  assert.equal(page.objects()[0].text, "Typed", "and the text stayed");
});

test("an upload that ends during a drag waits for the drag", async () => {
  const page = await mount(NOTE);
  await drop(page, [picture()], 800, 600);
  await pointer(page, "pointerdown", 80, 80);
  await pointer(page, "pointermove", 120, 120);
  await page.shelf.calls[0].answer();
  assert.equal(page.objects().length, 1);
  assert.deepEqual(states(), ["uploading"]);
  await pointer(page, "pointermove", 180, 180);
  await pointer(page, "pointerup", 180, 180);
  assert.equal(page.objects().length, 2);
  const [note] = page.objects();
  assert.notEqual(note.box.x, 0, "the drag ended where the hand was");
  await undo(page);
  assert.equal(page.objects().length, 1, "two steps: the image, then the move");
  assert.equal(page.objects()[0].box.x, note.box.x);
});

// ── Failure ────────────────────────────────────────────────────────────────

test("M3: a failed upload says so; Try again, pressed twice, gives one upload and one object", async () => {
  const page = await mount();
  await drop(page, [picture()]);
  await page.shelf.calls[0].refuse("server");
  assert.deepEqual(states(), ["failed"]);
  assert.match(tiles()[0].textContent, new RegExp(FAILED));
  assert.ok(action("Try again") && action("Remove"));
  assert.equal(news(), `plan.png: ${FAILED}`);
  assert.equal($("whiteboard-upload-news").getAttribute("aria-live"), "polite");
  assert.deepEqual(page.changes, []);
  const button = action("Try again");
  await React.act(async () => {
    button.click();
    button.click();
  });
  await wait();
  assert.equal(page.shelf.calls.length, 2, "one new upload");
  assert.deepEqual(states(), ["uploading"]);
  assert.equal(news(), "");
  assert.ok(document.activeElement === page.canvas);
  await page.shelf.calls[1].answer();
  assert.equal(page.objects().length, 1);
  assert.equal(page.shelf.rows.size, 1);
});

for (const name of ["Try again", "Remove"])
  test(`M3: a double click on ${name} leaves nothing else on the board`, async () => {
    const page = await mount();
    await drop(page, [picture()]);
    await page.shelf.calls[0].refuse("server");
    // The browser's order: the button goes with the first click, so the second press and the
    // double click land on the canvas under it.
    const button = action(name);
    await pointer({ canvas: button }, "pointerdown", 500, 400);
    await pointer({ canvas: button }, "pointerup", 500, 400);
    await React.act(async () => button.click());
    assert.equal(button.isConnected, false);
    await pointer(page, "pointerdown", 500, 400);
    await pointer(page, "pointerup", 500, 400);
    await pointer(page, "dblclick", 500, 400);
    assert.equal(page.objects().length, 0);
    assert.deepEqual(page.changes, []);
    // The next double click is the board's again.
    for (const type of ["pointerdown", "pointerup", "pointerdown", "pointerup"])
      await pointer(page, type, 900, 600);
    await pointer(page, "dblclick", 900, 600);
    assert.equal(page.objects().length, 1);
  });

test("M3: an upload whose answer was lost, tried again, gives one object and one stored picture", async () => {
  const page = await mount();
  await drop(page, [picture()]);
  await page.shelf.calls[0].lose();
  assert.equal(page.shelf.rows.size, 1, "stored, answer lost");
  assert.deepEqual(states(), ["failed"]);
  assert.equal(page.objects().length, 0);
  await React.act(async () => action("Try again").click());
  await page.shelf.calls[1].answer();
  assert.equal(page.objects().length, 1);
  assert.equal(page.shelf.rows.size, 1);
  assert.equal(page.changes.length, 1);
});

test("a failed tile keeps its one surface and its box; without room for the words it shows icons", async () => {
  const page = await mount();
  await drop(page, [
    picture("large.png", { w: 480, h: 360 }),
    picture("narrow.png", { w: 100, h: 400 }),
    picture("flat.png", { w: 400, h: 60 }),
    picture("small.png", { w: 40, h: 30 }),
  ]);
  // Owner, 2026-12-07: no card on a board. An upload is a soft area without a ring or a shadow.
  const bare = () => {
    for (const tile of tiles()) {
      assert.doesNotMatch(tile.className, /shadow|border|\bring|elevated/);
      // A failed tile covers what is under it, so its words can be read over a picture.
      assert.match(
        tile.getAttribute("style"),
        tile.dataset.state === "failed"
          ? /background: color-mix\(in oklab, var\(--muted-foreground\) 16%, var\(--canvas\)\)/
          : /background: color-mix\(in oklab, var\(--muted-foreground\) 8%, transparent\)/,
      );
      const inner = [...tile.querySelectorAll("div, p")];
      assert.ok(
        inner.every((part) => !/shadow|border|\bbg-/.test(part.className)),
      );
    }
  };
  bare();
  const boxes = () =>
    tiles().map(({ style }) => [style.width, style.height, style.transform]);
  const before = boxes();
  // Only so many are sent at a time.
  await page.shelf.calls[0].refuse("not-allowed", false, "No access.");
  for (let i = 1; i < 4; i += 1) await page.shelf.calls[i].refuse("server");
  assert.deepEqual(states(), ["failed", "failed", "failed", "failed"]);
  assert.deepEqual(boxes(), before);
  bare();
  const forms = tiles().map((tile) => {
    assert.ok(tile.classList.contains("overflow-hidden"));
    assert.ok(action("Remove", tile));
    const content = tile.querySelector(
      '[data-slot="whiteboard-upload-failed"]',
    );
    return content.dataset.form;
  });
  assert.deepEqual(forms, ["words", "icons", "icons", "icons"]);
  assert.match(tiles()[0].textContent, /not added.*No access/);
  assert.equal(tiles()[1].textContent, "");
  const scale = (tile) =>
    Number(/scale\((.+)\)/.exec(tile.firstElementChild.style.transform)[1]);
  assert.equal(scale(tiles()[1]), 1);
  assert.equal(scale(tiles()[2]), 1);
  // Two icons of 32 under the warning of 20, inside 40 by 30.
  const small = scale(tiles()[3]);
  assert.ok(small > 0.4 && 64 * small <= 40 && 52 * small <= 30, `${small}`);

  await React.act(async () => action("Try again", tiles()[1]).focus());
  await wait();
  assert.match(
    document.querySelector('[role="tooltip"]').textContent,
    /^Try again.*This image was not added\./,
  );
  await React.act(async () => action("Remove", tiles()[3]).click());
  assert.equal(tiles().length, 3);
});

test("M10: an upload refused for access says the reason and offers only Remove", async () => {
  const page = await mount();
  await drop(page, [picture()]);
  await page.shelf.calls[0].refuse("not-allowed", false, "No access.");
  assert.deepEqual(states(), ["failed"]);
  assert.equal(news(), `plan.png: ${FAILED} No access.`);
  assert.equal(action("Try again"), undefined);
  await React.act(async () => action("Remove").click());
  assert.equal(tiles().length, 0);
  assert.deepEqual(page.changes, []);
});

test("sizes that cannot be read leave the board as it is, and Try again reads them", async () => {
  const page = await mount();
  page.shelf.unread = async () => {
    throw new TypeError("no answer");
  };
  await drop(page, [picture()]);
  await page.shelf.calls[0].answer();
  assert.deepEqual(states(), ["failed"]);
  assert.equal(page.objects().length, 0);
  page.shelf.unread = null;
  await React.act(async () => action("Try again").click());
  await page.shelf.calls[1].answer();
  assert.equal(page.objects().length, 1);
  assert.equal(page.shelf.rows.size, 1);
});

test("the keyboard reaches a failed image's buttons, and comes back", async () => {
  const page = await mount(NOTE);
  await drop(page, [picture()], 800, 600);
  await page.shelf.calls[0].refuse();
  page.canvas.focus();
  await press(page.canvas, "Tab");
  assert.ok(document.activeElement === action("Try again"));
  // The board's own keys and its press are not the button's.
  await press(document.activeElement, "n");
  assert.equal(page.controller.store.getTool().tool, "select");
  await React.act(async () => page.controller.select(["n1"]));
  await pointer({ canvas: action("Try again") }, "pointerdown", 2000, 2000);
  await pointer({ canvas: action("Try again") }, "pointerup", 2000, 2000);
  assert.deepEqual(page.controller.store.getSelection(), ["n1"]);
  await React.act(async () => page.controller.select([]));
  await press(document.activeElement, "Tab");
  assert.ok(document.activeElement === action("Remove"));
  await press(document.activeElement, "Tab", { shiftKey: true });
  assert.ok(document.activeElement === action("Try again"));
  await press(document.activeElement, "Escape");
  assert.ok(document.activeElement === page.canvas);
  await press(page.canvas, "Tab");
  await press(document.activeElement, "Tab");
  await press(document.activeElement, "Tab");
  assert.ok(document.activeElement === page.canvas);
  assert.deepEqual(page.controller.store.getSelection(), ["n1"]);
});

// ── Every end stops the upload ─────────────────────────────────────────────

/** `stored` held open: the picture is stored, its size is being read. */
function heldSizes(shelf) {
  const gate = {};
  gate.promise = new Promise((resolve) => (gate.open = resolve));
  shelf.unread = () => gate.promise;
  return gate;
}

for (const [name, end] of [
  ["leaving the board", (page) => page.unmount()],
  [
    "losing the right to edit (the board takes no images any more)",
    (page) => page.render(undefined),
  ],
])
  for (const late of ["the upload", "the sizes"])
    test(`${name} stops an upload, and an answer for ${late} after it inserts nothing`, async () => {
      const page = await mount();
      await drop(page, [picture()]);
      const [call] = page.shelf.calls;
      const gate = late === "the sizes" ? heldSizes(page.shelf) : null;
      if (gate) await call.answer();
      const before = page.text();
      await end(page);
      assert.equal(call.signal.aborted, true);
      if (gate) await React.act(async () => gate.open());
      else await call.answer();
      await wait();
      assert.equal(page.text(), before);
      assert.deepEqual(page.changes, []);
      assert.equal(tiles().length, 0);
    });

test("Remove stops a run in progress, and its answer inserts nothing", async () => {
  const page = await mount();
  const uploads = new m.ImageUploads(page.controller, () => page.shelf.images);
  uploads.open();
  try {
    await React.act(() => uploads.add([picture()], { x: 500, y: 300 }));
    const [call] = page.shelf.calls;
    uploads.remove(uploads.getTiles()[0].id);
    assert.equal(call.signal.aborted, true);
    await call.answer();
    assert.deepEqual(uploads.getTiles(), []);
    assert.deepEqual(page.changes, []);
  } finally {
    uploads.close();
  }
});

test("removing one failed image leaves the other upload alone", async () => {
  const page = await mount();
  await drop(page, [picture("a.png"), picture("b.png")]);
  await page.shelf.calls[0].refuse();
  await React.act(async () => action("Remove").click());
  assert.deepEqual(states(), ["uploading"]);
  await page.shelf.calls[1].answer();
  assert.equal(page.objects().length, 1);
  assert.equal(page.objects()[0].media, page.shelf.rows.get("b.png"));
});

// ── No connection ──────────────────────────────────────────────────────────

async function connection(on) {
  online = on;
  await React.act(async () =>
    window.dispatchEvent(new window.Event(on ? "online" : "offline")),
  );
  await wait();
}

test("without a connection the uploads wait and are counted; with it they go on", async () => {
  const page = await mount();
  await drop(page, [picture("a.png")]);
  await connection(false);
  assert.equal(page.shelf.calls[0].signal.aborted, true);
  assert.deepEqual(states(), ["waiting"]);
  assert.equal(
    $("whiteboard-uploads-waiting").textContent,
    "Waiting to upload 1 image",
  );
  await drop(page, [picture("b.png")], 900, 700);
  assert.equal(page.shelf.calls.length, 1, "nothing is sent");
  assert.equal(
    $("whiteboard-uploads-waiting").textContent,
    "Waiting to upload 2 images",
  );
  await connection(true);
  assert.equal($("whiteboard-uploads-waiting").textContent, "");
  assert.equal(page.shelf.calls.length, 3);
  await page.shelf.calls[1].answer();
  await page.shelf.calls[2].answer();
  assert.equal(page.objects().length, 2);
  assert.equal(page.changes.length, 2);
});

test("the run a lost connection stopped never inserts, only the one after it", async () => {
  const page = await mount();
  await drop(page, [picture()]);
  const gate = heldSizes(page.shelf);
  await page.shelf.calls[0].answer();
  await connection(false);
  page.shelf.unread = null;
  await React.act(async () => gate.open());
  await wait();
  assert.deepEqual(states(), ["waiting"]);
  assert.equal(page.objects().length, 0);
  await connection(true);
  await page.shelf.calls[1].answer();
  assert.equal(page.objects().length, 1);
  assert.equal(page.changes.length, 1);
});

test("an upload that fails because the connection went waits, it has not failed", async () => {
  const page = await mount();
  await drop(page, [picture()]);
  online = false;
  await page.shelf.calls[0].refuse("network");
  assert.deepEqual(states(), ["waiting"]);
  assert.equal(news(), "");
});

// ── Size ───────────────────────────────────────────────────────────────────

const withImages = (...ids) =>
  `title: Board\nwhiteboard: 1\nobjects:\n${ids
    .map(
      (id, i) =>
        `  - id: i${i + 1}\n    type: image\n    media: ${id}\n    alt: One\n    box: { x: ${i * 200}, y: 0, w: 100, h: 100 }\n`,
    )
    .join("")}`;

test("a file over 12 MB is refused before any request, with Remove", async () => {
  const page = await mount();
  await drop(page, [picture("big.png", { size: LIMIT + 1 })]);
  assert.deepEqual(states(), ["failed"]);
  assert.equal(news(), `big.png: ${FAILED} The image is larger than 12 MB.`);
  assert.equal(action("Try again"), undefined);
  assert.ok(action("Remove"));
  assert.equal(page.shelf.calls.length, 0);
});

test("a picture that takes the board over 60 MB together is not inserted", async () => {
  const there = uuid(950);
  const text = withImages(there, there);
  const page = await mount(text, media({ sizes: { [there]: 56_000_000 } }));
  await drop(page, [picture("more.png", { size: 4_000_001 })], 900, 700);
  await page.shelf.calls[0].answer();
  assert.deepEqual(states(), ["failed"]);
  assert.equal(news(), `more.png: ${FAILED} ${TOGETHER}`);
  assert.ok(action("Try again"));
  assert.equal(page.text(), text);
  assert.equal(page.controller.history.undo.length, 0);
  await React.act(async () => action("Remove").click());

  // The same picture twice counts once, and one that fits beside it is inserted.
  await drop(page, [picture("fits.png", { size: 4_000_000 })], 900, 700);
  await page.shelf.calls[1].answer();
  assert.equal(page.objects().length, 3);
});

test("after another image is taken off the board, Try again adds the refused one", async () => {
  const many = Array.from({ length: 500 }, (_, i) => uuid(2000 + i));
  for (const [there, size, words] of [
    [[uuid(950)], 58_000_000, TOGETHER],
    [many, 1, "A whiteboard can show at most 500 different images."],
  ]) {
    const sizes = Object.fromEntries(there.map((id) => [id, size]));
    const page = await mount(withImages(...there), media({ sizes }));
    await drop(page, [picture("more.png", { size: 4_000_000 })], 900, 700);
    await page.shelf.calls[0].answer();
    assert.equal(news(), `more.png: ${FAILED} ${words}`);

    // Nothing changed on the board: refused again, for the same reason.
    await React.act(async () => action("Try again").click());
    await wait();
    await page.shelf.calls[1].answer();
    assert.deepEqual(states(), ["failed"]);
    assert.equal(page.objects().length, there.length);

    await React.act(async () => page.controller.select(["i1"]));
    await press(page.canvas, "Delete");
    assert.equal(page.objects().length, there.length - 1);
    await React.act(async () => action("Try again").click());
    await wait();
    await page.shelf.calls[2].answer();
    assert.equal(tiles().length, 0);
    assert.equal(page.objects().length, there.length);
    assert.equal(
      page.objects().at(-1).media,
      page.shelf.rows.get("more.png"),
      "the same file, without choosing it again",
    );
    assert.equal(page.shelf.rows.size, 1, "one stored picture");
    await page.unmount();
  }
});

test("the sum counts the pictures to the byte, and not the text", async () => {
  const there = uuid(950);
  const text = withImages(there);
  for (const [over, count] of [
    [0, 2],
    [1, 1],
  ]) {
    const page = await mount(
      text,
      media({ sizes: { [there]: BOARD_LIMIT - 1 + over } }),
    );
    await drop(page, [picture("a.png", { size: 1 })], 900, 700);
    await page.shelf.calls[0].answer();
    assert.equal(page.objects().length, count, `${over} over`);
    await page.unmount();
  }
});

test("files dropped together count together: the one that no longer fits is refused", async () => {
  const there = uuid(950);
  const page = await mount(
    withImages(there),
    media({ sizes: { [there]: 46_000_000 } }),
  );
  await drop(page, [
    picture("a.png", { size: 5_000_000 }),
    picture("b.png", { size: 5_000_000 }),
    picture("c.png", { size: 5_000_000 }),
  ]);
  // All three sizes are read before the first is inserted.
  const gate = heldSizes(page.shelf);
  for (const call of [...page.shelf.calls]) await call.answer();
  await React.act(async () => gate.open());
  await wait();
  assert.equal(page.objects().length, 3);
  assert.deepEqual(states(), ["failed"]);
  assert.match(news(), /larger than 60 MB together/);
});

test("a picture the board already shows adds nothing to the sum", async () => {
  const page = await mount();
  await drop(page, [picture("a.png", { size: 7_000_000 })]);
  await page.shelf.calls[0].answer();
  await drop(page, [
    picture("again.png", { content: "a.png", size: 7_000_000 }),
  ]);
  await page.shelf.calls[1].answer();
  assert.equal(page.objects().length, 2);
  assert.equal(page.shelf.rows.size, 1);
});

test("a copied board's source counts with it, its own pictures once", async () => {
  const shared = uuid(950);
  const sizes = { [shared]: 30_000_000, [uuid(951)]: 27_000_000 };
  const source = { media: [shared, uuid(951)] };
  const text = withImages(shared);
  const page = await mount(text, media({ sizes, source }));
  await drop(page, [picture("a.png", { size: 4_000_000 })], 900, 700);
  await page.shelf.calls[0].answer();
  assert.equal(page.text(), text, "57 MB of the source and 4 MB more");
  await page.unmount();
  const alone = await mount(text, media({ sizes }));
  await drop(alone, [picture("a.png", { size: 4_000_000 })], 900, 700);
  await alone.shelf.calls[0].answer();
  assert.equal(alone.objects().length, 2);
});

test("pictures the board took in while the sizes were read are asked about before the insert", async () => {
  const other = uuid(960);
  const page = await mount(EMPTY, media({ sizes: { [other]: 57_000_000 } }));
  await drop(page, [picture("a.png", { size: 4_000_000 })], 900, 700);
  const gate = heldSizes(page.shelf);
  await page.shelf.calls[0].answer();
  await React.act(async () => page.setText(withImages(other)));
  await React.act(async () => gate.open());
  await wait();
  assert.equal(page.shelf.asked.length, 2);
  assert.ok(page.shelf.asked[1].includes(other));
  assert.deepEqual(states(), ["failed"]);
  assert.equal(page.objects().length, 1);
});

// ── Rendering ──────────────────────────────────────────────────────────────

test("progress renders the tiles only, never the board", async () => {
  const page = await mount(NOTE);
  await drop(page, [picture()]);
  const seen = [];
  m.editorRenderProbe.on = (part) => seen.push(part);
  try {
    await page.shelf.calls[0].progress(0.3);
    await page.shelf.calls[0].progress(0.6);
  } finally {
    m.editorRenderProbe.on = null;
  }
  assert.deepEqual([...new Set(seen)], ["uploads"]);
});

test("the warning of a failed upload reads at 3:1 on the board in Light and Dark", () => {
  const read = (path) =>
    readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
  const icons = [
    ...read("src/whiteboard/editor/upload-tiles.tsx").matchAll(
      /<TriangleAlert[^>]*className="[^"]*\btext-([\w-]+)"/g,
    ),
  ];
  assert.equal(icons.length, 2);
  for (const theme of ["light", "dark"]) {
    const css = read(`pack/neutral/theme/${theme}.css`);
    const token = (name, depth = 0) => {
      const value = new RegExp(`^\\s*--${name}:\\s*([^;]+);`, "m").exec(css)[1];
      const ref = /^var\(--([\w-]+)\)$/.exec(value);
      return ref && depth < 8 ? token(ref[1], depth + 1) : value;
    };
    for (const [, ink] of icons) {
      // The soft area takes at most 8% of the muted ink: 3.5 on the canvas leaves 3 on the area.
      const ratio = contrastRatio(token(ink), token("canvas"));
      assert.ok(ratio >= 3.5, `${theme} ${ink}: ${ratio?.toFixed(2)}`);
    }
  }
});
