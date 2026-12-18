// DG-596 M1 spike, criterion 3 (Excel conformance) in Node 22.
// Usage: node --experimental-wasm-modules formula-engine-conformance.mjs <repo> <scratch install>
// Measures every candidate against scripts/fixtures/formula/excel-conformance.json and writes every
// difference to scripts/fixtures/formula/excel-conformance-differences.json. Expected values are
// provisional until the owner saves the workbook in Excel and the JSON is regenerated from it.
import { readFileSync, writeFileSync } from "node:fs";
import { sameValue } from "./formula-spike-evaluator.mjs";
import { formulajsEngine, formualizerEngine, ironcalcEngine, sheetxlEngine } from "./formula-spike-engines.mjs";

const [repo, scratch] = process.argv.slice(2);
const nm = `${scratch}/node_modules`;
const fixture = JSON.parse(readFileSync(`${repo}/scripts/fixtures/formula/excel-conformance.json`, "utf8"));
const ic = await import(`${nm}/@ironcalc/wasm/wasm.js`);
ic.initSync({ module: readFileSync(`${nm}/@ironcalc/wasm/wasm_bg.wasm`) });
const engines = [
  formulajsEngine(await import(`${nm}/@formulajs/formulajs/lib/esm/index.mjs`)),
  sheetxlEngine(await import(`${nm}/@sheetxl/formulas/node/esm/index.mjs`)),
  ironcalcEngine(ic),
  formualizerEngine(await import(`${nm}/formualizer/dist/index.js`)),
];
const report = { fixture: "scripts/fixtures/formula/excel-conformance.json", expectedValues: "provisional", node: process.version, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, engines: {} };
for (const e of engines) {
  const results = e.runCases(fixture.cases);
  const differences = [];
  for (const c of fixture.cases) { const got = results.get(c.id); if (!sameValue(got, c.expected)) differences.push({ id: c.id, group: c.group, formula: c.formula, expected: c.expected, got }); }
  const pass = fixture.cases.length - differences.length;
  report.engines[e.name] = { cases: fixture.cases.length, equal: pass, percent: Number(((100 * pass) / fixture.cases.length).toFixed(2)), differences };
  console.log(`${e.name}: ${pass}/${fixture.cases.length} = ${report.engines[e.name].percent}%`);
}
writeFileSync(`${repo}/scripts/fixtures/formula/excel-conformance-differences.json`, `${JSON.stringify(report, null, 1)}\n`);
