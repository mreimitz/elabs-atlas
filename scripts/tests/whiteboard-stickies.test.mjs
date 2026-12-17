/**
 * DG-536 M1: the text a person pastes as sticky notes, and the text an assistant sends with the
 * operation `stickies`, become notes by one rule: one per line or per cell, in order, without empty
 * ones, at most 100, in a grid.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { insertObjects } from "../../src/spec/whiteboard-edit.mjs";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";
import {
  splitStickies,
  stickiesSpan,
  stickyBoxes,
  stickyObjects,
  stickySplitOf,
} from "../../src/spec/whiteboard-stickies.mjs";

const numbered = (n) =>
  Array.from({ length: n }, (_, i) => `Note ${i + 1}`).join("\n");
const texts = (result) => {
  assert.ok(result.ok, result.detail);
  return result.notes.map((note) => note.text);
};
const places = (result) =>
  result.notes.map(({ column, row }) => `${column},${row}`);

test("ten lines are ten notes in order, five to a row", () => {
  const made = splitStickies(numbered(10));
  assert.deepEqual(texts(made), numbered(10).split("\n"));
  assert.equal(made.columns, 5);
  assert.deepEqual(places(made).slice(3, 7), ["3,0", "4,0", "0,1", "1,1"]);
  const boxes = stickyBoxes(made.notes, { x: 10, y: 20 });
  assert.deepEqual(boxes[0], { x: 10, y: 20, w: 160, h: 160 });
  assert.deepEqual(boxes[6], { x: 186, y: 196, w: 160, h: 160 });
  assert.deepEqual(stickiesSpan(made.notes, made.columns), { w: 864, h: 336 });
});

test("a 2 by 5 table is ten notes row by row, in the table's columns", () => {
  const made = splitStickies("a\tb\tc\td\te\r\nf\tg\th\ti\tj\r\n");
  assert.equal(texts(made).join(""), "abcdefghij");
  assert.equal(made.columns, 5);
  assert.deepEqual(places(made).slice(4, 6), ["4,0", "0,1"]);
  const narrow = splitStickies("a\tb\nc\td");
  assert.equal(narrow.columns, 2);
  assert.deepEqual(places(narrow), ["0,0", "1,0", "0,1", "1,1"]);
});

test("100 notes are placed, 101 are refused whole with the limit", () => {
  assert.equal(texts(splitStickies(numbered(100))).length, 100);
  for (const text of [numbered(101), numbered(101).replaceAll("\n", "\t")]) {
    const refused = splitStickies(text);
    assert.equal(refused.ok, false);
    assert.equal(refused.diagnostics[0].code, "capacity-exceeded");
    assert.equal(refused.diagnostics[0].limit, "stickies");
    assert.match(refused.detail, /at most 100 notes and this text has 101/);
  }
});

test("empty lines and empty cells make no note; a table keeps their place", () => {
  const lines = splitStickies("\n  one  \n\n\t\n two\n\n");
  assert.deepEqual(texts(lines), ["one", "two"]);
  assert.deepEqual(places(lines), ["0,0", "1,0"], "lines close up");
  const cells = splitStickies("\ta\t\n\t\t\n\tb\tc\t");
  assert.deepEqual(texts(cells), ["a", "b", "c"]);
  assert.deepEqual(places(cells), ["0,0", "0,1", "1,1"]);
  for (const text of ["", " \n\t\n"]) {
    const none = splitStickies(text);
    assert.equal(none.ok, false);
    assert.match(none.detail, /no words/);
  }
});

test("a quoted cell keeps its own tabs, line breaks and quotes; other quotes are words", () => {
  const made = splitStickies(
    'plain\t"two\nlines"\t"a ""b"" c"\n"Yes" he said\tlast',
  );
  assert.deepEqual(texts(made), [
    "plain",
    "two\nlines",
    'a "b" c',
    '"Yes" he said',
    "last",
  ]);
  assert.equal(made.columns, 3);
});

test("indented text is lines; the caller's split and columns win", () => {
  assert.equal(stickySplitOf("List\n\tone\n\ttwo"), "lines");
  assert.equal(stickySplitOf("one\ttwo"), "cells");
  assert.deepEqual(texts(splitStickies("a\tb\nc", { split: "lines" })), [
    "a\tb",
    "c",
  ]);
  const made = splitStickies("a\t\tb\nc\td\te", { columns: 2 });
  assert.equal(made.columns, 2);
  assert.deepEqual(places(made), ["0,0", "1,0", "0,1", "1,1", "0,2"]);
});

test("the notes go on a board as ordinary stickies", () => {
  const empty = "whiteboard: 1\ntitle: Board\nobjects: []\n";
  const { notes } = splitStickies("one: yes\n- two\n# three");
  const result = insertObjects(empty, stickyObjects(notes, { x: 0, y: 0 }));
  assert.ok(result.ok, result.detail);
  const { board, diagnostics } = loadWhiteboard(result.text);
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(
    board.objects.map(({ type, text }) => [type, text]),
    [
      ["sticky", "one: yes"],
      ["sticky", "- two"],
      ["sticky", "# three"],
    ],
  );
});
