// The Atlas formula language as DG-596 specifies it, for the prototype: Excel syntax and functions,
// columns and values written {Name}. Shows behaviour and words; the product takes its functions from
// an open-source library behind one adapter. Never runs code.
//
// Values: number, text (string), date ('YYYY-MM-DD' string), yes/no (boolean), list (array),
// empty (null), error ({error:'#DIV/0!'}).

export const TODAY = '2026-12-17';
const isDate = v => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v);
const dnum = v => Date.UTC(+v.slice(0, 4), +v.slice(5, 7) - 1, +v.slice(8, 10)) / 864e5;
const dstr = n => new Date(Math.round(n) * 864e5).toISOString().slice(0, 10);
const E = error => ({ error });
export const isErr = v => v && typeof v === 'object' && !Array.isArray(v) && 'error' in v;
const blank = v => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);

// ---- the function list (FORMULA_FUNCTIONS): one source for completion, signature help, hover, checks, docs
// where: t table, c chart, d document or story, b whiteboard
const F = (name, group, sig, desc, ret, where = 'tcdb', min = 0, max = 99, example = '') => ({ name, group, sig, desc, ret, where, min, max, example });
export const FUNCTIONS = [
  F('IF', 'Logic', 'IF(condition, value_if_true, [value_if_false])', 'One value when the condition is true, another when it is not.', 'any', 'tcdb', 2, 3, 'IF({Status} = "Done", "✓", "")'),
  F('IFS', 'Logic', 'IFS(condition1, value1, [condition2, value2], …)', 'The value of the first condition that is true.', 'any', 'tcdb', 2, 99, 'IFS({Risk} >= 3, "High", {Risk} = 2, "Medium", TRUE, "Low")'),
  F('AND', 'Logic', 'AND(condition1, [condition2], …)', 'True when every condition is true.', 'check', 'tcdb', 1, 99),
  F('OR', 'Logic', 'OR(condition1, [condition2], …)', 'True when at least one condition is true.', 'check', 'tcdb', 1, 99),
  F('NOT', 'Logic', 'NOT(condition)', 'True becomes false and false becomes true.', 'check', 'tcdb', 1, 1),
  F('IFERROR', 'Logic', 'IFERROR(value, value_if_error)', 'The value, or another one when it is an error such as #DIV/0!.', 'any', 'tcdb', 2, 2, 'IFERROR({Spent} / {Budget}, 0)'),
  F('ISBLANK', 'Logic', 'ISBLANK(value)', 'True when the value is empty.', 'check', 'tcdb', 1, 1),
  F('SUM', 'Numbers', 'SUM(number1, [number2], …)', 'Adds numbers and lists of numbers.', 'number', 'tcdb', 1, 99, 'SUM({Day rate})'),
  F('AVERAGE', 'Numbers', 'AVERAGE(number1, [number2], …)', 'The mean of the numbers.', 'number', 'tcdb', 1, 99),
  F('MIN', 'Numbers', 'MIN(number1, [number2], …)', 'The smallest number.', 'number', 'tcdb', 1, 99),
  F('MAX', 'Numbers', 'MAX(number1, [number2], …)', 'The largest number.', 'number', 'tcdb', 1, 99),
  F('COUNT', 'Numbers', 'COUNT(value1, [value2], …)', 'How many numbers there are.', 'number', 'tcdb', 1, 99),
  F('COUNTA', 'Numbers', 'COUNTA(value1, [value2], …)', 'How many values are not empty.', 'number', 'tcdb', 1, 99),
  F('COUNTIF', 'Numbers', 'COUNTIF(list, criterion)', 'How many values of the list meet the criterion, such as "Done" or ">3".', 'number', 'tcdb', 2, 2, 'COUNTIF(ALLROWS({Status}), "Done")'),
  F('ROUND', 'Numbers', 'ROUND(number, digits)', 'Rounded to so many decimals.', 'number', 'tcdb', 2, 2, 'ROUND({Rate} * 1.081, 2)'),
  F('ROUNDUP', 'Numbers', 'ROUNDUP(number, digits)', 'Rounded away from zero.', 'number', 'tcdb', 2, 2),
  F('ROUNDDOWN', 'Numbers', 'ROUNDDOWN(number, digits)', 'Rounded toward zero.', 'number', 'tcdb', 2, 2),
  F('ABS', 'Numbers', 'ABS(number)', 'The number without its sign.', 'number', 'tcdb', 1, 1),
  F('INT', 'Numbers', 'INT(number)', 'Rounded down to a whole number.', 'number', 'tcdb', 1, 1),
  F('MOD', 'Numbers', 'MOD(number, divisor)', 'What is left after dividing.', 'number', 'tcdb', 2, 2),
  F('CONCAT', 'Text', 'CONCAT(text1, [text2], …)', 'Joins texts.', 'text', 'tcdb', 1, 99),
  F('TEXTJOIN', 'Text', 'TEXTJOIN(separator, ignore_empty, text1, …)', 'Joins texts with a separator between them.', 'text', 'tcdb', 3, 99, 'TEXTJOIN(", ", TRUE, {Supplier})'),
  F('LEFT', 'Text', 'LEFT(text, [count])', 'The first characters.', 'text', 'tcdb', 1, 2),
  F('RIGHT', 'Text', 'RIGHT(text, [count])', 'The last characters.', 'text', 'tcdb', 1, 2),
  F('LEN', 'Text', 'LEN(text)', 'How many characters.', 'number', 'tcdb', 1, 1),
  F('UPPER', 'Text', 'UPPER(text)', 'In capitals.', 'text', 'tcdb', 1, 1),
  F('LOWER', 'Text', 'LOWER(text)', 'In small letters.', 'text', 'tcdb', 1, 1),
  F('TRIM', 'Text', 'TRIM(text)', 'Without spaces at the ends and doubled inside.', 'text', 'tcdb', 1, 1),
  F('SEARCH', 'Text', 'SEARCH(find, within)', 'Where a text starts in another, ignoring case; #VALUE! when it is not there.', 'number', 'tcdb', 2, 2),
  F('TODAY', 'Dates', 'TODAY()', "Today's date in your organization's time zone.", 'date', 'tcdb', 0, 0),
  F('DATE', 'Dates', 'DATE(year, month, day)', 'A date from its parts.', 'date', 'tcdb', 3, 3),
  F('DAYS', 'Dates', 'DAYS(end_date, start_date)', 'Whole days from the start to the end.', 'number', 'tcdb', 2, 2, 'DAYS({Due}, TODAY())'),
  F('EDATE', 'Dates', 'EDATE(date, months)', 'The same day so many months later.', 'date', 'tcdb', 2, 2),
  F('YEAR', 'Dates', 'YEAR(date)', 'The year of a date.', 'number', 'tcdb', 1, 1),
  F('MONTH', 'Dates', 'MONTH(date)', 'The month of a date, 1 to 12.', 'number', 'tcdb', 1, 1),
  F('DAY', 'Dates', 'DAY(date)', 'The day of the month.', 'number', 'tcdb', 1, 1),
  F('ALLROWS', 'Atlas', 'ALLROWS(column, [group])', "The whole column as a list; with a group, only the rows with this row's value of the group.", 'list', 'tc', 1, 2, '{Cost} / SUM(ALLROWS({Cost})) * 100'),
  F('RUNNING', 'Atlas', 'RUNNING(column, [group])', 'The sum up to this row (charts only).', 'number', 'c', 1, 2),
  F('PREVIOUS', 'Atlas', 'PREVIOUS(column, [group])', 'The value one row up (charts only).', 'any', 'c', 1, 2),
  F('FIRSTVALUE', 'Atlas', 'FIRSTVALUE(column, [group])', 'The first filled value (charts only).', 'any', 'c', 1, 2),
];
export const BY_NAME = Object.fromEntries(FUNCTIONS.map(f => [f.name, f]));
export const NEVER = {
  VLOOKUP: 'Atlas connects tables instead: connect the column to the other table, then show more from it.',
  HLOOKUP: 'Atlas connects tables instead: connect the column to the other table, then show more from it.',
  XLOOKUP: 'Atlas connects tables instead: connect the column to the other table, then show more from it.',
  INDEX: 'Atlas connects tables instead: connect the column to the other table, then show more from it.',
  MATCH: 'Atlas connects tables instead: connect the column to the other table, then show more from it.',
  NOW: 'Use TODAY(): a time of day would change the result every second.',
  RAND: 'A random number would differ for every reader.', RANDBETWEEN: 'A random number would differ for every reader.',
  INDIRECT: 'Atlas formulas name columns and values directly.', OFFSET: 'Atlas formulas name columns and values directly.',
  WEBSERVICE: 'Atlas formulas never reach the internet.', CELL: 'Not available in Atlas.', INFO: 'Not available in Atlas.',
};
const WHERE_WORD = { t: 'tables', c: 'charts', d: 'documents', b: 'whiteboards' };

