/**
 * DG-542 C4: Copy and Paste of whiteboard objects in the browser, on the real editor under jsdom.
 *
 * - The clip travels in the Atlas type, in an attribute of the HTML (escaped) and as plain words;
 *   a paste reads it back from either rich form, and nothing else is taken for a clip.
 * - Before a paste the server is asked: a placement the person cannot open stays out, and every
 *   placement stays out when that cannot be read; a picture from another board is copied into the
 *   target's Media, and one that fails stays out. The notice counts what stayed out, by kind.
 * - Mod+C with objects selected writes the clip; Mod+V on another board places them as one edit
 *   with new IDs, the connector between them kept, and the notice tells the reference left out.
 * - The menu's "Copy" writes the same clip through the copy command.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { test, before, after, afterEach } from "node:test";
import { fileURLToPath } from "node:url";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const ENTRY = "virtual:whiteboard-copy-paste-test";
const SOURCE_BOARD = uuid(801);
const TARGET_BOARD = uuid(802);
const ASSET = uuid(803);
const PICTURE = uuid(804);
const SOURCE = `title: Source
whiteboard: 1
objects:
  - { id: n1, type: sticky, box: { x: 0, y: 0, w: 160, h: 160 }, text: "Say \\"<hi>\\" & 'bye'" }
  - { id: n2, type: sticky, box: { x: 300, y: 0, w: 160, h: 160 }, text: Two }
  - { id: c1, type: connector, from: { object: n1, anchor: right }, to: { object: n2, anchor: left } }
  - { id: p1, type: placement, asset: ${ASSET}, resolution: live, box: { x: 0, y: 300, w: 200, h: 100 } }
  - { id: i1, type: image, media: ${PICTURE}, box: { x: 300, y: 300, w: 100, h: 80 } }
`;
const TARGET = `title: Target
whiteboard: 1
objects:
  - { id: n1, type: sticky, box: { x: 0, y: 0, w: 160, h: 160 }, text: Mine }
`;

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
               export * from "${root}src/whiteboard/editor/board-clip.ts";
               export { managedBoardClips } from "${root}src/whiteboard/editor/managed-board-clips.ts";
               export { boardExportOpened } from "${root}src/whiteboard/export/board-export-dialog.tsx";`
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
});
after(async () => {
  await server?.close();
  window?.close();
});

const wait = (ms = 20) =>
  React.act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const $ = (slot) => document.querySelector(`[data-slot="${slot}"]`);
const signal = new AbortController().signal;

/** A DataTransfer that keeps what is set, as a copy event's does. */
function transfer(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    files: [],
    setData: (type, value) => data.set(type, value),
    getData: (type) => data.get(type) ?? "",
    types: () => [...data.keys()],
    data,
  };
}

/** A server that answers `states` and copies pictures, and counts what it was asked. */
function serverOf({ board = TARGET_BOARD, states, picture } = {}) {
  const asked = { states: [], pictures: [] };
  return {
    asked,
    board,
    states: async (id) => {
      asked.states.push(id);
      if (states instanceof Error) throw states;
      return states ?? [];
    },
    picture: async (media) => {
      asked.pictures.push(media);
      if (picture instanceof Error) throw picture;
      return picture ?? uuid(900);
    },
  };
}

test("the clip goes out in three forms and comes back from either rich one; other text is no clip", () => {
  const envelope = m.envelopeOf(SOURCE, ["n1", "n2", "c1"], SOURCE_BOARD);
  assert.ok(envelope);
  const forms = m.clipForms(envelope);
  assert.deepEqual(Object.keys(forms).sort(), [
    m.CLIP_TYPE,
    "text/html",
    "text/plain",
  ]);
  assert.equal(forms["text/plain"], `Say "<hi>" & 'bye'\nTwo`);
  // The HTML holds no raw quote or bracket of the words inside its attribute.
  assert.doesNotMatch(forms["text/html"], /="[^"]*<hi>/);
  const own = m.readClip(transfer({ [m.CLIP_TYPE]: forms[m.CLIP_TYPE] }));
  const html = m.readClip(transfer({ "text/html": forms["text/html"] }));
  for (const read of [own, html]) {
    assert.equal(read.board, SOURCE_BOARD);
    assert.deepEqual(read.clip, envelope.clip);
  }
  assert.equal(
    m.readClip(transfer({ "text/plain": forms["text/plain"] })),
    null,
  );
  assert.equal(
    m.readClip(
      transfer({
        "text/html": '<span data-atlas-whiteboard-clip="{}">x</span>',
      }),
    ),
    null,
  );
  assert.equal(m.readClip(transfer({ [m.CLIP_TYPE]: "not json" })), null);
  assert.equal(m.readClip(null), null);
  assert.equal(m.envelopeOf(SOURCE, [], SOURCE_BOARD), null);
});

