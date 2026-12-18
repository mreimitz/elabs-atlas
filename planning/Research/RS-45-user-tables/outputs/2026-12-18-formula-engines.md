---
type: "Research Output"
title: "One formula language for Atlas: open-source engines compared"
description: "Desk research of 2026-12-18 on open-source formula engines (HyperFormula, IronCalc, Univer, Formualizer, @sheetxl/formulas, formula.js, Teable, Grist) for one Excel-syntax formula language across charts, tables, documents and whiteboards, and the owner's decisions 47 to 49."
tags: ["research", "output", "RS-45"]
timestamp: "2026-12-18T09:40:00Z"
status: "review"
---

# One formula language for Atlas: open-source engines compared

The owner asked on 2026-12-18 whether Atlas should keep its own chart formula language (`src/spec/chart-formula.mjs`, DG-559) and extend it for tables (DG-583), or build on an open-source engine with a well-known syntax, as one calculation engine for every Atlas asset. Desk research only: no candidate was installed or run. Facts are from the projects' own pages and package registries as of 2026-12-18.

## 1. What Atlas needs

- Column formulas (a formula belongs to a column and is worked out for each row, as in Airtable), not a grid of A1 cells. Charts also need the whole column (share of a total, running sum).
- The same results in the browser (editing, preview) and on the server (rights, publishing, MCP), for up to 1,000,000 rows (decision 41).
- A permissive licence: Atlas is Apache-2.0.
- No outside fetches and no code run from a formula (Atlas calls no outside service on a person's behalf).
- A syntax people know, and Excel import (DG-592) with few untranslatable formulas.

## 2. Candidates

| Engine | Licence | Runtime | Maturity | Fit |
| --- | --- | --- | --- | --- |
| HyperFormula (Handsontable) | GPLv3 or proprietary; a pricing tracker reports the free offer ended in Nov 2026, the repository still lists GPLv3 | TypeScript, browser and Node | 380+ functions, Excel and Sheets syntax, the most mature | Ruled out: GPLv3 does not fit an Apache-2.0 product; a commercial licence and a key in every build otherwise |
| IronCalc | MIT or Apache-2.0 | Rust; WebAssembly, Node and Python bindings | About 4,000 stars; v0.7.1 (2026-01-25); describes itself as work in progress; reads and writes xlsx | A cell-grid workbook; strongest candidate for recalculating an imported Excel file |
| Univer `@univerjs/engine-formula` | Apache-2.0 | TypeScript, browser and Node (headless) | Very active, about 31,000 stars, v1.6.0 (2026-11-21) | Bound to Univer's plugin system and workbook model: heavy for column formulas |
| Formualizer | MIT or Apache-2.0 | Rust; WebAssembly, Python | 320+ functions, column (Arrow) storage, own resolvers; about 14 stars | Technically the closest fit for column data; one maintainer is a risk |
| `@sheetxl/formulas` (successor of fast-formula-parser) | MIT (registry metadata says ICU: check the licence file) | TypeScript, no engine dependency | 400+ functions; fast-formula-parser had 26,000+ weekly downloads and is inactive | Functions only: fits column formulas; Atlas keeps a thin grammar |
| formula.js | MIT | JavaScript | Most Excel functions; detached from Handsontable in 2023 | Functions only; dates are JS dates, not Excel serials |
| Teable formula core | MIT (`packages/`), AGPL apps | TypeScript, compiles formulas to SQL | Product code, not a library | Shows the SQL route for sorting and filtering by a formula at scale |
| Grist | Apache-2.0 | Python formulas | Product | A second runtime and a sandbox: ruled out |

## 3. Conclusion

No engine gives column formulas across Atlas assets as it stands: the mature ones are cell grids. The stable foundation is Excel's syntax and function semantics, taken from a library, with a thin Atlas grammar for column references, whole-column access and Atlas's few extensions. A short spike decides the library against measured criteria (licence file, the same results in browser and Node, 1M-row time, bundle size, Excel conformance fixtures, no network or code functions). IronCalc stays the candidate for recalculating imported Excel files.

## 4. Owner decisions of 2026-12-18

| # | Question | Decision |
| --- | --- | --- |
| 34 (revised) | Formula language | Excel syntax and functions, one language for all of Atlas, on an open-source function library; a standalone roadmap item |
| 47 | How a formula names a column | `{Column}` for this row's value (Airtable style), an Atlas function for the whole column |
| 48 | Existing chart formulas | Converted automatically by a migration that proves the same results; no old syntax afterwards |
| 49 | Calculations in documents and on whiteboards | In the same item as the language |

# Citations

- HyperFormula: [repository](https://github.com/handsontable/hyperformula), [licensing](https://hyperformula.handsontable.com/docs/guide/licensing.md), [pricing tracker, 2026-11](https://pricingsaas.com/companies/handsontable/diffs/2026W47)
- IronCalc: [repository](https://github.com/ironcalc/IronCalc), [release data](https://dev.co/devops/open-source/ironcalc)
- Univer: [repository](https://github.com/dream-num/univer), [headless guide](https://docs.univer.ai/guides/sheets/getting-started/node), [review, 2026-11-22](https://andrew.ooo/posts/univer-review-open-source-spreadsheet-sdk-ai-agents/)
- Formualizer: [crate](https://docs.rs/crate/formualizer-eval/0.5.9/source/README.md), [repository data](https://awesome.ecosyste.ms/projects/github.com%2Fpsu3d0%2Fformualizer)
- fast-formula-parser and `@sheetxl/formulas`: [repository](https://www.github.com/LesterLyu/fast-formula-parser), [package](https://app.unpkg.com/@sheetxl/formulas@0.4.20/files/README.md), [registry metadata](https://packages.ecosyste.ms/registries/npmjs.org/packages/@sheetxl%2Fformulas), [Snyk](https://security.snyk.io/package/npm/fast-formula-parser)
- formula.js: [repository](https://github.com/formulajs/formulajs), [package](https://www.npmjs.com/package/@formulajs/formulajs)
- Teable: [repository](https://github.com/teableio/teable); Grist: [grist-core](https://docsearch.algolia.com/mcp/docs/repo/gristlabs/grist-core)
- Airtable: [formula field reference](https://support.airtable.com/docs/formula-field-reference)
- Atlas: [chart format](../../../../docs/chart-format.md), "Computed columns"