// ---- tokens with positions (also the editor's highlighting)
export function tokenize(src) {
  const out = []; let i = 0;
  while (i < src.length) {
    const c = src[i], s = i;
    if (/\s/.test(c)) { while (i < src.length && /\s/.test(src[i])) i++; out.push({ k: 'ws', s, e: i }); continue }
    if (c === '"') { i++; while (i < src.length && !(src[i] === '"' && src[i + 1] !== '"')) i += src[i] === '"' ? 2 : 1; const closed = i < src.length; if (closed) i++; out.push({ k: 'str', s, e: i, v: src.slice(s + 1, closed ? i - 1 : i).replace(/""/g, '"'), open: !closed }); continue }
    if (c === '{') { const j = src.indexOf('}', i); const closed = j >= 0; i = closed ? j + 1 : src.length; out.push({ k: 'ref', s, e: i, v: src.slice(s + 1, closed ? i - 1 : i), open: !closed }); continue }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || ''))) { while (i < src.length && /[0-9.]/.test(src[i])) i++; out.push({ k: 'num', s, e: i, v: parseFloat(src.slice(s, i)) }); continue }
    if (/[A-Za-z_]/.test(c)) { while (i < src.length && /[A-Za-z0-9_.]/.test(src[i])) i++; const w = src.slice(s, i); let j = i; while (/\s/.test(src[j] || '')) j++; out.push({ k: src[j] === '(' ? 'fn' : 'name', s, e: i, v: w }); continue }
    const two = src.slice(i, i + 2);
    if (['<>', '<=', '>=', '!='].includes(two)) { i += 2; out.push({ k: 'op', s, e: i, v: two === '!=' ? '<>' : two }); continue }
    if ('+-*/^&=<>%×÷−'.includes(c)) { i++; out.push({ k: 'op', s, e: i, v: c === '×' ? '*' : c === '÷' ? '/' : c === '−' ? '-' : c }); continue }
    if ('(),'.includes(c)) { i++; out.push({ k: c, s, e: i }); continue }
    i++; out.push({ k: 'bad', s, e: i, v: c });
  }
  return out;
}

