---
type: "Research Output"
title: "User tables: one data layer under lists, polls, forms, calculations and interactive pages"
description: "Verdict: build a thin table layer on the PostgreSQL Atlas already has, as a shared row store rather than one database table per user table; create tables automatically from the assets that need them, but never hide them. No open-source product fits inside Atlas's permissions, history and packaging. Backed by a benchmark, a contract probe and an end-to-end browser probe."
tags: ["research", "output", "RS-45"]
timestamp: "2026-12-17T17:00:00Z"
status: "review"
---

# User tables

> Partly replaced on the same day by [One concept](2026-12-17-one-concept.md): its parts on links, live updates, pinning and limits. Where the two differ, the newer one counts.

> **Decided on 2026-12-17:** the document leads, and rows change without a review. [Connected tables](2026-12-17-connected-tables.md) adds how charts and documents own and reuse a table, and replaces items 4 to 6 of section 8 and the `DataGrid` point of section 10.

Date: 2026-12-17. Atlas read at commit c82d733f84. Market facts and their grades: [sources](../sources/2026-12-17-table-products-and-engines.md). Nothing outside this topic and RS-44 was changed, and no gate was run.

## 1. Answer in short

The owner asked three questions.

1. **Which open-source solution?** None as a whole. Every candidate brings its own accounts, permissions, history, search and look, so rows would live outside everything that makes Atlas trustworthy. Use open-source *parts*: PostgreSQL, the editable grid already in `@elabs-ai/components-data` (MIT), and Atlas's own formula reader and Excel reader from the chart work.
2. **The existing PostgreSQL with a light interface?** Yes, with one important choice: **all user tables share one row store**, cells as JSON. Atlas must *not* create a database table per user table. That would need rights the server is denied on purpose, and it costs memory and locks (section 4).
3. **Leave out database management and create tables in the background?** Yes to creating them automatically, no to hiding them. A poll in a document creates its table by itself, and the person never meets a database. But the table can always be opened, exported, shared and deleted. Data nobody can see is data nobody cleans up.

So: **one new kind, `table`, with three doors into it** (section 5). It replaces the `sheet` kind of RS-44 and moves before `page`'s interactive half.

One thing this layer is **not**: Excel. Typed columns with rows, and cells with free formulas, are two different products (section 6).

## 2. What needs it

| Use | What it needs from the layer |
| --- | --- |
| List, tracker, register | Typed columns, several people editing at once, filters, sorting |
| Calculation | Computed columns, totals, groups |
| Poll, vote | One answer per person, live totals, answering without edit rights |
| Form, feedback | A form view, required fields, "I see only my own" |
| Chart, key figure | Reading a table or a filtered view of it, live or frozen |
| Web page made by a model (RS-44) | Saving and reading shared data without reaching Atlas |
| Quiz | As a form, with a result |

Seven uses, one store. Built per asset, each would get its own storage, rights and export.

Atlas already has three separate tables today: the `datatable` block (10,000 rows), chart data (5,000 rows) and Markdown tables. None can be shared between assets, and none can be added to by someone without edit rights. RS-42 decision 3 put "shared datasets and live links" off to later; this is that item.

## 3. What Atlas's own rules decide

These are facts of the code, and they rule out most options before taste comes in.

| Rule | Where | Consequence |
| --- | --- | --- |
| The server's database account may not create or change tables | `infra/azure/sql/20-runtime-grants.sql`: no DDL, no ownership | One table per user table would mean giving up this protection |
| The grants script first takes away every right on schema `public`, then grants a fixed list | Same file | Tables made at run time would lose their rights at the next release |
| Every save is a full immutable copy | `docs/managed-storage.md` | Right for documents, wrong for rows (section 4) |
| One editor at a time | DG-204 | Wrong for a poll or a shared list |
| Nobody uses Atlas without signing in | `docs/managed-policy.md` | Every answer can name its author; a truly anonymous poll is not possible |
| Roles are reader, contributor, folder-owner | Same | "May answer but not edit" does not exist and must be added |
| An asset can belong to another asset | DG-574, `parentDocumentId` for charts | The pattern for a table that belongs to a document |
| A separate schema in the same database has been done | Migration 105, schema `auth` | The pattern for keeping user rows apart |
| The default database is a small burstable machine, with a pool of 10 connections | `infra/azure/main.bicep`, `docs/managed-storage.md` | Memory per connection counts |

