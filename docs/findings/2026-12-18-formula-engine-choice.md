# Formula engine choice for DG-596, measured (2026-12-18)

**Verdict: none of the four candidates passes all six criteria of DG-596 milestone M1, so the
fallback applies: the Atlas grammar of M2 with the functions of formula.js
(`@formulajs/formulajs` 4.6.1, the best-scoring pure TypeScript/JavaScript library at 90.13 %),
its date functions wrapped to Excel serials.** The two WASM workbook engines are the only ones
above 98 % conformance (Formualizer 99.74 %, IronCalc 98.96 %), but they are 3.5 and 23 times
over the 200 KB size limit and miss both speed limits. `@sheetxl/formulas` fails the licence criterion: a declared runtime
dependency is commercial, and its MIT functions do not run without a commercial runtime.
**Every conformance number below is against provisional expected values** written by the
fixture generator, not yet against values Excel calculated; the owner opens the workbook in
Excel once, saves it, and the conformance runner is re-run (see "Re-running").

## Environment

- Apple M4 Max (Mac16,5), macOS (Darwin 25.6.0), Node v22.22.0, time zone Europe/Zurich.
- Chromium 153.0.8010.12 headless, the build the repository's Playwright 1.63.0 installs.
- Bundles: the repository's esbuild 0.25.12, minified ESM for the browser; sizes are gzip
  level 9 (Node `zlib`).
- Candidates installed with `npm install --ignore-scripts` into a scratch folder outside the
  repository: `@formulajs/formulajs` 4.6.1, `@sheetxl/formulas` 1.0.8, `@ironcalc/wasm` 0.9.1,
  `formualizer` 0.18.0. Nothing was added to the repository's `package.json` or lockfile.
- npm facts met on the way: the packages `ironcalc`, `@formualizer/wasm` and
  `@psu3d0/formualizer` do not exist (404); `formualizer-wasm` was unpublished on 2025-09-09.
  `@ironcalc/nodejs` 0.9.1 is a native Node add-on, not WASM, and was not measured.

## The six measurements

| Criterion | formula.js 4.6.1 | @sheetxl/formulas 1.0.8 | IronCalc (@ironcalc/wasm 0.9.1) | Formualizer 0.18.0 |
| --- | --- | --- | --- | --- |
| 1 Licence (files in the package and every runtime dependency) | **pass**: MIT; jstat 1.9.6 MIT (LICENSE file, no licence field), bessel 1.0.2 Apache-2.0 | **fail**: own LICENSE.md MIT, but runtime dependency `@sheetxl/scripting` 1.0.8 is "commercial software ... Commercial use requires a paid license" | **pass**: MIT + Apache-2.0; THIRD-PARTY-NOTICES lists only permissive Rust crates (Unicode-3.0 data counted as ICU/MIT); no npm dependencies | **pass**: MIT + Apache-2.0; no npm dependencies; ships no third-party notices for its bundled Rust crates |
| 2 Node 22 = Chromium, 385 cases | **pass**: 385/385 identical | **pass**: 375/385 identical, the other 10 fail in both with the same failure and differ only in minified class names in the message | **pass**: 385/385 identical | **pass**: 385/385 identical |
| 3 Excel conformance, ≥ 98 % (provisional values) | **fail**: 347/385 = 90.13 % | **fail**: 182/385 = 47.27 % | **pass**: 381/385 = 98.96 % | **pass**: 384/385 = 99.74 % |
| 4a IF over 1,000,000 rows, ≤ 1.5 s | **pass**: 95 ms (path b, compiled) | **pass**: 95 ms (path b; IF runs without the runtime) | **fail**: evaluate 1.24 s, but loading the rows takes 33.5 s (path a) | **fail, close**: evaluate 1.29 s, load 0.88 s, so 2.17 s before reading results (path a) |
| 4b SUM(ALLROWS) with 1,000 groups, ≤ 2 s | **pass**: 23 ms (path b) | **fail**: SUM throws without the runtime (`r.getStats is not a function`) | **fail**: 89.4 s for 1,000 SUMIF cells (path a) | **fail**: 2.71 s for 1,000 SUMIF cells (path a) |
| 5 Browser bundle gain, gzip, WASM included, ≤ 200 KB | **pass**: 27.9 KB (the 66 list functions), 43.6 KB (whole package) | **pass on paper**: 84.2 KB, but this excludes the runtime the functions need | **fail**: 708.9 KB (JS 6.6 + WASM 702.3) | **fail**: 4,582.6 KB (JS 15.0 + WASM 4,567.6) |
| 6 Safety | **pass**: no `eval`, no `new Function`; clock and randomness only in TODAY, NOW, RAND, RANDBETWEEN, each a separate named export that is left out by not importing it | **pass with a caveat**: no `eval`/`new Function` in the bundle; `fetch(` (WEBSERVICE and similar) and `Math.random` sit in functions registered by name, so they can be left out, but the whole provider is one default export | **pass**: no `eval`/`new Function` (one `Function(` hit is a debug-format template string); the WASM imports `random` and `now` for RAND/NOW; leaving them out needs the Atlas checker to reject those names before a formula reaches the engine | **pass**: same as IronCalc; WASM imports `getRandomValues`, `now`, `getTime`, `getTimezoneOffset`; left out by the Atlas checker, or the engine's `setTemporalEgress` policy (not measured) |

