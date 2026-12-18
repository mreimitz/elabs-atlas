// DG-596 M1 spike, criterion 2: the same results in Node 22 and Chromium for the whole fixture.
// Usage (from the repo, with the repo's own esbuild and Playwright):
//   node --experimental-wasm-modules formula-engine-chromium.mjs <repo> <scratch install> <out dir>
// Bundles one browser entry with esbuild, serves it and both WASM files through page.route, runs
// every engine in headless Chromium, runs the same engines in this Node process, and compares the
// two result lists case by case (JSON equality, so even a last-bit float difference counts).
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { formulajsEngine, formualizerEngine, ironcalcEngine, sheetxlEngine } from "./formula-spike-engines.mjs";

const [repo, scratch, outDir] = process.argv.slice(2);
const here = dirname(fileURLToPath(import.meta.url));
const nm = `${scratch}/node_modules`;
const store = `${repo}/node_modules/.pnpm`;
const esbuild = (await import(`${store}/esbuild@0.25.12/node_modules/esbuild/lib/main.js`)).default;
const { chromium } = await import(`${store}/playwright@1.63.0/node_modules/playwright/index.mjs`);
const fixture = JSON.parse(readFileSync(`${repo}/scripts/fixtures/formula/excel-conformance.json`, "utf8"));

// Browser entry. Formualizer is built for bundlers (`import * as wasm from "…wasm"`), so its glue
// module is replaced by a shim that instantiates the WASM with the same imports.
const fzPkg = `${nm}/formualizer/pkg`;
writeFileSync(join(outDir, "fz-shim.mjs"), `
import * as bg from ${JSON.stringify(`${fzPkg}/formualizer_wasm_bg.js`)};
const module = await WebAssembly.compileStreaming(fetch("/fz.wasm"));
const imports = {}; for (const i of WebAssembly.Module.imports(module)) imports[i.module] = bg;
const instance = await WebAssembly.instantiate(module, imports);
bg.__wbg_set_wasm(instance.exports); instance.exports.__wbindgen_start();
export * from ${JSON.stringify(`${fzPkg}/formualizer_wasm_bg.js`)};
`);
writeFileSync(join(outDir, "chromium-entry.mjs"), `
import * as F from "@formulajs/formulajs";
import * as S from "@sheetxl/formulas";
import initIronCalc, * as ic from "@ironcalc/wasm";
import * as fz from "formualizer";
import { formulajsEngine, sheetxlEngine, ironcalcEngine, formualizerEngine } from ${JSON.stringify(`${here}/formula-spike-engines.mjs`)};
window.runAll = async (cases) => {
  await initIronCalc({ module_or_path: "/ic.wasm" });
  const out = {};
  for (const e of [formulajsEngine(F), sheetxlEngine(S), ironcalcEngine(ic), formualizerEngine(fz)]) out[e.name] = [...e.runCases(cases)];
  return out;
};
`);
const fzShim = { name: "fz-shim", setup(b) { b.onResolve({ filter: /formualizer_wasm\.js$/ }, () => ({ path: join(outDir, "fz-shim.mjs") })); } };
await esbuild.build({ entryPoints: [join(outDir, "chromium-entry.mjs")], bundle: true, format: "esm", platform: "browser", target: "es2022", outfile: join(outDir, "chromium-bundle.js"), nodePaths: [nm], plugins: [fzShim], logLevel: "warning" });

const files = {
  "/": ["text/html", `<!doctype html><script type="module" src="/bundle.js"></script>`],
  "/bundle.js": ["text/javascript", readFileSync(join(outDir, "chromium-bundle.js"))],
  "/ic.wasm": ["application/wasm", readFileSync(`${nm}/@ironcalc/wasm/wasm_bg.wasm`)],
  "/fz.wasm": ["application/wasm", readFileSync(`${fzPkg}/formualizer_wasm_bg.wasm`)],
};
let browser;
let inBrowser; let version;
try {
  browser = await chromium.launch({ headless: true });
  version = browser.version();
  const page = await browser.newPage();
  page.on("pageerror", (e) => console.error("pageerror", e.message));
  await page.route("http://spike.local/**", (route) => { const f = files[new URL(route.request().url()).pathname]; return f ? route.fulfill({ contentType: f[0], body: f[1] }) : route.fulfill({ status: 404 }); });
  await page.goto("http://spike.local/");
  await page.waitForFunction(() => typeof window.runAll === "function", null, { timeout: 60000 });
  inBrowser = await page.evaluate((cases) => window.runAll(cases), fixture.cases);
} finally { await browser?.close(); }

const ic = await import(`${nm}/@ironcalc/wasm/wasm.js`);
ic.initSync({ module: readFileSync(`${nm}/@ironcalc/wasm/wasm_bg.wasm`) });
const inNode = {};
for (const e of [formulajsEngine(await import(`${nm}/@formulajs/formulajs/lib/esm/index.mjs`)), sheetxlEngine(await import(`${nm}/@sheetxl/formulas/node/esm/index.mjs`)), ironcalcEngine(ic), formualizerEngine(await import(`${nm}/formualizer/dist/index.js`))]) inNode[e.name] = [...e.runCases(fixture.cases)];

console.log(`Chromium ${version}, Node ${process.version}, time zone ${Intl.DateTimeFormat().resolvedOptions().timeZone}`);
for (const name of Object.keys(inNode)) {
  const b = new Map(inBrowser[name]); const diffs = [];
  // A thrown exception counts as the same result whatever its (minifier-dependent) message says.
  const key = (v) => (v && typeof v.error === "string" && v.error.startsWith("throw:") ? "throw" : JSON.stringify(v));
  for (const [id, v] of inNode[name]) if (key(v) !== key(b.get(id))) diffs.push({ id, node: v, chromium: b.get(id) });
  console.log(`${name}: ${inNode[name].length - diffs.length}/${inNode[name].length} identical`, diffs.length ? JSON.stringify(diffs.slice(0, 8)) : "");
}