// ---- parser: Excel precedence. Throws {s, e, msg} when the formula cannot be read.
export function parse(src) {
  const t = tokenize(src).filter(x => x.k !== 'ws'); let i = 0;
  const end = src.length;
  const fail = (x, msg) => { throw { s: x ? x.s : end, e: x ? x.e : end, msg } };
  const peek = () => t[i];
  const cmp = () => { let l = cat(); while (peek()?.k === 'op' && ['=', '<>', '<', '>', '<=', '>='].includes(peek().v)) { const o = t[i++].v; l = { t: 'bin', o, l, r: cat(), s: l.s } } return l };
  const cat = () => { let l = add(); while (peek()?.k === 'op' && peek().v === '&') { i++; l = { t: 'bin', o: '&', l, r: add(), s: l.s } } return l };
  const add = () => { let l = mul(); while (peek()?.k === 'op' && '+-'.includes(peek().v)) { const o = t[i++].v; l = { t: 'bin', o, l, r: mul(), s: l.s } } return l };
  const mul = () => { let l = pow(); while (peek()?.k === 'op' && '*/'.includes(peek().v)) { const o = t[i++].v; l = { t: 'bin', o, l, r: pow(), s: l.s } } return l };
  const pow = () => { let l = un(); while (peek()?.k === 'op' && peek().v === '^') { i++; l = { t: 'bin', o: '^', l, r: un(), s: l.s } } return l };
  const un = () => { if (peek()?.k === 'op' && '-+'.includes(peek().v)) { const x = t[i++]; const v = un(); return x.v === '-' ? { t: 'neg', v, s: x.s } : v } return pct() };
  const pct = () => { let v = prim(); while (peek()?.k === 'op' && peek().v === '%') { i++; v = { t: 'pct', v, s: v.s } } return v };
  const prim = () => {
    const x = t[i++];
    if (!x) fail(null, 'Not complete yet');
    if (x.k === 'num') return { t: 'num', v: x.v, s: x.s, e: x.e };
    if (x.k === 'str') { if (x.open) fail(x, 'A text needs its closing "'); return { t: 'str', v: x.v, s: x.s, e: x.e } }
    if (x.k === 'ref') { if (x.open) fail(x, 'A name needs its closing }'); return { t: 'ref', v: x.v.trim(), s: x.s, e: x.e } }
    if (x.k === 'name') { const u = x.v.toUpperCase(); if (u === 'TRUE' || u === 'FALSE') return { t: 'bool', v: u === 'TRUE', s: x.s, e: x.e }; fail(x, `Write names in braces: {${x.v}}`) }
    if (x.k === 'fn') {
      i++; const args = [];
      if (peek()?.k === ')') { const c = t[i++]; return { t: 'call', f: x.v.toUpperCase(), a: args, s: x.s, ns: x.s, ne: x.e, e: c.e } }
      for (;;) { args.push(cmp()); const c = t[i++]; if (!c) fail(null, `${x.v.toUpperCase()}( needs its closing )`); if (c.k === ')') return { t: 'call', f: x.v.toUpperCase(), a: args, s: x.s, ns: x.s, ne: x.e, e: c.e }; if (c.k !== ',') fail(c, 'A comma or ) is missing here') }
    }
    if (x.k === '(') { const v = cmp(); const c = t[i++]; if (!c || c.k !== ')') fail(c, 'A ) is missing'); return v }
    fail(x, x.k === 'bad' ? `“${x.v}” is not part of a formula` : 'Something is missing before this');
  };
  if (!t.length) fail(null, 'Empty');
  const ast = cmp();
  if (i < t.length) fail(t[i], 'An operator such as + or & is missing here');
  return ast;
}

