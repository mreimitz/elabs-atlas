/**
 * DG-596 (M6): named values and calculations on a whiteboard. Pure and React free; never throws.
 *
 * A sticky, text or shape with a `name` is a value a calculation can read as `{Name}`. Its value
 * is its text when that text is one number, percent, currency amount or date, or its one
 * `:calc[...]` (and nothing else); any other text is no value (a calculation that reads it gets
 * an error in words). `:calc[...]` in the text of any sticky, text or shape is drawn as its
 * result; a trailing `{format=currency:CHF decimals=2}` sets the look. A calculation that needs
 * itself, straight or through others, is drawn as "—" and says "This calculation uses itself".
 *
 * Exports
 * - `findCalcs(text)`: the `:calc[...]` spans of a text.
 * - `calculateBoard(objects, { today?, previous? })`: the model of a board's objects (the plain
 *   or normalized list). `previous` is the model of the board before the change: only the objects
 *   that depend on what changed are calculated again, the rest keep their results. The model:
 *   `{ drawn: Map<id, Drawn>, recalculated: Set<id>, names: FormulaName[], valueOf(name) }`.
 *   `drawn` holds only objects whose text has a calculation.
 * - `drawnText(model, id, fallback)`: what the board draws for the object's text.
 * - `calcNames(objects)`: the names a calculation may read (`{ key, label, type }`), for the
 *   formula editor and checker.
 * - `replaceCalc(text, index, formula, attributes?)`: the text with one calculation changed.
 */
import {
  evaluate,
  formatValue,
  inferType,
  isFormulaError,
  parse,
  readValue as readText,
  todaySerial,
} from "./formula/index.mjs";

/** Which key of each type holds the text a calculation sits in. */
const TEXT_KEY = { sticky: "text", text: "text", shape: "label" };

export const CIRCLE_WORDS = "This calculation uses itself";
const DASH = "—";
const VALUE_TYPES = new Set(["number", "percent", "currency", "date"]);
const OPEN = ":calc[";

const fold = (name) => String(name).trim().toLowerCase();

/** The text of a sticky, text or shape; "" for anything else. */
function textOf(object) {
  const key = TEXT_KEY[object?.type];
  const text = key ? object[key] : "";
  return typeof text === "string" ? text : "";
}

/**
 * Every `:calc[...]` of `text`: `{ from, to, formula, formulaFrom, formulaTo, format?, decimals? }`
 * (offsets into `text`; `to` includes the `{...}` settings). A bracket in a quoted text does not
 * end the calculation; an unclosed one is no calculation.
 */
export function findCalcs(text) {
  const source = String(text ?? "");
  const out = [];
  let at = 0;
  for (;;) {
    const start = source.indexOf(OPEN, at);
    if (start < 0) break;
    const formulaFrom = start + OPEN.length;
    let depth = 1;
    let quoted = false;
    let end = -1;
    for (let i = formulaFrom; i < source.length; i += 1) {
      const c = source[i];
      if (quoted) {
        if (c === '"') quoted = false;
      } else if (c === '"') quoted = true;
      else if (c === "[") depth += 1;
      else if (c === "]") {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end < 0) {
      at = formulaFrom;
      continue;
    }
    const calc = {
      from: start,
      to: end + 1,
      formula: source.slice(formulaFrom, end),
      formulaFrom,
      formulaTo: end,
    };
    const settings = /^\{\s*([a-z]+=[^}]*)\}/u.exec(source.slice(end + 1));
    if (settings) {
      calc.to = end + 1 + settings[0].length;
      for (const [, key, value] of settings[1].matchAll(
        /([a-z]+)=("[^"]*"|[^\s}]+)/gu,
      )) {
        const plain = value.replace(/^"|"$/gu, "");
        if (key === "format") calc.format = plain;
        if (key === "decimals" && /^[0-6]$/u.test(plain))
          calc.decimals = Number(plain);
      }
    }
    out.push(calc);
    at = calc.to;
  }
  return out;
}

/** The text with calculation `index` written as `formula` (its settings kept unless given). */
export function replaceCalc(text, index, formula, attributes) {
  const calc = findCalcs(text)[index];
  if (!calc) return text;
  const own = {
    ...(calc.format ? { format: calc.format } : {}),
    ...(calc.decimals !== undefined ? { decimals: calc.decimals } : {}),
  };
  const keep = attributes ?? own;
  const parts = Object.entries(keep).map(
    ([key, value]) =>
      `${key}=${/\s/u.test(String(value)) ? `"${value}"` : value}`,
  );
  const settings = parts.length ? `{${parts.join(" ")}}` : "";
  return `${text.slice(0, calc.from)}${OPEN}${formula}]${settings}${text.slice(calc.to)}`;
}

