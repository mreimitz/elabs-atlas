/**
 * DG-596: the Atlas formula language, third step: what is wrong with a formula that reads, in
 * words an author can act on, with the exact place and a fix where one is known. Pure and React
 * free; never throws. Codes: `bad-formula` (from `parse`), `unknown-function`, `not-available`,
 * `unknown-reference`, `order-function`, `circle`, `wrong-arguments`.
 */
import {
  FORMULA_FUNCTIONS,
  NOT_AVAILABLE,
  functionByName,
} from "./functions.mjs";
import { parse } from "./parse.mjs";

/**
 * @typedef {import("./parse.mjs").Diagnostic} Diagnostic
 * @typedef {{ key: string, label: string, type: "number"|"text"|"date"|"boolean"|"list", sample?: unknown }} FormulaName
 * @typedef {{
 *   kind: import("./functions.mjs").AssetKind,  // a missing or unknown kind is read as "chart"
 *   names: FormulaName[],
 *   self?: string,
 *   dependsOn?: (key: string) => string[],
 *   match?: "key"|"label"
 * }} CheckContext
 *   `self`: the key of the calculation being checked (a reference to it is a `circle`).
 *   `dependsOn(key)`: the keys a name's own calculation reads, to find longer circles.
 *   `match`: whether `{…}` holds keys (default, the stored form) or labels (the text as the
 *   editor shows it); fixes insert the same form.
 */

const KIND_WORDS = {
  chart: "charts",
  table: "tables",
  document: "documents",
  story: "stories",
  whiteboard: "whiteboards",
};

/** The edit distance of two texts, case-insensitive. */
function distance(a, b) {
  const x = [...a.toLowerCase()];
  const y = [...b.toLowerCase()];
  let row = Array.from({ length: y.length + 1 }, (_, i) => i);
  for (let i = 1; i <= x.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= y.length; j += 1)
      next[j] = Math.min(
        row[j] + 1,
        next[j - 1] + 1,
        row[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1),
      );
    row = next;
  }
  return row[y.length];
}

/** The closest of `candidates` (`{ text, value }`) within 2 edits, or null. */
function closest(word, candidates) {
  let best = null;
  let bestDistance = 3;
  for (const candidate of candidates) {
    const d = distance(word, candidate.text);
    // One letter apart from a one-letter name is no hint.
    if (d < bestDistance && d < Math.min(word.length, candidate.text.length)) {
      best = candidate;
      bestDistance = d;
    }
  }
  return best;
}

/** Every name of the formula's own context that `word` may have been meant to be. */
function suggestName(word, names) {
  const lower = word.toLowerCase();
  const byLabel = names.filter((name) => name.label.toLowerCase() === lower);
  if (byLabel.length === 1) return byLabel[0];
  const byKey = names.filter((name) => name.key.toLowerCase() === lower);
  if (byKey.length === 1) return byKey[0];
  const found = closest(word, [
    ...names.map((name) => ({ text: name.label, name })),
    ...names.map((name) => ({ text: name.key, name })),
  ]);
  return found?.name ?? null;
}

/**
 * The problems of a parsed formula in this context.
 * @param {any|null} ast  from `parse`; null gives no problems (parse already said why)
 * @param {CheckContext} context
 * @returns {Diagnostic[]}
 */
