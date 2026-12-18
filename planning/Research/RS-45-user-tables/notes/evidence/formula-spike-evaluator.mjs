// DG-596 M1 spike: a throw-away Excel A1 formula evaluator, standing in for the Atlas grammar of M2
// so that function-only libraries (formula.js, @sheetxl/formulas) can be measured on the same
// fixture as whole engines. Operators, coercion and empty-cell rules are this file's own (Excel
// semantics as the item specifies); functions are delegated to a library through `callFunction`.
// Not product code. Used by formula-engine-conformance.mjs, -chromium.mjs and -bench.mjs.

export const EMPTY = Symbol("empty");
export const isErr = (v) => v !== null && typeof v === "object" && typeof v.error === "string";
const err = (code) => ({ error: code });
const ERRORS = ["#DIV/0!", "#VALUE!", "#N/A", "#NUM!", "#NAME?", "#REF!", "#NULL!"];

export function tokenize(src) {
  const out = []; let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === " ") { i++; continue; }
    if (c === '"') { let s = ""; i++; for (;;) { if (i >= src.length) throw new Error("unterminated string"); if (src[i] === '"') { if (src[i + 1] === '"') { s += '"'; i += 2; continue; } i++; break; } s += src[i++]; } out.push({ t: "str", v: s }); continue; }
    if (c === "#") { const e = ERRORS.find((x) => src.startsWith(x, i)); if (!e) throw new Error("bad error literal"); out.push({ t: "err", v: e }); i += e.length; continue; }
    const num = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
    if (num) { out.push({ t: "num", v: Number(num[0]) }); i += num[0].length; continue; }
    const ref = /^\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?(?![A-Za-z0-9_(])/.exec(src.slice(i));
    if (ref) { out.push(ref[3] ? { t: "range", from: ref[1] + ref[2], to: ref[3] + ref[4] } : { t: "ref", v: ref[1] + ref[2] }); i += ref[0].length; continue; }
    const id = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(src.slice(i));
    if (id) { const u = id[0].toUpperCase(); if (u === "TRUE" || u === "FALSE") out.push({ t: "bool", v: u === "TRUE" }); else out.push({ t: "id", v: u }); i += id[0].length; continue; }
    const two = src.slice(i, i + 2);
    if (two === "<>" || two === "<=" || two === ">=") { out.push({ t: "op", v: two }); i += 2; continue; }
    if ("+-*/^&=<>%(),".includes(c)) { out.push({ t: "op", v: c }); i++; continue; }
    throw new Error(`unexpected ${c}`);
  }
  return out;
}

// Excel precedence: comparison < & < + - < * / < ^ < % < unary minus
const BIN = { "=": 1, "<>": 1, "<": 1, ">": 1, "<=": 1, ">=": 1, "&": 2, "+": 3, "-": 3, "*": 4, "/": 4, "^": 5 };
export function parse(src) {
  const toks = tokenize(src.startsWith("=") ? src.slice(1) : src); let p = 0;
  const peek = () => toks[p]; const next = () => toks[p++];
  const expect = (v) => { const t = next(); if (!t || t.v !== v) throw new Error(`expected ${v}`); };
  function primary() {
    const t = next(); if (!t) throw new Error("unexpected end");
    if (t.t === "op" && (t.v === "-" || t.v === "+")) { const e = postfix(primary()); return t.v === "-" ? { k: "neg", e } : e; }
    if (t.t === "op" && t.v === "(") { const e = expr(0); expect(")"); return postfix(e); }
    if (t.t === "num" || t.t === "str" || t.t === "bool") return postfix({ k: "lit", v: t.v });
    if (t.t === "err") return postfix({ k: "lit", v: err(t.v) });
    if (t.t === "ref") return postfix({ k: "ref", v: t.v });
    if (t.t === "range") return postfix({ k: "range", from: t.from, to: t.to });
    if (t.t === "id") { expect("("); const args = []; if (!(peek()?.v === ")")) { for (;;) { args.push(expr(0)); if (peek()?.v === ",") { next(); continue; } break; } } expect(")"); return postfix({ k: "call", name: t.v, args }); }
    throw new Error(`unexpected ${t.v}`);
  }
  function postfix(e) { while (peek()?.t === "op" && peek().v === "%") { next(); e = { k: "pct", e }; } return e; }
  function unaryOrPrimary() { return primary(); }
  function expr(min) {
    let left = unaryOrPrimary();
    for (;;) { const t = peek(); if (!t || t.t !== "op" || !(t.v in BIN) || BIN[t.v] <= min - 1 || BIN[t.v] < min) break; next(); const right = expr(BIN[t.v] + 1); left = { k: "bin", op: t.v, l: left, r: right }; }
    return left;
  }
  const e = expr(0); if (p !== toks.length) throw new Error("trailing tokens"); return e;
}