## 4. Storage: measured, not argued

Three designs on PostgreSQL 16, the major version Atlas runs, through the same `pg` driver and a pool of 10. Content: 5,000 user tables with 969,900 rows in all; most with 100 rows, 50 with 5,000 or 10,000, one with 100,000. Two CPU cores. Run twice; ranges are the two medians. [Benchmark](2026-12-17-table-storage-bench.mjs).

- **A**: a real database table for each user table (Baserow, Teable).
- **B**: one shared row store, cells as `jsonb` (as reported of Notion).
- **C**: the whole table as a new revision per save (every Atlas kind today).

| | A: real tables | **B: shared rows** | C: revisions |
| --- | --- | --- | --- |
| Open the first 100 of 100,000 rows | 0.5 to 0.6 ms | 0.7 ms | reads the whole file |
| Filter and sort 10,000 rows | 2 to 3 ms | 4 to 6 ms | not measured |
| Filter and sort 100,000 rows | 17 to 18 ms | 33 ms | not measured |
| Group and add up 100,000 rows | 24 to 26 ms | 81 to 86 ms | not measured |
| Change one cell, 10,000 rows | 0.4 ms | 0.4 to 0.6 ms | **41 to 43 ms and 1 MB** |
| Change one cell, 100,000 rows | 0.5 ms | 0.6 to 0.7 ms | **about 400 ms and 10.8 MB**, above the 2 MB source limit |
| 500 poll answers, 20 people at once | not measured | 0.15 to 0.2 s, 0.17 MB | **3.2 to 3.4 s, about 320 collisions, 9.5 MB** |
| Add a column while someone reads | **refused after 2 s** (reader holds the table) | under 1 ms | one save |
| Memory of one connection after using every table | **84 MB** | 1.4 MB | not measured |
| PostgreSQL's own catalogue | 8 to 67 MB | unchanged | unchanged |

How to read it:

- **C fails**, and it is how Atlas stores everything today. A user table cannot be "just another YAML kind".
- **A is two to three times faster at heavy sums**, and nobody would feel it: 86 ms against 26 ms on the largest table. It pays for that with up to 840 MB of connection memory over a pool of 10, with locks, and with the rights of section 3.
- **B is the choice.** It loses only where the numbers are already small.

**The way out, if a table outgrows B:** the service hides the store behind one interface, so a very large table can later get a real table or a column store of its own without any asset noticing. Trigger: people regularly hit the 100,000-row limit, or a sum takes over half a second.

### The promises that usually break such a store

[Contract probe](2026-12-17-table-contract-probe.mjs), same database version:

| Promise | Result |
| --- | --- |
| 40 people change 40 different cells of one row at once | All 40 kept |
| Changes carry a strict order per table, without gaps | Yes; 500 answers from 20 people in 0.22 s |
| The table exactly as it was 1,900 changes ago, worked out from the log, no copies | Exact on every row, 22 ms for 10,500 rows |
| Someone types "about 12" into a number column | A plain sum **fails the whole query**. With a type check it adds the rest and reports one bad cell. So the type check is part of the contract, not an option |
| A column named like an SQL attack | Treated as data |
| Freeze 10,000 rows as one file | 23 ms |

## 5. The concept

### One kind, three doors

