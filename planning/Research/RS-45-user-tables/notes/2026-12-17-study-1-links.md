---
type: "Research Note"
title: "Study 1: links, lookups and rollups"
description: "How cells link to rows of another table, what is worked out when read, how Atlas notices a match, and what it costs on a million rows."
tags: ["research", "note", "RS-45"]
timestamp: "2026-12-17T17:50:00Z"
status: "review"
---

# 1. Links, lookups and rollups: the backend

Date: 2026-12-17. Marks: **VERIFIED** (I ran it or read it in the repository), **REPORTED** (a vendor page or forum says it), **JUDGEMENT** (my proposal). A rule without a mark is a proposal. Scripts and raw output: `evidence/`.

## 1. Verdict

1. **One stored thing, everything else is worked out.** A link cell holds the ids of rows in another table. Lookups, rollups and "who links to me" are never stored. They are read when someone looks.
2. **Read time wins.** A page of 100 rows with values two links away costs 2 ms. A change that 10,000 rows look at costs 1.4 ms, against 243 ms and 6.4 MB of database log if the values were copied into the rows. The weak spot is sorting 100,000 rows by a looked-up value: 50 to 350 ms.
3. **Atlas notices links by itself, but a person confirms with one click.** In my test 95.5% of the offers were right and 74% of the real links were found. That is good enough to offer, not to act silently.
4. **A pin must name every table it reads, not one.** All change numbers are taken in one statement. This was exact in 60 of 60 tries; reading them one after the other was wrong in 8 of 60.
5. **A value of table B is shown only to people who may read B.** The exception, "the owner of B lends this column", is designed and cheap. I would not ship it first.
6. **Two database settings are part of the contract.** Without them one ordinary sort took 33 seconds instead of 44 ms on a freshly filled table (section 4).

## 2. What each thing is

### How others do it

