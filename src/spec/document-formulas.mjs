/**
 * DG-596 (M5): values and calculations written inside Markdown. Pure and React free; never
 * throws.
 *
 *   :value[1000]{name="Net"}          a named number, date or text, shown in the document's format
 *   :calc[{Net} * (1 + {VAT})]{format=currency:CHF decimals=0}
 *                                     shown as its result; the label is the formula
 *
 * In a document the name of a value is its key and its label, so `{Net}` reads the value called
 * Net. A `:calc` may carry a `name` too and then other calculations can read it. Two entries:
 * `analyzeText` finds the directives in Markdown (not in code spans, fences or indented code)
 * and `analyzeDirectives` takes directives a parser already found (the renderer's tree), so the
 * server, the editor and every drawn view give one answer.
 *
 * Codes beside the checker's: `duplicate-name`, `missing-name`, `bad-name`, `bad-format`,
 * `bad-decimals`, `empty-formula`.
 */
import {
  check,
  evaluate,
  formatValue,
  inferType,
  parse,
  readFormula,
  readValue,
} from "./formula/index.mjs";

/** @typedef {"number"|"percent"|"currency"|"date"|"text"|"boolean"} ValueType */
/**
 * @typedef {{ kind: "value"|"calc", label: string, attrs: Record<string,string>, from: number, to: number }} RawDirective
 *   `from`/`to`: where the directive sits in the text; `label` is the text between the brackets.
 * @typedef {{ code: string, message: string, severity: "error"|"warning", from: number, to: number }} DocDiagnostic
 *   `from`/`to` are offsets into the Markdown the directive was found in (the directive's own
 *   span when the problem is the directive as a whole).
 * @typedef {{
 *   kind: "value"|"calc", index: number, from: number, to: number, label: string,
 *   name: string|null, format: string|null, decimals: number|null,
 *   value: any, type: ValueType|"any", text: string, error: string|null,
 *   diagnostics: DocDiagnostic[]
 * }} DirectiveResult
 */

const FORMAT = /^(?:number|percent|date|currency:[A-Za-z]{3})$/;
const KINDS = new Set(["value", "calc"]);

/** The place a gap in the formula's own text sits in the document: the label starts here. */
function labelStart(directive) {
  return directive.from + 1 + directive.kind.length + 1;
}

/* ------------------------------------------------------------------ finding directives */

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** Offsets of every character of `text` that sits in code: a fence, indented code, a code span. */
function codeMask(text) {
  const mask = new Uint8Array(text.length);
  let fence = null;
  let blankBefore = true;
  let indentedOpen = false;
  let offset = 0;
  for (const line of text.split("\n")) {
    const end = offset + line.length;
    const blank = line.trim() === "";
    let inCode = false;
    if (fence) {
      inCode = true;
      const close = FENCE.exec(line);
      if (
        close &&
        close[1][0] === fence.char &&
        close[1].length >= fence.length &&
        line.trim() === close[1]
      )
        fence = null;
    } else {
      const open = FENCE.exec(line);
      if (open) {
        fence = { char: open[1][0], length: open[1].length };
        inCode = true;
      } else if (/^( {4}|\t)/.test(line) && (blankBefore || indentedOpen)) {
        inCode = true;
        indentedOpen = true;
      } else if (!blank) indentedOpen = false;
    }
    if (inCode) mask.fill(1, offset, end);
    else codeSpans(line, offset, mask);
    if (!blank) blankBefore = false;
    else blankBefore = true;
    offset = end + 1;
  }
  return mask;
}

