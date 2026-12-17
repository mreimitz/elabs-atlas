/**
 * DG-534 editor core, the render-isolation guard. The speed report behind this item (DG-532) found
 * the old canvas re-rendering and restyling the whole board on every selection and drag frame.
 * This test mounts the real editor (`src/whiteboard/editor/whiteboard-editor.tsx`) in jsdom on a
 * 100-object board, counts what renders through the editor's render probe, and holds that:
 *
 * - pressing one object renders the selection overlay only;
 * - starting a drag and moving it renders that object and the overlay, nothing else;
 * - releasing writes one edit and renders that object and the overlay, and the Undo and Redo
 *   buttons when the edit is the first (Undo becomes available);
 * - selecting adds no element to the board (the eight handles always exist), and the keyboard
 *   path (Mod+A) reaches the same overlay.
 *
 * A naive editor (every object reading the selection, or the layer re-rendering on each change)
 * fails the counts.
 *
 * DG-534 tools deliverable: a tool change renders the tool row only; a key move renders the moved
 * object and the overlay; opening and leaving one object's text renders that object and the text
 * field; a drag frame computes the scene of the moved objects and their bound connectors only,
 * never the whole board (carry-over d); a selection no resize can change shows no handles
 * (carry-over b); a new object fades in over `--duration-fast`, and under reduced motion nothing
 * animates (E16). The contrast check reads the neutral pack's themes as well (carry-over c).
 *
 * DG-534 touch deliverable (carry-over before the craft review): the canvas's focus frame, the
 * read-only view's focus frame and the open text field's outline draw with `--wb-selection`, the
 * same ink as the selection, which the editor's canvas and the view both define; the ring token
 * alone measured 1.30:1 on light paper. The focus frame is held past 3:1 in Light and Dark, the
 * published tokens and the neutral pack's themes alike.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of Object.getOwnPropertyNames(window)) {
  if (name in globalThis) continue;
  const value = window[name];
  globalThis[name] =
    typeof value === "function" && /^[a-z]/.test(name)
      ? value.bind(window)
      : value;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
class NoResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = NoResizeObserver;

const { WhiteboardEditor, AssetBarSlot, editorRenderProbe, sceneProbe } = (
  await runnerImport(`${root}src/whiteboard/editor/whiteboard-editor.tsx`, {
    server: { fs: { strict: false } },
  })
).module;
const { createElement: h, Fragment, act, useState } = await import("react");

/** The board's bar slots, as `top-bar.tsx` renders them on a whiteboard page, then the editor. */
const inBar = (editor) =>
  h(
    Fragment,
    null,
    h("header", { "data-slot": "test-bar" }, [
      h(AssetBarSlot, { key: "views", name: "views" }),
      h(AssetBarSlot, { key: "actions", name: "actions" }),
    ]),
    editor,
  );
const { createRoot } = await import("react-dom/client");

/** 90 stickies and shapes on a 10 by 9 grid, then 10 connectors between shapes of the top row. */
function bigBoard() {
  const lines = ["title: Render guard", "whiteboard: 1", "objects:"];
  for (let i = 0; i < 90; i++) {
    const x = (i % 10) * 150;
    const y = Math.floor(i / 10) * 150;
    if (i < 10)
      lines.push(
        `  - { id: s${i}, type: shape, shape: rect, box: { x: ${x}, y: ${y}, w: 100, h: 100 }, label: S${i} }`,
      );
    else
      lines.push(
        `  - { id: n${i}, type: sticky, box: { x: ${x}, y: ${y}, w: 100, h: 100 }, text: Note ${i} }`,
      );
  }
  for (let i = 0; i < 10; i++)
    lines.push(
      `  - { id: c${i}, type: connector, from: { object: s${i}, anchor: right }, to: { object: s${(i + 1) % 10}, anchor: left } }`,
    );
  return `${lines.join("\n")}\n`;
}

const pointer = (type, x, y, extra = {}) =>
  new window.MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    button: 0,
    buttons: type === "pointerup" ? 0 : 1,
    ...extra,
  });

test("selecting, dragging and dropping one object of 100 renders that object and the overlay only", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  const changes = [];
  function Page() {
    const [text, setText] = useState(bigBoard);
    return inBar(
      h(WhiteboardEditor, {
        text,
        title: "Render guard",
        onChange: (next) => {
          changes.push(next);
          setText(next);
        },
      }),
    );
  }
  await act(async () => view.render(h(Page)));

  const canvas = document.querySelector('[data-slot="whiteboard-editor"]');
  assert.ok(canvas !== null, "the editor mounts");
  assert.equal(document.querySelectorAll("[data-object]").length, 100);
  assert.equal(document.querySelectorAll("[data-handle]").length, 8);
  const elements = () => canvas.querySelectorAll("*").length;
  const before = elements();

  let rendered = [];
  editorRenderProbe.on = (what) => rendered.push(what);
  const step = async (event) => {
    rendered = [];
    await act(async () => {
      canvas.dispatchEvent(event);
    });
    return [...new Set(rendered)].sort();
  };

  // n55 sits at (750, 750) to (850, 850); the camera starts at identity in jsdom (no size to fit).
  assert.deepEqual(await step(pointer("pointerdown", 800, 800)), ["overlay"]);
  const selection = document.querySelector(
    '[data-slot="whiteboard-selection"]',
  );
  assert.equal(selection.getAttribute("data-count"), "1");
  assert.equal(elements(), before, "selecting adds no element");

  assert.deepEqual(await step(pointer("pointermove", 802, 801)), []);
  assert.deepEqual(await step(pointer("pointermove", 820, 810)), [
    "n55",
    "overlay",
  ]);
  for (let i = 1; i <= 5; i++)
    assert.deepEqual(
      await step(pointer("pointermove", 820 + i * 7, 810 + i * 3)),
      ["n55", "overlay"],
      `drag frame ${i}`,
    );
  assert.equal(changes.length, 0, "nothing is written mid-drag");

  // The first edit makes Undo available: its button renders, and only this once.
  assert.deepEqual(await step(pointer("pointerup", 855, 825)), [
    "history",
    "n55",
    "overlay",
  ]);
  assert.equal(changes.length, 1, "one drop, one edit");
  // Dragged by (55, 25) to (805, 775): the drop snaps to the board's 8-unit grid (DG-545).
  assert.match(changes[0], /id: n55, type: sticky, box: \{ x: 800, y: 776,/);
  assert.equal(elements(), before);

  // The keyboard path: Mod+A selects every unit; the chip counts them; the objects stay put.
  canvas.focus();
  rendered = [];
  await act(async () => {
    canvas.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: "a",
        metaKey: true,
        bubbles: true,
      }),
    );
  });
  assert.deepEqual([...new Set(rendered)].sort(), ["count", "overlay"]);
  const chip = document.querySelector(
    '[data-slot="whiteboard-selection-count"]',
  );
  assert.equal(chip.textContent, "100 selected");
  assert.equal(document.querySelectorAll("[data-handle]").length, 8);

  editorRenderProbe.on = null;
  await act(async () => view.unmount());
  host.remove();
});