// ---- names: the person writes labels; the stored form uses keys (renaming changes no formula)
export const toStored = (src, names) => src.replace(/\{([^}]*)\}/g, (m, n) => { const x = names.find(c => c.label.toLowerCase() === n.trim().toLowerCase()); return x ? `{${x.key}}` : m });
export const toShown = (f, names) => (f || '').replace(/\{([^}]*)\}/g, (m, k) => { const x = names.find(c => c.key === k); return x ? `{${x.label}}` : m });

// ---- checker: diagnostics with positions and plain words, as the editor and assistants show them
const lev = (a, b) => { a = a.toLowerCase(); b = b.toLowerCase(); const d = Array.from({ length: a.length + 1 }, (_, i) => [i]); for (let j = 1; j <= b.length; j++)d[0][j] = j; for (let i = 1; i <= a.length; i++)for (let j = 1; j <= b.length; j++)d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length] };
const near = (w, list) => { let best = null, bd = 99; for (const x of list) { const d = lev(w, x); if (d < bd) { bd = d; best = x } } return bd <= Math.max(2, Math.floor(w.length / 3)) ? best : null };
export function check(src, ctx) {
  // ctx: {where: 't'|'c'|'d'|'b', names: [{key?, label, type}]}
  let ast; try { ast = parse(src) } catch (x) { return { ast: null, diags: [{ s: x.s, e: Math.max(x.e, x.s + 1), code: 'bad-formula', msg: x.msg }] } }
  const diags = []; const labels = ctx.names.map(n => n.label);
  const walk = n => {
    if (!n) return;
    if (n.t === 'ref') { if (!ctx.names.some(c => c.label.toLowerCase() === n.v.toLowerCase())) { const d = near(n.v, labels); diags.push({ s: n.s, e: n.e, code: 'unknown-reference', msg: `Nothing here is called {${n.v}}.` + (d ? ` Did you mean {${d}}?` : ''), fix: d ? { label: `Change to {${d}}`, text: `{${d}}` } : null }) } }
    if (n.t === 'call') {
      const f = BY_NAME[n.f];
      if (NEVER[n.f]) diags.push({ s: n.ns, e: n.ne, code: 'not-available', msg: `${n.f} is not available. ${NEVER[n.f]}` });
      else if (!f) { const d = near(n.f, FUNCTIONS.filter(x => x.where.includes(ctx.where)).map(x => x.name)); diags.push({ s: n.ns, e: n.ne, code: 'unknown-function', msg: `There is no function ${n.f}.` + (d ? ` Did you mean ${d}?` : ''), fix: d ? { label: `Change to ${d}`, text: d } : null }) }
      else if (!f.where.includes(ctx.where)) diags.push({ s: n.ns, e: n.ne, code: f.group === 'Atlas' && f.where === 'c' ? 'order-function' : 'not-available', msg: f.where === 'c' ? `${n.f} works in charts only: the rows of a table have no fixed order.` : `${n.f} works in ${[...f.where].map(w => WHERE_WORD[w]).join(' and ')} only.` });
      else if (n.a.length < f.min || n.a.length > f.max) diags.push({ s: n.s, e: n.e, code: 'wrong-arguments', msg: `${f.sig}: ${n.a.length < f.min ? 'a value is missing' : 'one value too many'}.` });
      n.a.forEach(walk);
    }
    if (n.t === 'bin') { walk(n.l); walk(n.r) } if (n.t === 'neg' || n.t === 'pct') walk(n.v);
  };
  walk(ast);
  return { ast, diags };
}