Pass/fail for the size criterion counts the code that runs; the "loaded only where formulas are
edited or drawn" half of criterion 5 is a property of how Atlas imports it, true for all four.

## Speed, both paths

Path (a) is the engine evaluating the formula itself; path (b) is the library's functions called
from a JavaScript loop over an Atlas-style syntax tree. Function libraries have no path (a): they
contain no formula parser. Workbook engines have no path (b): they expose no per-function call.
Rows are pseudo-random numbers with a fixed seed; every timed result was summed and checked
against a plain JavaScript computation. In-JS times are the best of three runs.

| Measurement, 1,000,000 rows | formula.js | @sheetxl/formulas |
| --- | --- | --- |
| IF, tree walk per row, library IF | 127 ms | 145 ms |
| IF, syntax tree compiled once to closures, library IF | 95 ms | 95 ms |
| IF, same closures, IF evaluated by the adapter | 91 ms | 88 ms |
| SUM(ALLROWS(a, g)): partition once, library SUM per group, broadcast | 23 ms | throws |
| DATE × 1,000,000: library alone / with the serial wrap | 154 ms / 242 ms | not measured |
| YEAR(serial) × 1,000,000 through the adapter | 251 ms | not measured |

The wrap from formula.js's local-time `Date` to an Excel serial costs about 88 ms per million
dates. An adapter would use path (b) with compiled closures, evaluate IF, IFS, AND, OR, SWITCH,
IFERROR and IFNA itself (Excel evaluates their branches lazily; formula.js receives every
argument already evaluated), and call the library for the rest.

Path (a) for the workbook engines, one run each at 1,000,000 rows. The same IF formula is
written into every row with A1 references, the group sum as one `SUMIF` cell per group (a
workbook has no ALLROWS; the adapter would broadcast the 1,000 sums to the rows):

| Measurement, 1,000,000 rows | IronCalc | Formualizer |
| --- | --- | --- |
| Load the input columns and 1,000,000 formulas | 33,478 ms | 882 ms (numbers through the bulk `setColumns`) |
| Evaluate the IF column | 1,239 ms | 1,286 ms |
| Read 1,000,000 results back one cell at a time | 745 ms | 5,879 ms (a bulk read exists, not measured) |
| Load the group column and 1,000 SUMIF cells | 9,037 ms | 13 ms |
| Evaluate the 1,000 SUMIF cells | 89,370 ms (also re-runs the IF column) | 2,710 ms |
| Peak memory of the process | 1.83 GB | 0.62 GB |

IronCalc re-evaluates the whole workbook on every `setUserInput` unless `pauseEvaluation()` is
called first: without it, loading took 1.4 s for 1,000 rows, 20.4 s for 4,000 and 130 s for 10,000
(quadratic). The numbers above are with evaluation paused while loading.

## Conformance differences

Every difference per candidate is in `scripts/fixtures/formula/excel-conformance-differences.json`
(case id, formula, expected, got), written by the conformance runner beside the fixture.

- **Formualizer (1):** `POWER(-8,1/3)` gives -2; the provisional expected value is `#NUM!`.
- **IronCalc (4):** the same `POWER(-8,1/3)`; `1/3&""` gives 16 significant digits
  (`0.3333333333333333`) where Excel shows 15; `TEXTJOIN("/",TRUE,"x","","y")` keeps the empty
  value (`x//y`); `TEXT(-1234.5,"#,##0")` rounds to `-1,234` where Excel rounds half away from
  zero (`-1,235`).