1. **From the asset (automatic).** Insert a list, poll or form in a document, story or board, or bring in a page that saves data. Atlas creates the table with the right columns and rules. It *belongs to* that asset, as an owned chart does: it moves, is shared and goes to the Trash with it.
2. **On purpose.** Create › Table: empty, from a starter, from pasted cells, or from a CSV or Excel file.
3. **By promotion.** A small Markdown table offers "Turn into a table". An owned table offers "Make it an asset of its own", and gets a folder, so other assets may use it.

People see *tables, columns, rows, views*. The words database, schema, query and connection never appear. An owner sees the rows, who may add, and the size. An administrator sees the number of tables, rows and storage, and the limits.

**Why not hide it completely.** Three cases a hidden store cannot answer: someone deletes a poll by mistake and wants the answers; someone leaves and asks for their answers to be removed; a list in one document is needed in another. Google Forms and Notion came to the same result: the form is the front, the sheet or database behind it can be opened.

### What is reviewed and what is live

This is the real design question, because Atlas stands for reviewed, immutable publication, and a list that needs approval for each row is useless.

| Part | Behaves like |
| --- | --- |
| **Definition**: columns, types, choices, formulas, views, form, rules | An Atlas asset: YAML source, revisions, compare, proposal, approval |
| **Rows** | Live: saved per cell, no lock, every change logged with person and time |
| **An asset that shows a table** | Chooses **live** or **as approved**, the same choice a whiteboard placement has today. "As approved" holds the change number of section 4 and never moves |

So an approved report keeps its numbers while the list behind it goes on.

### Rules, in four plain choices

Not per-cell rules and no rule language in the first version.

| Preset | Adds rows | Changes rows | Sees rows |
| --- | --- | --- | --- |
| Team list | Contributors | Contributors | Everyone with access |
| Open list | Everyone with access | Own rows; contributors all | Everyone with access |
| Poll | Everyone with access, once | Own answer, until closed | Totals only |
| Feedback | Everyone with access | Own rows, until closed | Own rows; contributors all |

This needs one new right, "respond", for people who may read but not edit. It must be checked on the server in the same policy module as every other action.

A poll can promise "names are not shown". It must not say "anonymous": one answer per person means Atlas knows who answered.

### Interactive pages

> **Changed on 2026-12-17.** Pages are built from elabs components, never stored as HTML ([RS-44, pages always on theme](/Research/RS-44-artifact-type-coverage/outputs/2026-12-17-pages-always-on-theme.md)). The table rules below stay. The sealed frame is no longer needed, because no foreign code runs, and Claude's own pages are rebuilt rather than kept working. Polls and forms follow the theme for the same reason.

This closes the open half of RS-44. A page declares the tables it uses. It runs sealed, without network, and sends messages to the Atlas shell around it. The shell writes with the *reader's* rights, and only to declared tables.

[Browser probe](2026-12-17-page-to-table-probe.mjs), Chromium against real PostgreSQL:

| Attempt | Result |
| --- | --- |
| Anna answers, Ben answers | Both saved; Anna's open page shows 2 without a reload |
| Anna answers a second time | Refused: already answered |
| The page asks for a table it did not declare | Refused by the shell |
| The page sends a value that is no choice | Refused by the server, naming the column |
| The page calls Atlas directly | Blocked |

Claude's own pages save through a call named `claude.use("db")` with collections and documents. Answering the same calls from a table would let such pages keep working after import. Promising, not tested.

### Draft contract

To be fixed with fixtures before building.

```yaml
table: 1
title: Release feedback
columns:
  - { key: area, label: Area, type: choice, options: [Editor, Search, Export], required: true }
  - { key: score, label: Score, type: number, min: 1, max: 5 }
  - { key: weight, label: Weight, type: number }
  - { key: points, label: Points, type: number, formula: score * weight }
rules: { preset: feedback, closes: 2027-01-31 }
views:
  - { id: v-all, kind: grid, sort: [-score] }
  - { id: v-low, kind: grid, filter: { score: { below: 3 } } }
  - { id: v-form, kind: form, columns: [area, score] }
```