/** Mounts the editor on the 100-object board; `step` dispatches one event and lists what rendered. */
async function mount(board = bigBoard) {
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  const changes = [];
  function Page() {
    const [text, setText] = useState(board);
    return inBar(
      h(WhiteboardEditor, {
        text,
        title: "Render guard",
        onChange: (next) => {
          changes.push(next);
          setText(next);
        },
      }),
    );
  }
  await act(async () => view.render(h(Page)));
  const canvas = document.querySelector('[data-slot="whiteboard-editor"]');
  let rendered = [];
  editorRenderProbe.on = (what) => rendered.push(what);
  const step = async (target, event) => {
    rendered = [];
    await act(async () => {
      target.dispatchEvent(event);
    });
    return [...new Set(rendered)].sort();
  };
  const keydown = (key, extra = {}) =>
    step(
      canvas,
      new window.KeyboardEvent("keydown", { key, bubbles: true, ...extra }),
    );
  const done = async () => {
    editorRenderProbe.on = null;
    await act(async () => view.unmount());
    host.remove();
  };
  return { canvas, changes, step, keydown, done };
}

test("a tool change renders the tool row only; a key move renders the moved object and the overlay", async () => {
  const { canvas, changes, step, keydown, done } = await mount();
  const row = document.querySelector('[data-slot="whiteboard-tools"]');
  assert.ok(row, "the tool row shows while editing");
  assert.equal(row.getAttribute("role"), "group");
  const pressed = () =>
    [...row.querySelectorAll('[aria-pressed="true"]')].map((b) =>
      b.getAttribute("data-tool"),
    );
  assert.deepEqual(pressed(), ["select"]);

  canvas.focus();
  assert.deepEqual(await keydown("n"), ["tools"]);
  assert.deepEqual(pressed(), ["sticky"], "pressed at once");
  // The library toggle's pressed look; the gray plate alone is invisible on the bar in Dark.
  assert.deepEqual(
    [...row.querySelectorAll(".border-primary.bg-accent")].map((b) =>
      b.getAttribute("data-tool"),
    ),
    ["sticky"],
  );
  assert.equal(canvas.style.cursor, "crosshair");
  assert.deepEqual(await keydown("h"), ["tools"]);
  assert.equal(canvas.style.cursor, "grab");
  assert.deepEqual(await keydown("v"), ["tools"]);
  assert.equal(canvas.style.cursor, "");
  // A click on a tool button is the same pick.
  const text = row.querySelector('[data-tool="text"]');
  assert.deepEqual(
    await step(text, new window.MouseEvent("click", { bubbles: true })),
    ["tools"],
  );
  assert.deepEqual(pressed(), ["text"]);
  assert.deepEqual(await keydown("Escape"), ["tools"]);

  // n55 sits at (750, 750) to (850, 850).
  await step(canvas, pointer("pointerdown", 800, 800));
  await step(canvas, pointer("pointerup", 800, 800));
  canvas.focus();
  assert.deepEqual(await keydown("ArrowRight"), ["history", "n55", "overlay"]);
  assert.match(
    changes.at(-1),
    /id: n55, type: sticky, box: \{ x: 758, y: 750,/,
  );
  assert.deepEqual(await keydown("ArrowDown", { shiftKey: true }), [
    "n55",
    "overlay",
  ]);
  assert.match(
    changes.at(-1),
    /id: n55, type: sticky, box: \{ x: 758, y: 751,/,
  );

  // Typing into one object renders that object (its text hides) and the field, nothing else.
  assert.deepEqual(await keydown("Enter"), ["n55", "text-field"]);
  const field = document.querySelector('[data-slot="whiteboard-text-field"]');
  assert.ok(field, "the field opens");
  assert.equal(document.activeElement, field, "the caret is in it");
  assert.equal(field.value, "Note 55");
  // A tool letter typed here is a letter: no tool changes, nothing else renders.
  assert.deepEqual(
    await step(
      field,
      new window.KeyboardEvent("keydown", { key: "n", bubbles: true }),
    ),
    [],
  );
  field.value = "Note 55 checked";
  const written = changes.length;
  const leave = await step(
    field,
    new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
  );
  assert.ok(
    leave.every((what) => ["n55", "overlay", "text-field"].includes(what)),
    `leaving renders the object, the field and the overlay only: ${leave}`,
  );
  assert.equal(changes.length, written + 1, "one write for the session");
  assert.match(changes.at(-1), /text: Note 55 checked/);
  assert.equal(
    document.querySelector('[data-slot="whiteboard-text-field"]'),
    null,
  );
  assert.equal(document.activeElement, canvas, "focus is back on the board");
  assert.equal(
    document
      .querySelector('[data-slot="whiteboard-selection"]')
      .getAttribute("data-count"),
    "1",
    "the selection stays",
  );
  await done();
});

test("the editor opens with focus on the canvas, unless focus is somewhere already", async () => {
  document.activeElement?.blur?.();
  assert.equal(document.activeElement, document.body);
  const alone = await mount();
  try {
    assert.ok(document.activeElement === alone.canvas, "focus was nowhere");
  } finally {
    await alone.done();
  }

  const field = document.createElement("input");
  document.body.append(field);
  field.focus();
  const beside = await mount();
  try {
    assert.ok(document.activeElement === field, "a field keeps its focus");
  } finally {
    await beside.done();
    field.remove();
  }
});

test("a held Enter acts once: no second object, no opened text, no line break; arrows still repeat", async () => {
  const { canvas, changes, step, keydown, done } = await mount();
  const field = () =>
    document.querySelector('[data-slot="whiteboard-text-field"]');
  /** One keydown where the focus is, as the browser sends it; whether its default was prevented. */
  const press = async (key, repeat = false) => {
    const event = new window.KeyboardEvent("keydown", {
      key,
      repeat,
      bubbles: true,
      cancelable: true,
    });
    await step(document.activeElement, event);
    return event.defaultPrevented;
  };
  try {
    canvas.focus();
    // A shape does not open: the key's repeats stay on the canvas, with the Select tool back.
    await press("r");
    await press("Enter");
    assert.equal(changes.length, 1);
    for (let i = 0; i < 3; i++) assert.equal(await press("Enter", true), true);
    assert.ok(!field(), "the new shape's text stays closed");
    assert.equal(changes.length, 1, "one object");
    // Arrow keys keep repeating.
    await press("ArrowRight");
    await press("ArrowRight", true);
    await press("ArrowRight", true);
    assert.equal(changes.length, 4, "three moves");
    // Pressed again, Enter opens the text; its repeats type no line break.
    await press("Enter");
    assert.ok(field() && document.activeElement === field(), "typing");
    assert.equal(await press("Enter", true), true);
    await press("Escape");
    assert.ok(document.activeElement === canvas, "back on the board");
    // A new sticky takes the focus while the key is still down.
    await keydown("n");
    await press("Enter");
    assert.ok(field() && document.activeElement === field(), "typing");
    assert.equal(await press("Enter", true), true, "held from the canvas");
    assert.equal(await press("Enter"), false, "pressed here: a line break");
    assert.equal(await press("Enter", true), false, "and held here: more");
    assert.equal(changes.length, 5, "one sticky");
    // Closed and opened again, the field starts over: a key held from the canvas types nothing.
    await press("Escape");
    assert.ok(document.activeElement === canvas, "back on the board again");
    await press("Enter");
    assert.ok(field() && document.activeElement === field(), "typing again");
    assert.equal(
      await press("Enter", true),
      true,
      "held from the canvas again",
    );
  } finally {
    await done();
  }
});

test("craft review: Enter ends typing in a frame's title and a connector's label, and breaks the line in a note", async () => {
  const board = () =>
    [
      "title: One line",
      "whiteboard: 1",
      "objects:",
      "  - { id: f, type: frame, title: Old title, box: { x: 0, y: 0, w: 400, h: 300 }, members: [] }",
      "  - { id: c, type: connector, from: { point: { x: 500, y: 100 } }, to: { point: { x: 900, y: 100 } }, label: old label }",
      "  - { id: n, type: sticky, box: { x: 500, y: 300, w: 160, h: 160 }, text: Old note }",
      "",
    ].join("\n");
  const { canvas, changes, step, done } = await mount(board);
  const field = () =>
    document.querySelector('[data-slot="whiteboard-text-field"]');
  const press = async (target, key, extra = {}) => {
    const event = new window.KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      ...extra,
    });
    await step(target, event);
    return event.defaultPrevented;
  };
  /** Clicks the drawn words, then opens them with Enter. */
  const open = async (id, x, y) => {
    await step(canvas, pointer("pointerdown", x, y));
    await step(canvas, pointer("pointerup", x, y));
    canvas.focus();
    await press(canvas, "Enter");
    assert.equal(field()?.getAttribute("data-object"), id, `${id} opens`);
  };
  try {
    for (const [id, x, y, words] of [
      ["f", 40, 16, "title: New words"],
      ["c", 700, 86, "label: New words"],
    ]) {
      await open(id, x, y);
      field().value = "New words";
      assert.equal(await press(field(), "Enter", { repeat: true }), true);
      assert.ok(field(), `${id}: an Enter held from opening ends nothing`);
      await press(field(), "Enter", { isComposing: true });
      assert.ok(field(), `${id}: an Enter for the input method ends nothing`);
      await press(field(), "Enter", { keyCode: 229 });
      assert.ok(field(), `${id}: nor does Safari's, told by its code alone`);
      const written = changes.length;
      assert.equal(await press(field(), "Enter"), true, `${id}: no line break`);
      assert.ok(!field(), `${id}: typing ended`);
      assert.equal(changes.length, written + 1, `${id}: one write`);
      assert.ok(changes.at(-1).includes(words), changes.at(-1));
      assert.ok(document.activeElement === canvas, "back on the board");
    }
    await open("n", 580, 400);
    assert.equal(await press(field(), "Enter"), false, "a note's line break");
    assert.ok(field(), "still typing");
  } finally {
    await done();
  }
});

