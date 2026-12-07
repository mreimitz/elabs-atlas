/**
 * DG-534 craft review: a board's words and the field they are typed in share one layout
 * (`src/whiteboard/board-text.ts`). The field's first line lies where the board draws it, for every
 * kind with words; lines break by the letters' real widths and where the browser breaks the
 * field's (here a stand-in for its layout; `whiteboardEditWalk`, "Words", has the real one); and the
 * drawn title and label are where a click finds the frame and the connector.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// One module graph, so the view and the test read the same widths.
const vite = await ssrTestServer(root, { server: { watch: null } });
test.after(() => vite.close());
const words = await vite.ssrLoadModule("/src/whiteboard/board-text.ts");
const { SceneShape } = await vite.ssrLoadModule(
  "/src/whiteboard/whiteboard-view.tsx",
);
const { clickSelection } = await vite.ssrLoadModule(
  "/src/whiteboard/editor/editor-commands.ts",
);
const { textObjectAt } = await vite.ssrLoadModule(
  "/src/whiteboard/editor/editor-tools.ts",
);

const box = { x: 40, y: 60, w: 160, h: 160 };
const colors = { fill: "var(--a)", stroke: "var(--b)" };
const LONG = "Latency budget is 200 ms for every write that passes the API";
const LIST = "Steps:\n  - first item\n  - second item";
const items = {
  sticky: (text) => ({ kind: "sticky", id: "a", box, text, ...colors }),
  text: (text) => ({ kind: "text", id: "a", box, text, color: "var(--c)" }),
  shape: (label) => ({
    kind: "shape",
    id: "a",
    box,
    shape: "rect",
    label,
    dash: null,
    ...colors,
  }),
  frame: (title) => ({ kind: "frame", id: "a", box, title, ...colors }),
  connector: (label) => ({
    kind: "connector",
    id: "a",
    from: { x: 0, y: 100 },
    to: { x: 300, y: 100 },
    label,
    dash: null,
    arrowStart: false,
    arrowEnd: true,
    stroke: "var(--b)",
  }),
};

/** The drawn text: its first baseline, its x, its size, weight, colour and lines. */
function drawn(item) {
  const html = renderToStaticMarkup(createElement(SceneShape, { item }));
  const text = html.match(/<text[\s\S]*<\/text>/)[0];
  const open = text.match(/<text[^>]*>/)[0];
  const spans = [...text.matchAll(/<tspan([^>]*)>([^<]*)<\/tspan>/g)];
  const place = spans.length ? spans[0][1] : open;
  const number = (from, name) =>
    Number(from.match(new RegExp(`[\\s";]${name}[=:]"?([-\\d.]+)`))[1]);
  return {
    x: number(place, "x"),
    baseline: number(place, "y"),
    size: number(open, "font-size"),
    weight: /font-weight/.test(open) ? number(open, "font-weight") : 400,
    color: open.match(/[";]fill:([^;"]+)/)[1],
    whiteSpace: open.match(/[";]white-space:([^;"]+)/)?.[1],
    rendering: open.match(/[";]text-rendering:([^;"]+)/)?.[1],
    xs: spans.map((span) => number(span[1], "x")),
    lines: spans.length
      ? spans.map((span) => span[2])
      : [text.replace(/<[^>]*>/g, "")],
  };
}

for (const [kind, make] of Object.entries(items))
  for (const text of [
    "API",
    "calls  the  API",
    ...(kind === "frame" ? [] : [LONG]),
    ...(kind === "frame" || kind === "connector" ? [] : [LIST]),
  ])
    test(`a ${kind}'s field lies over its drawn words ("${text.slice(0, 7)}")`, () => {
      const item = make(text);
      const on = drawn(item);
      const field = words.fieldLayout(item, text);
      const baseline = field.box.y + field.padTop + field.size;
      assert.ok(
        Math.abs(baseline - on.baseline) < 0.001,
        `first line at ${baseline}, drawn at ${on.baseline}`,
      );
      const x = field.centred
        ? field.box.x + field.box.w / 2
        : field.box.x + field.padX;
      assert.ok(Math.abs(x - on.x) < 0.001, `x ${x}, drawn at ${on.x}`);
      assert.deepEqual(
        [field.size, field.weight, field.color],
        [on.size, on.weight, on.color],
      );
      assert.equal(on.whiteSpace, "pre", "its spaces are drawn as typed");
      assert.equal(on.rendering, "geometricPrecision", "as wide at every zoom");
      // The same room for a line, so the same breaks.
      if (!field.single)
        assert.deepEqual(
          words.wrapLines(
            text,
            field.box.w - field.padX * 2,
            field.size,
            Infinity,
          ),
          on.lines,
        );
    });