/** Marks the code spans of one line (a backtick run closes at a run of the same length). */
function codeSpans(line, offset, mask) {
  // Where the last run of each length starts: a run with none after it closes nowhere, and
  // looking for its close would read to the end of the line (DG-SLOW).
  const lastRun = new Map();
  for (const found of line.matchAll(/`+/g))
    lastRun.set(found[0].length, found.index);
  let i = 0;
  while (i < line.length) {
    if (line[i] === "\\") {
      i += 2;
      continue;
    }
    if (line[i] !== "`") {
      i += 1;
      continue;
    }
    let run = i;
    while (line[run] === "`") run += 1;
    const length = run - i;
    let j = run;
    let closed = -1;
    while (lastRun.get(length) >= run && j < line.length) {
      if (line[j] !== "`") {
        j += 1;
        continue;
      }
      let k = j;
      while (line[k] === "`") k += 1;
      if (k - j === length) {
        closed = k;
        break;
      }
      j = k;
    }
    if (closed === -1) {
      i = run;
      continue;
    }
    mask.fill(1, offset + i, offset + closed);
    i = closed;
  }
}

/**
 * The label as the author means it: a backslash before ASCII punctuation is that character
 * (CommonMark's escape, the one the Markdown renderer applies); any other backslash stays.
 * @param {string} raw
 */
