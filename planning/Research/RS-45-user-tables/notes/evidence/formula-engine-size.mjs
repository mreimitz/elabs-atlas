// DG-596 M1 spike, criteria 5 (size) and 6 (safety).
//   node formula-engine-size.mjs <repo> <scratch install> <out dir>
// Size: each candidate bundled for the browser with the repo's esbuild (minified, ESM, tree-shaken),
// gzip -9 of the JS plus gzip -9 of any WASM file it loads. Safety: the bundles and WASM glue are
// scanned for eval / new Function / Function( and for network, file-system, clock and random calls;
// the WASM import list shows which host functions the compiled engine can reach.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const [repo, scratch, outDir] = process.argv.slice(2);
const nm = `${scratch}/node_modules`;
const esbuild = (await import(`${repo}/node_modules/.pnpm/esbuild@0.25.12/node_modules/esbuild/lib/main.js`)).default;
// Function list v1 of DG-596 without the four Atlas functions and TODAY's clock (TODAY is kept).
const V1 =
  "IF IFS AND OR NOT XOR SWITCH IFERROR IFNA ISBLANK ISNUMBER ISTEXT ISERROR SUM AVERAGE MIN MAX COUNT COUNTA COUNTBLANK MEDIAN PRODUCT SUMIF COUNTIF AVERAGEIF ROUND ROUNDUP ROUNDDOWN INT ABS MOD POWER SQRT CEILING FLOOR CONCAT TEXTJOIN LEFT RIGHT MID LEN UPPER LOWER PROPER TRIM SUBSTITUTE REPLACE FIND SEARCH TEXT VALUE REPT EXACT TODAY DATE YEAR MONTH DAY WEEKDAY WEEKNUM DAYS DATEDIF EDATE EOMONTH WORKDAY NETWORKDAYS".split(" ");
const gz = (buf) => gzipSync(buf, { level: 9 }).length;
const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
const fzPkg = `${nm}/formualizer/pkg`;
writeFileSync(
  join(outDir, "fz-shim.mjs"),
  `import * as bg from ${JSON.stringify(`${fzPkg}/formualizer_wasm_bg.js`)};
const module = await WebAssembly.compileStreaming(fetch("/fz.wasm"));
const imports = {}; for (const i of WebAssembly.Module.imports(module)) imports[i.module] = bg;
const instance = await WebAssembly.instantiate(module, imports);
bg.__wbg_set_wasm(instance.exports); instance.exports.__wbindgen_start();
export * from ${JSON.stringify(`${fzPkg}/formualizer_wasm_bg.js`)};
`,
);
const fzShim = { name: "fz-shim", setup(b) { b.onResolve({ filter: /formualizer_wasm\.js$/ }, () => ({ path: join(outDir, "fz-shim.mjs") })); } };
const candidates = [
  { name: "formula.js, whole package", entry: `export * from "@formulajs/formulajs";` },
  { name: "formula.js, list v1 functions only", entry: `export { ${V1.join(", ")} } from "@formulajs/formulajs";` },
  { name: "@sheetxl/formulas (MIT part, no runtime)", entry: `export { default } from "@sheetxl/formulas";` },
  { name: "IronCalc", entry: `export * from "@ironcalc/wasm"; export { default } from "@ironcalc/wasm";`, wasm: `${nm}/@ironcalc/wasm/wasm_bg.wasm` },
  { name: "Formualizer", entry: `export * from "formualizer";`, wasm: `${fzPkg}/formualizer_wasm_bg.wasm` },
];
const scans = {
  "eval(": /(^|[^\w.$])eval\s*\(/g,
  "new Function": /new\s+Function\s*\(/g,
  "Function(": /(^|[^\w.$])Function\s*\(/g,
  "fetch(": /(^|[^\w$])fetch\s*\(/g,
  XMLHttpRequest: /XMLHttpRequest/g,
  "import(": /(^|[^\w$.])import\s*\(/g,
  "node:fs / require(fs)": /["'](node:)?fs["']/g,
  "Math.random": /Math\.random/g,
  "Date.now / new Date()": /Date\.now\s*\(|new Date\(\)/g,
  "crypto.getRandomValues": /getRandomValues/g,
};
const rows = [];
for (const c of candidates) {
  const file = join(outDir, `size-${rows.length}.js`);
  writeFileSync(join(outDir, `size-entry-${rows.length}.mjs`), c.entry);
  await esbuild.build({ entryPoints: [join(outDir, `size-entry-${rows.length}.mjs`)], bundle: true, minify: true, format: "esm", platform: "browser", target: "es2022", outfile: file, nodePaths: [nm], plugins: [fzShim], logLevel: "error" });
  const js = readFileSync(file);
  const wasm = c.wasm ? readFileSync(c.wasm) : null;
  const text = js.toString("utf8");
  const found = Object.fromEntries(Object.entries(scans).map(([k, re]) => [k, (text.match(re) ?? []).length]).filter(([, n]) => n > 0));
  const contexts = [...text.matchAll(/(^|[^\w.$])eval\s*\(|new\s+Function\s*\(|(^|[^\w.$])Function\s*\(/g)].slice(0, 3).map((m) => text.slice(Math.max(0, m.index - 60), m.index + 60));
  let wasmImports = null;
  if (wasm) {
    const names = WebAssembly.Module.imports(new WebAssembly.Module(wasm)).map((i) => i.name);
    wasmImports = { count: names.length, notable: names.filter((n) => /random|now|date|fetch|crypto|eval|function|fs|time/i.test(n)) };
  }
  rows.push({ name: c.name, jsGz: gz(js), jsRaw: js.length, wasmGz: wasm ? gz(wasm) : 0, wasmRaw: wasm?.length ?? 0, found, contexts, wasmImports });
}
for (const r of rows) {
  const total = r.jsGz + r.wasmGz;
  console.log(`${r.name}: JS ${kb(r.jsRaw)} raw / ${kb(r.jsGz)} gz, WASM ${kb(r.wasmRaw)} raw / ${kb(r.wasmGz)} gz, total gz ${kb(total)} (${total <= 200 * 1024 ? "within" : "over"} 200 KB)`);
  console.log(`  scan: ${JSON.stringify(r.found)}`);
  if (r.contexts.length) console.log(`  dynamic-code contexts: ${JSON.stringify(r.contexts)}`);
  if (r.wasmImports) console.log(`  WASM imports: ${r.wasmImports.count}, notable: ${JSON.stringify(r.wasmImports.notable)}`);
}