test("the field grows with its lines; a shape's first stays where it is drawn", () => {
  const many = Array(14).fill("line").join("\n");
  const sticky = words.fieldLayout(items.sticky(""), many);
  assert.equal(sticky.box.y, box.y);
  assert.ok(sticky.box.h >= 14 * 16 * 1.3 + 24, `${sticky.box.h} high`);
  const shape = words.fieldLayout(items.shape(""), many);
  // The shape draws eight lines, centred on it; the field holds all 14 from the same first line.
  const on = drawn(items.shape(many));
  assert.equal(on.lines.length, 8);
  const first = shape.box.y + shape.padTop;
  assert.ok(Math.abs(first + 16 - on.baseline) < 0.001, `${first}`);
  assert.ok(shape.box.y + shape.box.h >= first + 14 * 16 * 1.3 - 0.001);
  // Empty: one line's room in the middle, where the first letter will be.
  const empty = words.fieldLayout(items.shape(""), "");
  assert.ok(Math.abs(empty.padTop - (160 - 20.8) / 2) < 0.001);
});

test("the ellipsis of a shape's last line moves none of its words", () => {
  const many = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join("\n");
  const on = drawn(items.shape(many));
  assert.equal(on.lines.at(-1), "line 8…");
  const middle = box.x + box.w / 2;
  assert.deepEqual(on.xs.slice(0, -1), Array(7).fill(middle));
  // Where the line starts, whole in the field and cut on the board.
  const whole = middle - words.textWidth("line 8") / 2;
  const cut = on.xs.at(-1) - words.textWidth("line 8…") / 2;
  assert.ok(Math.abs(whole - cut) < 0.001, `${cut}, in the field ${whole}`);
  // Eight lines that all fit, and a note, have nothing to move.
  const eight = drawn(items.shape(Array(8).fill("line").join("\n")));
  assert.deepEqual(eight.xs, Array(8).fill(middle));
  const note = drawn(items.sticky(many));
  assert.deepEqual(new Set(note.xs), new Set([box.x + 12]));
});

test("a box too narrow for its padding gives its words the room", () => {
  for (const kind of ["sticky", "text", "shape"])
    for (const w of [8, 20, 30, 48, 160]) {
      const item = { ...items[kind]("10"), box: { x: 0, y: 0, w, h: 20 } };
      const field = words.fieldLayout(item, "10");
      const room = field.box.w - field.padX * 2;
      assert.equal(room, w <= 24 ? w : Math.max(24, w - 24), `${kind} ${w}`);
      const on = drawn(item);
      assert.deepEqual(on.lines, w < 20 ? ["1", "0"] : ["10"], `${kind} ${w}`);
      assert.equal(on.x, field.centred ? w / 2 : field.padX);
    }
});

test("lines keep their spaces, and break inside a word only when it is too long alone", () => {
  // Without a canvas a character is 8.8 units wide: ten to a line of 90.
  assert.deepEqual(words.wrapLines("to abcdefghijklmnop z", 90), [
    "to",
    "abcdefghij",
    "klmnop z",
  ]);
  assert.deepEqual(words.wrapLines("  a  b   cdefgh", 90), [
    "  a  b",
    "cdefgh",
  ]);
  // A no-break space holds its words together.
  assert.deepEqual(words.wrapLines("takes 200\u00a0ms", 90), [
    "takes",
    "200\u00a0ms",
  ]);
  assert.deepEqual(words.wrapLines("a\n\nb", 90), ["a", "", "b"]);
});

test("a tall note shows every line it has room for", () => {
  const twelve = Array.from({ length: 12 }, (_, i) => `line ${i}`);
  const note = { ...items.sticky(twelve.join("\n")), box: { ...box, h: 300 } };
  assert.deepEqual(drawn(note).lines, twelve);
  const cut = drawn(items.sticky(twelve.join("\n"))).lines;
  assert.equal(cut.length, 8);
  assert.match(cut[7], /…$/);
});

