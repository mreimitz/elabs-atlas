/**
 * DG-254 (RS-20 contract §9, owner answers 2026-10-29): src/managed/section-editing.ts against a
 * stand-in Monaco editor that keeps one model of the whole text and Monaco's undo-stack rules (an
 * open last step takes further edits, `pushStackElement` closes it, `popStackElement` reopens
 * it). Checks that the editor shows the section alone (hidden areas, caret, selection, the keys
 * that would join a hidden line), that a typed change outside the slice (front matter included)
 * is taken back inside the same undo step, that an undo, a store sync or a save's write-back is
 * kept and ends the section edit, that a retyped heading id moves the anchor, and that ending
 * with the caret puts it on the section's heading. Also the start of a section edit: every
 * heading's id written into the draft first (`writeAllSectionIds`), a menu offset honoured only
 * while the draft is the text it was read from. No DOM, no Monaco.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// One module graph: the section edit reads the same draft and write-back flag the test drives.
const ENTRY = "virtual:section-editing-test";
const server = await ssrTestServer(root, {
  plugins: [
    {
      name: "entry",
      resolveId: (id) => (id === ENTRY ? `\0${ENTRY}` : null),
      load: (id) =>
        id === `\0${ENTRY}`
          ? [
              `export { endSectionEdit, openSectionEdit, restrictToSection, sectionEditStore } from "${root}src/managed/section-editing.ts";`,
              `export { draftSectionIds, provideSectionIds, writeAllSectionIds } from "${root}src/comments/section-ids.ts";`,
              `export { attachEditor, writeBack } from "${root}src/managed/editing/editor-write-back.ts";`,
            ].join("\n")
          : null,
    },
  ],
});
after(() => server.close());
const {
  attachEditor,
  draftSectionIds,
  endSectionEdit,
  openSectionEdit,
  provideSectionIds,
  restrictToSection,
  sectionEditStore,
  writeAllSectionIds,
  writeBack,
} = await server.ssrLoadModule(ENTRY);

const TEXT = [
  "---", // 1
  "title: Guide", // 2
  "---", // 3
  "# Intro {#intro}", // 4
  "", // 5
  "Lead.", // 6
  "", // 7
  "## Alpha {#alpha}", // 8
  "", // 9
  "Alpha text.", // 10
  "", // 11
  "### Alpha one {#alpha-one}", // 12
  "", // 13
  "Deep.", // 14
  "", // 15
  "## Beta {#beta}", // 16
  "", // 17
  "Beta text.", // 18
  "", // 19
].join("\n");
const ALPHA = { id: "alpha", until: "beta" };

const selection = (a, b, c, d) => ({
  selectionStartLineNumber: a,
  selectionStartColumn: b,
  positionLineNumber: c,
  positionColumn: d,
});

/** A stand-in Monaco editor over one model of `initial`. */
function fakeEditor(initial, { hiddenAreas = true } = {}) {
  let value = initial;
  const undo = [];
  let selections = [selection(1, 1, 1, 1)];
  const listeners = {
    content: new Set(),
    cursor: new Set(),
    key: new Set(),
    before: new Set(),
    model: new Set(),
    dispose: new Set(),
  };
  const on = (kind) => (listener) => {
    listeners[kind].add(listener);
    return { dispose: () => listeners[kind].delete(listener) };
  };
  const lines = () => value.split("\n");
  const offsetAt = ({ lineNumber, column }) => {
    let offset = 0;
    for (let i = 0; i < lineNumber - 1; i++) offset += lines()[i].length + 1;
    return offset + column - 1;
  };
  const positionAt = (offset) => {
    let rest = offset;
    const all = lines();
    for (let i = 0; i < all.length; i++) {
      if (rest <= all[i].length) return { lineNumber: i + 1, column: rest + 1 };
      rest -= all[i].length + 1;
    }
    return { lineNumber: all.length, column: all.at(-1).length + 1 };
  };
  const fire = (event) =>
    listeners.content.forEach((listener) =>
      listener({
        isUndoing: false,
        isRedoing: false,
        isFlush: false,
        ...event,
      }),
    );
  const fireCursor = () => listeners.cursor.forEach((listener) => listener());
  /** One edit (offsets in the current text) into the open undo step, or a new one. */
  const apply = (start, end, text) => {
    let last = undo.at(-1);
    if (!last || !last.open) {
      last = { before: value, open: true };
      undo.push(last);
    }
    value = value.slice(0, start) + text + value.slice(end);
    last.after = value;
  };
  const model = {
    getValue: () => value,
    getEOL: () => "\n",
    getOffsetAt: offsetAt,
    getPositionAt: positionAt,
    getLineCount: () => lines().length,
    getLineMaxColumn: (line) => lines()[line - 1].length + 1,
    pushStackElement() {
      const last = undo.at(-1);
      if (last) last.open = false;
    },
    popStackElement() {
      const last = undo.at(-1);
      if (last) last.open = true;
    },
    pushEditOperations(_before, operations, place) {
      const ranges = operations
        .map((op) => ({
          start: offsetAt({
            lineNumber: op.range.startLineNumber,
            column: op.range.startColumn,
          }),
          end: offsetAt({
            lineNumber: op.range.endLineNumber,
            column: op.range.endColumn,
          }),
          text: op.text,
        }))
        .sort((x, y) => y.start - x.start);
      for (const r of ranges) apply(r.start, r.end, r.text);
      const placed = place([]);
      if (placed) selections = [...placed];
      fire({});
      return placed;
    },
  };
  const hidden = [];
  const editor = {
    getModel: () => model,
    getSelections: () => selections,
    setSelections(next) {
      selections = [...next];
      fireCursor();
    },
    setPosition({ lineNumber, column }) {
      selections = [selection(lineNumber, column, lineNumber, column)];
      fireCursor();
    },
    revealLineNearTop() {},
    focus() {},
    onDidChangeModelContent: on("content"),
    onDidChangeCursorSelection: on("cursor"),
    onKeyDown: on("key"),
    onBeforeExecuteEdit: on("before"),
    onDidChangeModel: on("model"),
    onDidDispose: on("dispose"),
  };
  if (hiddenAreas)
    editor.setHiddenAreas = (ranges, source) => {
      hidden.push({
        source,
        lines: ranges.map((r) => [r.startLineNumber, r.endLineNumber]),
      });
    };
  return {
    editor,
    value: () => value,
    steps: () => undo.length,
    hidden: () => hidden.at(-1)?.lines ?? null,
    caret: () => [
      selections[0].positionLineNumber,
      selections[0].positionColumn,
    ],
    /** The person types `text` over `line`:`from`..`to` (columns) and the step stays open. */
    type(line, from, to, text) {
      const start = offsetAt({ lineNumber: line, column: from });
      const end = offsetAt({ lineNumber: line, column: to });
      apply(start, end, text);
      const at = positionAt(start + text.length);
      selections = [
        selection(at.lineNumber, at.column, at.lineNumber, at.column),
      ];
      fire({});
    },
    /** Undo the last step (Monaco's `isUndoing` content change). */
    undo() {
      const last = undo.pop();
      value = last.before;
      fire({ isUndoing: true });
    },
    /** The editor package's controlled-value sync writes `next` (`executeEdits`). */
    sync(next) {
      listeners.before.forEach((listener) =>
        listener({ source: "controlled-value-sync" }),
      );
      apply(0, value.length, next);
      fire({});
    },
    key(key) {
      let prevented = false;
      const event = {
        browserEvent: { key },
        preventDefault: () => {
          prevented = true;
        },
        stopPropagation() {},
      };
      listeners.key.forEach((listener) => listener(event));
      return prevented;
    },
    moveTo(line, column) {
      editor.setSelections([selection(line, column, line, column)]);
    },
  };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));