test("craft review: a label with a line break opens on one line, and leaving it unchanged writes nothing", async () => {
  const board = () =>
    [
      "title: Two lines",
      "whiteboard: 1",
      "objects:",
      '  - { id: c, type: connector, from: { point: { x: 500, y: 100 } }, to: { point: { x: 900, y: 100 } }, label: "two\\nlines" }',
      "",
    ].join("\n");
  const { canvas, changes, step, keydown, done } = await mount(board);
  const field = () =>
    document.querySelector('[data-slot="whiteboard-text-field"]');
  const leave = () =>
    step(
      field(),
      new window.KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    );
  try {
    await step(canvas, pointer("pointerdown", 700, 100));
    await step(canvas, pointer("pointerup", 700, 100));
    canvas.focus();
    await keydown("Enter");
    assert.equal(field().value, "two lines");
    const written = changes.length;
    await leave();
    assert.equal(changes.length, written, "nothing written");
    await keydown("Enter");
    field().value = "pasted\nwords";
    await leave();
    assert.equal(changes.length, written + 1);
    assert.match(changes.at(-1), /label: "?pasted words"?/);
    // A paste shows on one line at once, the caret after it.
    await keydown("Enter");
    // As the browser sets it: React overlooks a value set on the element itself.
    Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      "value",
    ).set.call(field(), "one\ntwo words");
    field().setSelectionRange(4, 4);
    await step(field(), new window.Event("input", { bubbles: true }));
    assert.equal(field().value, "one two words");
    assert.equal(field().selectionEnd, 4);
    await leave();
    // Pasted lines are typed by the browser as one line, so its undo takes them back.
    await keydown("Enter");
    const typed = [];
    let takes = true;
    document.execCommand = (...args) => {
      typed.push(args);
      return takes;
    };
    const paste = async (text) => {
      const event = new window.Event("paste", {
        bubbles: true,
        cancelable: true,
      });
      event.clipboardData = { getData: () => text };
      await step(field(), event);
      return event.defaultPrevented;
    };
    assert.equal(await paste("\none\r\n  two\n"), true);
    assert.deepEqual(typed, [["insertText", false, "one two"]]);
    assert.equal(await paste(" one line "), false, "the browser's own paste");
    assert.equal(typed.length, 1);
    takes = false;
    assert.equal(await paste("a\nb"), false, "not typed: pasted as it is");
    await leave();
  } finally {
    delete document.execCommand;
    await done();
  }
});