test("a click on a frame's drawn title or a connector's drawn label finds it", () => {
  const objects = [
    { id: "f", type: "frame", title: "Ingest", box, members: [] },
    {
      id: "c",
      type: "connector",
      from: { point: { x: 400, y: 100 } },
      to: { point: { x: 700, y: 100 } },
      label: "calls",
    },
  ];
  const board = { title: "b", whiteboard: 1, objects };
  const title = drawn(items.frame("Ingest"));
  const onTitle = { x: title.x + 4, y: title.baseline - title.size / 3 };
  assert.deepEqual(clickSelection(board, onTitle).ids, ["f"]);
  const ends = { from: { x: 400, y: 100 }, to: { x: 700, y: 100 } };
  const label = drawn({ ...items.connector("calls"), ...ends });
  const onLabel = { x: label.x, y: label.baseline - label.size / 2 };
  assert.deepEqual(clickSelection(board, onLabel).ids, ["c"]);
  assert.equal(textObjectAt(board, onLabel), "c");
  // Beside the label, as high above the line, is empty canvas.
  const beside = { x: label.x + 60, y: onLabel.y };
  assert.deepEqual(clickSelection(board, beside).ids, []);
  assert.equal(textObjectAt(board, beside), null);
  // A picture on top of the label keeps it closed.
  const picture = {
    id: "p",
    type: "image",
    box: { x: label.x - 40, y: onLabel.y - 40, w: 80, h: 80 },
  };
  const covered = { ...board, objects: [...objects, picture] };
  assert.deepEqual(clickSelection(covered, onLabel).ids, ["p"]);
  assert.equal(textObjectAt(covered, onLabel), null);
});

test("a title or label with a line break in its source is drawn and typed on one line", () => {
  for (const make of [items.frame, items.connector]) {
    assert.deepEqual(drawn(make("calls \n  it")).lines, ["calls it"]);
    assert.deepEqual(
      words.fieldLayout(make(""), "calls \n  it").box,
      words.fieldLayout(make(""), "calls it").box,
    );
  }
});

test("a title longer than its frame is cut at the frame's edge", () => {
  const [line] = drawn(items.frame("A title far longer than its frame")).lines;
  assert.match(line, /^A title.*…$/);
  assert.ok(words.textWidth(line, 14, 600) <= 160 - 24 + 0.01);
  // Typed in full, so the field never scrolls it aside; over the canvas where it leaves the frame.
  const title = "A title far longer than its frame";
  const field = words.fieldLayout(items.frame(title), title);
  assert.ok(field.box.w - 24 > words.textWidth(title, 14, 600), "room for all");
  assert.equal(field.ground, true);
  assert.equal(words.fieldLayout(items.frame("API"), "API").ground, false);
});

test("lines break by the page font's own widths, and again once a late font has loaded", async () => {
  const before = {
    OffscreenCanvas: globalThis.OffscreenCanvas,
    document: globalThis.document,
    getComputedStyle: globalThis.getComputedStyle,
  };
  let perCharacter = 4;
  const used = new Set();
  let precision;
  globalThis.OffscreenCanvas = class {
    getContext() {
      return {
        set font(value) {
          used.add(value);
        },
        set textRendering(value) {
          precision = value;
        },
        measureText: (text) => ({ width: text.length * perCharacter }),
      };
    }
  };
  globalThis.document = { body: {}, fonts: new EventTarget() };
  globalThis.getComputedStyle = () => ({ fontFamily: "Page Sans" });
  try {
    // A fresh module: widths are remembered from the first one measured.
    vite.moduleGraph.invalidateAll();
    const fresh = await vite.ssrLoadModule("/src/whiteboard/board-text.ts");
    assert.deepEqual(fresh.wrapLines("Latency budget is 200 ms", 136), [
      "Latency budget is 200 ms",
    ]);
    assert.deepEqual([...used], ["400 16px Page Sans"]);
    assert.equal(precision, "geometricPrecision", "as the words are drawn");
    let told = 0;
    const stop = fresh.subscribeFonts(() => (told += 1));
    perCharacter = 8;
    globalThis.document.fonts.dispatchEvent(new Event("loadingdone"));
    assert.equal(told, 1, "whoever drew text hears of it");
    assert.deepEqual(fresh.wrapLines("Latency budget is 200 ms", 136), [
      "Latency budget is",
      "200 ms",
    ]);
    stop();
    globalThis.document.fonts.dispatchEvent(new Event("loadingdone"));
    assert.equal(told, 1, "and no longer after it left");
  } finally {
    Object.assign(globalThis, before);
  }
});

