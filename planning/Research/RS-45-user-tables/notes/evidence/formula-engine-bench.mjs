// DG-596 M1 spike, criterion 4 (speed) in Node 22. One candidate per process:
//   node --experimental-wasm-modules formula-engine-bench.mjs <scratch install> <formulajs|sheetxl|ironcalc|formualizer> [rows]
// Case 1: IF({a} > {b}, {a} - {b}, 0) over `rows` rows (default 1,000,000).  Limit 1.5 s.
// Case 2: SUM(ALLROWS({a}, {g})) with 1,000 groups over the same rows.      Limit 2 s.
// Function libraries run path (b): Atlas-style AST evaluated per row, the library's functions
// called for IF and SUM. Workbook engines run path (a): the engine evaluates A1 formulas itself.
// Times are wall clock (performance.now), best of 3 for the in-JS paths, one run for the workbooks.
import { readFileSync } from "node:fs";
import { compile, evaluate, parse } from "./formula-spike-evaluator.mjs";
import { formulajsEngine, localDateToSerial, sheetxlEngine } from "./formula-spike-engines.mjs";

const [scratch, which, rowsArg] = process.argv.slice(2);
const nm = `${scratch}/node_modules`;
const N = Number(rowsArg ?? 1_000_000);
const GROUPS = 1000;
const a = new Float64Array(N);
const b = new Float64Array(N);
const g = new Int32Array(N);
let seed = 42;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
for (let i = 0; i < N; i++) {
  a[i] = Math.round(rnd() * 10000) / 100;
  b[i] = Math.round(rnd() * 10000) / 100;
  g[i] = Math.floor(rnd() * GROUPS);
}
let expectedSum = 0;
for (let i = 0; i < N; i++) expectedSum += a[i] > b[i] ? a[i] - b[i] : 0;
const groupSums = new Float64Array(GROUPS);
for (let i = 0; i < N; i++) groupSums[g[i]] += a[i];
const ms = (t) => `${(performance.now() - t).toFixed(0)} ms`;
const best = (f, n = 3) => {
  let m = Infinity;
  let r;
  for (let k = 0; k < n; k++) {
    const t = performance.now();
    r = f();
    m = Math.min(m, performance.now() - t);
  }
  return [`${m.toFixed(0)} ms`, r];
};
const check = (out) => {
  let s = 0;
  for (let i = 0; i < N; i++) s += out[i];
  return Math.abs(s - expectedSum) < 1e-6 * expectedSum ? "result checked" : `WRONG sum ${s} vs ${expectedSum}`;
};
const checkGroups = (sums) => {
  for (let k = 0; k < GROUPS; k++) {
    if (typeof sums[k] !== "number" || Math.abs(sums[k] - groupSums[k]) > 1e-6 * Math.abs(groupSums[k])) return `WRONG, group ${k} gives ${JSON.stringify(sums[k])}`;
  }
  return "result checked";
};
console.log(`${which}: ${N} rows, Node ${process.version}`);

