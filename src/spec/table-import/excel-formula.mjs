/**
 * DG-592: an Excel formula, as the workbook reader shows it (no "=", no `_xlfn.` marks), read
 * into a tree. Quoted text is text and a quoted sheet name is a name: nothing is found by
 * searching. References are zero-based places; which table they stand in is for formulas.mjs.
 * What the tree cannot hold is one plain reason, never a guess. Nothing is run. Pure.
 */
import { rangeOf } from "../xlsx/ranges.mjs";

/** Longer or deeper than Excel itself allows (8,192 characters, 64 levels). */
export const EXCEL_FORMULA_MAX = 8192;
const DEPTH_MAX = 64;
/**
 * A tree higher than this is refused, also where no bracket makes it so (`B2+B2+…`, `B2%%…`):
 * what walks it would run out of room. Every step takes two characters or more in Atlas, except
 * a percent sign, so nothing that fits a table's formula (500 characters) is lost.
 */
const HEIGHT_MAX = 256;

/** A reason a formula stays a saved value; `message` is a plain sentence. */
export class NotTranslated extends Error {}
export const refuse = (reason) => {
  throw new NotTranslated(reason);
};
const UNREADABLE = "Atlas cannot read this formula.";

const SHEET = String.raw`(?:'(?:[^']|'')*'|[\p{L}\p{N}_.\\\[\]]+)!`;
const CELL = String.raw`\$?[A-Za-z]{1,3}\$?[1-9]\d{0,6}`;
const TOKENS = [
  ["space", /\s+/uy],
  ["text", /"(?:[^"]|"")*"/uy],
  ["error", /#(?:N\/A|[A-Z][A-Z0-9/_]*[!?]?)/uy],
  // A place: `B2`, `B2:C9`, `B:B`, `2:9`, each with `$` and a sheet name before it.
  [
    "place",
    new RegExp(
      String.raw`(${SHEET})?(${CELL}(?::${CELL})?|\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}|\$?[1-9]\d{0,6}:\$?[1-9]\d{0,6})(?![\p{L}\p{N}_.\\(!\[])`,
      "uy",
    ),
  ],
  ["number", /(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?/uy],
  // A name, a function, or an Excel table with its columns in brackets.
  [
    "word",
    new RegExp(String.raw`(${SHEET})?([\p{L}_\\][\p{L}\p{N}_.\\?]*)`, "uy"),
  ],
  ["bracket", /\[(?:'.|[^[\]']|\[(?:'.|[^[\]'])*\])*\]/uy],
  ["sign", /<>|<=|>=|[-+*/^&=<>%(),:;{}@#!]/uy],
];

function tokensOf(text) {
  const out = [];
  let at = 0;
  while (at < text.length) {
    let found = null;
    for (const [type, pattern] of TOKENS) {
      pattern.lastIndex = at;
      const match = pattern.exec(text);
      if (!match) continue;
      found = { type, text: match[0], match };
      break;
    }
    if (!found) refuse(UNREADABLE);
    at += found.text.length;
    out.push(found);
  }
  return out;
}

/** `'Prices 2027'!` as its name; a number in brackets is another file. */
function sheetOf(prefix) {
  if (!prefix) return { sheet: null, file: null };
  let name = prefix.slice(0, -1);
  if (name.startsWith("'")) name = name.slice(1, -1).replaceAll("''", "'");
  const file = /^[^[\]]*\[([^\]]*)\]/u.exec(name);
  return {
    sheet: file ? name.slice(file[0].length) : name,
    file: file ? file[1] : null,
  };
}

function placeOf([, prefix, ref]) {
  const { sheet, file } = sheetOf(prefix);
  const range = rangeOf(ref);
  const [from, to = from] = ref.split(":");
  const fixed = (end) => /\$\d/.test(end) || !/\d/.test(end);
  return {
    type: "place",
    sheet,
    file,
    ref,
    top: Math.min(range.top, range.bottom),
    bottom: Math.max(range.top, range.bottom),
    left: Math.min(range.left, range.right),
    right: Math.max(range.left, range.right),
    /** Both ends stay where they are when the formula moves down. */
    fixed: fixed(from) && fixed(to),
    /** Both ends move with the row. */
    moves: !fixed(from) && !fixed(to),
  };
}

