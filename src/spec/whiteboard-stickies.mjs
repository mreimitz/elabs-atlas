/**
 * DG-536: text as sticky notes. One rule for the browser's "Paste as stickies" and the MCP
 * operation `stickies` (server/managed/whiteboard-operations.mjs), so the same text gives the same
 * notes in the same places. Pure: no board is read or written here.
 *
 * - Lines: one note per line. Empty lines are skipped.
 * - Cells: one note per cell of tab-separated text, as a spreadsheet copies it, row by row. Empty
 *   cells are skipped and their place in the table stays empty. A cell in quotes may hold tabs and
 *   line breaks of its own; a doubled quote in it is one quote.
 * - The notes stand in a grid with the table's columns, or `WHITEBOARD_STICKY_COLUMNS` for lines.
 */

/** The most notes one text becomes. */
export const WHITEBOARD_STICKIES_MAX = 100;
/** The columns of the grid when the text has none of its own. */
export const WHITEBOARD_STICKY_COLUMNS = 5;
/** A note's size and the space between two, in board units. */
export const WHITEBOARD_STICKY_SIZE = Object.freeze({ w: 160, h: 160 });
export const WHITEBOARD_STICKY_GAP = 16;
export const WHITEBOARD_STICKY_SPLITS = Object.freeze(["lines", "cells"]);

const round = (value) => Math.round(value * 100) / 100 || 0;
const unixBreaks = (text) => text.replace(/\r\n?/g, "\n");

/** Cells when a tab stands between two words of one line, else lines: a leading tab only indents. */
export const stickySplitOf = (text) =>
  text.split(/[\n\r]/).some((line) => line.trim().includes("\t"))
    ? "cells"
    : "lines";

/** The rows of tab-separated text, each a list of its cells. */
function tableRows(text) {
  const rows = [[]];
  let at = 0;
  for (;;) {
    let cell = null;
    if (text[at] === '"') {
      // Quoted only when the closing quote ends the cell; else the quote is one of its words.
      const quoted = /"((?:[^"]|"")*)"(?=[\t\n]|$)/y;
      quoted.lastIndex = at;
      const match = quoted.exec(text);
      if (match) {
        cell = match[1].replaceAll('""', '"');
        at = quoted.lastIndex;
      }
    }
    if (cell === null) {
      const start = at;
      while (at < text.length && text[at] !== "\t" && text[at] !== "\n") at++;
      cell = text.slice(start, at);
    }
    rows.at(-1).push(cell);
    if (at >= text.length) return rows;
    if (text[at] === "\n") rows.push([]);
    at++;
  }
}

const refused = (code, message, limit) => ({
  ok: false,
  reason: limit ? "invalid" : "bad-argument",
  detail: message,
  diagnostics: [
    {
      code,
      severity: "error",
      path: "text",
      message,
      ...(limit ? { limit } : {}),
    },
  ],
});

/**
 * `text` as notes: `{ ok: true, notes: [{ text, column, row }], columns }`, or a refusal in the
 * shape of the edit commands: no words at all, or more than `WHITEBOARD_STICKIES_MAX` notes (code
 * `capacity-exceeded`, limit `stickies`). `split` is `stickySplitOf` unless given; `columns` sets
 * the grid's columns, and the notes then follow each other without empty places.
 */
export function splitStickies(
  text,
  { split = stickySplitOf(text), columns } = {},
) {
  const source = unixBreaks(text);
  const rows =
    split === "cells"
      ? tableRows(source)
      : source.split("\n").map((line) => [line]);
  const words = rows
    .map((cells) => cells.map((cell) => cell.trim()))
    // A row without a word takes no place.
    .filter((cells) => cells.some((cell) => cell !== ""));
  const count = words.reduce(
    (sum, cells) => sum + cells.filter((cell) => cell !== "").length,
    0,
  );
  if (count === 0)
    return refused("missing-prop", "The text has no words for a sticky note.");
  if (count > WHITEBOARD_STICKIES_MAX)
    return refused(
      "capacity-exceeded",
      `Paste as stickies makes at most ${WHITEBOARD_STICKIES_MAX} notes and this text has ${count}. Nothing was added.`,
      "stickies",
    );
  if (split === "cells" && columns === undefined) {
    const notes = words.flatMap((cells, row) =>
      cells.flatMap((cell, column) =>
        cell === "" ? [] : [{ text: cell, column, row }],
      ),
    );
    // Columns without a word at either side of the table take no place.
    const first = Math.min(...notes.map((note) => note.column));
    const last = Math.max(...notes.map((note) => note.column));
    return {
      ok: true,
      notes: notes.map((note) => ({ ...note, column: note.column - first })),
      columns: last - first + 1,
    };
  }
  const wide = Math.min(columns ?? WHITEBOARD_STICKY_COLUMNS, count);
  return {
    ok: true,
    notes: words
      .flat()
      .filter((cell) => cell !== "")
      .map((cell, i) => ({
        text: cell,
        column: i % wide,
        row: Math.floor(i / wide),
      })),
    columns: wide,
  };
}

/** The boxes of `notes`, their grid's top-left corner at `at`. */
export function stickyBoxes(notes, at) {
  const { w, h } = WHITEBOARD_STICKY_SIZE;
  return notes.map(({ column, row }) => ({
    x: round(at.x + column * (w + WHITEBOARD_STICKY_GAP)),
    y: round(at.y + row * (h + WHITEBOARD_STICKY_GAP)),
    w,
    h,
  }));
}

/** The width and height the grid of `notes` takes up. */
export function stickiesSpan(notes, columns) {
  const { w, h } = WHITEBOARD_STICKY_SIZE;
  const rows = Math.max(...notes.map((note) => note.row)) + 1;
  return {
    w: columns * (w + WHITEBOARD_STICKY_GAP) - WHITEBOARD_STICKY_GAP,
    h: rows * (h + WHITEBOARD_STICKY_GAP) - WHITEBOARD_STICKY_GAP,
  };
}

/** The new sticky objects of `notes` at `at`, in the order of the text. */
export const stickyObjects = (notes, at) =>
  stickyBoxes(notes, at).map((box, i) => ({
    type: "sticky",
    box,
    text: notes[i].text,
  }));
