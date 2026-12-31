/**
 * DG-592: formula text as a workbook stores it, made into what Excel shows: without the
 * `_xlfn.` marks of newer functions, and a shared formula moved to each cell that uses it.
 * Text in quotes, sheet names and structured references are never rewritten.
 */

/** Strings, quoted sheet names, bracketed references, ranges of whole columns or rows, words. */
const TOKEN =
  /("(?:[^"]|"")*"?)|('(?:[^']|'')*'?)|(\[(?:'.|[^[\]']|\[(?:'.|[^[\]'])*\])*\]?)|(\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}(?![\p{L}\p{N}_.(!]))|(\$?\d+:\$?\d+(?![\p{L}\p{N}_.]))|([\p{L}\p{N}_.$\\]+)|([\s\S])/gu;
const CELL = /^(\$?)([A-Za-z]{1,3})(\$?)([1-9]\d{0,6})$/;

export function columnNumber(letters) {
  let number = 0;
  for (const letter of letters.toUpperCase())
    number = number * 26 + letter.charCodeAt(0) - 64;
  return number - 1;
}

export function columnLetters(index) {
  let letters = "";
  for (let rest = index + 1; rest > 0; rest = Math.floor((rest - 1) / 26))
    letters = String.fromCharCode(65 + ((rest - 1) % 26)) + letters;
  return letters;
}

const column = (fixed, letters, by) => {
  if (fixed) return `$${letters}`;
  const moved = columnNumber(letters) + by;
  return moved < 0 || moved > 16_383 ? "#REF!" : columnLetters(moved);
};
const row = (fixed, digits, by) => {
  if (fixed) return `$${digits}`;
  const moved = Number(digits) + by;
  return moved < 1 || moved > 1_048_576 ? "#REF!" : String(moved);
};

/** A stored formula without the marks Excel hides. */
export function shownFormula(text) {
  if (!text.includes("_xl")) return text;
  return text.replace(TOKEN, (token, string, quoted, bracket) =>
    string || quoted || bracket
      ? token
      : token.replace(/_xlfn\.|_xlws\.|_xlpm\./g, ""),
  );
}

/**
 * A formula tokenised once: its fixed text and, for each reference, a function of the rows
 * and columns it moves by.
 */
export function compileFormula(text) {
  const parts = [];
  let plain = 0;
  for (const match of text.matchAll(TOKEN)) {
    const [token, , , , wide, tall, word] = match;
    const at = match.index;
    let moved = null;
    if (wide) {
      const ends = wide.split(":");
      moved = (rows, columns) =>
        ends
          .map((end) => column(end[0] === "$", end.replace("$", ""), columns))
          .join(":");
    } else if (tall) {
      const ends = tall.split(":");
      moved = (rows) =>
        ends
          .map((end) => row(end[0] === "$", end.replace("$", ""), rows))
          .join(":");
    } else if (word) {
      const cell = CELL.exec(word);
      // A name followed by "(" is a function (LOG10), one followed by "!" a sheet.
      const next = text[at + word.length];
      if (
        cell &&
        next !== "(" &&
        next !== "!" &&
        columnNumber(cell[2]) <= 16_383
      )
        moved = (rows, columns) =>
          `${column(cell[1], cell[2], columns)}${row(cell[3], cell[4], rows)}`;
    }
    if (!moved) continue;
    if (at > plain) parts.push(text.slice(plain, at));
    parts.push(moved);
    plain = at + token.length;
  }
  if (plain < text.length) parts.push(text.slice(plain));
  return parts;
}

/** A compiled formula `rows` down and `columns` right of where it was written. */
export const renderFormula = (parts, rows, columns) =>
  parts
    .map((part) => (typeof part === "string" ? part : part(rows, columns)))
    .join("");

/** A formula as it reads `rows` down and `columns` right of where it was written. */
export const shiftFormula = (text, rows, columns) =>
  renderFormula(compileFormula(text), rows, columns);

/** The numbers of the other files (`[1]`) a stored formula reads. */
export function externalReferences(text) {
  if (!text.includes("[")) return [];
  const found = new Set();
  for (const match of text.matchAll(TOKEN)) {
    const [, , quoted, bracket] = match;
    const number =
      (quoted && /^'[^[']*\[(\d+)\]/.exec(quoted)?.[1]) ||
      (bracket &&
        !/[\p{L}\p{N}_]/u.test(text[match.index - 1] ?? "") &&
        /^\[(\d+)\]$/.exec(bracket)?.[1]);
    if (number) found.add(Number(number));
  }
  return [...found];
}