/** The names of the objects that hold a value, for the formula editor and checker. */
export function calcNames(objects, { exclude } = {}) {
  const out = [];
  const seen = new Set();
  for (const object of objects ?? []) {
    const name = typeof object?.name === "string" ? object.name.trim() : "";
    if (!name || seen.has(fold(name)) || object.id === exclude) continue;
    const calcs = findCalcs(textOf(object));
    const single =
      calcs.length === 1 && textOf(object).trim() === textOfCalc(object);
    const read = single ? null : readText(textOf(object).trim());
    if (!single && !VALUE_TYPES.has(read?.type)) continue;
    seen.add(fold(name));
    out.push({
      key: name,
      label: name,
      type: read?.type === "date" ? "date" : "number",
    });
  }
  return out;
}

function textOfCalc(object) {
  const text = textOf(object);
  const [calc] = findCalcs(text);
  return calc ? text.slice(calc.from, calc.to).trim() : "";
}

/** One object's reading: its name, its calculations and the names they read. */
function readObject(object) {
  const text = textOf(object);
  const name = typeof object.name === "string" ? object.name.trim() : "";
  const calcs = findCalcs(text).map((calc) => {
    const { ast, diagnostics } = parse(calc.formula);
    return { ...calc, ast, problem: diagnostics[0]?.message ?? null };
  });
  const refs = new Set();
  for (const calc of calcs) collectRefs(calc.ast, refs);
  const single = calcs.length === 1 && text.trim() === textOfCalc(object);
  const read = single || !name ? null : readText(text.trim());
  return {
    id: object.id,
    name,
    text,
    calcs,
    refs,
    // How the name reads: one calculation, a plain value, or no value at all.
    kind: single
      ? "calc"
      : read && VALUE_TYPES.has(read.type)
        ? "plain"
        : "none",
    read,
  };
}

function collectRefs(node, into) {
  if (!node || typeof node !== "object") return;
  if (node.type === "ref") into.add(fold(node.key));
  for (const key of ["left", "right", "operand"]) collectRefs(node[key], into);
  for (const arg of node.args ?? []) collectRefs(arg, into);
}

/**
 * The model of a board's objects. Only objects that depend (through names, however far) on an
 * object whose name or text changed since `previous` are calculated again.
 */