const make = (a, b, c, d) => selection(a, b, c, d);

function restricted(initial = TEXT, anchor = ALPHA) {
  const fake = fakeEditor(initial);
  const heard = { follow: [], leave: 0 };
  const restriction = restrictToSection(
    fake.editor,
    anchor,
    make,
    (next) => heard.follow.push(next),
    () => heard.leave++,
  );
  return { fake, heard, restriction };
}

test("the editor shows the section alone, the caret on its heading", () => {
  const { fake, restriction } = restricted();
  assert.ok(restriction);
  assert.deepEqual(fake.hidden(), [
    [1, 7],
    [16, 19],
  ]);
  assert.deepEqual(fake.caret(), [8, 1]);
  // A section that runs to the end of the text hides only what is before it.
  const last = restricted(TEXT, { id: "beta", until: null });
  assert.deepEqual(last.fake.hidden(), [[1, 15]]);
  // An editor without hidden areas cannot show a section alone: none is started.
  const plain = fakeEditor(TEXT, { hiddenAreas: false });
  assert.equal(
    restrictToSection(
      plain.editor,
      ALPHA,
      make,
      () => {},
      () => {},
    ),
    null,
  );
  // Nor can one whose ids no longer find the section.
  assert.equal(
    restrictToSection(
      fakeEditor(TEXT).editor,
      { id: "gone", until: null },
      make,
      () => {},
      () => {},
    ),
    null,
  );
});