test("a text too wide for one line breaks where the browser's layout breaks it", async () => {
  const names = ["OffscreenCanvas", "document", "getComputedStyle", "Range"];
  const before = names.map((name) => [name, globalThis[name]]);
  // A layout that breaks only after "~" and a soft hyphen, as no rule of ours does; lines are `size` * 2 apart.
  let reads = 0;
  const node = { text: "" };
  const block = {
    style: {},
    dataset: {},
    isConnected: true,
    setAttribute() {},
    get firstChild() {
      return node.text ? node : null;
    },
    set textContent(text) {
      node.text = text;
    },
  };
  globalThis.Range = class {
    setStart(_, offset) {
      this.offset = offset;
    }
    setEnd() {}
    getClientRects() {
      reads += 1;
      // The spaces after a break still hang on the line before it.
      const upTo = node.text.slice(0, this.offset + 1);
      const line = upTo.split(/(?:~ *|\u00ad)(?=[^ ])/).length - 1;
      return [{ top: 7 + line * 2 * parseFloat(block.style.fontSize) }];
    }
  };
  globalThis.OffscreenCanvas = class {
    getContext() {
      return { measureText: (text) => ({ width: text.length * 8 }) };
    }
  };
  globalThis.document = {
    body: { append() {} },
    fonts: new EventTarget(),
    createElement: () => block,
    createRange: () => new globalThis.Range(),
  };
  globalThis.getComputedStyle = () => ({ fontFamily: "Page Sans" });
  try {
    vite.moduleGraph.invalidateAll();
    const fresh = await vite.ssrLoadModule("/src/whiteboard/board-text.ts");
    assert.deepEqual(fresh.wrapLines("a b~c d  ~e f~", 80), [
      "a b~",
      "c d  ~",
      "e f~",
    ]);
    assert.equal(block.style.width, "80px");
    assert.equal(block.style.textRendering, "geometricPrecision");
    // At a wrap, spaces hang and a soft hyphen shows; inside a line spaces stay.
    assert.deepEqual(fresh.wrapLines("a  b~  c\u00add  e f", 80), [
      "a  b~",
      "c\u2010",
      "d  e f",
    ]);
    const first = reads;
    assert.ok(first > 0);
    fresh.wrapLines("a b~c d  ~e f~", 80);
    assert.equal(reads, first, "remembered");
    globalThis.document.fonts.dispatchEvent(new Event("loadingdone"));
    fresh.wrapLines("a b~c d  ~e f~", 80);
    assert.ok(reads > first, "and read again after a late font");
    // One line that fits needs no layout; one that only just fits is the page's to break.
    const again = reads;
    assert.deepEqual(fresh.wrapLines("a~b", 80), ["a~b"]);
    assert.equal(reads, again);
    assert.deepEqual(fresh.wrapLines("a~b", 24), ["a~", "b"]);
    assert.deepEqual(fresh.wrapLines("a b~c d~e f~g h", 80, 16, 2), [
      "a b~",
      "c d~…",
    ]);
  } finally {
    for (const [name, value] of before)
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
  }
});

test("under reduced motion a text breaks at its own width, not at the one measured before it", async () => {
  const names = ["OffscreenCanvas", "document", "getComputedStyle", "Range"];
  const before = names.map((name) => [name, globalThis[name]]);
  let text = "";
  // As a browser with a transition on all properties: a size or width set now counts from the next
  // frame on, so a block that is read at once still has the one before. The first has none before.
  const laidOut = {};
  const style = {};
  const layOut = () => {
    for (const name of ["width", "fontSize"])
      if (style.transitionProperty === "none" || laidOut[name] === undefined)
        laidOut[name] = parseFloat(style[name]);
  };
  const block = {
    style,
    dataset: {},
    isConnected: true,
    setAttribute() {},
    get firstChild() {
      return text ? {} : null;
    },
    set textContent(value) {
      text = value;
    },
  };
  // Every letter is half the type size wide, and a line breaks at any of them.
  globalThis.Range = class {
    setStart(_, offset) {
      this.offset = offset;
    }
    setEnd() {}
    getClientRects() {
      layOut();
      const perLine = Math.floor(laidOut.width / (laidOut.fontSize / 2));
      const line = Math.floor(this.offset / perLine);
      return [{ top: line * 2 * laidOut.fontSize }];
    }
  };
  globalThis.OffscreenCanvas = class {
    getContext() {
      return { measureText: (line) => ({ width: line.length * 8 }) };
    }
  };
  globalThis.document = {
    body: { append() {} },
    fonts: new EventTarget(),
    createElement: () => block,
    createRange: () => new globalThis.Range(),
  };
  globalThis.getComputedStyle = () => ({ fontFamily: "Page Sans" });
  try {
    vite.moduleGraph.invalidateAll();
    const fresh = await vite.ssrLoadModule("/src/whiteboard/board-text.ts");
    assert.deepEqual(fresh.wrapLines("abcdefgh", 32, 16), ["abcd", "efgh"]);
    assert.deepEqual(fresh.wrapLines("abcdefghijklmnop", 80, 16), [
      "abcdefghij",
      "klmnop",
    ]);
  } finally {
    for (const [name, value] of before)
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
  }
});