test("a reference the person cannot open stays out; when that cannot be read, every reference does", async () => {
  const envelope = m.envelopeOf(SOURCE, ["p1", "n1"], SOURCE_BOARD);
  const shut = serverOf({ states: [{ id: "p1", access: "restricted" }] });
  assert.deepEqual((await m.takingOf(envelope, shut, signal)).leaveOut, {
    p1: "restricted",
  });
  assert.deepEqual(shut.asked.states, [SOURCE_BOARD]);
  const open = serverOf({ states: [{ id: "p1", access: "ok" }] });
  assert.deepEqual((await m.takingOf(envelope, open, signal)).leaveOut, {});
  // Fail closed: no answer, or no board to ask.
  const broken = serverOf({ states: new Error("503") });
  assert.deepEqual((await m.takingOf(envelope, broken, signal)).leaveOut, {
    p1: "restricted",
  });
  const unstored = { ...envelope, board: null };
  assert.deepEqual((await m.takingOf(unstored, open, signal)).leaveOut, {
    p1: "restricted",
  });
});

test("a picture from another board is copied into the target's Media; on the same board it is not; one that fails stays out", async () => {
  const envelope = m.envelopeOf(SOURCE, ["i1"], SOURCE_BOARD);
  const other = serverOf({ picture: uuid(901) });
  const taken = await m.takingOf(envelope, other, signal);
  assert.deepEqual(taken.media, { [PICTURE]: uuid(901) });
  assert.deepEqual(other.asked.pictures, [PICTURE]);
  const same = serverOf({ board: SOURCE_BOARD });
  assert.deepEqual((await m.takingOf(envelope, same, signal)).media, {});
  assert.deepEqual(same.asked.pictures, []);
  const failing = serverOf({ picture: new Error("403") });
  assert.deepEqual((await m.takingOf(envelope, failing, signal)).leaveOut, {
    i1: "picture",
  });
});

test("the notice counts what stayed out, by kind; a connector whose end came free is not counted", () => {
  assert.equal(m.noticeOf([]), null);
  assert.equal(
    m.noticeOf([{ code: "unbound", id: "c9", end: "to", message: "" }]),
    null,
  );
  assert.deepEqual(
    m.noticeOf([
      { code: "left-out", id: "p1", reason: "restricted", message: "" },
      { code: "left-out", id: "p2", reason: "restricted", message: "" },
      { code: "left-out", id: "i1", reason: "picture", message: "" },
      { code: "connector-outside", id: "c2", message: "" },
      { code: "connector-outside", id: "c2", message: "" },
    ]),
    {
      count: 4,
      lines: [
        { kind: "restricted", count: 2 },
        { kind: "picture", count: 1 },
        { kind: "connector", count: 1 },
      ],
    },
  );
});

async function mount(text, { boardId, clips } = {}) {
  const host = document.createElement("div");
  document.getElementById("root").replaceChildren(host);
  const page = { changes: [] };
  function Page() {
    const [value, setValue] = React.useState(text);
    return React.createElement(m.WhiteboardEditor, {
      text: value,
      title: "Board",
      boardId,
      clips,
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
  let up = true;
  page.unmount = async () => {
    if (up) await React.act(async () => reactRoot.unmount());
    up = false;
  };
  mounted = page;
  return page;
}

async function clipboardEvent(type, data) {
  const event = new window.Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: data });
  await React.act(async () => document.activeElement.dispatchEvent(event));
  await wait(40);
  return event.defaultPrevented;
}

test("C4: Mod+C on one board and Mod+V on another place the copies as one edit, with new IDs and the connector kept; the notice tells what stayed out", async () => {
  const source = await mount(SOURCE, { boardId: SOURCE_BOARD });
  source.controller.select(["n1", "n2", "c1", "p1"]);
  const copied = transfer();
  assert.equal(await clipboardEvent("copy", copied), true);
  assert.ok(copied.data.get(m.CLIP_TYPE), "the Atlas type is written");
  assert.equal(source.changes.length, 0, "a copy writes nothing");
  await source.unmount();

  const clips = serverOf({ states: [{ id: "p1", access: "restricted" }] });
  const target = await mount(TARGET, { boardId: TARGET_BOARD, clips });
  // Only the HTML form, as a paste from another browser tab carries it.
  const pasted = transfer({ "text/html": copied.data.get("text/html") });
  assert.equal(await clipboardEvent("paste", pasted), true);
  await wait(60);
  assert.equal(target.changes.length, 1, "one edit");
  const objects = target.controller.store.board.objects;
  const stickies = objects.filter((o) => o.type === "sticky");
  assert.equal(stickies.length, 3);
  assert.equal(
    objects.filter((o) => o.type === "placement").length,
    0,
    "the reference stays out",
  );
  const ids = objects.map((o) => o.id);
  assert.equal(new Set(ids).size, ids.length, "every ID is unique");
  const copies = stickies.filter((o) => o.text !== "Mine");
  const connector = objects.find((o) => o.type === "connector");
  assert.ok(connector, "the connector came");
  assert.deepEqual(
    [connector.from.object, connector.to.object].sort(),
    copies.map((o) => o.id).sort(),
    "it joins the two copies",
  );
  assert.deepEqual(
    [...target.controller.store.getSelection()].sort(),
    [...copies.map((o) => o.id), connector.id].sort(),
    "the copies are selected",
  );
  const notice = $("whiteboard-clip-notice");
  assert.ok(notice);
  assert.match(notice.textContent, /1 item was not copied\./);
  await React.act(async () => $("whiteboard-clip-notice-details").click());
  assert.match(notice.textContent, /A reference you cannot open/);
  await React.act(async () => $("whiteboard-clip-notice-close").click());
  assert.equal($("whiteboard-clip-notice"), null);
  target.controller.undo();
  assert.equal(target.controller.store.text, TARGET, "one undo takes it away");
});

test("DG-542: the menu's Export… opens the export dialog on the selected objects", async () => {
  const page = await mount(SOURCE, { boardId: SOURCE_BOARD });
  page.controller.select(["n1", "n2"]);
  await React.act(async () =>
    page.canvas.dispatchEvent(
      new window.MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: 80,
        clientY: 80,
      }),
    ),
  );
  await wait();
  const item = document.querySelector('[data-menu-entry="board-export"]');
  assert.ok(item, "Export… is in the objects' menu");
  assert.equal(item.textContent, "Export…");
  await React.act(async () => item.click());
  await wait(20);
  assert.deepEqual(m.boardExportOpened(), {
    boardId: SOURCE_BOARD,
    selection: ["n1", "n2"],
  });
  assert.equal(page.changes.length, 0, "opening the export changes nothing");
});