- **Column types, first version:** text, number, date, yes/no, choice, several choices, person, link to an Atlas asset, web address. Computed columns use the chart formulas (`src/spec/chart-formula.mjs`).
- **Columns have a key that never changes.** Renaming changes the label only, so no row is rewritten. Changing a type marks cells that do not fit and never deletes them.
- **Storage:** schema `data` in the same database: `user_tables` (the change counter), `user_rows` (`cells jsonb`, position, version, author), `user_row_changes` (before and after, immutable). The exact statements are in the contract probe.
- **Limits:** 100 columns, 100,000 rows a table, 10,000 characters a cell. Sorting and filtering happen on the server; the grid asks for pages.
- **Live updates** go through the existing event stream.
- **MCP:** one tool `table` with define, read (filter, sort, group, page), add, change, remove, import, and "as it was at change N". Adding rows must not need the whole table in the model's context.

## 6. Spreadsheets are something else

| | Table | Spreadsheet |
| --- | --- | --- |
| Unit | Row with typed columns | Any cell |
| Formula | One per column | One per cell, across sheets |
| People | Many add rows at once | One or a few build a model |
| Good for | Lists, polls, data behind charts | Budgets, price models, what-if |
| Storage | Shared rows (B) | Whole file as a revision (C) fits well |

Trying to make one thing do both is the surest way to a bad version of each. The proposal:

- **Now:** tables with computed columns, groups and totals. By judgement that covers most lists and simple sums.
- **Meanwhile:** an Excel workbook lives as a `file` (RS-44), and a sheet of it can be turned into a table.
- **Later, if people ask:** a `spreadsheet` kind on a ready engine, never an engine of our own. Candidates today: IronCalc (MIT or Apache-2.0, not yet at version 1.0) and the Univer core (Apache-2.0, but Excel import and export are in its paid layer). Look again in mid-2027.

## 7. Adopting a product: why not

| Product | Why it does not fit inside Atlas |
| --- | --- |
| **Grist** | The closest: Apache-2.0, strong rules, forms. But one SQLite file per document beside PostgreSQL, Python for formulas, its own interface, view-only embedding, and its makers say use as a web app's backend is not supported yet |
| **Baserow** | Core is MIT, but roles, single sign-on and audit are paid, also self-hosted. A second stack (Django). Embeds publicly shared views only |
| **Teable** | AGPL apps with brand terms; a full application of its own |
| **NocoDB** | No longer open source; redistribution is restricted, and Atlas is an Apache-2.0 project others are meant to ship |
| **Mathesar** | GPL-3.0; needs real tables and database roles, which is design A |
| **Directus, PocketBase** | Own licence terms; or its own SQLite and accounts |
| **Univer Workspace** | A finished workspace, not a part. Outside localhost it needs a paid licence |

The common reason weighs more than any single one: folder rights, sharing, history, comments, search, Trash, backup, themes and MCP would each have to be bridged to a second system and kept in step. The part a product saves, the grid, is mostly here already. `DataGrid` 6.0.0 has cell editing, paste, fill down, undo, filters, grouping, totals and loading by pages. The chart editor brings Excel and CSV reading; the Projects section brings a board.

Honest cost: embedding Grist would show something sooner. Building means the store, rules, form view and table page are ours to maintain. The risk is scope: an Airtable copy is endless. Left out on purpose: automations, scripts, outside databases, links between tables in the first version.

**Worth watching:** Univer Workspace describes nearly Atlas's own idea: self-hosted, people and AI agents together, boards, docs, tables, review, MCP. Atlas differs by governed diagrams, reuse across assets, company design and no paid licence. Someone should try it.

## 8. Order and draft items

Sizes are judgement. No numbers are allocated.