test("the cursor and the selection stay inside the section", () => {
  const { fake } = restricted();
  fake.moveTo(2, 3);
  assert.deepEqual(fake.caret(), [8, 1]);
  fake.moveTo(18, 4);
  // The last line of the section is the blank line 15: its end is column 1.
  assert.deepEqual(fake.caret(), [15, 1]);
  fake.moveTo(10, 3);
  assert.deepEqual(fake.caret(), [10, 3]);
  // Backspace at the heading's first column and Delete at the section's end would join a hidden
  // line; elsewhere they are the editor's.
  fake.moveTo(8, 1);
  assert.equal(fake.key("Backspace"), true);
  fake.moveTo(15, 1);
  assert.equal(fake.key("Delete"), true);
  fake.moveTo(10, 3);
  assert.equal(fake.key("Backspace"), false);
  assert.equal(fake.key("Delete"), false);
});

test("typing inside the section is kept, every range read again from the ids", () => {
  const { fake, heard } = restricted();
  fake.type(10, 12, 12, " More.\n\nAnother paragraph.");
  assert.match(fake.value(), /Alpha text\. More\.\n\nAnother paragraph\.\n/);
  assert.equal(heard.leave, 0);
  // Two more lines in the section: the hidden stretch after it starts two lines later.
  assert.deepEqual(fake.hidden(), [
    [1, 7],
    [18, 21],
  ]);
  // A retyped heading id moves the anchor along.
  fake.type(8, 12, 17, "first");
  assert.deepEqual(heard.follow.at(-1), { id: "first", until: "beta" });
  assert.equal(heard.leave, 0);
  assert.deepEqual(fake.hidden(), [
    [1, 7],
    [18, 21],
  ]);
});

test("a typed change outside the slice is taken back in the same undo step", async () => {
  const { fake, heard } = restricted();
  fake.type(10, 12, 12, "!");
  const inside = fake.value();
  const steps = fake.steps();
  // The body after the section, then the front matter.
  fake.type(18, 1, 5, "Gamma");
  await settle();
  assert.equal(fake.value(), inside);
  assert.equal(fake.steps(), steps, "no undo step of its own");
  fake.type(2, 8, 13, "Other");
  await settle();
  assert.equal(fake.value(), inside);
  assert.equal(heard.leave, 0);
  assert.deepEqual(fake.hidden(), [
    [1, 7],
    [16, 19],
  ]);
  // Undo never brings an outside change back. A refused keystroke that started a step of its own
  // (the one in the front matter, after the first refusal closed the step) leaves that step
  // empty; the next undo takes back the person's own typing.
  fake.undo();
  assert.equal(fake.value(), inside);
  fake.undo();
  assert.equal(fake.value(), TEXT);
  assert.equal(heard.leave, 0);
});