| Product | Link | Lookup and rollup | Known pain | Source |
| --- | --- | --- | --- | --- |
| Airtable | Row ids shown as names. A matching column appears in the other table by itself | Read-only columns through a link | Text that does not match exactly **creates new rows** in the other table. "One record only" can be got around through the other side. Commas split values | REPORTED [help](https://support.airtable.com/docs/linking-records-in-airtable), [unwanted rows](https://community.airtable.com/other-questions-13/how-to-stop-creating-new-records-automatically-in-linked-table-17558), [limit](https://community.airtable.com/base-design-9/multiple-records-linked-to-a-linked-record-field-even-when-it-s-disallowed-in-the-field-option-31123) |
| Notion | One-way unless you switch on the second side | One sum per rollup | No rollup of a rollup; lists cannot be sorted; no matching by value | REPORTED [help](https://www.notion.com/help/relations-and-rollups), [limits](https://sync2sheets.com/blog/notion-rollups/) |
| Baserow | Link to table | Formula results are **stored** in database columns and refreshed | Formulas with today's date rewrote rows every 10 minutes; one user saw 500 GB | REPORTED [guide](https://baserow.io/docs/technical%2Fformula-technical-guide), [disk](https://community.baserow.io/t/now-today-functions-on-big-tables-incase-disk-usage-significantly/3507) |
| NocoDB | Junction table | Rollups worked out on every query | Its guide advises at most 2 to 3 levels | REPORTED [relations](https://www.mintlify.com/nocodb/nocodb/features/relations) |
| SmartSuite | Always two-way | Yes | Formula chains stop after three tables | REPORTED [page](https://www.smartsuite.com/features/linked-records) |
| Coda | Relation column | By formula | Links across documents confuse; a relation still showed rows that its access rules hid | REPORTED [cross-doc](https://connect.superhuman.com/t/cross-doc-syncing-and-relation-issue/47860), [leak](https://connect.superhuman.com/t/security-flaw-with-access-control-table/49024) |
| Excel, Power Query | None, matching by value | First match, or every match | A duplicate key silently multiplies rows | REPORTED [answer](https://learn.microsoft.com/en-us/answers/questions/5173432/power-query-merging-query-creates-duplicate-rows) |

### Definitions for Atlas

| Term | Exactly |
| --- | --- |
| **Link** | A column whose cell is an ordered list of row ids of **one** other table (or the same one). `many: false` allows one id and is checked on every path: grid, paste, form, MCP |
| **Primary column** | The column whose value names a row in other tables. Exactly one per table. It need not be unique, because links hold ids |
| **Linked from** | The other direction. An optional *computed* column in the target table, added by someone who may change that table. Never created by itself |
| **Lookup** | A read-only column: the value of one column of the linked row |
| **Rollup** | A read-only column: count, sum, average, lowest, highest, or yes if any, over linked rows, in either direction, with an optional filter |
| **Match link** | A link without stored ids: "my `sku` equals their `sku`". Lookups and rollups work through it the same way |

**One-way by default is a correction of Airtable, not a saving.** In Airtable the second column appears by itself in the other table. In Atlas that would change a definition that belongs to someone else and is under review.

**Picked link or match link?** Picked links are the default: they survive renaming. With a match link the customer "Northwind" renamed to "Northwind AG" loses every row. Match links suit columns where the text stays the truth, such as article numbers replaced by every import.

### Rules for the hard cases

| Case | Rule |
| --- | --- |
| Target row deleted | The id stays, the cell shows nothing, rollups skip it. If the row returns from the Trash, the link works again. VERIFIED: 100 rows empty after deleting 50 targets, 0 after restoring them, no linking cell touched |
| Row renamed | Nothing to do. The name is read |
| Column of B renamed | Nothing breaks, keys never change |
| Column of B removed or its type changed | The preview lists what reads it. A lookup takes B's type; cells that no longer fit are marked |
| Text typed or pasted into a link cell | One exact match: linked. Several: "2 rows have this name", pick one. None: the text stays, marked "not linked", with "Add to Customers". **Never creates a row by itself** |
| Duplicate keys | Never guess. A match link with two hits shows "2 matches", not the first |
| No linked rows | Count is 0. Sum and average are empty, as in chart formulas today |
| Lookup through several links | Shows a list. Sorting, grouping or calculating needs one value, so Atlas asks how to combine them, which is a rollup |
| Link to the same table | Allowed (task and parent task) |
| Circle | Checked per *column*, not per table. A may show B's name while B counts A's rows. `A.x` from `B.y` from `A.x` is refused and the circle is named |
| "Total including all sub-tasks" | Refused: the column would read itself. Trees need their own function later |
| Depth | At most 3 links away, at most 20 tables in one chain. JUDGEMENT; I measured 2 |
| Turn a link back into text | Writes the names, as one undoable change |

**Circles need a common lock.** VERIFIED: two people each saving one half of a circle at the same moment both succeeded. With one shared lock around definition saves, one was refused. The reader also stops at the depth limit, as a second guard.

### YAML

```yaml
table: 1
title: Contracts
primary: title
columns:
  - { key: title, label: Contract, type: text }
  - { key: amount, label: Amount, type: number }
  - { key: sku, label: Article, type: text }
  - { key: customer, label: Customer, type: link, to: ws/<customers>, many: false }
  - { key: region, label: Region, type: lookup, through: customer, column: region }
  - { key: article, label: Article row, type: link, to: ws/<products>, match: { sku: sku } }
  - { key: price, label: List price, type: lookup, through: article, column: price }
  - { key: rebate, label: Rebate, type: number, formula: price - amount }
---
table: 1
title: Customers
primary: name
columns:
  - { key: name, label: Name, type: text, unique: true }
  - { key: contracts, label: Contracts, type: link, from: ws/<contracts>, through: customer } # linked from
  - { key: total, label: Open total, type: rollup, through: contracts, column: amount,
      use: sum, where: { status: { not: Done } } }
```

The concept already has a type "link to an Atlas asset". Two things called link will confuse people: call that one `asset`.

## 3. Storage

```sql
-- the truth: cells -> {"customer": ["<row id>"]}, so history and "as it was" come for free
user_link_columns(id int PRIMARY KEY, source_table uuid, key text, target_table uuid)
user_links(link int, source_row uuid, target_row uuid, PRIMARY KEY(link, source_row, target_row))
CREATE INDEX ON user_links(link, target_row, source_row);   -- the other direction
key_values(h bigint, col int, row_id uuid)                   -- hashed values of possible key columns
```

`user_links` and `key_values` are indexes: written in the same transaction as the cell, and rebuildable from the cells.

| Alternative | Why it loses |
| --- | --- |
| Only a link table, nothing in the cell | Needs its own history and its own "as it was" |
| Only the cell | No quick way to ask "who links here" |
| Names instead of ids | Renaming breaks links, duplicates are undecidable |
| Values copied into the rows | Section 4 |

**Row ids are unique per table, not worldwide, and every copy keeps them.** Then a copied pair of linked tables needs only the table reference in the definition changed, and no cell. VERIFIED: 15,000 copied rows, every lookup equal. Agent 3 proposes handing rows over rather than copying them; links survive that too, if the row store keeps its identity.

Cost: 1 million links took 212 MB with indexes, beside 435 MB for 1 million rows. Hashed key values took about 130 bytes each.

## 4. Speed

PostgreSQL 16, 5,000 tables, 994,550 rows, 1 million links, two cores **shared with the other agents** (load 3 to 4). Ratios matter more than the times. Numbers are p50 / p95 in ms of the quietest of three runs.

| Task | 10,000 rows | 100,000 rows |
| --- | --- | --- |
| Open 100 rows, no lookup | 1.1 / 4.3 | |
| Open 100 rows, values two links away | 2.1 / 3.0 | 2.1 / 4.4 |
| Sort by an *own* cell | 10 / 12 | 59 / 64 |
| **Sort by a looked-up value, general way** | 32 / 54 | 252 / 290 |
| Same, over the link index | 15 / 21 | 47 / 63 |
| Same, middle page | 22 / 23 | 90 / 99 |
| Same, starting from the target table, first page | 9 / 10 | 7 / 9 |
| Sort by a value two links away | 38 / 47 | 202 / 280 |
| Filter by a looked-up value, sort, count all | 31 / 33 | 194 / 210 |
| Chart: sum by a value two links away | 38 / 57 | 336 / 345 |

| Rollup | p50 / p95 |
| --- | --- |
| 100 customers on screen, over 100,000 orders | 38 / 51 |
| 5,000 customers *sorted by* that rollup | 298 / 324 |
| One customer with 10,000 orders | 42 / 49 |
| Match link: page of 100 / sort 10,000 | 3 / 6 and 43 / 55 |

Ten people sorting 10,000 rows by a looked-up value at the same moment: 266 ms each, 38 per second.

**One row changes, 10,000 rows look at it:**

| | Worked out when read | Copied into the rows | Copied into a side table |
| --- | --- | --- | --- |
| The change | **1.4 ms** | 243 ms | 134 ms |
| Database log | 2 KB | 6.4 MB | not measured |
| Someone else typing in that table meanwhile, p95 | **14 ms** | **327 ms** | not measured |
| Sorting 10,000 rows afterwards | 15 to 54 ms | as an own cell | **1 ms** |

Copying costs twice. The rewrite blocks everybody who types, because every change takes the table's counter. Copies would also fill the change log with changes nobody made. A queue moves that work to later and adds a new fault: wrong numbers for a while.

**Recommendation.** Work out everything when read:

1. Fetch the 100 rows first, then the linked rows by id: one short extra query per link level.
2. For sorting, start from the target table or the link index where possible; otherwise the general way. The two fast ways see linked rows only, so rows without a link are added at the end.
3. Keep a side table for *one sorted column* as the later way out. Trigger: p95 above 500 ms on a real server. It can be rebuilt and is never the truth.

**Limits (JUDGEMENT):** 100,000 rows per table as decided; 20 link columns per table; 200 links in a cell; 3 levels. A query over 2 seconds is stopped, with a plain message.

### The trap: PostgreSQL guesses badly in a shared store

VERIFIED, and it concerns the whole row store, not only links:

- Straight after 15,000 rows were added to a small store, PostgreSQL expected 1 row and chose a row-by-row join: **33,223 ms**. With that kind of join switched off for this query: **44 ms**. Small installations are hit harder: the same test on the store of 1 million rows was fine (58 ms).
- On the large store it expected 2.6 million rows where there are 100,000 and spent 650 ms of a 1,030 ms query on preparing compiled code.

So the contract says: queries over a whole table run with `SET LOCAL enable_nestloop = off` and `jit = off`, a big import ends with `ANALYZE`, and a test covers a fresh table. The earlier benchmark ran `VACUUM ANALYZE` first, so it could not show this.

## 5. "It links by itself"

### How Atlas notices

When: after a paste or import, or when a text column has at least 5 different values. In the background, never while typing.

1. **Is it a candidate?** Not if over 20% of the values are weak: shorter than 3 characters, years, numbers under 4 digits, yes/no, status words, month or day names.
2. **Which tables?** Up to 200 different values are cleaned (case, spaces, dash types, ß) and looked up by hash in the key columns of tables *this person may read*. A key column has at least 5 values and is at least 98% unique.
3. **Score** all values against the best candidates:

| Offer when | Share of cells that match |
| --- | --- |
| Heading and table name agree ("Customer" and Customers) | 40% exact, and 60% with near matches |
| Names do not agree | 80% exact, or 60% exact and 85% with near matches |
| Mostly numbers | Names agree **and** 90% exact |
| Always | At least 5 different values hit |

4. Two good candidates: ask "Customers or Customers 2025 (old)?" instead of choosing.
5. **Exact** matches are linked. **Near** matches (ü as ue, missing accents, missing "AG") are listed for a look and never linked silently.
6. "No" is remembered for that column.

### Result

Messy invented workspaces: upper case, double spaces, umlauts, typing errors, missing company forms, unknown names, two names in a cell. Traps: years, scores, postcodes in the range of the cost centres, strangers with similar names, an old copy of Customers. Rules were tuned on one set and then run on another with other names and English and German headings. VERIFIED:

| Held-out set: 1,948 columns, 808 real links | Right when offered | Real links found |
| --- | --- | --- |
| Simple rule: "80% of values occur in a unique column" | **38.9%** | 23.6% |
| Atlas rules | **95.5%** | 74.1% |
| Cells linked on exact match | 99.7% of 58,589 | |
| Cells offered as near match | 91.6% of 499 | |

- 19 of the 28 wrong offers were "Nationality" to Countries, which most people would accept.
- Most missed: cost centre numbers. They need a name that agrees, on purpose.
- **In the held-out set headings never agreed with table names**, so my "quite sure" class never fired there. On the tuning set it was right 130 of 130 times. That is too little to link without asking.

Others met the same wall. Power BI goes by column names and creates a relation only with high confidence (REPORTED, [Microsoft](https://learn.microsoft.com/en-gb/power-BI/transform-model/desktop-create-and-manage-relationships)); an experienced trainer still advises switching it off ([Radacad](https://radacad.com/power-bi-design-tip-disable-the-auto-detect-relationship)). Research found that containment alone passes 217 pairs where 45 are real, mostly because of running numbers ([VLDB 2010](https://www.comp.nus.edu.sg/~ooibc/vldb10-pkfk.pdf)).

### Privacy

- The list of readable tables is part of the query. Tables the person may not read are never counted, and nothing says "there is a match you cannot see".
- Polls, feedback and any table where people see only their own rows are never candidates.
- The offer goes only to someone who may change the source table. For a shared table it says who will not see the values.

### Cost with 5,000 tables, 2 million key values (VERIFIED)

Search over all tables 23 to 27 ms, over 200 readable ones 3 to 4 ms. Checking 5,000 values 45 ms. Linking 5,000 cells in one undoable change 223 ms. Worst case, values that are keys in up to 5,000 tables: 512 ms, so values found in more than 50 of the readable key columns are skipped.

## 6. Pinning over several tables

**Rule.** What is published pins a *set*, not a number:

```yaml
pin:
  ws/<contracts>: { columns: <revision>, change: 4812 }
  ws/<customers>: { columns: <revision>, change: 977 }
  ws/<regions>:   { columns: <revision>, change: 12 }
```

- It holds every table reached by the columns, filters, groups and formulas actually used, and no others.
- The columns' revision belongs to it: otherwise a changed lookup would change old numbers.
- All numbers come from **one statement**. This works without locks because each change raises its table's counter in its own transaction. A change to two tables takes the counters in a fixed order.
- All charts of one publication share one pin.

| VERIFIED | Result |
| --- | --- |
| 60 pins during 179 changes to two tables at once | 60 right in one statement; 52 when read separately |
| 10,000 rows with a sorted lookup: now | 58 / 75 ms |
| The same, 2,000 changes ago | 52 / 59 ms, exact on every row, deleted targets included |
| The same, 20,000 changes ago | 95 / 125 ms, exact |

The reader of old states takes links from the cells, never from `user_links`, which knows only today.

**Pin and result are both needed.** A published chart keeps its finished rows, at most 5,000, beside the text. Readers then need no history, no access to the tables and no calculation. The pin explains where the numbers come from and allows "compare with now". If only the pin were kept, a retention rule or an erased answer would break published numbers. The reverse also holds: erasing a person's row does not reach a stored result, so erasure must list the results that contain it.

## 7. Who sees a looked-up value

| Model | Who does it | Cost | Judgement |
| --- | --- | --- | --- |
| Show to everyone who reads A | Smartsheet: readers see the values without access to the source (REPORTED, [forum](https://community.smartsheet.com/discussion/86546/how-do-permissions-interact-with-workspaces-reporting-and-cross-sheet-lookups)). Google Tables: rows already selected stay visible ([help](https://support.google.com/area120-tables/answer/10011792)) | None | Any reader of B can pass B on. Rejected |
| **Show only to those who may read B** | Baserow, for linked records: the linked table's permissions decide; its page says nothing on lookups (REPORTED, [help](https://baserow.io/user-docs/field-level-permissions)) | One access decision per table in the chain, per request | **Default** |
| B's owner lends single columns to table A | None of those read | One more record, checked in the same place | Later |

For Airtable and Notion I found no official statement of what a person without access to the other table sees.

**Mechanism.** Before a query is built, the server decides for every table in the chain. A column whose chain crosses an unreadable table is "closed" for this person:

- It is closed everywhere: cell, name of the linked row, rollup, count, formula using it, export, MCP, search. Cells say "not available", never a title.
- **It cannot be used to sort, filter or group.** Otherwise a reader finds the values by trying filters.
- A view that sorts by it opens in the table's own order and says so.
- Rollups are all or nothing, never the sum of the readable rows.

**Lending**, if wanted later, is a record on **B**: "columns `name`, `region` may be shown in table A". Only B's owner writes it, sees it under Connections and can take it back at once. It must not live in A's definition, where A's authors could widen it.

I agree with agent 3: no exception in the first version.

## 8. Formulas, charts, home

**Formulas.** A row formula may use a lookup or rollup that gives one value. Order: links, lookups and rollups, formula, next level. Formulas are calculated in JavaScript today (VERIFIED, `src/spec/chart-formula.mjs`). Sorting a large table *by* a formula needs the same formula in SQL: unproven, and a source of differences between the two.

**Charts.** Group, filter and sum over lookup columns are ordinary. Two warnings belong in the chart's data tab: grouping by a several-links column counts a row in each group, so the groups add up to more than the total; and an average of averages is not the average.

**Who may link to whom.** A link is a *use*, so it fits "home and use".

| From \ To | Own document's table | Another document's table | Folder table, Shared | My Personal table | Public table |
| --- | --- | --- | --- | --- | --- |
| **Table in a document** | Yes | No, offer "Move to library" | Yes | Yes, if the document is Personal | Yes |
| **Folder table, Shared** | No, offer the move | No | Yes | Warn: the team will not see it | Yes |
| **Personal table** | No, offer the move | No | Yes, if I may read it | Yes | Yes |
| **Public table** | No | No | No, refused at publishing | No, refused at publishing | Yes |

Plus one rule that is easy to miss: **"Linked from" never lists a table that belongs to a document**, unless both are in that same document. Otherwise a library table would show a document's rows outside it.

### Nasty cases

1. *Bea links Contracts to Salaries; Cyril may not read Salaries.* Every column through that link is closed for him, also as a sort order.
2. *Ada pastes 300 names; 12 are in Dan's private table.* No offer, no hint.
3. *Eva deletes a customer with 10,000 contracts.* Question: "10,000 rows link here." One row changes. Undo brings all links back.
4. *Dan removes a column of Products that Ada's Personal table looks up.* See contradiction 2.
5. *Cyril publishes a chart while Bea moves an amount between two tables.* The pin shows both halves or neither.

## 9. Contradictions with the earlier papers and with Atlas

1. **"Links between tables" were left out of the first version** (concept, sections 7 and 8). The owner now wants them. Ids, `primary` and `user_links` must be in the first contract even if the screens come later.
2. **"Removing a column or table that something reads is refused"** gives every reader a veto: a forgotten Personal table could block a Shared owner for ever. Atlas refuses deletion today only for a retained foreign publication (VERIFIED, `policy.mjs`, `document-in-use`). Better: refuse inside the same document; elsewhere warn the owner and allow it.
3. **"Pins one change number"** must become a set (section 6).
4. **"A table in a document is read only inside it"** breaks through "Linked from" (section 8).
5. **The storage benchmark was too kind**: fresh statistics hid the 33-second case.
6. **Definition saves are checked one asset at a time.** Circles need a shared lock.
7. **`group: { by: one column }`** is too small once people chart over lookups ("region by month").

## 10. Decisions only the owner can make

| # | Question | Recommendation |
| --- | --- | --- |
| L1 | Link by itself, or offer and confirm? | Offer, one click, undoable. Inside an existing link column exact matches link at once |
| L2 | May a lookup show values to people who cannot open the other table? | No. Lending single columns later, by B's owner only |
| L3 | May readers block the removal of a table or column? | No. Warn and count, the owner decides |
| L4 | Does the other table get its "Linked from" column by itself? | No, offer it |

## 11. Not proven

- All runs talked to PostgreSQL directly. Atlas's own checks per request were not added, nor was a small cloud server used.
- The machine was shared. A second run was up to twice as slow.
- The detection test uses tables I invented. The held-out set has other words but comes from the same generator. Try it on real tables before any automatic step.
- Three levels, more than one link per cell at scale, lending and formulas in SQL were not run. Copying was checked for correctness, not for speed.
- The fast sort queries left out rows without a link.
- Vendor facts come from extracts of help pages and forums. No product was tried.


# Citations

- [One concept](../outputs/2026-12-17-one-concept.md), which this study feeds and which decides where studies disagree.
- Links to outside pages stand beside the statements they support.
- Scripts: [bench.mjs](evidence/links-bench.mjs), [detect.mjs](evidence/links-detect.mjs), [detect-cost.mjs](evidence/links-detect-cost.mjs), [fresh.mjs](evidence/links-fresh.mjs), [snapshot.mjs](evidence/links-snapshot.mjs).