/** `[@Days]`, `[[#This Row],[Budget]]`, `[Budget]`: the part and the columns. */
function bracketOf(text, table) {
  const inner = text.slice(1, -1).trim();
  const plain = (name) => name.replace(/'(.)/gu, "$1").trim();
  const node = { type: "columns", table, part: "data", names: [] };
  if (!inner) return node;
  if (!inner.replace(/'./gu, "").includes("[")) {
    if (inner.startsWith("#")) node.part = inner.slice(1).trim().toLowerCase();
    else if (inner.startsWith("@")) {
      node.part = "this row";
      if (inner.length > 1) node.names = [plain(inner.slice(1))];
    } else node.names = [plain(inner)];
    return node;
  }
  let rest = inner;
  if (rest.startsWith("@")) {
    node.part = "this row";
    rest = rest.slice(1);
  }
  let parts = 0;
  let between = "";
  const item = /\s*\[((?:'.|[^[\]'])*)\]\s*([,:]?)/uy;
  while (item.lastIndex < rest.length) {
    const found = item.exec(rest);
    if (!found) refuse(UNREADABLE);
    const name = found[1].trim();
    if (name.startsWith("#")) {
      parts += 1;
      node.part = name.slice(1).trim().toLowerCase();
    } else {
      if (node.names.length && between !== ":")
        refuse("It reads several columns that do not stand together.");
      node.names.push(plain(name));
    }
    between = found[2];
  }
  if (parts > 1 || node.names.length > 2)
    refuse("It reads several parts of an Excel table at once.");
  return node;
}

const LEVELS = [
  ["=", "<>", "<", ">", "<=", ">="],
  ["&"],
  ["+", "-"],
  ["*", "/"],
  ["^"],
];

/** The tree of a formula, or a `NotTranslated` with the reason. */
export function parseExcelFormula(source) {
  const text = String(source).replace(/^=/, "");
  if (text.length > EXCEL_FORMULA_MAX)
    refuse("The formula is longer than Excel allows.");
  const tokens = tokensOf(text);
  let at = 0;
  let depth = 0;
  /** Spaces only matter between two places, where Excel takes the cells both have. */
  const peek = () => {
    while (tokens[at]?.type === "space") at += 1;
    return tokens[at];
  };
  const isSign = (sign) => {
    const next = peek();
    return next?.type === "sign" && next.text === sign;
  };
  const take = (sign) => {
    if (!isSign(sign)) return false;
    at += 1;
    return true;
  };
  const need = (sign) => take(sign) || refuse(UNREADABLE);
  const deeper = (make) => {
    depth += 1;
    if (depth > DEPTH_MAX) refuse("The formula is nested too deeply.");
    const made = make();
    depth -= 1;
    return made;
  };

  const heights = new WeakMap();
  /** A node over others, as long as the tree stays low enough. */
  const over = (node, ...inner) => {
    const height =
      1 + inner.reduce((most, one) => Math.max(most, heights.get(one) ?? 1), 0);
    if (height > HEIGHT_MAX) refuse("It has too many steps in a row.");
    heights.set(node, height);
    return node;
  };

  function binary(level) {
    if (level === LEVELS.length) return unary();
    let left = binary(level + 1);
    for (;;) {
      const next = peek();
      if (next?.type !== "sign" || !LEVELS[level].includes(next.text))
        return left;
      at += 1;
      const right = binary(level + 1);
      left = over({ type: "binary", op: next.text, left, right }, left, right);
    }
  }
  function unary() {
    if (take("+")) return deeper(unary);
    if (take("-")) {
      const operand = deeper(unary);
      return over({ type: "minus", operand }, operand);
    }
    let node = deeper(primary);
    while (take("%")) node = over({ type: "percent", operand: node }, node);
    return node;
  }
  function args() {
    const out = [];
    if (take(")")) return out;
    for (;;) {
      out.push(isSign(",") || isSign(")") ? { type: "missing" } : binary(0));
      if (take(")")) return out;
      need(",");
    }
  }
  function word(match) {
    const { sheet, file } = sheetOf(match[1]);
    const name = match[2];
    const next = tokens[at];
    if (next?.type === "sign" && next.text === "(") {
      at += 1;
      if (file !== null) refuse("It uses a function of another file.");
      const inner = args();
      return over(
        { type: "call", name: name.toUpperCase(), args: inner },
        ...inner,
      );
    }
    if (next?.type === "bracket") {
      at += 1;
      if (file !== null) refuse("It reads another file.");
      return bracketOf(next.text, name);
    }
    if (sheet === null && /^(?:true|false)$/i.test(name))
      return { type: "boolean", value: name.toLowerCase() === "true" };
    return { type: "name", name, sheet, file };
  }
  function primary() {
    const next = peek();
    if (!next) refuse(UNREADABLE);
    at += 1;
    let node;
    if (next.type === "number") {
      const value = Number(next.text);
      if (!Number.isFinite(value)) refuse(UNREADABLE);
      node = { type: "number", value };
    } else if (next.type === "text")
      node = {
        type: "text",
        value: next.text.slice(1, -1).replaceAll('""', '"'),
      };
    else if (next.type === "error")
      refuse(
        next.text === "#REF!"
          ? "It reads a cell that was deleted (#REF!)."
          : `It holds the error ${next.text}.`,
      );
    else if (next.type === "place") node = placeOf(next.match);
    else if (next.type === "word") node = word(next.match);
    else if (next.type === "bracket") node = bracketOf(next.text, null);
    else if (next.text === "(") {
      node = binary(0);
      if (isSign(",")) refuse("It reads several places at once.");
      need(")");
    } else if (next.text === "{") refuse("It holds a list of fixed values.");
    else if (next.text === "@") node = deeper(primary);
    else refuse(UNREADABLE);
    if (isSign(":")) refuse("It reads a range whose ends are worked out.");
    if (isSign("#")) refuse("It reads the cells another formula fills.");
    const after = peek();
    if (after && after.type !== "sign")
      refuse("It reads the cells where two places cross.");
    return node;
  }
  const tree = binary(0);
  if (peek()) refuse(UNREADABLE);
  return tree;
}