if (which === "formulajs" || which === "sheetxl") {
  const engine =
    which === "formulajs"
      ? formulajsEngine(await import(`${nm}/@formulajs/formulajs/lib/esm/index.mjs`))
      : sheetxlEngine(await import(`${nm}/@sheetxl/formulas/node/esm/index.mjs`));
  const ast = parse("IF(C1>D1,C1-D1,0)");
  const cols = { C1: a, D1: b };
  // (b1) tree walk per row, library IF
  const [t1, r1] = best(() => {
    const out = new Float64Array(N);
    let row = 0;
    const scope = { cell: (ref) => cols[ref][row], call: engine.call };
    for (; row < N; row++) out[row] = evaluate(ast, scope);
    return out;
  });
  console.log(`IF, tree walk, library IF per row: ${t1} (${check(r1)})`);
  // (b2) AST compiled once to closures, library IF per row
  const [t2, r2] = best(() => {
    const f = compile(ast, (ref, row) => cols[ref][row], engine.call);
    const out = new Float64Array(N);
    for (let row = 0; row < N; row++) out[row] = f(row);
    return out;
  });
  console.log(`IF, compiled closures, library IF per row: ${t2} (${check(r2)})`);
  // (b3) the same closures, IF handled by the adapter itself (no library call)
  const ownIf = (name, args) => (name === "IF" ? (args[0] ? args[1] : args[2]) : engine.call(name, args));
  const [t3, r3] = best(() => {
    const f = compile(ast, (ref, row) => cols[ref][row], ownIf);
    const out = new Float64Array(N);
    for (let row = 0; row < N; row++) out[row] = f(row);
    return out;
  });
  console.log(`IF, compiled closures, adapter IF (no library call): ${t3} (${check(r3)})`);
  // ALLROWS: partition once, library SUM once per group, broadcast to every row
  const [t4, r4] = best(() => {
    const parts = Array.from({ length: GROUPS }, () => []);
    for (let i = 0; i < N; i++) parts[g[i]].push(a[i]);
    let sums;
    try {
      sums = parts.map((p) => engine.call("SUM", [{ range: p }]));
    } catch (e) {
      sums = [{ error: `throw: ${e.message}` }];
    }
    const out = new Float64Array(N);
    for (let i = 0; i < N; i++) out[i] = sums[g[i]];
    return sums;
  });
  console.log(`SUM(ALLROWS(a, g)), 1,000 groups, library SUM per group: ${t4} (${checkGroups(r4)})`);
  if (which === "formulajs") {
    // date-wrap cost: DATE returns a local-time JS Date that the adapter turns into a serial
    const F = await import(`${nm}/@formulajs/formulajs/lib/esm/index.mjs`);
    const [t5] = best(() => {
      let s = 0;
      for (let i = 0; i < N; i++) s += F.DATE(2000 + (i % 30), 1 + (i % 12), 1 + (i % 28)).getTime();
      return s;
    });
    const [t6] = best(() => {
      let s = 0;
      for (let i = 0; i < N; i++) s += localDateToSerial(F.DATE(2000 + (i % 30), 1 + (i % 12), 1 + (i % 28)));
      return s;
    });
    const [t7] = best(() => {
      let s = 0;
      for (let i = 0; i < N; i++) s += engine.call("YEAR", [36526 + (i % 10000)]);
      return s;
    });
    console.log(`DATE x${N}: library only ${t5}, with serial wrap ${t6}. YEAR(serial) through the adapter x${N}: ${t7}`);
  }
} else if (which === "ironcalc") {
  const ic = await import(`${nm}/@ironcalc/wasm/wasm.js`);
  ic.initSync({ module: readFileSync(`${nm}/@ironcalc/wasm/wasm_bg.wasm`) });
  let t = performance.now();
  const m = new ic.Model("bench", "en", "UTC", "en");
  m.pauseEvaluation(); // without this every setUserInput re-evaluates the workbook (quadratic load)
  for (let i = 0; i < N; i++) {
    m.setUserInput(0, i + 1, 3, String(a[i]));
    m.setUserInput(0, i + 1, 4, String(b[i]));
    m.setUserInput(0, i + 1, 8, `=IF(C${i + 1}>D${i + 1},C${i + 1}-D${i + 1},0)`);
  }
  const load = ms(t);
  t = performance.now();
  m.resumeEvaluation();
  m.evaluate();
  const evalT = ms(t);
  t = performance.now();
  const out = new Float64Array(N);
  for (let i = 0; i < N; i++) out[i] = Number(m.getFormattedCellValue(0, i + 1, 8));
  const read = ms(t);
  console.log(`IF, workbook: load ${load}, evaluate ${evalT}, read back ${read} (${check(out)})`);
  t = performance.now();
  m.pauseEvaluation();
  for (let i = 0; i < N; i++) m.setUserInput(0, i + 1, 7, String(g[i]));
  for (let k = 0; k < GROUPS; k++) m.setUserInput(0, k + 1, 9, `=SUMIF(G$1:G$${N},${k},C$1:C$${N})`);
  const load2 = ms(t);
  t = performance.now();
  m.resumeEvaluation();
  m.evaluate();
  const eval2 = ms(t);
  const sums = [];
  for (let k = 0; k < GROUPS; k++) sums.push(Number(m.getFormattedCellValue(0, k + 1, 9)));
  console.log(`SUMIF per group (1,000 cells), workbook: load ${load2}, evaluate ${eval2} (evaluate re-runs the IF column too; ${checkGroups(sums)})`);
} else if (which === "formualizer") {
  const fz = await import(`${nm}/formualizer/dist/index.js`);
  let t = performance.now();
  const wb = new fz.Workbook();
  wb.addSheet("S");
  wb.setColumns("S", 1, 3, [a, b]);
  for (let i = 0; i < N; i++) wb.setFormula("S", i + 1, 8, `=IF(C${i + 1}>D${i + 1},C${i + 1}-D${i + 1},0)`);
  const load = ms(t);
  t = performance.now();
  wb.evaluateAll();
  const evalT = ms(t);
  t = performance.now();
  const out = new Float64Array(N);
  for (let i = 0; i < N; i++) out[i] = wb.evaluateCell("S", i + 1, 8);
  const read = ms(t);
  console.log(`IF, workbook: load ${load}, evaluate ${evalT}, read back ${read} (${check(out)})`);
  t = performance.now();
  wb.setColumns("S", 1, 7, [g]);
  for (let k = 0; k < GROUPS; k++) wb.setFormula("S", k + 1, 9, `=SUMIF(G$1:G$${N},${k},C$1:C$${N})`);
  const load2 = ms(t);
  t = performance.now();
  wb.evaluateAll();
  const eval2 = ms(t);
  const sums = [];
  for (let k = 0; k < GROUPS; k++) sums.push(wb.evaluateCell("S", k + 1, 9));
  console.log(`SUMIF per group (1,000 cells), workbook: load ${load2}, evaluate ${eval2} (${checkGroups(sums)})`);
}