const colNum = (s) => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
const colName = (n) => { let s = ""; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
const splitRef = (r) => { const m = /^([A-Z]+)(\d+)$/.exec(r); return [colNum(m[1]), Number(m[2])]; };
export function rangeRefs(from, to) {
  const [c1, r1] = splitRef(from); const [c2, r2] = splitRef(to); const out = [];
  for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) out.push(colName(c) + r);
  return out;
}

const ser = (y, m, d) => Date.UTC(y, m - 1, d) / 86400000 + 25569;
export function textToNumber(s) {
  let t = s.trim(); if (t === "") return null;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t); if (iso) return ser(+iso[1], +iso[2], +iso[3]);
  let pct = false; if (t.endsWith("%")) { pct = true; t = t.slice(0, -1).trim(); }
  t = t.replace(/^\$/, "").replace(/^(-?)\$/, "$1");
  if (/^[+-]?(\d{1,3}(,\d{3})+|\d+)(\.\d*)?([eE][+-]?\d+)?$|^[+-]?\.\d+([eE][+-]?\d+)?$/.test(t)) { const n = Number(t.replace(/,/g, "")); return pct ? n / 100 : n; }
  return null;
}
export function toNumber(v) {
  if (v === EMPTY || v === null || v === undefined) return 0;
  if (typeof v === "number") return v; if (typeof v === "boolean") return v ? 1 : 0;
  if (isErr(v)) return v;
  if (typeof v === "string") { const n = textToNumber(v); return n === null ? err("#VALUE!") : n; }
  return err("#VALUE!");
}
export function numberToText(n) {
  if (Object.is(n, -0)) return "0";
  const p = Number(n.toPrecision(15)); const a = Math.abs(p);
  if (a !== 0 && (a >= 1e15 || a < 1e-9)) return p.toExponential().replace(/e([+-])(\d)$/, "E$10$2").replace("e", "E").replace(/\.?0+E/, "E");
  return String(p);
}
export function toText(v) {
  if (v === EMPTY || v === null || v === undefined) return "";
  if (typeof v === "string") return v; if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (typeof v === "number") return numberToText(v); return "";
}
const rank = (v) => (typeof v === "number" ? 0 : typeof v === "string" ? 1 : 2);
function compare(a, b) {
  if (a === EMPTY) a = typeof b === "string" ? "" : typeof b === "boolean" ? false : 0;
  if (b === EMPTY) b = typeof a === "string" ? "" : typeof a === "boolean" ? false : 0;
  const ra = rank(a), rb = rank(b); if (ra !== rb) return ra - rb;
  if (ra === 1) { const x = a.toLowerCase(), y = b.toLowerCase(); return x < y ? -1 : x > y ? 1 : 0; }
  const x = Number(a), y = Number(b); return x < y ? -1 : x > y ? 1 : 0;
}

