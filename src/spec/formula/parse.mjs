/**
 * DG-596: the Atlas formula language, second step: tokens to a tree. Pure and React free; never
 * throws. Excel's precedence, tightest first: unary `-`, postfix `%`, `^`, `* /`, `+ -`, `&`,
 * the comparisons. As in Excel, unary minus binds tighter than `^` (`-2^2` is 4) and `^` is
 * left-associative (`2^3^2` is 64).
 *
 * The tree (every node has `from` and `to`, offsets into the text parsed):
 *   { type: "number", value }              { type: "text", value }
 *   { type: "boolean", value }             { type: "ref", key }       `{key}`, spaces trimmed
 *   { type: "call", name, nameFrom, nameTo, args }    name in capitals
 *   { type: "unary", op: "-"|"+", operand }           { type: "percent", operand }
 *   { type: "binary", op, left, right }    op is one of ^ * / + - & = <> < > <= >=
 * Brackets leave no node of their own; a node's `from`/`to` include the brackets round it.
 */
import { operatorOf, tokenize } from "./tokens.mjs";

/** @typedef {"error"|"warning"} Severity */
/**
 * @typedef {{ title: string, from: number, to: number, insert: string }} Fix
 * @typedef {{ code: string, message: string, from: number, to: number, severity: Severity, fix?: Fix }} Diagnostic
 *   `from`/`to` are offsets into the text that was parsed or checked; a problem at the end of the
 *   text has `from === to === text.length`.
 */

/** Longest formula read; beyond it the formula is refused unread (the walk is recursive). */
export const MAX_FORMULA_LENGTH = 4000;
/** Brackets, calls and signs inside each other. */
export const MAX_DEPTH = 64;

const COMPARISONS = new Set(["=", "<>", "<", ">", "<=", ">="]);

class Stop {
  /** @param {Diagnostic} diagnostic */
  constructor(diagnostic) {
    this.diagnostic = diagnostic;
  }
}

/**
 * The formula as a tree and the problems that stopped the reading (at most one: reading stops at
 * the first). Accepts the stored form, a leading `=`, and `×` `÷` for `*` `/`.
 * @param {string} text
 * @returns {{ ast: any|null, diagnostics: Diagnostic[] }}
 */
export function parse(text) {
  const source = String(text ?? "");
  try {
    if (source.length > MAX_FORMULA_LENGTH)
      return {
        ast: null,
        diagnostics: [
          bad(
            `The formula has ${source.length.toLocaleString("en-US")} characters; the limit is ${MAX_FORMULA_LENGTH.toLocaleString("en-US")}.`,
            0,
            source.length,
          ),
        ],
      };
    return { ast: read(source), diagnostics: [] };
  } catch (error) {
    if (error instanceof Stop)
      return { ast: null, diagnostics: [error.diagnostic] };
    return {
      ast: null,
      diagnostics: [bad("Not complete yet", source.length, source.length)],
    };
  }
}

/** @returns {Diagnostic} */
function bad(message, from, to, fix) {
  /** @type {Diagnostic} */
  const diagnostic = {
    code: "bad-formula",
    message,
    from,
    to,
    severity: "error",
  };
  if (fix) diagnostic.fix = fix;
  return diagnostic;
}
const stop = (message, from, to, fix) => {
  throw new Stop(bad(message, from, to, fix));
};