export function calculateBoard(objects, options = {}) {
  const today = options.today ?? todaySerial();
  const previous =
    options.previous && options.previous.today === today
      ? options.previous
      : null;
  const list = Array.isArray(objects) ? objects : [];
  const entries = new Map();
  const byName = new Map();
  for (const object of list) {
    if (!object || !(object.type in TEXT_KEY)) continue;
    // An unchanged object keeps its reading.
    const before = previous?.entries.get(object.id);
    const entry =
      before &&
      before.text === textOf(object) &&
      before.name ===
        (typeof object.name === "string" ? object.name.trim() : "")
        ? before
        : readObject(object);
    entries.set(object.id, entry);
    if (entry.name && !byName.has(fold(entry.name)))
      byName.set(fold(entry.name), entry);
  }

  // What changed: names whose object was added, removed, renamed or edited.
  const dirtyNames = new Set();
  const dirtyIds = new Set();
  if (previous) {
    for (const [id, entry] of entries) {
      const before = previous.entries.get(id);
      if (before === entry) continue;
      dirtyIds.add(id);
      if (entry.name) dirtyNames.add(fold(entry.name));
      if (before?.name) dirtyNames.add(fold(before.name));
    }
    for (const [id, before] of previous.entries)
      if (!entries.has(id)) {
        dirtyIds.add(id);
        if (before.name) dirtyNames.add(fold(before.name));
      }
  }
  // Close over the readers: an object reading a changed name is changed, so is whoever reads it.
  const affected = new Set(dirtyIds);
  if (previous) {
    for (let grew = true; grew;) {
      grew = false;
      for (const entry of entries.values()) {
        if (affected.has(entry.id)) continue;
        for (const ref of entry.refs)
          if (dirtyNames.has(ref)) {
            affected.add(entry.id);
            if (entry.name && !dirtyNames.has(fold(entry.name))) {
              dirtyNames.add(fold(entry.name));
            }
            grew = true;
            break;
          }
      }
    }
  }
  const reuse = (id) => previous && !affected.has(id);

  /** id → { value, type } of a named value, memoised; `circle: true` for one that needs itself. */
  const states = new Map();
  const inProgress = new Set();
  const circleError = { error: "#CIRCLE!", message: CIRCLE_WORDS };

  function stateOf(entry) {
    if (states.has(entry.id)) return states.get(entry.id);
    if (reuse(entry.id) && previous.states.has(entry.id)) {
      const kept = previous.states.get(entry.id);
      states.set(entry.id, kept);
      return kept;
    }
    if (inProgress.has(entry.id)) return { value: circleError, type: "any" };
    let state;
    if (entry.kind === "plain")
      state = { value: entry.read.value, type: entry.read.type };
    else if (entry.kind === "calc") {
      inProgress.add(entry.id);
      state = resultOf(entry, entry.calcs[0]);
      inProgress.delete(entry.id);
    } else
      state = {
        value: {
          error: "#VALUE!",
          message: `“${entry.name}” is not a number or a date`,
        },
        type: "any",
      };
    states.set(entry.id, state);
    return state;
  }

  const lookup = (key) => {
    const entry = byName.get(fold(key));
    if (!entry)
      return {
        error: "#REF!",
        message: `There is no value named “${String(key).trim()}” on this board`,
      };
    return stateOf(entry).value;
  };

  function resultOf(entry, calc) {
    if (!calc.ast)
      return {
        value: { error: "#CALC!", message: calc.problem ?? "Not a formula" },
        type: "any",
        problem: calc.problem,
      };
    const typeOf = (key) => {
      const other = byName.get(fold(key));
      if (!other || other.id === entry.id) return "any";
      return stateOf(other).type;
    };
    const type = inferType(calc.ast, typeOf);
    let value;
    try {
      value = evaluate(calc.ast, { value: lookup, today, kind: "whiteboard" });
    } catch {
      value = { error: "#CALC!", message: "The calculation failed" };
    }
    return { value, type };
  }

  const drawn = new Map();
  const recalculated = new Set();
  for (const entry of entries.values()) {
    if (entry.calcs.length === 0) continue;
    if (reuse(entry.id) && previous.drawn.has(entry.id)) {
      drawn.set(entry.id, previous.drawn.get(entry.id));
      continue;
    }
    recalculated.add(entry.id);
    let out = "";
    let at = 0;
    const calcs = [];
    entry.calcs.forEach((calc, index) => {
      // A calculation that is the whole text of a named object was calculated as its value.
      const result =
        entry.kind === "calc" && index === 0
          ? stateOf(entry)
          : (inProgress.add(entry.id), resultOf(entry, calc));
      inProgress.delete(entry.id);
      const circle =
        isFormulaError(result.value) && result.value.error === "#CIRCLE!";
      const shown = circle
        ? DASH
        : result.problem
          ? DASH
          : formatValue(result.value, {
              ...(calc.format ? { format: calc.format } : {}),
              ...(calc.decimals !== undefined
                ? { decimals: calc.decimals }
                : {}),
              type: result.type,
            });
      const note = circle
        ? CIRCLE_WORDS
        : (result.problem ??
          (isFormulaError(result.value) ? result.value.message : null));
      out += entry.text.slice(at, calc.from) + shown;
      at = calc.to;
      calcs.push({
        index,
        from: calc.from,
        to: calc.to,
        formula: calc.formula,
        value: result.value,
        shown,
        note,
        circle,
      });
    });
    out += entry.text.slice(at);
    drawn.set(entry.id, { text: out, calcs });
  }
  // Values the drawing never asked for (a plain number) are read on demand by the card.
  for (const entry of entries.values())
    if (entry.name && !states.has(entry.id)) stateOf(entry);

  /**
   * What a calculation typed in the card comes to, before it is written: `{ shown, note,
   * circle }`. `self` is the name of the object being edited; a formula that reads it, or reads
   * something that reads it, uses itself.
   */
  function trial(formula, { format, decimals, self } = {}) {
    const { ast, diagnostics } = parse(formula);
    const own = self ? fold(self) : "";
    const refs = new Set();
    collectRefs(ast, refs);
    const circle =
      own !== "" &&
      [...refs].some((ref) => ref === own || readsName(entries, ref, own));
    if (circle) return { shown: DASH, note: CIRCLE_WORDS, circle: true };
    const calc = { ast, problem: diagnostics[0]?.message ?? null };
    const result = resultOf({ id: "\u0000trial" }, calc);
    const failed = isFormulaError(result.value);
    return {
      shown: result.problem
        ? DASH
        : formatValue(result.value, {
            ...(format ? { format } : {}),
            ...(decimals !== undefined ? { decimals } : {}),
            type: result.type,
          }),
      note: result.problem ?? (failed ? result.value.message : null),
      circle: false,
    };
  }

  return {
    trial,
    today,
    entries,
    states,
    drawn,
    recalculated,
    valueOf(name) {
      const entry = byName.get(fold(name));
      return entry ? stateOf(entry) : null;
    },
  };
}

/** Does the object named `from` read the name `target`, directly or through others? */
function readsName(entries, from, target, seen = new Set()) {
  if (seen.has(from)) return false;
  seen.add(from);
  for (const entry of entries.values()) {
    if (!entry.name || fold(entry.name) !== from) continue;
    for (const ref of entry.refs)
      if (ref === target || readsName(entries, ref, target, seen)) return true;
  }
  return false;
}

/** Does the value named `key` use the name `target` (the editor's `dependsOn`)? */
export function dependsOnName(model, key, target) {
  return readsName(model.entries, fold(key), fold(target));
}

/** What the board draws for an object's text: its calculations as results, else `fallback`. */
export function drawnText(model, id, fallback) {
  return model?.drawn.get(id)?.text ?? fallback;
}