test("the menu's Copy writes the same clip, the connector between the objects with it, through the copy command", async () => {
  const page = await mount(SOURCE, { boardId: SOURCE_BOARD });
  page.controller.select(["n1", "n2"]);
  let written = null;
  const execCommand = document.execCommand;
  document.execCommand = (command) => {
    if (command !== "copy") return false;
    const data = transfer();
    const event = new window.Event("copy", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: data });
    document.dispatchEvent(event);
    written = data;
    return true;
  };
  try {
    await React.act(async () =>
      page.canvas.dispatchEvent(
        new window.MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: 80,
          clientY: 80,
        }),
      ),
    );
    await wait();
    const item = document.querySelector('[data-menu-entry="board-copy"]');
    assert.ok(item, "Copy is in the object's menu");
    await React.act(async () => item.click());
    await wait(40);
  } finally {
    document.execCommand = execCommand;
  }
  assert.ok(written, "the copy command ran");
  const read = m.readClip(written);
  assert.equal(read.board, SOURCE_BOARD);
  assert.deepEqual(read.clip.objects.map((o) => o.id).sort(), [
    "c1",
    "n1",
    "n2",
  ]);
  assert.match(page.controller.store.status ?? "", /3 objects copied/);
  assert.equal(page.changes.length, 0);
});

test("the hosted clip server asks the source board for its references and stores a readable picture in the target's Media", async () => {
  const asked = [];
  const answers = new Map([
    [
      `/api/v1/documents/${SOURCE_BOARD}/placements`,
      () =>
        new Response(
          JSON.stringify({
            placements: [
              { id: "p1", access: "restricted" },
              { id: "bad", access: "maybe" },
            ],
          }),
        ),
    ],
    [
      `/api/v1/assets/${PICTURE}/content`,
      () => new Response(new Blob(["png"], { type: "image/png" })),
    ],
    [
      `/api/v1/assets/${uuid(805)}/content`,
      () => new Response(new Blob(["<p>"], { type: "text/html" })),
    ],
    [
      `/api/v1/assets/${uuid(806)}/content`,
      () => new Response("", { status: 403 }),
    ],
  ]);
  const fetcher = async (address, init) => {
    asked.push({ address, credentials: init.credentials, cache: init.cache });
    return answers.get(address)();
  };
  const uploads = [];
  const images = {
    measure: async () => ({ width: 4, height: 2 }),
    upload: async (file, options) => {
      uploads.push({ type: file.type, size: options.size });
      return uuid(907);
    },
    stored: async () => ({ bytes: new Map(), source: { media: [] } }),
  };
  const clips = m.managedBoardClips(TARGET_BOARD, images, fetcher);
  assert.equal(clips.board, TARGET_BOARD);
  assert.deepEqual(await clips.states(SOURCE_BOARD, signal), [
    { id: "p1", access: "restricted" },
  ]);
  assert.equal(await clips.picture(PICTURE, signal), uuid(907));
  assert.deepEqual(uploads, [
    { type: "image/png", size: { width: 4, height: 2 } },
  ]);
  await assert.rejects(clips.picture(uuid(805), signal), /not an image/);
  await assert.rejects(clips.picture(uuid(806), signal), /403/);
  assert.ok(
    asked.every(
      (a) => a.credentials === "same-origin" && a.cache === "no-store",
    ),
  );
  // A board that takes no pictures copies none.
  await assert.rejects(
    m
      .managedBoardClips(TARGET_BOARD, undefined, fetcher)
      .picture(PICTURE, signal),
  );
});
