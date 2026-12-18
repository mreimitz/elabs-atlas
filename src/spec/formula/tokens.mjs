/**
 * DG-596: the Atlas formula language, first step: the text cut into tokens with their offsets.
 * Pure and React free. It never throws and covers incomplete input (an unclosed `{` or `"`), so
 * the editor can colour a formula while it is being typed.
 */

/**
 * @typedef {"number"|"text"|"ref"|"name"|"function"|"operator"|"open"|"close"|"comma"|"unknown"} TokenType
 * @typedef {{ type: TokenType, text: string, from: number, to: number, closed?: boolean }} Token
 *   `text` is the source text of the token; `from`/`to` are offsets into the formula (`to`
 *   exclusive). `text` and `ref` carry `closed: false` when the closing `"` or `}` is missing. A
 *   `name` followed by `(` is a `function`.
 */

/** Operators, as read: `×`, `÷` and `−` are written as the ASCII ones by `operatorOf`. */
const OPERATOR_CHARS = new Set([
  "+",
  "-",
  "*",
  "/",
  "^",
  "&",
  "=",
  "<",
  ">",
  "%",
  "×",
  "÷",
  "−",
]);
const NUMBER = /(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y;
const NAME = /[\p{L}_][\p{L}\p{N}_.]*/uy;
const SPACE = /\s/u;

/** The canonical ASCII operator for a token's text (`×` is `*`, `÷` is `/`, `−` is `-`). */
export function operatorOf(text) {
  if (text === "×") return "*";
  if (text === "÷") return "/";
  if (text === "−") return "-";
  return text;
}

/**
 * The formula in tokens; spaces are skipped. Never throws.
 * @param {string} text
 * @returns {Token[]}
 */
export function tokenize(text) {
  const source = String(text ?? "");
  /** @type {Token[]} */
  const out = [];
  let at = 0;
  while (at < source.length) {
    const char = source[at];
    if (SPACE.test(char)) {
      at += 1;
      continue;
    }
    const from = at;
    if (char === '"') {
      at += 1;
      let closed = false;
      while (at < source.length) {
        if (source[at] === '"') {
          if (source[at + 1] === '"') at += 2;
          else {
            at += 1;
            closed = true;
            break;
          }
        } else at += 1;
      }
      out.push({
        type: "text",
        text: source.slice(from, at),
        from,
        to: at,
        closed,
      });
      continue;
    }
    if (char === "{") {
      const end = source.indexOf("}", at);
      const closed = end >= 0;
      at = closed ? end + 1 : source.length;
      out.push({
        type: "ref",
        text: source.slice(from, at),
        from,
        to: at,
        closed,
      });
      continue;
    }
    NUMBER.lastIndex = at;
    const number = NUMBER.exec(source);
    if (number) {
      at = NUMBER.lastIndex;
      out.push({ type: "number", text: number[0], from, to: at });
      continue;
    }
    NAME.lastIndex = at;
    const name = NAME.exec(source);
    if (name) {
      at = NAME.lastIndex;
      let next = at;
      while (next < source.length && SPACE.test(source[next])) next += 1;
      out.push({
        type: source[next] === "(" ? "function" : "name",
        text: name[0],
        from,
        to: at,
      });
      continue;
    }
    const two = source.slice(at, at + 2);
    if (two === "<>" || two === "<=" || two === ">=") {
      at += 2;
      out.push({ type: "operator", text: two, from, to: at });
      continue;
    }
    // A character outside the BMP is one unknown token, not two halves.
    at +=
      OPERATOR_CHARS.has(char) || "(),".includes(char)
        ? 1
        : (source.codePointAt(at) ?? 0) > 0xffff
          ? 2
          : 1;
    if (OPERATOR_CHARS.has(char))
      out.push({ type: "operator", text: char, from, to: at });
    else if (char === "(") out.push({ type: "open", text: char, from, to: at });
    else if (char === ")")
      out.push({ type: "close", text: char, from, to: at });
    else if (char === ",")
      out.push({ type: "comma", text: char, from, to: at });
    else
      out.push({ type: "unknown", text: source.slice(from, at), from, to: at });
  }
  return out;
}
