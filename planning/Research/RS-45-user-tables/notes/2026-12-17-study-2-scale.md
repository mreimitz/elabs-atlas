---
type: "Research Note"
title: "Study 2: scale, consistency and operations"
description: "How a row edit, live updates, growth, published states, backup and limits behave when run through the real Atlas store."
tags: ["research", "note", "RS-45"]
timestamp: "2026-12-17T17:50:00Z"
status: "review"
---

# 2. Scale, consistency and operations of user tables

Date: 2026-12-17. Atlas read at commit c82d733f84. Marks: **V** verified (I ran it, or read it in the named file), **R** reported by documentation, **J** judgement.

## 1. Verdict

The shared jsonb store holds. **The path to it, as the concept sketches it, does not.** Five things must change before anyone builds:

1. **A row edit must not run like an Atlas save.** Built like today's smallest write (a document block), one edit costs 15 database round trips, and the server manages about 35 to 55 a second in total. From about 20 edits a second, **other people's sharing and folder changes start to be refused**; at 30 all of them were. One guarded statement does the same job in one round trip, at about 1,000 a second.
2. **The existing change stream cannot carry row edits.** It is switched off on Azure, it costs 11 round trips per open page per event, and its event rows can never be deleted. Reuse the connection, not the event table.
3. **Publications must store what they show, and draft revisions must pin nothing.** Pins into the change log mean the log can never be shortened and nobody's answer can ever be erased.
4. **The benchmark behind the store choice measured the best case.** With rows of many tables mixed on disk, the same question reads up to 20 times more. Split the store into 32 hash partitions from the first day, and never index inside the cells.
5. **The proposed limits contradict each other.** 100 columns x 10,000 characters x 100,000 rows is 100 GB in one table; the default disk is 32 GB. A byte limit per row, table and workspace is missing.

The default Azure machine is right for a pilot of 50, acceptable for 500 at first, and wrong for 5,000.

## 2. What Atlas really runs on