test("an undo, a store sync or a save's write-back outside the slice is kept and ends the section edit", () => {
  // Undo of a step that changed text outside the slice (made before the section edit began).
  const before = fakeEditor(TEXT);
  before.type(18, 1, 5, "Gamma");
  const heard = { leave: 0 };
  const r1 = restrictToSection(
    before.editor,
    ALPHA,
    make,
    () => {},
    () => heard.leave++,
  );
  assert.ok(r1);
  before.undo();
  assert.equal(before.value(), TEXT);
  assert.equal(heard.leave, 1);
  assert.deepEqual(before.hidden(), [], "the whole document shows again");

  const synced = restricted();
  const newer = TEXT.replace("Beta text.", "Beta text, newer.");
  synced.fake.sync(newer);
  assert.equal(synced.fake.value(), newer);
  assert.equal(synced.heard.leave, 1);

  const saved = restricted();
  const release = attachEditor("markdown", saved.fake.editor, make);
  try {
    const written = TEXT.replace("# Intro {#intro}", "# Intro {#intro2}");
    assert.equal(writeBack("markdown", written), true);
    assert.equal(saved.fake.value(), written);
    assert.equal(saved.heard.leave, 1);
  } finally {
    release();
  }
});

test("ending with the caret puts it on the section's heading, the whole text shown", () => {
  const { fake, restriction } = restricted();
  fake.moveTo(14, 2);
  restriction.release(true);
  assert.deepEqual(fake.hidden(), []);
  assert.deepEqual(fake.caret(), [8, 1]);
  // Released: the editor is the whole document's again.
  fake.type(18, 1, 5, "Gamma");
  assert.match(fake.value(), /Gamma text\./);
  // Without the caret it stays where it is.
  const other = restricted();
  other.fake.moveTo(14, 2);
  other.restriction.release(false);
  assert.deepEqual(other.fake.caret(), [14, 2]);
});

test("a section edit starts with every heading's id in the draft", () => {
  const plain = "# Guide\n\n## Start\n\nText.\n\n## Next\n\nMore.\n";
  let draft = plain;
  let writes = 0;
  const release = provideSectionIds({
    text: () => draft,
    prepare: (text) => {
      let n = 0;
      // Like the save's rule: a heading with an id keeps it.
      return text.replace(/^(#+ .+)$/gm, (line) =>
        line.includes("{#") ? line : `${line} {#h${++n}}`,
      );
    },
    write: (next) => {
      writes++;
      draft = next;
    },
  });
  try {
    // A menu offset read from another text (a research bundle's part) opens nothing.
    assert.equal(openSectionEdit("doc", { offset: 9 }, "other text"), false);
    assert.equal(writes, 0);
    assert.equal(openSectionEdit("doc", { offset: 9 }, plain), true);
    assert.equal(writes, 1);
    assert.equal(
      draft,
      "# Guide {#h1}\n\n## Start {#h2}\n\nText.\n\n## Next {#h3}\n\nMore.\n",
    );
    assert.deepEqual(sectionEditStore.get(), {
      path: "doc",
      anchor: { id: "h2", until: "h3" },
      caret: null,
    });
    // Every id in place already: nothing more is written.
    assert.equal(draftSectionIds().text, draft);
    assert.equal(writeAllSectionIds(draft), true);
    assert.equal(writes, 1);
    // By id too; a heading that is not there opens nothing.
    assert.equal(openSectionEdit("doc", { id: "h3" }), true);
    assert.deepEqual(sectionEditStore.get().anchor, { id: "h3", until: null });
    assert.equal(openSectionEdit("doc", { id: "none" }), false);
    // The breadcrumb's document: back to the whole text, the caret on the heading.
    endSectionEdit("other", true);
    assert.deepEqual(sectionEditStore.get().anchor, { id: "h3", until: null });
    endSectionEdit("doc", true);
    assert.deepEqual(sectionEditStore.get(), {
      path: "doc",
      anchor: null,
      caret: "h3",
    });
    // The draft changed since its ids were read: nothing is written.
    const read = draftSectionIds();
    draft = `${draft}\nTyped.`;
    assert.equal(writeAllSectionIds(read.text), false);
  } finally {
    release();
  }
  // No draft (a reader): no section edit.
  assert.equal(openSectionEdit("doc", { id: "h1" }), false);
});