// ---- evaluator: Excel semantics (an empty value is 0 in arithmetic and "" in text); errors are values
const one = v => Array.isArray(v) ? (v.length === 1 ? v[0] : v) : v;
const N = v => { v = one(v); if (isErr(v)) throw v; if (blank(v)) return 0; if (typeof v === 'boolean') return v ? 1 : 0; if (typeof v === 'number') return v; if (isDate(v)) return dnum(v); const x = Number(v); if (typeof v === 'string' && v.trim() !== '' && !isNaN(x)) return x; throw E('#VALUE!') };
const S = v => { v = one(v); if (isErr(v)) throw v; if (blank(v)) return ''; if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE'; return String(v) };
const B = v => { v = one(v); if (isErr(v)) throw v; if (blank(v)) return false; if (typeof v === 'boolean') return v; if (typeof v === 'number') return v !== 0; const u = String(v).toUpperCase(); if (u === 'TRUE') return true; if (u === 'FALSE') return false; throw E('#VALUE!') };
const flat = a => a.flatMap(x => Array.isArray(x) ? x : [x]);
const nums = a => flat(a).filter(x => !blank(x) && !(typeof x === 'string' && !isDate(x) && isNaN(Number(x)))).map(N);
const crit = (v, c) => { const m = String(c).match(/^(<>|<=|>=|<|>|=)?(.*)$/); const o = m[1] || '=', r = m[2]; const a = one(v); const numeric = r.trim() !== '' && !isNaN(Number(r)); const x = numeric ? (blank(a) ? null : Number(a)) : S(a).toLowerCase(), y = numeric ? Number(r) : r.toLowerCase(); if (x === null) return o === '<>'; return o === '=' ? x === y : o === '<>' ? x !== y : o === '<' ? x < y : o === '>' ? x > y : o === '<=' ? x <= y : x >= y };
const round = (v, d, how) => { const f = 10 ** d; const x = v * f; const r = how === 'up' ? Math.sign(x) * Math.ceil(Math.abs(x) - 1e-9) : how === 'down' ? Math.trunc(x) : Math.sign(x) * Math.round(Math.abs(x)); return r / f };
const FN = {
  AND: a => a.every(B), OR: a => a.some(B), NOT: a => !B(a[0]), ISBLANK: a => blank(one(a[0])),
  SUM: a => nums(a).reduce((x, y) => x + y, 0), AVERAGE: a => { const l = nums(a); if (!l.length) throw E('#DIV/0!'); return l.reduce((x, y) => x + y, 0) / l.length },
  MIN: a => { const l = nums(a); return l.length ? Math.min(...l) : 0 }, MAX: a => { const l = nums(a); return l.length ? Math.max(...l) : 0 },
  COUNT: a => flat(a).filter(x => typeof x === 'number').length, COUNTA: a => flat(a).filter(x => !blank(x)).length,
  COUNTIF: a => flat([a[0]]).filter(v => crit(v, S(a[1]))).length,
  ROUND: a => round(N(a[0]), N(a[1])), ROUNDUP: a => round(N(a[0]), N(a[1]), 'up'), ROUNDDOWN: a => round(N(a[0]), N(a[1]), 'down'),
  ABS: a => Math.abs(N(a[0])), INT: a => Math.floor(N(a[0])), MOD: a => { const d = N(a[1]); if (d === 0) throw E('#DIV/0!'); const n = N(a[0]); return n - d * Math.floor(n / d) },
  CONCAT: a => flat(a).map(S).join(''), TEXTJOIN: a => flat(a.slice(2)).map(S).filter(x => !(B(a[1]) && x === '')).join(S(a[0])),
  LEFT: a => S(a[0]).slice(0, a.length > 1 ? N(a[1]) : 1), RIGHT: a => { const s = S(a[0]), n = a.length > 1 ? N(a[1]) : 1; return n ? s.slice(-n) : '' },
  LEN: a => S(a[0]).length, UPPER: a => S(a[0]).toUpperCase(), LOWER: a => S(a[0]).toLowerCase(), TRIM: a => S(a[0]).trim().replace(/\s+/g, ' '),
  SEARCH: a => { const k = S(a[1]).toLowerCase().indexOf(S(a[0]).toLowerCase()); if (k < 0) throw E('#VALUE!'); return k + 1 },
  TODAY: () => TODAY, DATE: a => dstr(Date.UTC(N(a[0]), N(a[1]) - 1, N(a[2])) / 864e5),
  DAYS: a => N(a[0]) - N(a[1]), EDATE: a => { const d = one(a[0]); if (!isDate(d)) throw E('#VALUE!'); const x = new Date(d); x.setUTCMonth(x.getUTCMonth() + N(a[1])); return x.toISOString().slice(0, 10) },
  YEAR: a => { const d = one(a[0]); if (!isDate(d)) throw E('#VALUE!'); return +d.slice(0, 4) }, MONTH: a => { const d = one(a[0]); if (!isDate(d)) throw E('#VALUE!'); return +d.slice(5, 7) }, DAY: a => { const d = one(a[0]); if (!isDate(d)) throw E('#VALUE!'); return +d.slice(8, 10) },
};
export function evaluate(ast, scope) {
  // scope: {get(label) → value, all(label, groupLabel?) → list}
  const ev = n => {
    switch (n.t) {
      case 'num': case 'str': case 'bool': return n.v;
      case 'ref': { const v = scope.get(n.v); return v === undefined ? null : v }
      case 'neg': return -N(ev(n.v));
      case 'pct': return N(ev(n.v)) / 100;
      case 'bin': {
        const l = ev(n.l), r = ev(n.r), o = n.o;
        if (o === '&') return S(l) + S(r);
        if (['=', '<>', '<', '>', '<=', '>='].includes(o)) {
          const a = one(l), b = one(r); if (isErr(a)) throw a; if (isErr(b)) throw b;
          const numeric = (typeof a === 'number' || typeof b === 'number' || (isDate(a) && isDate(b)) || (isDate(a) && blank(b)) || (isDate(b) && blank(a)));
          const x = numeric ? N(a) : S(a).toLowerCase(), y = numeric ? N(b) : S(b).toLowerCase();
          return o === '=' ? x === y : o === '<>' ? x !== y : o === '<' ? x < y : o === '>' ? x > y : o === '<=' ? x <= y : x >= y;
        }
        const a = one(l), b = one(r);
        if (o === '+' && isDate(a) && !isDate(b)) return dstr(dnum(a) + N(b));
        if (o === '-' && isDate(a) && !isDate(b) && !blank(b)) return dstr(dnum(a) - N(b));
        const x = N(a), y = N(b);
        if (o === '/' && y === 0) throw E('#DIV/0!');
        const v = o === '+' ? x + y : o === '-' ? x - y : o === '*' ? x * y : o === '/' ? x / y : x ** y;
        if (!isFinite(v)) throw E('#NUM!'); return v;
      }
      case 'call': {
        const f = n.f;
        if (NEVER[f] || !BY_NAME[f]) throw E('#NAME?');
        if (f === 'IF') { const c = B(ev(n.a[0])); return c ? ev(n.a[1]) : n.a[2] ? ev(n.a[2]) : false }
        if (f === 'IFS') { for (let k = 0; k + 1 < n.a.length; k += 2) if (B(ev(n.a[k]))) return ev(n.a[k + 1]); throw E('#N/A') }
        if (f === 'IFERROR') { try { const v = ev(n.a[0]); if (isErr(v)) return ev(n.a[1]); return v } catch (x) { if (isErr(x)) return ev(n.a[1]); throw x } }
        if (f === 'RUNNING' || f === 'PREVIOUS' || f === 'FIRSTVALUE') { if (n.a[0].t !== 'ref' || !scope.order) throw E('#VALUE!'); return scope.order(f, n.a[0].v, n.a[1]?.t === 'ref' ? n.a[1].v : null) }
        if (f === 'ALLROWS') { if (n.a[0].t !== 'ref') throw E('#VALUE!'); return scope.all(n.a[0].v, n.a[1]?.t === 'ref' ? n.a[1].v : null) }
        if (!FN[f]) throw E('#NAME?');
        const args = n.a.map(ev);
        for (const v of flat(args)) if (isErr(v) && f !== 'ISBLANK') throw v;
        return FN[f](args);
      }
    }
    throw E('#VALUE!');
  };
  try { const v = ev(ast); return typeof v === 'number' ? Math.round(v * 1e9) / 1e9 : v } catch (x) { if (isErr(x)) return x; throw x }
}

/** One call for editors: check, then evaluate against a scope. */
export function run(src, ctx, scope) {
  const { ast, diags } = check(src, ctx);
  if (!ast || diags.length) return { diags, value: undefined };
  return { diags, value: evaluate(ast, scope) };
}

// ---- formatting as Atlas shows a result
export const ERR_WORDS = { '#DIV/0!': 'Divided by 0', '#VALUE!': 'A value of the wrong kind, such as text where a number is needed', '#NUM!': 'The number is too large', '#N/A': 'No condition was true', '#NAME?': 'An unknown function or name' };
export function show(v, format) {
  if (v === undefined) return '';
  if (isErr(v)) return v.error;
  if (blank(v)) return '';
  if (Array.isArray(v)) return v.map(x => show(x, format)).join(', ');
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') {
    const f = format || {};
    if (f.kind === 'percent') return (v * 100).toLocaleString('en-US', { minimumFractionDigits: f.decimals ?? 1, maximumFractionDigits: f.decimals ?? 1 }) + ' %';
    const s = v.toLocaleString('en-US', { minimumFractionDigits: f.decimals ?? 0, maximumFractionDigits: f.decimals ?? 2 });
    return f.kind === 'currency' ? `${f.currency || 'CHF'} ${s}` : s;
  }
  if (isDate(v)) return new Date(v).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  return String(v);
}