export function evaluate(ast, scope) {
  switch (ast.k) {
    case "lit": return ast.v;
    case "ref": { const v = scope.cell(ast.v); return v === undefined || v === null ? EMPTY : v; }
    case "range": return { range: rangeRefs(ast.from, ast.to).map((r) => { const v = scope.cell(r); return v === undefined || v === null ? EMPTY : v; }) };
    case "neg": { const v = scalar(evaluate(ast.e, scope)); const n = toNumber(v); return isErr(n) ? n : -n; }
    case "pct": { const v = scalar(evaluate(ast.e, scope)); const n = toNumber(v); return isErr(n) ? n : n / 100; }
    case "bin": return binary(ast.op, scalar(evaluate(ast.l, scope)), scalar(evaluate(ast.r, scope)));
    case "call": return scope.call(ast.name, ast.args.map((a) => evaluate(a, scope)));
  }
  throw new Error(`bad node ${ast.k}`);
}
// One binary operator with Excel coercion; shared by the tree walker and the closure compiler.
export function binary(op, a, b) {
  if (isErr(a)) return a; if (isErr(b)) return b;
  if (op === "&") return toText(a) + toText(b);
  if (BIN[op] === 1) { const c = compare(a, b); return { "=": c === 0, "<>": c !== 0, "<": c < 0, ">": c > 0, "<=": c <= 0, ">=": c >= 0 }[op]; }
  const x = toNumber(a); if (isErr(x)) return x; const y = toNumber(b); if (isErr(y)) return y;
  switch (op) {
    case "+": return x + y; case "-": return x - y; case "*": return x * y;
    case "/": return y === 0 ? err("#DIV/0!") : x / y;
    case "^": { if (x === 0 && y === 0) return err("#NUM!"); const r = x ** y; return Number.isFinite(r) ? r : err(x === 0 ? "#DIV/0!" : "#NUM!"); }
  }
  throw new Error(`bad operator ${op}`);
}

// Compiles an AST once into nested closures (no eval, no new Function): row -> value.
export function compile(ast, cell, call) {
  switch (ast.k) {
    case "lit": { const v = ast.v; return () => v; }
    case "ref": { const r = ast.v; return (row) => { const v = cell(r, row); return v === undefined || v === null ? EMPTY : v; }; }
    case "neg": case "pct": { const e = compile(ast.e, cell, call); const neg = ast.k === "neg"; return (row) => { const n = toNumber(scalar(e(row))); return isErr(n) ? n : neg ? -n : n / 100; }; }
    case "bin": { const l = compile(ast.l, cell, call), r = compile(ast.r, cell, call), op = ast.op; return (row) => binary(op, scalar(l(row)), scalar(r(row))); }
    case "call": { const args = ast.args.map((a) => compile(a, cell, call)), name = ast.name; return (row) => call(name, args.map((f) => f(row))); }
    case "range": throw new Error("ranges are not compiled in the spike");
  }
  throw new Error(`bad node ${ast.k}`);
}
const scalar = (v) => (v && typeof v === "object" && v.range ? err("#VALUE!") : v);

// Compares a result with the expected value: numbers to a relative 1e-9, text exactly, errors by code.
export function sameValue(actual, expected) {
  if (isErr(expected)) return isErr(actual) && actual.error === expected.error;
  if (isErr(actual)) return false;
  if (typeof expected === "number") { if (typeof actual !== "number" || !Number.isFinite(actual)) return false; if (expected === 0) return Math.abs(actual) <= 1e-9; return Math.abs(actual - expected) <= 1e-9 * Math.abs(expected); }
  return actual === expected;
}

// A result a library or engine returned, normalised to number | string | boolean | {error}.
export function normalise(v) {
  if (v === EMPTY || v === null || v === undefined) return 0;
  if (typeof v === "number") return Number.isFinite(v) ? v : { error: "#NUM!" };
  if (typeof v === "string" || typeof v === "boolean" || isErr(v)) return v;
  if (v && typeof v === "object" && v.range) return { error: "#VALUE!" };
  return { error: `unexpected ${Object.prototype.toString.call(v)}` };
}