function read(source) {
  const all = tokenize(source);
  // A leading `=` is how people start a formula in a spreadsheet; it means nothing.
  const list =
    all[0]?.type === "operator" && all[0].text === "=" ? all.slice(1) : all;
  const end = source.length;
  if (list.length === 0) stop("Not complete yet", end, end);
  let at = 0;
  let depth = 0;
  const peek = () => list[at];
  const isOp = (token, ...ops) =>
    token?.type === "operator" && ops.includes(operatorOf(token.text));
  const nest = (inner) => {
    depth += 1;
    if (depth > MAX_DEPTH)
      stop(
        `The formula nests deeper than ${MAX_DEPTH} levels; split it up.`,
        peek()?.from ?? end,
        peek()?.to ?? end,
      );
    const node = inner();
    depth -= 1;
    return node;
  };
  const binary = (op, left, right) => ({
    type: "binary",
    op,
    left,
    right,
    from: left.from,
    to: right.to,
  });
  const level = (next, ops) => () => {
    let left = next();
    for (let token; isOp((token = peek()), ...ops);) {
      at += 1;
      left = binary(operatorOf(token.text), left, next());
    }
    return left;
  };
  const unary = () => {
    const token = peek();
    if (isOp(token, "-", "+")) {
      at += 1;
      return nest(() => {
        const operand = unary();
        return {
          type: "unary",
          op: operatorOf(token.text),
          operand,
          from: token.from,
          to: operand.to,
        };
      });
    }
    return primary();
  };
  const percent = () => {
    let node = unary();
    for (let token; isOp((token = peek()), "%");) {
      at += 1;
      node = { type: "percent", operand: node, from: node.from, to: token.to };
    }
    return node;
  };
  const power = level(percent, ["^"]);
  const product = level(power, ["*", "/"]);
  const sum = level(product, ["+", "-"]);
  const join = level(sum, ["&"]);
  const comparison = level(join, [...COMPARISONS]);

  const unexpected = (token, message) =>
    stop(
      token.type === "unknown"
        ? `“${token.text}” is not part of a formula`
        : message,
      token.from,
      token.to,
    );

  const primary = () => {
    const token = list[at];
    if (!token) return stop("Not complete yet", end, end);
    at += 1;
    switch (token.type) {
      case "number":
        return {
          type: "number",
          value: Number(token.text),
          from: token.from,
          to: token.to,
        };
      case "text":
        if (token.closed === false)
          return stop('A text needs its closing "', token.from, token.to);
        return {
          type: "text",
          value: token.text.slice(1, -1).replaceAll('""', '"'),
          from: token.from,
          to: token.to,
        };
      case "ref":
        if (token.closed === false)
          return stop("A name needs its closing }", token.from, token.to);
        return {
          type: "ref",
          key: token.text.slice(1, -1).trim(),
          from: token.from,
          to: token.to,
        };
      case "name": {
        const upper = token.text.toUpperCase();
        if (upper === "TRUE" || upper === "FALSE")
          return {
            type: "boolean",
            value: upper === "TRUE",
            from: token.from,
            to: token.to,
          };
        return stop(
          `Write names in braces: {${token.text}}`,
          token.from,
          token.to,
          {
            title: `Write {${token.text}}`,
            from: token.from,
            to: token.to,
            insert: `{${token.text}}`,
          },
        );
      }
      case "function":
        return nest(() => call(token));
      case "open":
        return nest(() => {
          const inner = comparison();
          const close = list[at];
          if (close?.type !== "close")
            return stop(
              close ? "A ) is missing here" : "A ( needs its closing )",
              close ? close.from : end,
              close ? close.to : end,
            );
          at += 1;
          return { ...inner, from: token.from, to: close.to };
        });
      case "unknown":
        return stop(
          `“${token.text}” is not part of a formula`,
          token.from,
          token.to,
        );
      default:
        return stop("Something is missing before this", token.from, token.to);
    }
  };

  const call = (nameToken) => {
    const name = nameToken.text.toUpperCase();
    at += 1; // the `(`
    const args = [];
    if (list[at]?.type === "close") {
      at += 1;
    } else {
      for (;;) {
        args.push(comparison());
        const next = list[at];
        if (!next) return stop(`${name}( needs its closing )`, end, end);
        at += 1;
        if (next.type === "close") break;
        if (next.type !== "comma")
          return unexpected(next, "A comma or ) is missing here");
      }
    }
    return {
      type: "call",
      name,
      nameFrom: nameToken.from,
      nameTo: nameToken.to,
      args,
      from: nameToken.from,
      to: list[at - 1].to,
    };
  };

  const ast = comparison();
  if (at < list.length)
    unexpected(list[at], "An operator such as + or & is missing here");
  return ast;
}
