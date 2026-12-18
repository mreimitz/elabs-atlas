// DG-596 M1 spike: one adapter per candidate engine, all with the same shape:
//   runCases(cases) -> Map(case id -> number | string | boolean | {error})
// The caller loads each package (Node: from the scratch install, browser: from an esbuild bundle)
// and passes the module in, so this file imports no candidate itself and runs in both.
// Not product code.
import { EMPTY, evaluate, isErr, normalise, parse } from "./formula-spike-evaluator.mjs";

const inputValue = (v) => (v && typeof v === "object" && "serial" in v ? v.serial : v);
// Excel serial of a JS Date read on the local calendar (formula.js builds dates in local time).
export const localDateToSerial = (d) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()) / 86400000 + 25569;
const utcDateToSerial = (d) => d.getTime() / 86400000 + 25569;

function runWithLibrary(cases, call) {
  const out = new Map();
  for (const c of cases) {
    const scope = { cell: (ref) => (ref in c.inputs ? inputValue(c.inputs[ref]) : undefined), call };
    let v;
    try { v = normalise(evaluate(parse(c.formula), scope)); } catch (e) { v = { error: `throw: ${String(e.message).slice(0, 80)}` }; }
    out.set(c.id, v);
  }
  return out;
}

// formula.js: functions take JS values; ranges arrive as arrays, errors as Error objects.
export function formulajsEngine(F) {
  // The library tests errors by identity, so pass its own error objects (utils.errors).
  const errs = new Map(Object.values(F.utils.errors).map((e) => [e.message, e]));
  const toLib = (v) => {
    if (v === EMPTY) return null;
    if (isErr(v)) return errs.get(v.error) ?? new Error(v.error);
    if (v && typeof v === "object" && v.range) return v.range.map(toLib);
    return v;
  };
  const fromLib = (r) => {
    if (r instanceof Error) return { error: r.message };
    if (r instanceof Date) return Number.isNaN(r.getTime()) ? { error: "#VALUE!" } : localDateToSerial(r);
    if (Array.isArray(r)) return { error: "#VALUE!" };
    return r === null || r === undefined ? EMPTY : r;
  };
  const call = (name, args) => {
    const fn = F[name];
    if (typeof fn !== "function") return { error: "#NAME?" };
    return fromLib(fn(...args.map(toLib)));
  };
  return { name: "formula.js", call, toLib, fromLib, runCases: (cases) => runWithLibrary(cases, call) };
}

// @sheetxl/formulas: the MIT function bodies, called without the commercial runtime (see the finding).
export function sheetxlEngine(mod) {
  const F = {};
  mod.default("V", (_map, _v, ns) => Object.assign(F, ns));
  const toLib = (v) => (v === EMPTY ? null : v && typeof v === "object" && v.range ? v.range.map(toLib) : v);
  const call = (name, args) => {
    const fn = F[name];
    if (typeof fn !== "function") return { error: "#NAME?" };
    const r = fn(...args.map(toLib));
    if (r && typeof r === "object" && !isErr(r)) return { error: `object: ${r.constructor?.name}` };
    return r;
  };
  return { name: "@sheetxl/formulas", call, functionCount: Object.keys(F).length, runCases: (cases) => runWithLibrary(cases, call) };
}

const COLS = ["C", "D", "E", "F", "G"];
const colIndex = (ref) => COLS.indexOf(ref.replace(/\d+$/, "")) + 3;

// IronCalc: a whole workbook; inputs in C..G of the case's row, formula in H, read back as text.
export function ironcalcEngine(ic) {
  return {
    name: "IronCalc",
    runCases(cases) {
      const m = new ic.Model("conformance", "en", "UTC", "en");
      const last = Math.max(...cases.map((c) => c.row));
      for (const c of cases) {
        for (const [ref, raw] of Object.entries(c.inputs)) {
          const v = inputValue(raw);
          const text = typeof v === "string" ? (v.startsWith("#") ? v : `'${v}`) : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : isErr(v) ? v.error : String(v);
          m.setUserInput(0, c.row, colIndex(ref), text);
        }
        m.setUserInput(0, c.row, 8, `=${c.formula}`);
      }
      m.updateRangeStyle({ sheet: 0, row: 2, column: 8, width: 1, height: last - 1 }, "num_fmt", "0.00000000000000E+00");
      m.evaluate();
      const out = new Map();
      for (const c of cases) {
        const type = m.getCellType(0, c.row, 8); const text = m.getFormattedCellValue(0, c.row, 8);
        out.set(c.id, type === 1 ? (text === "" ? 0 : Number(text)) : type === 4 ? text === "TRUE" : type === 16 ? { error: text } : text);
      }
      return out;
    },
    inputCheck(cases) { return cases; },
  };
}

// Formualizer: a whole workbook, values set as JS values, formulas evaluated cell by cell.
export function formualizerEngine(fz) {
  return {
    name: "Formualizer",
    runCases(cases) {
      const wb = new fz.Workbook(); wb.addSheet("S");
      for (const c of cases) {
        for (const [ref, raw] of Object.entries(c.inputs)) {
          const v = inputValue(raw); const col = colIndex(ref);
          if (isErr(v)) wb.setFormula("S", c.row, col, `=${v.error}`); else wb.setValue("S", c.row, col, v);
        }
        wb.setFormula("S", c.row, 8, `=${c.formula}`);
      }
      const out = new Map();
      for (const c of cases) {
        let v;
        try {
          v = wb.evaluateCell("S", c.row, 8);
          if (v instanceof Date) v = utcDateToSerial(v);
          else if (typeof v === "string" && /^#[A-Z0-9/]+[!?]?$|^#N\/A$/.test(v)) v = { error: v };
          else if (v && typeof v === "object" && !isErr(v)) v = { error: `object: ${JSON.stringify(v).slice(0, 60)}` };
          v = normalise(v);
        } catch (e) { v = { error: `throw: ${String(e.message ?? e).slice(0, 80)}` }; }
        out.set(c.id, v);
      }
      return out;
    },
  };
}