| Order | Item | Size |
| --- | --- | --- |
| 1 | **Contract with fixtures**: definition, rules, operations, limits, the probes turned into tests | S |
| 2 | **Row store and service**: schema, policy with "respond", change log, limits, event, MCP tool `table` | L |
| 3 | **Table page**: grid on `DataGrid`, columns, computed columns, totals, CSV and Excel in and out | L |
| 4 | **Poll and form** in documents and stories, with the automatically created, owned table | M |
| 5 | **Turn into a table** and promote to an asset of its own; tables placed in documents and boards, live or as approved | M |
| 6 | **Charts read a table** or one of its views | M |
| 7 | **Pages read and write tables** (needs the RS-44 `page` kind) | M |
| Later | Board, calendar and gallery views; links between tables; spreadsheet kind | M to L |

**First release worth showing: items 1 to 4.** One list several people keep, and one poll in a document. Those two exercise every hard part: simultaneous edits, answering without edit rights, live totals, automatic creation.

Effect on RS-44: upload links and the `page` kind stay independent and may be built in parallel. `sheet` is replaced by `table`. Pages that save shared data move from "not now" to item 7 here.

## 9. Decisions for the owner

| # | Question | Recommendation |
| --- | --- | --- |
| T1 | Build on Atlas's PostgreSQL rather than adopt a product? | Yes, as a shared row store |
| T2 | Create automatically, but always visible? | Yes |
| T3 | Rows live and logged, only the definition reviewed? This bends "the text is the truth" in `PRODUCT.md`: rows are not YAML. | Yes, with CSV export so nothing is locked in |
| T4 | How long are changes kept, and can an answer be erased for good? Today Atlas keeps history for ever, and answers are personal data. | Keep the log for lists; let the owner of a poll or form erase answers *with* their log entries. Belongs to gate G-RETENTION |
| T5 | May rows go into the nightly git backup? What is in git cannot be erased. | No. Definitions yes, rows only in the database backup |
| T6 | Spreadsheets with free cells later, as their own kind? | Yes |

## 10. What is not proven

- The probes talk to PostgreSQL directly. Atlas's own path adds sign-in, policy and audit to each write, and its cost per cell edit is unmeasured. This is the first thing item 2 must measure.
- Two fast local cores are not a small burstable cloud machine. Ratios between the designs should hold; absolute times will not.
- `DataGrid` editing was read in the installed library, not run. A comment in `src/chart/chart-editor-data.tsx` says the published grid does not edit; that looks out of date for 6.0.0. Prove it in item 3 before designing around it.
- The page probe ran in Chromium only.
- The comparison rests on documentation and reports. No product was installed.
- Notion's storage is described by one commenter, not by a Notion publication.

# Citations

- [Market facts P1 to P29](../sources/2026-12-17-table-products-and-engines.md)
- [Storage benchmark](2026-12-17-table-storage-bench.mjs), [contract probe](2026-12-17-table-contract-probe.mjs), [page to table probe](2026-12-17-page-to-table-probe.mjs)
- Atlas: `infra/azure/sql/20-runtime-grants.sql`, `infra/azure/main.bicep`, `docs/managed-storage.md`, `docs/managed-policy.md`, `docs/managed-data-handling.md`, `docs/chart-format.md`, `server/managed/block-kinds.mjs`, `server/managed/migrations/105-identity-engine-schema.sql`, `src/spec/chart-formula.mjs`, `PRODUCT.md`
- `@elabs-ai/components-data` 6.0.0: `src/data-grid/data-grid.tsx`, `src/data-table/data-table.tsx`
- [RS-42](/Research/RS-42-chart-studio-charts-as/topic.md), [RS-44](/Research/RS-44-artifact-type-coverage/topic.md), [DG-574](/Roadmap/completed/DG-574-chart-owned-by-parent/item.md), [DG-204](/Roadmap/completed/DG-204-draft-lock-presence/item.md), [DG-530](/Roadmap/DG-530-real-time-asset-collaboration/item.md)