test("craft review: leaving a note with Windows line breaks unchanged writes nothing", async () => {
  const board = () =>
    [
      "title: Two lines",
      "whiteboard: 1",
      "objects:",
      '  - { id: n, type: sticky, box: { x: 600, y: 60, w: 160, h: 160 }, text: "one\\r\\ntwo" }',
      "",
    ].join("\n");
  const { canvas, changes, step, keydown, done } = await mount(board);
  try {
    await step(canvas, pointer("pointerdown", 700, 100));
    await step(canvas, pointer("pointerup", 700, 100));
    canvas.focus();
    await keydown("Enter");
    const field = document.querySelector('[data-slot="whiteboard-text-field"]');
    assert.equal(field.value, "one\ntwo");
    const written = changes.length;
    await step(
      field,
      new window.KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    );
    assert.equal(changes.length, written, "nothing written");
  } finally {
    await done();
  }
});

test("craft review: the open field is set in board units and scaled by the camera, so its letters are the drawing's", async () => {
  const { canvas, step, keydown, done } = await mount();
  try {
    await step(canvas, pointer("pointerdown", 800, 800));
    await step(canvas, pointer("pointerup", 800, 800));
    canvas.focus();
    await keydown("-", { metaKey: true });
    const camera = canvas
      .querySelector('[data-slot="whiteboard-camera"]')
      .getAttribute("transform");
    const k = Number(camera.match(/scale\(([\d.]+)/)[1]);
    assert.ok(k < 1, camera);
    await keydown("Enter");
    const { style } = document.querySelector(
      '[data-slot="whiteboard-text-field"]',
    );
    assert.equal(style.fontSize, "16px");
    assert.equal(style.width, "100px");
    assert.ok(style.transform.endsWith(`scale(${k})`), style.transform);
    assert.equal(parseFloat(style.outlineWidth) * k, 2, "2 px on screen");
  } finally {
    await done();
  }
});

test("craft review: when typing scrolls the canvas to the caret, the camera moves instead", async () => {
  const { canvas, step, keydown, done } = await mount();
  const camera = () =>
    canvas
      .querySelector('[data-slot="whiteboard-camera"]')
      .getAttribute("transform")
      .match(/-?[\d.]+/g)
      .map(Number);
  try {
    await step(canvas, pointer("pointerdown", 800, 800));
    await step(canvas, pointer("pointerup", 800, 800));
    canvas.focus();
    await keydown("Enter");
    const [x, y, k] = camera();
    canvas.scrollLeft = 17;
    canvas.scrollTop = 5;
    await step(canvas, new window.Event("scroll"));
    assert.deepEqual([canvas.scrollLeft, canvas.scrollTop], [0, 0]);
    assert.deepEqual(camera(), [x - 17, y - 5, k]);
  } finally {
    await done();
  }
});

test("craft review: a dragged object's shadow is the theme's shadow ink, never the text colour", async () => {
  const { canvas, step, done } = await mount();
  try {
    await step(canvas, pointer("pointerdown", 800, 800));
    await step(canvas, pointer("pointermove", 830, 820));
    const lifted = canvas.querySelector("[data-lifted]");
    assert.equal(lifted?.getAttribute("data-object"), "n55");
    const style = lifted.getAttribute("style") ?? "";
    assert.match(style, /drop-shadow\(.*var\(--shadow-color\)/);
    // The foreground is near white in Dark: a shadow of it glows.
    assert.doesNotMatch(style, /--foreground/);
    await step(canvas, pointer("pointerup", 830, 820));
    assert.equal(canvas.querySelector("[data-lifted]"), null);
  } finally {
    await done();
  }
});

test("the tool row sits in the board bar's views slot, a named group, with no strip of its own", async () => {
  const { done } = await mount();
  const pane = document.querySelector('[data-slot="whiteboard-editor-pane"]');
  const slot = document.querySelector('[data-slot="asset-bar-slot-views"]');
  const row = slot.querySelector('[data-slot="whiteboard-tools"]');
  assert.ok(row, "the tool row is in the bar's slot");
  assert.equal(row.parentElement, slot, "an item of the slot's own row");
  assert.equal(slot.className, "contents", "the slot adds no box");
  assert.equal(
    pane.querySelector('[data-slot="whiteboard-tools"]'),
    null,
    "the pane draws no strip",
  );
  assert.equal(row.getAttribute("role"), "group");
  assert.equal(row.getAttribute("aria-label"), "Whiteboard tools");
  assert.equal(row.tagName, "DIV");
  // No second bar: the only header in the pane is the Outline panel's own title row.
  assert.deepEqual(
    [...pane.querySelectorAll("header, [data-asset-bar], [role=toolbar]")].map(
      (bar) => bar.getAttribute("data-slot"),
    ),
    ["document-panel-header"],
  );
  assert.ok(
    pane
      .querySelector('[data-slot="whiteboard-outline"]')
      .contains(pane.querySelector("header")),
  );
  assert.doesNotMatch(row.className, /\bh-header\b/, "no strip height");
  // Tab visits the buttons left to right: every tool is a button in the page's tab order.
  assert.deepEqual(
    [...row.querySelectorAll("button")].map((b) => [
      b.dataset.tool ?? b.dataset.slot,
      b.tabIndex,
    ]),
    [
      "select",
      "hand",
      "sticky",
      "text",
      "shape",
      "connector",
      "layout",
      "pen",
      "eraser",
      "whiteboard-undo",
      "whiteboard-redo",
    ].map((t) => [t, 0]),
  );
  // The Outline toggle sits in the actions slot.
  assert.ok(
    document
      .querySelector('[data-slot="asset-bar-slot-actions"]')
      .querySelector('[data-slot="whiteboard-outline-toggle"]'),
  );
  await done();
});

const slot = (name) => document.querySelector(`[data-slot="${name}"]`);
/** A pointer's click (`detail` 1), or the click of Enter and Space on a button (0). */
const clicked = (detail) =>
  new window.MouseEvent("click", { bubbles: true, cancelable: true, detail });

test("craft review: Undo and Redo end the tool row and step the history", async () => {
  const { canvas, changes, step, keydown, done } = await mount();
  try {
    const undo = slot("whiteboard-undo");
    const redo = slot("whiteboard-redo");
    assert.equal(undo.getAttribute("aria-label"), "Undo");
    assert.equal(redo.getAttribute("aria-label"), "Redo");
    const off = () =>
      [undo, redo].map((b) => b.getAttribute("aria-disabled") === "true");
    assert.deepEqual(off(), [true, true], "nothing to undo or redo yet");
    assert.ok(!undo.disabled && !redo.disabled, "an off button keeps focus");
    await step(undo, clicked(1));
    assert.equal(changes.length, 0, "an off button does nothing");

    await step(canvas, pointer("pointerdown", 800, 800));
    await step(canvas, pointer("pointerup", 800, 800));
    await keydown("ArrowRight");
    const moved = changes.at(-1);
    assert.match(moved, /id: n55, type: sticky, box: \{ x: 758,/);
    assert.deepEqual(off(), [false, true]);

    // A pointer's click gives focus back to the canvas, where the keys act.
    undo.focus();
    await step(undo, clicked(1));
    assert.equal(changes.at(-1), bigBoard(), "undone byte for byte");
    assert.deepEqual(off(), [true, false]);
    assert.equal(document.activeElement, canvas);

    // A key's click leaves focus on the button, so it can be pressed again.
    redo.focus();
    await step(redo, clicked(0));
    assert.equal(changes.at(-1), moved, "redone");
    assert.deepEqual(off(), [false, true]);
    assert.equal(document.activeElement, redo);
  } finally {
    await done();
  }
});

test("craft review: the editor's zoom control zooms, goes to 100%, stops at its limits, and a pan does not render it", async () => {
  const { canvas, step, done } = await mount();
  try {
    const scale = () =>
      Number(
        /scale\(([\d.]+)\)/.exec(
          slot("whiteboard-camera").getAttribute("data-transform"),
        )[1],
      );
    const percent = slot("whiteboard-zoom-percent");
    const zoomIn = slot("whiteboard-zoom-in");
    const zoomOut = slot("whiteboard-zoom-out");
    assert.equal(slot("whiteboard-zoom").getAttribute("aria-label"), "Zoom");
    assert.equal(percent.textContent, "100%");
    assert.deepEqual(await step(zoomIn, clicked(1)), ["overlay", "zoom"]);
    assert.equal(scale(), 1.25);
    assert.equal(percent.textContent, "125%");
    assert.equal(percent.getAttribute("aria-label"), "125%, Zoom to 100%");
    assert.equal(
      document.activeElement,
      canvas,
      "a pointer's click: the board",
    );

    const pan = new window.WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      deltaY: 40,
    });
    assert.ok(!(await step(canvas, pan)).includes("zoom"), "a pan: no render");

    percent.focus();
    await step(percent, clicked(0));
    assert.equal(scale(), 1);
    assert.equal(document.activeElement, percent, "a key's click: stays");

    for (let n = 0; n < 12; n += 1) await step(zoomIn, clicked(1));
    assert.equal(scale(), 4);
    assert.equal(zoomIn.getAttribute("aria-disabled"), "true");
    assert.equal(zoomOut.getAttribute("aria-disabled"), null);
    for (let n = 0; n < 20; n += 1) await step(zoomOut, clicked(1));
    assert.equal(scale(), 0.1);
    assert.equal(zoomOut.getAttribute("aria-disabled"), "true");
    assert.ok(!zoomOut.disabled, "an off button keeps focus");
  } finally {
    await done();
  }
});

test("craft review: the count of a multi-selection stands off the board's objects and shows past one", async () => {
  const { canvas, step, keydown, done } = await mount();
  try {
    const count = slot("whiteboard-selection-count");
    assert.ok(canvas.contains(count));
    assert.ok(
      !slot("whiteboard-overlay").contains(count),
      "not placed at the selection, over the words there",
    );
    assert.equal(count.parentElement, slot("whiteboard-status").parentElement);
    assert.equal(count.style.display, "none");
    await step(canvas, pointer("pointerdown", 800, 800));
    await step(canvas, pointer("pointerup", 800, 800));
    assert.equal(count.style.display, "none", "one object: no count");
    await keydown("a", { metaKey: true });
    assert.equal(count.style.display, "");
    assert.equal(count.textContent, "100 selected");
  } finally {
    await done();
  }
});

test("craft review: the hover outline stands outside the object's own line, at every zoom", async () => {
  const { canvas, step, done } = await mount();
  try {
    const hover = slot("whiteboard-hover");
    const move = (x, y) =>
      step(canvas, pointer("pointermove", x, y, { buttons: 0 }));
    const at = () => [
      hover.style.transform,
      hover.style.width,
      hover.style.height,
    ];
    // n55 is (750, 750) to (850, 850); its line is 2 units wide, half of it outside: 3 px and 1 unit.
    await move(800, 800);
    assert.deepEqual(at(), ["translate(746px, 746px)", "108px", "108px"]);
    // At 400% the line is 4 px outside the box: the gap grows with it.
    for (let n = 0; n < 12; n += 1)
      await step(slot("whiteboard-zoom-in"), clicked(1));
    await move(10, 10);
    const width = parseFloat(hover.style.width);
    assert.equal(width, 100 * 4 + 2 * (3 + 4));
  } finally {
    await done();
  }
});

test("craft review: while a text is typed the selection shows no resize handles", async () => {
  const { canvas, step, keydown, done } = await mount();
  try {
    await step(canvas, pointer("pointerdown", 800, 800));
    await step(canvas, pointer("pointerup", 800, 800));
    canvas.focus();
    assert.equal(canvas.dataset.typing, undefined);
    await keydown("Enter");
    assert.equal(canvas.dataset.typing, "true");
    assert.match(canvas.className, /(^| )group\/board( |$)/);
    for (const handle of document.querySelectorAll("[data-handle]"))
      assert.match(
        handle.className,
        /(^| )group-data-\[typing=true\]\/board:hidden( |$)/,
      );
    await step(
      slot("whiteboard-text-field"),
      new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    assert.equal(canvas.dataset.typing, undefined);
  } finally {
    await done();
  }
});

test("a double-click on empty canvas adds a sticky with the caret in it", async () => {
  const { canvas, changes, step, done } = await mount();
  await step(canvas, pointer("dblclick", 9000, 9000));
  assert.equal(changes.length, 1, "one write");
  const field = document.querySelector('[data-slot="whiteboard-text-field"]');
  assert.ok(field, "the text field is open");
  assert.equal(document.activeElement, field, "the caret is in it");
  assert.equal(field.value, "");
  const id = field.getAttribute("data-object");
  assert.doesNotMatch(bigBoard(), new RegExp(`id: ${id}\\b`), "a new object");
  assert.match(changes[0], new RegExp(`id: ${id}\\n\\s+type: sticky`));
  await done();
});

test("holding Space gives the Hand; letting go or leaving the canvas takes it back", async () => {
  const { canvas, keydown, step, done } = await mount();
  canvas.focus();
  const before = canvas.style.cursor;
  assert.notEqual(before, "grab");
  await keydown(" ");
  assert.equal(canvas.style.cursor, "grab", "Space down: the Hand");
  assert.equal(canvas.getAttribute("data-tool"), "select", "the tool stays");
  await step(
    canvas,
    new window.KeyboardEvent("keyup", { key: " ", bubbles: true }),
  );
  assert.equal(canvas.style.cursor, before, "Space up: back");
  await keydown(" ");
  assert.equal(canvas.style.cursor, "grab");
  await act(async () => canvas.blur());
  assert.equal(canvas.style.cursor, before, "leaving the canvas: back");
  await done();
});

test("carry-over d: a drag frame computes the scene of the moved objects and their bound connectors, not the board", async () => {
  const { canvas, step, done } = await mount();
  const counts = [];
  sceneProbe.on = (n) => counts.push(n);
  // n55: no connector is bound to it.
  await step(canvas, pointer("pointerdown", 800, 800));
  await step(canvas, pointer("pointermove", 820, 810));
  await step(canvas, pointer("pointermove", 830, 815));
  assert.ok(counts.length >= 2, "each frame computes a scene");
  assert.ok(
    counts.every((n) => n === 1),
    `one object per frame, not 100: ${counts}`,
  );
  await step(canvas, pointer("pointerup", 830, 815));
  // s0 (0, 0 to 100, 100): c0 and c9 are bound to it, and their other ends are s1 and s9.
  counts.length = 0;
  await step(canvas, pointer("pointerdown", 50, 50));
  await step(canvas, pointer("pointermove", 70, 60));
  await step(canvas, pointer("pointermove", 80, 65));
  assert.ok(
    counts.every((n) => n === 5),
    `s0, c0, c9, s1 and s9 per frame: ${counts}`,
  );
  await step(canvas, pointer("pointerup", 80, 65));
  sceneProbe.on = null;
  await done();
});

test("carry-over b: a connector bound at both ends keeps its outline and shows no handles", async () => {
  const { canvas, step, done } = await mount();
  const visible = () =>
    [...document.querySelectorAll("[data-handle]")].filter(
      (handle) => handle.style.visibility !== "hidden",
    ).length;
  const selection = document.querySelector(
    '[data-slot="whiteboard-selection"]',
  );
  // c0 runs from s0's right (100, 50) to s1's left (150, 50).
  await step(canvas, pointer("pointerdown", 125, 50));
  await step(canvas, pointer("pointerup", 125, 50));
  assert.equal(selection.getAttribute("data-count"), "1");
  assert.notEqual(selection.style.visibility, "hidden", "the outline stays");
  assert.equal(visible(), 0, "no handles");
  // A sticky resizes: its handles show.
  await step(canvas, pointer("pointerdown", 800, 800));
  await step(canvas, pointer("pointerup", 800, 800));
  assert.equal(visible(), 8);
  await done();
});

test("E16: a new object fades in over --duration-fast, and under reduced motion nothing animates", async () => {
  const calls = [];
  window.Element.prototype.animate = function (frames, options) {
    calls.push({ id: this.getAttribute("data-object"), frames, options });
    return { cancel() {}, finished: Promise.resolve() };
  };
  try {
    const { canvas, step, keydown, done } = await mount();
    canvas.focus();
    await keydown("r");
    await step(canvas, pointer("pointerdown", 2000, 2000));
    await step(canvas, pointer("pointerup", 2000, 2000));
    assert.equal(calls.length, 1, "the new shape fades in once");
    assert.deepEqual(calls[0].frames, [{ opacity: 0 }, { opacity: 1 }]);
    assert.equal(calls[0].options.duration, 120, "--duration-fast");
    // A drag animates nothing.
    calls.length = 0;
    await step(canvas, pointer("pointerdown", 2000, 2000));
    await step(canvas, pointer("pointermove", 2030, 2020));
    await step(canvas, pointer("pointerup", 2030, 2020));
    assert.equal(calls.length, 0);

    document.documentElement.setAttribute("data-motion-pref", "reduced");
    await keydown("n");
    await step(canvas, pointer("pointerdown", 2600, 2000));
    await step(canvas, pointer("pointerup", 2600, 2000));
    assert.equal(calls.length, 0, "reduced motion: no fade");
    // The board's own elements carry no CSS transition or animation of their own.
    for (const element of canvas.querySelectorAll("*")) {
      const classes = element.getAttribute("class") ?? "";
      assert.doesNotMatch(
        classes,
        /(^| )(transition|animate-|duration-)/,
        classes,
      );
      assert.equal(element.style.transition ?? "", "");
      assert.equal(element.style.animation ?? "", "");
    }
    await done();
  } finally {
    document.documentElement.removeAttribute("data-motion-pref");
    delete window.Element.prototype.animate;
  }
});

// ── L1: the selection's ink is the ring token, readable on the canvas ──────────────────────────

const TOKENS = `${root}node_modules/@elabs-ai/components-tokens/dist/themes`;
/** `--name`'s value in a theme file, following `var(--other)` within the same file. */
function token(css, name) {
  const value = new RegExp(`--${name}:\\s*([^;]+);`).exec(css)?.[1].trim();
  assert.ok(value, `--${name} is set`);
  const alias = /^var\(--([a-z-]+)\)$/.exec(value);
  return alias ? token(css, alias[1]) : value;
}
const oklab = (value) => {
  const [L, C, h] = /^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)$/
    .exec(value)
    .slice(1)
    .map(Number);
  return [
    L,
    C * Math.cos((h * Math.PI) / 180),
    C * Math.sin((h * Math.PI) / 180),
  ];
};
function luminance([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clamp = (v) => Math.min(1, Math.max(0, v));
  return (
    0.2126 * clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s) +
    0.7152 * clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s) +
    0.0722 * clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
  );
}
const contrast = (x, y) => {
  const [hi, lo] = [luminance(x), luminance(y)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
};

test("the selection outline, handles and marquee draw with the ring token, past 3:1 on the canvas in Light and Dark", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  await act(async () =>
    view.render(h(WhiteboardEditor, { text: bigBoard(), onChange: () => {} })),
  );
  const overlay = document.querySelector('[data-slot="whiteboard-overlay"]');
  // The ink is the canvas's, which the overlay inherits (the focus frame and text field share it).
  const ink = document
    .querySelector('[data-slot="whiteboard-editor"]')
    .style.getPropertyValue("--wb-selection");
  assert.equal(overlay.style.getPropertyValue("--wb-selection"), "");
  const mixed =
    /^color-mix\(in oklab, var\(--ring\) (\d+)%, var\(--foreground\)\)$/.exec(
      ink,
    );
  assert.ok(mixed, `the selection ink is drawn from the ring token: ${ink}`);
  const lines = [
    ...document.querySelectorAll(
      '[data-slot="whiteboard-hover"], [data-slot="whiteboard-marquee"], [data-slot="whiteboard-selection"], [data-handle]',
    ),
  ];
  assert.equal(lines.length, 11);
  for (const line of lines) {
    const classes = line.getAttribute("class");
    assert.match(classes, /(^| )border-\(--wb-selection\)( |$)/, classes);
    assert.doesNotMatch(classes, /primary/, classes);
  }
  const chip = document.querySelector(
    '[data-slot="whiteboard-selection-count"]',
  );
  // The accent fill is Done's: the count wears the raised surface.
  assert.match(
    chip.getAttribute("class"),
    /bg-surface-elevated .*text-foreground/,
  );
  assert.doesNotMatch(chip.getAttribute("class"), /primary/);
  await act(async () => view.unmount());
  host.remove();

  const share = Number(mixed[1]) / 100;
  // Carry-over c: the published tokens and the neutral pack's own themes (what hosted Atlas loads).
  const themes = ["light", "dark"].flatMap((theme) => [
    [theme, `${TOKENS}/${theme}.css`],
    [`neutral ${theme}`, `${root}pack/neutral/theme/${theme}.css`],
  ]);
  for (const [theme, file] of themes) {
    const css = readFileSync(file, "utf8");
    const ring = oklab(token(css, "ring"));
    const foreground = oklab(token(css, "foreground"));
    const line = ring.map((v, i) => v * share + foreground[i] * (1 - share));
    for (const ground of ["canvas", "background"])
      assert.ok(
        contrast(line, oklab(token(css, ground))) >= 3,
        `${theme}: the selection line on --${ground} is ${contrast(line, oklab(token(css, ground))).toFixed(2)}:1`,
      );
    const chipText = contrast(
      foreground,
      oklab(token(css, "surface-elevated")),
    );
    assert.ok(
      chipText >= 4.5,
      `${theme}: the chip's words on its fill are ${chipText.toFixed(2)}:1`,
    );
  }
});