- **formula.js (38), in kinds:**
  - aggregates cannot tell a range from a literal argument, so `SUM(TRUE,1)`, `AVERAGE(TRUE,3)`,
    `MAX(TRUE,0)`, `COUNT(1,"a",TRUE)`, `COUNTA(1,"",FALSE)` ignore literal booleans or empty
    text, `SUM("a",1)` gives 1 instead of `#VALUE!`, and `MEDIAN`, `PRODUCT` over ranges with
    text go wrong (9 cases);
  - criteria: wildcards (`"a*"`, `"?ear"`), case-insensitive match, `""` and `TRUE` criteria, and
    `AVERAGEIF` with no match (`#NUM!` instead of `#DIV/0!`) (8 cases);
  - `TEXT` format codes: only plain number patterns work; date codes, `000` padding, the `,,`
    scaling and text input fail (6 cases);
  - text: `PROPER` treats only spaces as word breaks, `SEARCH` has no wildcards, `LEFT` and
    `REPLACE` accept out-of-range positions, `REPT` throws on a fractional count and accepts a
    negative one, `VALUE("abc")` gives 0 (9 cases);
  - logic and numbers: `IF("x",1,2)` gives 1 instead of `#VALUE!`, `SWITCH` compares text
    case-sensitively, `MOD(10,-3)` gives -1 instead of -2 (3 cases);
  - dates: `WEEKDAY(…,9)` gives 0 instead of `#NUM!`, `DATEDIF` with the start after the end
    gives a negative number instead of `#NUM!`, `NETWORKDAYS` backwards gives -29 instead of
    -23 (3 cases).
- **@sheetxl/formulas (203):** almost all are exceptions from functions that need the runtime
  (`FormulaContext.getSerialDate() is only valid while a function body is running` 52 times,
  `t is not iterable` 28, `createCriteria` 14, and similar). The MIT package alone is not a
  usable function library.

The formula.js results were the same in the time zones Europe/Zurich, America/Los_Angeles,
Pacific/Auckland and UTC (the runner was run once in each; 347/385 every time).

## The choice

No candidate passes criteria 3 and 4 together with the rest: the two that pass 3 fail 4 and 5,
and the two that pass 5 fail 3. The preferred-order rule ("the smallest that passes 3 and 4") does not
apply. The fallback does: **the Atlas grammar of M2 with formula.js's functions**, the
best-scoring pure TypeScript/JavaScript library (90.13 % against 47.27 %), with:

- the adapter's own lazy IF, IFS, AND, OR, SWITCH, IFERROR and IFNA;
- dates passed in as serials and every `Date` result turned back into a serial on the local
  calendar (formula.js builds dates in local time; its own `utils.date.useSerial()` switch was
  found but not measured);
- Atlas wrappers for the kinds of differences listed above, since the fallback inherits them.
  Each wrapper is an M2/M3 work item, and the conformance runner measures it.

**Decision (2026-12-18).** The owner delegated this choice to the item's lead the same day. The
fallback is taken: the Atlas grammar and evaluator, with `@formulajs/formulajs` 4.6.1 (exact pin)
behind `src/spec/formula/engine-adapter.mjs`. The wrappers must bring conformance to the 98 %
acceptance level, and every difference that stays is listed in `docs/formula-language.md`. A
WebAssembly engine for importing Excel files is outside DG-596; it would be a separate item.

## Re-running

1. The owner opens `scripts/fixtures/formula/excel-conformance.xlsx` in Excel, lets it
   calculate, and saves it once. Column H then holds Excel's cached values.
2. Regenerate `scripts/fixtures/formula/excel-conformance.json` from the saved workbook's cached
   values (the generator under `planning/Research/RS-45-user-tables/notes/evidence/` writes the
   cases; reading cached values back is not written yet).
3. Run `node --experimental-wasm-modules
   planning/Research/RS-45-user-tables/notes/evidence/formula-engine-conformance.mjs <repo>
   <scratch install>`; it rewrites the differences file.

The scripts, one per concern, are in `planning/Research/RS-45-user-tables/notes/evidence/`:
`formula-conformance-generator.mjs` (fixture), `formula-spike-evaluator.mjs` (throw-away Excel A1
parser and evaluator standing in for M2), `formula-spike-engines.mjs` (one adapter per
candidate), `formula-engine-conformance.mjs`, `formula-engine-chromium.mjs`,
`formula-engine-bench.mjs`, `formula-engine-size.mjs`.

## What was not verified

- Excel's own results: every expected value is provisional until step 1 above.
- The 1.5 s and 2 s limits were measured in Node only, as the criterion says; browser speed was
  not measured.
- The runtime that `@sheetxl/formulas` needs (`@sheetxl/sdk`, licence "SEE LICENSE IN
  LICENSE.md") was not installed or measured.
- Formualizer's licences for the Rust crates compiled into its WASM file were not checked; the
  package ships no notices file.