| Fact | Where | Why it matters |
| --- | --- | --- |
| One app replica, 1 vCPU, 2 GiB. Database Standard_B2s, 32 GB, pool of 10 (plus 3 for sign-in) | V `infra/azure/main.bicep:93-174`, `docs/managed-identity.md` | All numbers below share this |
| B2s: 2 vCores, 4 GiB, at most 1,280 disk operations a second, CPU by credits. Microsoft says it is not recommended for production, and can become unreachable when credits run out | R [compute](https://learn.microsoft.com/azure/postgresql/flexible-server/concepts-compute) | Steady typing uses credits |
| A 32 GB disk has 120 provisioned operations a second, up to 3,500 in bursts | R [storage](https://learn.microsoft.com/azure/postgresql/flexible-server/concepts-storage) | Each commit writes at least once |
| A database round trip took 2.2 ms in production | V RS-28 | Time = round trips x 2.2 ms |
| **Every** transaction, reads too, holds `policy_state FOR SHARE`; a sharing change needs `FOR UPDATE` | V `server/managed/postgres.mjs` | Long or many transactions block sharing |
| Each event updates one global row, `event_clock`, until commit | V same file | All edits of all tables would queue there |
| `audit` and `event_outbox` refuse deletion | V migration 001 | A row per cell edit stays for ever |
| Change stream off on Azure; 500 streams a process, 4 scans at once | V `docs/managed-deployment.md:590`, `event-stream.mjs` | Live grids are not "already there" |

## 3. Load model (J)

Assumed at the busy minute: 10 % of people have a grid open; one in five of them is typing; one who types saves a batch every 4 seconds. About 100 edits a day per active editor, and 1 in 10 people edits on a given day.

| | 50 people | 500 | 5,000 |
| --- | --- | --- | --- |
| Tables / rows | 100 / 20,000 | 1,500 / 300,000 | 15,000 / 3 million |
| Open grids | 5 | 50 | 500 |
| Edits a second, peak | 0.3 | 2.5 | 25 |
| Poll, everyone in 5 minutes, average (burst x 3) | 0.2 (0.5) | 1.7 (5) | 17 (50) |
| **Design target, edits a second** | 1 | 10 | **75** |
| Log growth a year | 50 MB | 0.5 GB | 4.6 GB |
| Rows with indexes | 10 MB | 130 MB | 1.3 GB |

Averages are small at every size. **Trouble comes from bursts and from how one edit is built, not from row count.**

## 4. One cell edit

### Measured through Atlas's real code

I ran Atlas's own store, session check, facts loader and policy against PostgreSQL 16, with 2.2 ms added per round trip. 20 people typed without pause. Two shared cores; ranges are repeated runs. **V**, script `2-scale-atlas-path.mjs`.

| Way | Round trips | One edit | 20 people, one table | 20 people, 20 tables |
| --- | --- | --- | --- | --- |
| Save a small diagram (today) | 47 | 210 to 257 ms | | |
| Lock heartbeat (today) | 13 | 66 to 69 ms | | |
| A: like a document block today, plus event and audit | 15 | 69 to 79 ms | 35 to 55 a second | 39 to 52 |
| B: same checks, no audit, no event | 11 | 59 to 63 ms | 48 to 60 | 55 to 62 |
| **C: one guarded statement** | **1** | **2.8 ms** | **975** | **1,561** |
| C plus one global event per edit | 4 | 11 ms | 142 | 272 |
| C with 20 cells in one batch | 1 | 3.6 ms | | |

A and B are just as slow without network delay (35 to 68 a second): the cost is loading and judging the facts, not only waiting.

**What edits do to everyone else.** Dan changes a folder's sharing while others edit:

| Edits a second | B | C |
| --- | --- | --- |
| 5 to 15 | fine, under 81 ms | fine, under 63 ms |
| 20 | **2 of 6 refused, slowest 3 s** | 43 ms |
| 30 | **all refused** | 0.5 s |
| 60 | **all refused** | 0.3 s, slowest 0.8 s |
| Typing without pause | **10 of 10 refused** | 0.2 s |

New readers join the shared lock while the writer still waits, so under steady load the writer never gets its turn. This is a weakness of Atlas today, for any busy period, not only for tables. It deserves its own repair.

### The design that follows

**Decide once, recheck cheaply, in the same statement.** The first edit runs the full policy as today. The server remembers "Bea may change rows of this table", with every fact it rested on: policy epoch, her session and its version, the table's version, its parent's version. Each write is one SQL statement that rechecks all of these before it touches a row. If one differs, nothing is written and the full decision runs again. In my test a revoked session was refused on the very next edit (**V**). Sharing, single-asset grants, suspension and sign-out all advance the epoch (**V**, `folder-services.mjs`, `admin-services.mjs`, `identity.mjs`). The remembered decision ends after 60 seconds, or earlier when the sign-in evidence does.

**A poll's first answer is special.** Each person answers once, so nobody benefits from a remembered decision, and 17 answers a second sits at the point where sharing begins to fail. Therefore the full decision must be made *without* holding the policy lock; the guarded statement proves it still valid. This is safe by the same argument, but Atlas's store has no such read today. **Not built, not measured.**

| Guarantee today | Per cell edit? | What replaces it |
| --- | --- | --- |
| Audit row per change | No | The change log *is* the audit: who, when, through which key or assistant, old and new value, written in the same statement, so never missing. One real audit row for import, undo, bulk delete, export, erase, clear, and every definition change |
| Idempotency key | No | Setting a cell to the same value twice is harmless; a new row carries an id made by the client. Kept for MCP, once per call |
| `If-Match` on the asset | No | The old value of the cell |
| Revision and manifest seal | No | Only the definition has revisions |
| Outbox event | No | The table's own change number (section 5) |
| Draft lock | No | Only for the definition |

**Saving.** On Enter, Tab or leaving the cell, never per keystroke; long text after 1.5 seconds of rest. Edits made while a save is on its way go together in the next one. Paste and fill down are one batch of at most 500 rows with one change number, so one undo.

**Conflicts are judged per cell.**

| Case (V) | Result |
| --- | --- |
| Bea sets Status, Cyril sets Owner, same row | Both kept |
| Both change Status from "Open" at once | First wins. The second is refused and sees: "Cyril just set this to Done. Keep his / Use mine" |
| Ada edits a row Dan has just deleted | Refused: "Dan deleted this row. Bring it back with your change?" |

Per-row versions would refuse the first case. Silent last-write-wins would lose work in the second. My statement checks all old values of a row together; the real one must answer cell by cell.

## 5. Live updates

**Existing stream, measured (V):** one event reaches 20 open pages in 0.3 to 0.4 s and 100 pages in 1.6 to 1.9 s, using 1,100 statements. Ten events, 100 pages: 7.5 s. With one edit a second and 100 pages it would run without pause and lag about 3 s (calculated).

**Proposed: the same browser connection, with subscriptions to tables.**

1. The page says which tables it shows and the last change number it has.
2. Once a second each replica asks one question for all its open tables: "which change numbers moved, and did the policy epoch?" A replica wakes its own readers at once after its own write. No `NOTIFY`: a permanent connection, and a [known global lock at commit](https://recall.ai/blog/postgres-listen-notify-does-not-scale) (R).
3. It reads the new log entries once, builds one message per table, and sends it to every reader. Several edits within 250 ms become one message.
4. If the epoch moved, rights are checked again **before** the next message.

| Who | Receives |
| --- | --- |
| Everyone who sees all rows | Changed cells with the change number |
| "I see only my own rows" | "Something changed", and reads again through the normal path. Never a count |
| Poll totals | The totals, at most once a second |
| Charts, documents | "Table moved to N"; they ask again, at most every 2 seconds |

**Reconnect.** The browser sends its last number. Up to 1,000 changes are sent; beyond that, or past the kept log, the page reloads. The number grows under the table's own row lock, so commit order is change order and nothing can be skipped. After a database restore numbers could repeat, so each table carries a random "log id" that a restore replaces. A reader who falls 256 KB behind is cut off, as today. Reconnects after a deployment are spread over 10 seconds.

**Fallback.** Stream off or refused: ask every 5 seconds while the page is visible, "changed since N?", a one-number question.

**How many grids?** Sending is cheap: 2,000 open grids and 19,600 messages a second used 21 % of one core, 95 % within 29 ms (**V**, plain Node, `2-scale-fanout.mjs`). Rights are the real limit: rechecking every stream each minute at about 25 ms gives 500 streams some 20 % of one core (J). **Keep 500 per replica**, and rework the recheck to one decision per person and epoch before raising it. One replica is enough up to the 5,000-person model; there, run two. Polls with 5,000 watchers do not stream: totals load after answering and refresh every 15 seconds from one cached answer.

## 6. Growth

**V**, `2-scale-growth.mjs`, 270-byte rows with 8 columns, everything in memory. "Mixed" means that rows of all tables were written interleaved, the worst case; "packed" is how the earlier benchmark loaded them.

| | 1M packed | 1M mixed | 1M, 32 parts | 10M mixed | 10M, 32 parts |
| --- | --- | --- | --- | --- | --- |
| Open first 100 rows | 0.7 ms | 1.0 | 1.0 | 1.9 | 2.4 |
| Filter and sort 10,000 | 4.6 ms | **24** | 11 | 22 | 21 |
| ... pages read | 450 | **8,867** | 1,339 | 9,936 | 6,886 |
| Filter and sort 100,000 | 46 ms | 110 | 63 | **214** | 125 |
| ... pages read | 4,493 | 36,687 | 4,929 | **89,137** | 16,348 |
| Group 100,000 | 93 ms | 159 | 128 | 216 | 181 |

Warm, all is fine. Cold is the danger: at 1,280 reads a second, 8,867 pages take 7 seconds and 89,137 take over a minute (calculated), and Atlas stops a statement after 5. Imports land packed, so a large imported table behaves well; a 10,000-row list typed over a year does not.

| Option | Verdict |
| --- | --- |
| **32 hash partitions by table** | **Yes, from day one.** Bounds the worst read, and gives a unit of repair: sorting one part on disk took 2 s at 10M rows and brought the 100,000-row table down to 3,859 pages. Adding it later means copying everything |
| Index per table inside the cells | **No.** It brings 110 ms down to 1.2 ms (V). But by PostgreSQL's rule (R) any index that mentions `cells` ends cheap in-page updates *for every table in the same part*, and the runtime may not create indexes |
| GIN over all cells | **No.** 41 ms, no better than a scan; edits cost 0.68 instead of 0.29 ms |
| Whole table in app memory | No: 179 MB peak for one 100,000-row table, in a 2 GiB process |

**Bloat is not a problem as long as no index touches the cells.** 200,000 edits without any vacuum: with fillfactor 85, 100 % cheap in-page updates and **no growth**; with 100, 98 %. Vacuum then took 30 ms. About 400 bytes of write-ahead log per edit. ([conditions](https://www.postgresql.org/docs/16/storage-hot.html), R)

**Row size matters more than row count.** Up to 1.5 KB an edit writes 150 bytes. At 8 KB it writes 9 KB, at 100 KB 115 KB, because PostgreSQL rewrites the whole row (**V**). Long text belongs in a document.

**Change log.** The concept's log stores the whole row before and after: 584 bytes an edit. Changed cells only: **251** (**V**). Deleted rows are stored whole; moves record the old position. At these volumes no partitioning: a daily job deletes old entries in batches, as `prune_idempotency_results` does already. Reconsider at 50 million entries.

## 7. Import and export of 100,000 rows

| Step | Measured (V) | Design |
| --- | --- | --- |
| Read Excel (4 MB, 8 columns) with Atlas's own reader | 8.1 s, 291 MB peak | Stays in the browser, in a worker. CSV is the advised way above 50,000 rows |
| Store rows with log | 1.2 to 1.8 s in all; longest batch 22 to 247 ms | A background job like file imports (DG-388), batches of 2,000, with progress. The server checks every cell again |
| Undo | 158 to 193 ms with fresh statistics; without them **one of two runs passed 40 s** | In batches by row id, never one big statement. Rows edited since stay, and are named |
| Export | Whole: 179 MB peak and a 104 ms freeze; in pages: 107 MB and 21 ms | Pages of 2,000, streamed, "as of change N". Never one long transaction: it would hold the policy lock |

Readers do not see half an import: its rows carry the import's id and stay hidden until the job finishes. The log of an import holds row ids only. One import per person and two per replica at a time.

## 8. Published states

**V**, `2-scale-churn.mjs`; every replay was exact.

| Rows | Write a snapshot | Size | 50 publications | Read it | Replay after 5 edits a row | After 50 a row |
| --- | --- | --- | --- | --- | --- | --- |
| 100 | 3 ms | 6 KB | 0.3 MB | 0.7 ms | 4 ms | 17 ms |
| 10,000 | 108 ms | 657 KB | 34 MB | 20 ms | 298 ms | **1.5 s** |
| 100,000 | 1 s | 6.6 MB | 337 MB | 0.3 s | 2 s | not measured |

**Snapshots win, but not of the table: of what the page shows.** A chart grouped into 12 bars stores 12 rows. Only a table placed in full stores all rows. An unchanged table shares its stored state between publications.

| | Pin into the log | Snapshot of what is shown |
| --- | --- | --- |
| Log may be shortened | Never, while any pin lives | Yes |
| Erase Eva's answers | Breaks or changes every pin | Only the snapshots that list her row |
| Private columns | Remain reachable behind a pin | Never leave the table |
| Cost of reading | Grows with every edit | Constant |

The log keeps its use: undo, history, "what changed since my last visit", catching up.

**Contradiction with the connected-tables paper, section 7:** there an older document revision pins a change number. Atlas keeps every revision for ever, so the log would too. A draft should follow the live table; an old revision says "numbers as of today".

**Erasing** runs in one audited job: the rows, their log entries and the snapshots listing them. A grouped total stays, marked "one answer was removed later". Backups keep the data until they expire; the job keeps the erased row ids, so that a restored database can erase them again.

## 9. Backup, restore, migrations, watching

- **Point-in-time restore** (35 days, a placeholder; never exercised) brings back everything, but only into a new server. It is no answer to "I cleared the wrong list". The product's answer must be the Trash, undo, and **"put the table back as it was on Tuesday"**, made from the log.
- **The nightly git backup brings back empty tables.** That follows from the decision, but runbook 8a must say it, or an operator will believe the rows are safe. A self-hosted Atlas outside Azure has no automatic database backup in its guide (`docs/run-and-deploy.md`), so there rows have **no** backup at all. Proposal: the operations image also writes a nightly dump of the row schema to storage where files can be deleted.
- **Targets to confirm (J):** lose at most 15 minutes, be back within 4 hours, rehearse once before the first company uses tables.
- **Migrations:** renaming or adding a column touches no row. Changing a type marks misfits when reading and rewrites nothing. Partitions, indexes and the prune, erase and repack functions come from migrations, because the runtime may not create anything.
- **Metrics:** extend the daily `db-telemetry` line (rows, bytes, log entries, the five largest tables by id, share of in-page updates). Per request the server already logs round trips and time.

| Alert | When |
| --- | --- |
| Edits slow | 95 % of row edits above 300 ms for 15 minutes |
| **Sharing blocked** | 3 `policy-lock` refusals in 15 minutes |
| Grids behind | Delivery later than 5 s |
| Database tired | CPU credits under 20 %, or disk operations above 80 % |
| Workspace filling | 80 % of the row or byte budget |
| Log not pruned | Oldest entry older than the period plus 2 days |

## 10. Protecting everyone else

- **A separate pool of 4** for row reads and writes; documents keep their 10. A stuck table cannot stop a document from opening.
- **Time limits:** row write 1 s, table question 2 s, export page 5 s.
- **Cost guard:** above 20,000 rows, sort, filter and group run one at a time per person and two per replica. Two people asking the same question at the same change number get one answer.
- **Filters are a fixed list** (is, contains, above, between, empty). No patterns written by people, no formulas in SQL.
- **Assistants in loops.** Today's limit is 120 calls a minute per key (V). At 500 rows a call that is 60,000 rows a minute. So count rows: 2,000 rows a minute per person, then the import job. A single-row add answers with "add up to 500 at once". The refusal says when to continue.

## 11. Limits

| Limit | Value | Why | What the user sees |
| --- | --- | --- | --- |
| Rows a table | 100,000; notice at 50,000 | Cold reads; charts and grids stay under 0.3 s warm | "This table is nearly full (94,000 of 100,000)." Adding stops, editing goes on |
| Size of a table | **100 MB** (new) | Row and cell limits alone allow 100 GB | Same notice, with the largest column named |
| Size of a row | **32 KB** (new) | Every edit rewrites the row | "This row is full. Put long text in a document and link it" |
| Characters a cell | 10,000 | As proposed | Counter near the end; a paste is refused, never cut silently |
| Columns | 100 | Width of grid and form | "100 columns is the most" |
| Rows a workspace | **2 million** on the default database (new) | About 0.85 GB: fits its memory | Administrator warned at 80 %. At 100 % no imports or new rows; polls already open keep taking answers up to 110 % |
| Personal tables | 200,000 rows a person (new) | One person must not fill the workspace | "Your personal tables are full" and a list by size |
| Cells in one save | 500 rows | One short statement | Nothing; larger pastes become a job with progress |
| Import file | 20 MB, 100,000 rows | Same as charts | Reason before the upload starts |
| Rows a minute, one person or key | 2,000 | Loops | "Too fast. Continue in 20 seconds, or import a file" |
| Open live grids | 500 a replica, 8 a person | Section 5 | "Updates every few seconds" instead of live |
| Change history | 90 days (owner) | 1.1 GB at 5,000 people | "History goes back to 18 September" |
| Groups in one answer | 1,000 | Charts draw 5,000 rows | "Too many groups. Showing the largest 1,000" |

For comparison (R): Airtable allows [50,000 records a base on Team, 125,000 on Business](https://support.airtable.com/docs/airtable-plans) and [5 API requests a second a base](https://airtable.com/developers/web/api/rate-limits); Grist [100,000 rows a document on Pro, 20 MB recommended](https://support.getgrist.com/limits/).

**Machine for each size (J):** 50 people: the default. 500: a General Purpose database with 8 GB memory and a 128 GB disk (500 operations a second). 5,000: 4 cores, 16 GB or more, two app replicas. The limiters live in each process's memory, so with two replicas the limits double; row budgets must therefore be counted in the database.

## 12. Corrections to the existing papers

| Statement | Correction |
| --- | --- |
| Concept 4: filter and sort 100,000 rows, 33 ms | True only for packed rows. 110 to 214 ms mixed, seconds when cold |
| Concept 4: 500 answers in 0.15 to 0.2 s | Against bare PostgreSQL. Through Atlas's usual path about 10 s (calculated from 50 a second), with sharing blocked |
| Concept 5: "live updates go through the existing event stream" | Not possible as it is (section 5) |
| Concept 5: limits | Byte limits missing (section 11) |
| Concept 4 and probe: log holds row before and after | Changed cells only; but a move needs its old position |
| Connected tables 6 and 7, brief: publishing pins a change number | Publish what is shown; drafts pin nothing |
| Brief: "every asset decision in one policy module" | Still true. The remembered decision comes from that module, and SQL only checks that its facts still hold |

## Decisions only the owner can make

| # | Question | Recommendation |
| --- | --- | --- |
| S1 | Accept that a publication stores the shown rows instead of a pin into the log? | Yes. It is also what makes erasing possible |
| S2 | How long does the change history live? | 90 days, adjustable by the administrator. Part of G-RETENTION |
| S3 | Is the change log enough as audit for row edits? | Yes, with the same 90 days. A company that needs longer sets longer |
| S4 | A second backup for rows, outside git? | Yes, nightly, deletable, optional |
| S5 | Repair the blocked sharing changes now, before tables? | Yes, as its own item. It can already happen on a busy day |

## Not proven

- Nothing ran on Azure. Two fast shared cores, disk writes of about 0.05 ms, everything cached. The ratios should hold; B2s will be several times slower. Cold times are calculated from page counts.
- The guarded statement is a prototype: one kind of edit, shared folders, no groups from the directory, no typed cells, no "own rows only", no HTTP layer.
- The policy decision without the lock, the table channel with real rights, and two replicas together were not built.
- The sharing refusals were measured with tight loops and paced edits on loaded cores. The point where they begin will differ; the mechanism will not.
- Lookups and rollups between tables are not in any number here. They multiply reads and need the same cost guard.
- The load model is assumption. DG-62 plans for 400 accounts and 5 to 10 at once; a pilot should replace both.

Scripts beside this file: `2-scale-atlas-path.mjs`, `2-scale-growth.mjs`, `2-scale-churn.mjs`, `2-scale-rowsize.mjs`, `2-scale-fanout.mjs`, `2-scale-files.mjs`; raw numbers in `2-results/`.


# Citations

- [One concept](../outputs/2026-12-17-one-concept.md), which this study feeds and which decides where studies disagree.
- Links to outside pages stand beside the statements they support.
- Scripts: [2-scale-atlas-path.mjs](evidence/2-scale-atlas-path.mjs), [2-scale-churn.mjs](evidence/2-scale-churn.mjs), [2-scale-fanout.mjs](evidence/2-scale-fanout.mjs), [2-scale-files.mjs](evidence/2-scale-files.mjs), [2-scale-growth.mjs](evidence/2-scale-growth.mjs), [2-scale-rowsize.mjs](evidence/2-scale-rowsize.mjs).