export function check(ast, context) {
  /** @type {Diagnostic[]} */
  const out = [];
  try {
    if (!ast) return out;
    const names = Array.isArray(context?.names) ? context.names : [];
    // An unknown or missing kind is read as a chart, the place with the most functions.
    const kind = Object.hasOwn(KIND_WORDS, context?.kind)
      ? context.kind
      : "chart";
    const match = context?.match === "label" ? "label" : "key";
    const nameOf = (name) => (match === "label" ? name.label : name.key);
    const known = new Map(names.map((name) => [nameOf(name), name]));
    const selfKey =
      match === "label"
        ? (names.find((n) => n.key === context.self)?.label ?? context.self)
        : context.self;
    const keyOf = (text) =>
      match === "label"
        ? (names.find((n) => n.label === text)?.key ?? text)
        : text;
    const dependsOn =
      typeof context?.dependsOn === "function" ? context.dependsOn : null;

    const reachesSelf = (key) => {
      if (context.self === undefined) return false;
      const seen = new Set();
      const open = [key];
      while (open.length > 0 && seen.size < 10_000) {
        const next = open.pop();
        if (next === context.self) return true;
        if (seen.has(next)) continue;
        seen.add(next);
        if (dependsOn) {
          const more = dependsOn(next);
          if (Array.isArray(more)) open.push(...more);
        }
      }
      return false;
    };

    const add = (code, message, from, to, fix) => {
      /** @type {Diagnostic} */
      const diagnostic = { code, message, from, to, severity: "error" };
      if (fix) diagnostic.fix = fix;
      out.push(diagnostic);
    };

    const reference = (node) => {
      const text = node.key;
      if (selfKey !== undefined && text === selfKey) {
        add("circle", "This calculation uses itself", node.from, node.to);
        return;
      }
      const name = known.get(text);
      if (name) {
        if (reachesSelf(keyOf(text)))
          add("circle", "This calculation uses itself", node.from, node.to);
        return;
      }
      const near = suggestName(text, names);
      add(
        "unknown-reference",
        `Nothing here is called {${text}}.${near ? ` Did you mean {${nameOf(near)}}?` : ""}`,
        node.from,
        node.to,
        near
          ? {
              title: `Change to {${near.label}}`,
              from: node.from,
              to: node.to,
              insert: `{${nameOf(near)}}`,
            }
          : undefined,
      );
    };

    const arguments_ = (node, fn) => {
      const count = node.args.length;
      const whole = [node.from, node.to];
      if (count < fn.minArgs || count > fn.maxArgs) {
        add(
          "wrong-arguments",
          `${fn.signature}: ${count < fn.minArgs ? "a value is missing" : "one value too many"}.`,
          ...whole,
        );
      } else if (fn.pairs) {
        const repeatAt = fn.params.findIndex((param) => param.repeat);
        const size = fn.params.length - repeatAt;
        if ((count - repeatAt) % size !== 0)
          add(
            "wrong-arguments",
            `${fn.signature}: a value is missing.`,
            ...whole,
          );
      }
      // A function of a column takes the column's name in braces, not a calculation.
      fn.params.forEach((param, index) => {
        if (param.kind !== "column") return;
        const arg = node.args[index];
        if (arg && arg.type !== "ref")
          add(
            "wrong-arguments",
            `${fn.name} takes a column in braces, like ${fn.name}({Cost}).`,
            arg.from,
            arg.to,
          );
      });
    };

    const call = (node) => {
      const nameRange = [node.nameFrom, node.nameTo];
      const fn = functionByName(node.name);
      if (Object.hasOwn(NOT_AVAILABLE, node.name)) {
        add(
          "not-available",
          `${node.name} is not available. ${NOT_AVAILABLE[node.name].replace(/\.?$/, ".")}`,
          ...nameRange,
        );
      } else if (node.name === "TRUE" || node.name === "FALSE") {
        add(
          "unknown-function",
          `${node.name} is written without brackets: ${node.name}.`,
          ...nameRange,
          {
            title: `Change to ${node.name}`,
            from: node.nameFrom,
            to: node.to,
            insert: node.name,
          },
        );
      } else if (!fn) {
        const near = closest(
          node.name,
          FORMULA_FUNCTIONS.filter((f) => f.availableIn.includes(kind)).map(
            (f) => ({ text: f.name, name: f.name }),
          ),
        );
        add(
          "unknown-function",
          `There is no function ${node.name}.${near ? ` Did you mean ${near.name}?` : ""}`,
          ...nameRange,
          near
            ? {
                title: `Change to ${near.name}`,
                from: node.nameFrom,
                to: node.nameTo,
                insert: near.name,
              }
            : undefined,
        );
      } else if (!fn.availableIn.includes(kind)) {
        const where = fn.availableIn.map((k) => KIND_WORDS[k]).join(" and ");
        add(
          "order-function",
          fn.name === "ALLROWS"
            ? `ALLROWS works in ${where} only: ${KIND_WORDS[kind] ?? "this place"} have no rows.`
            : kind === "table"
              ? `${fn.name} works in ${where} only: the rows of a table have no fixed order.`
              : `${fn.name} works in ${where} only: ${KIND_WORDS[kind] ?? "this place"} have no rows.`,
          ...nameRange,
        );
      } else arguments_(node, fn);
      for (const arg of node.args) walk(arg);
    };

    const walk = (node) => {
      switch (node.type) {
        case "ref":
          return reference(node);
        case "call":
          return call(node);
        case "binary":
          walk(node.left);
          return walk(node.right);
        case "unary":
        case "percent":
          return walk(node.operand);
        default:
      }
    };
    walk(ast);
    out.sort((a, b) => a.from - b.from || a.to - b.to);
  } catch {
    // The checker never throws; a formula it cannot walk is reported as it was read.
  }
  return out;
}

/**
 * Parse and check in one step: the problems of a formula text.
 * @param {string} text
 * @param {CheckContext} context
 * @returns {{ ast: any|null, diagnostics: Diagnostic[] }}
 */
export function checkText(text, context) {
  const { ast, diagnostics } = parse(text);
  return { ast, diagnostics: [...diagnostics, ...check(ast, context)] };
}