export function unescapeLabel(raw) {
  return raw.replace(/\\([!-/:-@[-`{-~])/g, "$1");
}

/** The label written into `:kind[…]`: `\`, `[` and `]` take a backslash (read back by `unescapeLabel`). */
export function escapeLabel(label) {
  return label.replace(/([\\[\]])/g, "\\$1");
}

/** `key=value` and `key="value"` pairs from the inside of `{…}`. */
function readAttributes(inside) {
  const attrs = {};
  const name = /[A-Za-z][\w-]*/y;
  const equals = /\s*=\s*/y;
  const bare = /[^\s"'}]+/y;
  const quoted = {
    '"': /[^"\\]*(?:\\.[^"\\]*)*/y,
    "'": /[^'\\]*(?:\\.[^'\\]*)*/y,
  };
  // DG-SLOW: a quoted value that never closes is read once. Every quote of its kind up to where
  // that reading stopped stays open too.
  const open = { '"': 0, "'": 0 };
  const match = (pattern, from) => {
    pattern.lastIndex = from;
    return pattern.exec(inside);
  };
  let at = 0;
  while (at < inside.length) {
    while (at < inside.length && /\s/.test(inside[at])) at += 1;
    const key = match(name, at);
    if (!key) {
      at += 1;
      continue;
    }
    // Without a value no later start inside this name has one either: go on after the name.
    const after = at + key[0].length;
    at = after;
    if (!match(equals, after)) continue;
    let from = equals.lastIndex;
    const quote = inside[from];
    let raw;
    if (quote === '"' || quote === "'") {
      if (from < open[quote]) continue;
      from += 1;
      raw = match(quoted[quote], from)[0];
      const end = from + raw.length;
      if (inside[end] !== quote) {
        open[quote] = end + 1;
        continue;
      }
      at = end + 1;
    } else {
      const value = match(bare, from);
      if (!value) continue;
      raw = value[0];
      at = from + raw.length;
    }
    attrs[key[0]] = raw.replace(/\\(["'\\])/g, "$1");
  }
  return attrs;
}

/**
 * For each `[` of `text`, where its `]` stands on the same line (escapes and inner brackets
 * counted), or 0 when the line has none. One pass for all of them (DG-SLOW).
 */
function closingBrackets(text) {
  const closes = new Uint32Array(text.length);
  const open = [];
  let escaped = false;
  for (let at = 0; at < text.length; at += 1) {
    const c = text[at];
    if (c === "\n") {
      open.length = 0;
      escaped = false;
    } else if (escaped) escaped = false;
    else if (c === "\\") escaped = true;
    else if (c === "[") open.push(at);
    else if (c === "]" && open.length) closes[open.pop()] = at;
  }
  return closes;
}

/**
 * The `:value[…]{…}` and `:calc[…]{…}` directives of Markdown text, in order. A directive is
 * one line: an unclosed `[`, or a colon in prose (`10:30`), is no directive.
 * @param {string} markdown
 * @returns {RawDirective[]}
 */
export function findDirectives(markdown) {
  const text = String(markdown ?? "");
  /** @type {RawDirective[]} */
  const out = [];
  try {
    const mask = codeMask(text);
    const open = /:(value|calc)\[/g;
    let closes = null;
    // The next `}` and line break after a label, each looked for once (DG-SLOW).
    let brace = 0;
    let eol = 0;
    const next = (found, char, from) => {
      if (found === -1 || found >= from) return found;
      return text.indexOf(char, from);
    };
    let m;
    while ((m = open.exec(text))) {
      const from = m.index;
      if (mask[from]) continue;
      if (from > 0 && text[from - 1] === "\\") continue;
      closes ??= closingBrackets(text);
      const close = closes[from + m[0].length - 1];
      if (!close) continue;
      let to = close + 1;
      let attrs = {};
      if (text[to] === "{") {
        const end = (brace = next(brace, "}", to));
        eol = next(eol, "\n", to);
        if (end !== -1 && (eol === -1 || end < eol)) {
          attrs = readAttributes(text.slice(to + 1, end));
          to = end + 1;
        }
      }
      out.push({
        kind: /** @type {"value"|"calc"} */ (m[1]),
        label: unescapeLabel(text.slice(from + m[0].length, close)),
        attrs,
        from,
        to,
      });
      open.lastIndex = to;
    }
  } catch {
    // Never throws: what was found stays.
  }
  return out;
}

/* ------------------------------------------------------------------ analysis */

const checkerType = (type) =>
  type === "text" || type === "date" || type === "boolean" ? type : "number";

/**
 * Results and diagnostics for directives a parser found.
 * @param {RawDirective[]} directives
 * @param {{ kind?: "document"|"story", today?: number }} [options]
 * @returns {{ results: DirectiveResult[], diagnostics: DocDiagnostic[], names: { key: string, label: string, type: string }[] }}
 */
export function analyzeDirectives(directives, options = {}) {
  const kind = options.kind === "story" ? "story" : "document";
  /** @type {DirectiveResult[]} */
  const results = [];
  /** @type {DocDiagnostic[]} */
  const diagnostics = [];
  try {
    const add = (result, code, message, from, to) => {
      const d = { code, message, severity: "error", from, to };
      result.diagnostics.push(d);
      diagnostics.push(d);
    };

    // 1. Records, names, and the values (read once).
    const named = new Map();
    const lower = new Map();
    const records = (Array.isArray(directives) ? directives : []).map(
      (d, index) => {
        const attrs = d.attrs ?? {};
        const rawName = typeof attrs.name === "string" ? attrs.name.trim() : "";
        /** @type {DirectiveResult & { ast: any, read: any, formula: string }} */
        const r = {
          kind: KINDS.has(d.kind) ? d.kind : "calc",
          index,
          from: d.from ?? 0,
          to: d.to ?? 0,
          label: String(d.label ?? ""),
          name: rawName === "" ? null : rawName,
          format: typeof attrs.format === "string" ? attrs.format : null,
          decimals: null,
          value: null,
          type: "any",
          text: "",
          error: null,
          diagnostics: [],
          ast: null,
          read: null,
          formula: "",
        };
        if (r.format !== null && !FORMAT.test(r.format)) {
          add(
            r,
            "bad-format",
            `The format "${r.format}" is not one of number, percent, date or currency:XXX (for example currency:CHF).`,
            r.from,
            r.to,
          );
          r.format = null;
        }
        if (typeof attrs.decimals === "string") {
          const n = Number(attrs.decimals);
          if (Number.isInteger(n) && n >= 0 && n <= 6) r.decimals = n;
          else
            add(
              r,
              "bad-decimals",
              `decimals must be a whole number from 0 to 6, not "${attrs.decimals}".`,
              r.from,
              r.to,
            );
        }
        if (r.name !== null && /[{}]/.test(r.name)) {
          add(r, "bad-name", "A name cannot contain { or }.", r.from, r.to);
          r.name = null;
        }
        if (r.kind === "value" && r.name === null && rawName === "")
          add(
            r,
            "missing-name",
            'A value needs a name, written :value[1000]{name="Net"}.',
            r.from,
            r.to,
          );
        if (r.name !== null) {
          const first = lower.get(r.name.toLowerCase());
          if (first) {
            add(
              r,
              "duplicate-name",
              `Another value in this document is already called {${first.name}}.`,
              r.from,
              r.to,
            );
          } else {
            lower.set(r.name.toLowerCase(), r);
            named.set(r.name, r);
          }
        }
        if (r.kind === "value") {
          r.read = readValue(r.label);
          r.type = r.read.type;
        } else {
          r.formula = r.label;
        }
        return r;
      },
    );

    const names = [];
    for (const [name, r] of named)
      names.push({
        key: name,
        label: name,
        type: checkerType(r.type),
        ...(r.kind === "value" ? { sample: r.read.value } : {}),
      });

    // 2. Parse every calc (stored form: labels written as keys), then check.
    for (const r of records) {
      if (r.kind !== "calc") continue;
      const stored = readFormula(r.formula, names);
      if (stored.trim() === "") {
        add(r, "empty-formula", "This calculation is empty.", r.from, r.to);
        continue;
      }
      const parsed = parse(stored);
      r.ast = parsed.ast;
      const start = labelStart(r);
      const shift = (d) => ({
        code: d.code,
        message: d.message,
        severity: d.severity ?? "error",
        from: start + (d.from ?? 0),
        to: start + (d.to ?? d.from ?? 0),
      });
      for (const d of parsed.diagnostics) {
        const mapped = shift(d);
        r.diagnostics.push(mapped);
        diagnostics.push(mapped);
      }
    }

    const refsOf = (ast) => {
      const keys = [];
      const walk = (node) => {
        if (!node || typeof node !== "object") return;
        if (node.type === "ref") keys.push(node.key);
        for (const k of ["operand", "left", "right"]) walk(node[k]);
        if (Array.isArray(node.args)) node.args.forEach(walk);
      };
      walk(ast);
      return keys;
    };
    const dependsOn = (key) => {
      const r = named.get(key);
      return r && r.kind === "calc" && r.ast ? refsOf(r.ast) : [];
    };
    for (const r of records) {
      if (r.kind !== "calc" || !r.ast) continue;
      const start = labelStart(r);
      if (r.diagnostics.length > 0) continue;
      for (const d of check(r.ast, {
        kind,
        names,
        ...(r.name !== null && named.get(r.name) === r ? { self: r.name } : {}),
        dependsOn,
      })) {
        const mapped = {
          code: d.code,
          message: d.message,
          severity: d.severity ?? "error",
          from: start + (d.from ?? 0),
          to: start + (d.to ?? d.from ?? 0),
        };
        r.diagnostics.push(mapped);
        diagnostics.push(mapped);
      }
    }

    // 3. Evaluate, a named calc once, a circle as the evaluator's error.
    const done = new Map();
    const running = new Set();
    const typeOfName = (key, seen = new Set()) => {
      const r = named.get(key);
      if (!r) return "any";
      if (r.kind === "value") return r.type;
      if (!r.ast || seen.has(key)) return "any";
      seen.add(key);
      return inferType(r.ast, (k) => typeOfName(k, seen));
    };
    const valueOf = (r) => {
      if (done.has(r)) return done.get(r);
      if (r.kind === "value") {
        done.set(r, r.read.value);
        return r.read.value;
      }
      if (!r.ast) {
        const failed = {
          error: "#CALC!",
          message:
            r.diagnostics[0]?.message ?? "This calculation cannot be read",
        };
        done.set(r, failed);
        return failed;
      }
      if (running.has(r))
        return { error: "#CIRCLE!", message: "This calculation uses itself" };
      running.add(r);
      let value;
      try {
        value = evaluate(r.ast, {
          kind,
          ...(options.today !== undefined ? { today: options.today } : {}),
          value: (key) => {
            const target = named.get(key);
            return target
              ? valueOf(target)
              : { error: "#REF!", message: `Nothing here is called {${key}}` };
          },
        });
      } catch {
        value = { error: "#CALC!", message: "This calculation failed" };
      }
      running.delete(r);
      done.set(r, value);
      return value;
    };

    for (const r of records) {
      const value = valueOf(r);
      r.value = value;
      const failed = value && typeof value === "object" && "error" in value;
      // A calculation the checker refused shows the checker's words, not a half result.
      const blocked = r.kind === "calc" && r.diagnostics.length > 0;
      if (blocked) {
        r.error = r.diagnostics[0].message;
        r.text = r.error;
        continue;
      }
      if (failed) {
        r.error = value.message;
        r.text = value.message;
        continue;
      }
      if (r.kind === "calc")
        r.type = r.ast ? inferType(r.ast, (k) => typeOfName(k)) : "any";
      r.text =
        r.kind === "value" && r.type === "text"
          ? r.label
          : formatValue(value, {
              ...(r.format ? { format: r.format } : {}),
              ...(r.decimals !== null ? { decimals: r.decimals } : {}),
              type: r.type === "any" ? undefined : r.type,
            });
    }

    for (const r of records) {
      delete r.ast;
      delete r.read;
      delete r.formula;
      results.push(r);
    }
    diagnostics.sort((a, b) => a.from - b.from || a.to - b.to);
    return { results, diagnostics, names };
  } catch {
    return { results, diagnostics, names: [] };
  }
}

/**
 * The values and calculations of Markdown text, found and analysed.
 * @param {string} markdown
 * @param {{ kind?: "document"|"story", today?: number }} [options]
 */
export function analyzeText(markdown, options = {}) {
  return analyzeDirectives(findDirectives(markdown), options);
}

/**
 * The directive's own text back from its parts, as a parser that took the label apart (emphasis
 * from `a*b*c`) gives it: `text` nodes as they are, emphasis and strong marks written again.
 * @param {{ type: string, value?: string, children?: any[] }[]} children
 * @returns {string}
 */
export function labelOfNodes(children) {
  const part = (node) => {
    if (!node) return "";
    if (node.type === "emphasis")
      return `*${labelOfNodes(node.children ?? [])}*`;
    if (node.type === "strong")
      return `**${labelOfNodes(node.children ?? [])}**`;
    if (node.type === "inlineCode") return `\`${node.value ?? ""}\``;
    if (typeof node.value === "string") return node.value;
    return labelOfNodes(node.children ?? []);
  };
  return (children ?? []).map(part).join("");
}

/**
 * A function that writes the results into any piece of `markdown` (a slide's text, a caption):
 * each value and calculation of the piece is replaced by what the whole text makes of it, so a
 * calculation on one slide reads the values of another. Directives in code are left alone.
 * @param {string} markdown  the whole text the values and names live in
 * @param {{ kind?: "document"|"story", today?: number }} [options]
 * @returns {(piece: string) => string}
 */
export function resolveFormulas(markdown, options = {}) {
  const found = findDirectives(markdown);
  if (found.length === 0) return (piece) => piece;
  const { results } = analyzeDirectives(found, options);
  const keyOf = (d) =>
    `${d.kind}\u0000${d.label}\u0000${JSON.stringify(d.attrs)}`;
  const byKey = new Map();
  found.forEach((d, i) => {
    if (!byKey.has(keyOf(d))) byKey.set(keyOf(d), results[i].text);
  });
  return (piece) => {
    const own = findDirectives(piece);
    if (own.length === 0) return piece;
    let out = "";
    let at = 0;
    for (const d of own) {
      out +=
        piece.slice(at, d.from) +
        (byKey.get(keyOf(d)) ?? piece.slice(d.from, d.to));
      at = d.to;
    }
    return out + piece.slice(at);
  };
}