// ── The focus frame and the text field draw with the selection's ink ───────────────────────────

/** The ink's share of the ring token, read from a `--wb-selection` value. */
function inkShare(ink) {
  const mixed =
    /^color-mix\(in oklab, var\(--ring\) (\d+)%, var\(--foreground\)\)$/.exec(
      ink,
    );
  assert.ok(mixed, `the ink is drawn from the ring token: ${ink}`);
  return Number(mixed[1]) / 100;
}

test("the canvas's and the view's focus frames and the text field's outline draw with --wb-selection, past 3:1 in Light and Dark", async () => {
  const { WhiteboardView } = (
    await runnerImport(`${root}src/whiteboard/whiteboard-view.tsx`, {
      server: { fs: { strict: false } },
    })
  ).module;
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  let controller = null;
  await act(async () =>
    view.render(
      h(WhiteboardEditor, {
        text: bigBoard(),
        onChange: () => {},
        onReady: (made) => {
          controller = made;
        },
      }),
    ),
  );
  const canvas = document.querySelector('[data-slot="whiteboard-editor"]');
  const editorInk = canvas.style.getPropertyValue("--wb-selection");
  const share = inkShare(editorInk);
  const frame = (element) => {
    const classes = element.getAttribute("class");
    assert.match(
      classes,
      /(^| )focus-visible:ring-\(--wb-selection\)( |$)/,
      classes,
    );
    assert.doesNotMatch(classes, /focus-visible:ring-ring( |$)/, classes);
  };
  frame(canvas);

  // The open text field (a sticky's) outlines itself with the same ink, inherited from the canvas.
  await act(async () => controller.beginText("n10"));
  const field = document.querySelector('[data-slot="whiteboard-text-field"]');
  assert.ok(field, "the text field opens");
  assert.ok(canvas.contains(field), "the field inherits the canvas's ink");
  const fieldClasses = field.getAttribute("class");
  assert.match(fieldClasses, /(^| )outline-\(--wb-selection\)( |$)/);
  assert.doesNotMatch(fieldClasses, /(^| )outline-ring( |$)/);
  await act(async () => view.unmount());

  // The read-only view defines the same ink itself and frames its focus with it.
  const reader = createRoot(host);
  await act(async () =>
    reader.render(
      h(WhiteboardView, { state: { status: "ready", text: bigBoard() } }),
    ),
  );
  const board = document.querySelector('[data-slot="whiteboard-view"]');
  assert.ok(board, "the view mounts");
  assert.equal(board.style.getPropertyValue("--wb-selection"), editorInk);
  frame(board);
  await act(async () => reader.unmount());
  host.remove();

  // Carry-over: the focus frame (2 px) on the canvas, Light and Dark, tokens and the neutral pack.
  const themes = ["light", "dark"].flatMap((theme) => [
    [theme, `${TOKENS}/${theme}.css`],
    [`neutral ${theme}`, `${root}pack/neutral/theme/${theme}.css`],
  ]);
  for (const [theme, file] of themes) {
    const css = readFileSync(file, "utf8");
    const ring = oklab(token(css, "ring"));
    const foreground = oklab(token(css, "foreground"));
    const ground = oklab(token(css, "canvas"));
    const focus = ring.map((v, i) => v * share + foreground[i] * (1 - share));
    assert.ok(
      contrast(focus, ground) >= 3,
      `${theme}: the focus frame on the canvas is ${contrast(focus, ground).toFixed(2)}:1`,
    );
    // The ring token alone is what the frame drew before: it fails on light paper.
    if (theme.endsWith("light"))
      assert.ok(
        contrast(ring, ground) < 3,
        `${theme}: the ring alone is ${contrast(ring, ground).toFixed(2)}:1`,
      );
  }
});