// ---- what the editor offers at the caret (completion), and which function the caret is in (signature help)
export function at(src, caret) {
  const before = src.slice(0, caret);
  const ob = before.lastIndexOf('{'), cb = before.lastIndexOf('}');
  const quotes = (before.match(/"/g) || []).length % 2 === 1;
  if (quotes) return { mode: 'text' };
  if (ob > cb) return { mode: 'name', prefix: before.slice(ob + 1), from: ob };
  const m = before.match(/[A-Za-z_][A-Za-z0-9_.]*$/);
  const call = innerCall(src, caret);
  return { mode: 'any', prefix: m ? m[0] : '', from: m ? caret - m[0].length : caret, call };
}
export function innerCall(src, caret) {
  const t = tokenize(src.slice(0, caret)); const stack = [];
  for (let k = 0; k < t.length; k++) { const x = t[k]; if (x.k === 'fn') { let j = k + 1; while (t[j]?.k === 'ws') j++; if (t[j]?.k === '(') { stack.push({ f: x.v.toUpperCase(), arg: 0, s: x.s }); k = j } } else if (x.k === '(') stack.push(null); else if (x.k === ')') stack.pop(); else if (x.k === ',' && stack.length && stack[stack.length - 1]) stack[stack.length - 1].arg++ }
  for (let k = stack.length - 1; k >= 0; k--) if (stack[k]) return stack[k];
  return null;
}
/** The kind of value an argument wants: numbers first for SUM, dates first for DAYS, and so on. */
export function wants(call) {
  if (!call) return null; const f = BY_NAME[call.f]; if (!f) return null;
  if (['Numbers'].includes(f.group) && !['COUNTA', 'COUNTIF'].includes(f.name)) return 'number';
  if (f.group === 'Dates' && !(f.name === 'EDATE' && call.arg === 1) && f.name !== 'DATE') return 'date';
  if (f.group === 'Text' && !(f.name === 'TEXTJOIN' && call.arg < 2)) return 'text';
  if (f.name === 'IF' && call.arg === 0 || ['AND', 'OR', 'NOT'].includes(f.name)) return 'check';
  return null;
}
/** Splits an argument list of a signature, so the editor can bold the active one. */
export function params(sig) { const inner = sig.slice(sig.indexOf('(') + 1, sig.lastIndexOf(')')); return inner ? inner.split(/,\s*/) : [] }
