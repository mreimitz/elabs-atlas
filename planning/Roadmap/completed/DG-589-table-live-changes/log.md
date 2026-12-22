# Live changes and presence in tables Update Log

## 2026-12-22

* **Slices S1 to S5 built** on `ea85616e0`, no migration, behind `ATLAS_TABLE_LIVE` (off by default). The page of changes, the stream (`server/managed/table-live.mjs`, `table-live-services.mjs`, `routes/table-live.mjs`), MCP `table changes` and describe's `here` and `rowsRight`, the live grid, the waiting rows with Show, the clash question in the opened row and the grid. API contract 1.148.0, tool contract 5.53.0.
* **What the switch covers**: only the stream (503 `table-live-disabled`). The page of changes, MCP `changes` and describe always answer, and an open table asks for the page every 10 seconds without saying so. The line "Live changes paused" shows only when a stream is refused with 429.
* **Measured, 20 deliveries each**: two browsers against the hosted build with one server process, from sending to drawn: median 47 ms, maximum 170 ms. In the DB suite, from write to frame: same hub median 52 ms, maximum 64 ms; the second process is named below. A person left after 28.7 s (DB suite) and 28.5 s (browser).
* **Two processes**: the DB suite runs the second hub in its own operating-system process (`scripts/integration/helpers/table-live-worker.mjs`). 20 deliveries from a write in the first process to a frame in the second: median 837 ms, maximum 1049 ms; each names the other's people, and who left. The walk's server is one process, so the browser figure says nothing about two.
* **The limit**: the server's 429 is proven in the DB suite with lowered limits; the walk answers 429 in the browser and proves the line and the change within 10 seconds. 500 real streams were never opened, and the cost of one access decision per stream (the open point for S2) is not measured.
* **Found and fixed**: a focused, untouched text box of the opened row kept the old value when someone else changed it, and leaving the box wrote the old value back.
* **Walk step**: `tablesLiveWalk` (`scripts/tests/helpers/tables-live-walk.mjs`), the name `--only` takes; this item calls it `tables-live`.
* **Known limits**: changes by the same person in another tab count among the waiting rows but are not tinted. When the changed value arrives by a read again that names no author, an untouched box follows it and no question is asked.
* **Milestone 2 (presence) reworded and ticked**: "never stored" now says what product call P2 decided. Known limit: a browser that vanishes without closing its connection (a lost network) stays shown until the operating system gives the connection up, which can take longer than 30 seconds; not tested.
* **Assistant parity ticked**: the verbs, documents, versions and skill are built and tested. The fresh assistant session, and switching the stream on, moved to [DG-456](../../DG-456-pilot-acceptance/item.md).
* **Completion**: Live changes and presence in tables

## 2026-12-20

* **Orchestrator call on question 1 (2026-12-20)**: live table changes ship behind `ATLAS_TABLE_LIVE`, off by default; switching it on is a pilot acceptance step in [DG-456](../../DG-456-pilot-acceptance/item.md), the same as `ATLAS_TABLE_ERASURE`.
* **Slice plan written (planning only, no code)**: the plan below, on `c6eb98922`. It needs nothing from [DG-530](../../DG-530-real-time-asset-collaboration/item.md) and is built without it (section "Relation to DG-530"). Product calls on tables were delegated to the planner and are recorded under "Product calls"; one point goes to the orchestrator (question Q1).

### Relation to DG-530 (real-time co-editing)

- **DG-589 does not need DG-530, and nothing in this plan builds or uses DG-530's engine.** DG-530 is about drafts: several people editing one revision-based draft through server-ordered operations, a session stream, rebase and checkpoints (`src/collab/`, `ATLAS_COLLAB_SESSIONS`), and its milestone 2 waits for the event stream in production (`ATLAS_EVENT_STREAM_ENABLED`, DG-339's event-time step). Table rows are not drafts: each row write is already final, one guarded statement in the row store with the row's `expectedVersion` (DG-584), numbered by the table's own `change_seq`. DG-589 only tells others about writes that already happened.
- What DG-589 does not touch, so the two never meet: no import of `src/collab/`; no collaboration session, operation log, rebase or checkpoint; no use of the event outbox, `event-services.mjs`, `event-stream.mjs` or `ATLAS_EVENT_STREAM_ENABLED`; no change to how a row is written. A unit test in S2 fails if the table stream's modules import any of these (acceptance row 2.9).
- Where they will meet later, and who decides: which cell or field someone is in, and typing indicators, belong to the later real-time package (owner decision 32), not here. If that package wants them for tables, it may add an optional field to this item's `here` frame (additive) or carry them on its own stream; that choice is the later package's. A table's definition (columns, views, colour rules) is YAML in revisions: if DG-530's milestone 3 rolls a table kind adapter out, it covers the definition only, never rows. This plan writes no requirement into DG-530.

### Relation to DG-204 (draft lock and presence)

- **Reused, not rebuilt.** "Who is here" is DG-204's top-right `PresenceAvatars` (`src/presence/presence-avatars.tsx`, placed by `src/shell/doc-tabs.tsx`) reading DG-204's `presenceStore`, and the presence row is DG-204's `asset_presence` (one row per person and asset, overwritten in place, no history; excluded from backups by `content-coverage.mjs`, removed with the document by `trash-purge.mjs`). Owner decision 32 asks for presence "as on every other asset": this is literally the same store, row and avatars.
- **What changes:** while a table tab has its live stream open, its presence comes from the stream (`here` frames) instead of the 20-second viewer poll of the lock route; the presence host skips that poll for the document and resumes it when the stream closes. The table's stream process writes the `asset_presence` row (product call P2), so the lock route's viewer list of the same table stays right.
- **What stays:** rows never take the editing lock (rows are not drafts; DG-204's `beforeRevision` hook never sees a row write). Where editing the table's definition takes the lock today, that is unchanged. `lock.changed` events are untouched.

### Product calls (2026-12-20, delegated on tables)

- **P1 One route, two answers.** `GET /api/v1/tables/{tableId}/changes?after=<changeSeq>`: with `Accept: text/event-stream` it is the stream (browser session only); otherwise a JSON page of the same changes (session or personal API key, as the rows read). The JSON page is the 10-second fallback, the reconnect catch-up and what MCP's `changes` verb calls. One rule set, one filter.
- **P2 Presence is DG-204's `asset_presence` row, not a new store.** The contract's "never stored" is met as: nothing new is stored; the one seen-at row per person and asset that every asset's presence already keeps is reused, and nothing about presence enters the row changes, history, backups or logs. Rejected: Postgres LISTEN/NOTIFY (stores nothing, but needs a dedicated listener connection per process with its own reconnect, the very piece DG-530's build plan designs; building it here would duplicate DG-530's engine), and memory only (fails the two-server acceptance). The milestone wording "never stored" is reworded at retirement to this meaning.
- **P3 What a change frame carries**, per change: `seq`, `rowId`, `op` (`add`, `set`, `move`, `delete`), the changed `keys`, `author` (id; names in a `people` map as the rows read answers), `via`, `at`, and `values` of the changed cells only for the head definition's plain columns. Exactly the history route's filter (DG-594, `table-history.mjs`): a removed column's cells never show, a private form answer is never sent at all (not even its id), a reader who may not read the rows gets nothing. Formula, link and lookup values are not sent: when a change touches a column a formula reads, the browser re-reads the named rows through the rows read (S3), so worked-out values and hidden columns (`hidden-source`) follow the rows read's rules and are never computed twice.
- **P4 The resume position is the table's own change number**, sent as the SSE `id` in plain decimal; `Last-Event-ID` or `after` resume. No sealed cursor: `changeSeq` is already in every rows read, and each delivery decides access afresh. The stream shows nothing the history route does not already show a reader (the same 90 days, the same filter), so the event stream's pre-grant gap (DG-339) does not arise here.
- **P5 Delivery.** One tail statement per server process per second while any table stream is open, for all open tables at once (their `change_seq` and head revision); a write in the same process wakes the hub at once. Per table with new changes: one read of the changes after the lowest cursor of its streams, and one access decision per stream on fresh facts (the "decided at every delivery" rule). More than 2,000 changes behind, or a head revision that changed (a column added, renamed or removed), sends `reload`: the browser reads the definition and the page again.
- **P6 Limits** (each an operator setting with these defaults, as the event stream's): 500 open table streams per process (the 501st is 429 `capacity-exceeded`, the browser polls the JSON page every 10 s), 8 per person per process, heartbeat 10 s, presence beat 10 s, a person leaves 30 s after their last stream closed, session recheck every 60 s, stream lifetime 30 min then reconnect, 256 KiB unread buffer or 30 s undrained closes the stream. The table stream has its own pool; it never counts against the event stream's 500.
- **P7 One stream per shown table tab.** A table tab that is not shown closes its stream and reconnects from its last change number when shown again. Keeps a browser's connections few (event stream, a later DG-530 session stream, and this).
- **P8 Words** (prototype wording, `checks/team.mjs` and mockups live-02 and live-03): "2 rows changed by others" with Show; "Cyril Frei changed this to “…” while you were typing." with Keep mine and Use Cyril's; the fallback bar line "Live changes paused: many people are working here. Updating every 10 seconds." No "field" in the interface: the item's sentence about fields describes the opened row.
- **P9 Tint**: a cell another person changed is tinted with the theme's accent wash for 2 s and fades; with reduced motion it is tinted for 2 s without the fade. One's own changes are never tinted. Only the tint of the live-01 mockup is built (owner decision 32 replaces the initials and cell outlines).
- **P10 Rows that wait**: in a sorted or filtered view, a row changed or added by others keeps its place and its values update in place; a row that would now leave the view or move stays until Show. The count sits where mockup live-02 puts it; Show is the only new control and appears only while rows wait (it replaces none; `.claude/rules/ui-controls.md`). In an unsorted, unfiltered view others' added rows appear at their position at once and deleted rows go.
- **P11 Same row, different cells**: the second write is not asked; the browser re-sends with the row's new version when the clash names no cell it sends (decision 31 asks only for the same cell). If DG-585's grid already does this, S4 proves it with a real other person instead.
- **P12 MCP callers are not shown as present.** An assistant holds no view; `describe` lists the people in the table, never API-key callers.
- **P13 Switched on by default** with `ATLAS_TABLE_LIVE=off` as the off switch (every table tab then polls the JSON page every 10 s). Asked as Q1 because it changes what a release turns on in deployments.

### Slices, in landing order

Each slice is one squash commit on main's head. Migrations: **none planned** (changes are read by the log's primary key `(store_id, seq)`; presence reuses `asset_presence`). Should one prove necessary it is built as base+1 and renumbered at landing.

**S1 Changes page and MCP (server only).** The JSON answer of `GET /api/v1/tables/{tableId}/changes?after=&limit=` (at most 500 changes a page, `more` when there are more), with `changeSeq`, `people` and `here`; the shared per-change filter taken out of the history route so both use one function; MCP `table changes`, and `here` plus `rowsRight` in `describe`; contract entries, `docs/managed-mcp.md` rows, the served skill's `references/tables.md` section "Working beside people", contract versions raised.

**S2 The stream (server only).** `server/managed/table-live.mjs`: hub, tail, wake on own writes, per-delivery access decision, frames `changes`, `here`, `reload`, `end` (`access`, `session`, `lifetime`), limits of P6, presence beat into `asset_presence`, the off switch of P13, the route's `text/event-stream` answer.

**S3 Live grid (browser).** The table stream client (reconnect from the last change number, fallback polling with the bar line of P8), changes applied in place, re-read of rows whose formula inputs changed, `reload`, tint (P9), rows that wait with Show (P10), the stream's `here` into `presenceStore` and the presence host's poll skipped for a live table.

**S4 The clash (browser).** The opened row asks while typing when a change frame touches the field being edited (Keep mine / Use theirs, P8); the grid answers `cell-changed` the same way; P11.

**S5 Proof.** The walk step `tables-live` with two signed-in browsers (the six steps of `team.mjs` rewritten against the hosted build), the latency measurement, the two-process DB test, the revocation test, the fallback with a lowered limit, undo with a real other person; the fresh assistant session over MCP.

### Acceptance per milestone

| # | Milestone | Slice | Pass when |
| --- | --- | --- | --- |
| 1 | The changes route | S1, S2 | 1.1 A DB test: after changes by two people, `GET …/changes?after=n` answers exactly the changes `n+1…` with author, `via`, keys and the plain columns' new values, in change order. 1.2 A removed column's cell and a private form answer (its id included) never appear, live or in the page; a test fails when the history filter is bypassed. 1.3 `after` older than the kept 90 days is refused (`changes-expired`, proposed) and the browser reloads. 1.4 The stream delivers a change written on the same process within 200 ms and on another process within 1.1 s (tail period 1 s). 1.5 Reconnect with `Last-Event-ID: n` loses and duplicates nothing (a test drops the connection between two writes). 1.6 One tail statement per process per tick however many streams are open; per table with new changes at most one changes read plus the access decisions (a counting test). |
| 2 | Presence on the stream | S2 | 2.1 Two streams of different people on one table each receive `here` naming the other within 10 s. 2.2 After a stream closes the person leaves within 30 s, also when the socket dies without a close. 2.3 Nothing about presence is written outside the `asset_presence` row (no history, no change, no log line naming the table and person). 2.4 Two processes: a person on process A appears to a person on process B. 2.9 A unit test fails when a table stream module imports `src/collab/`, `event-stream.mjs` or `event-services.mjs`. |
| 3 | Who is here, top right | S3 | 3.1 In the walk, B's avatar appears in A's top-right `PresenceAvatars` within 10 s of B opening the table and leaves within 30 s of B closing it. 3.2 No second presence design: no initials beside the tools, no cell outlines (a UI test finds none). 3.3 While a table stream is open no lock-route viewer poll runs for that table. |
| 4 | Tint | S3 | 4.1 A cell B changed is tinted in A's grid for 2 s, then not; A's own change is never tinted. 4.2 With reduced motion the tint shows without the fade. |
| 5 | Sorted or filtered view | S3 | 5.1 The walk's step from `team.mjs`: in "Open, by date", two changes by others leave the row count unchanged and show "2 rows changed by others"; Show applies them. 5.2 Values of a waiting row still update in place. |
| 6 | The clash | S4 | 6.1 The walk's step: A types in a field of the opened row, B changes it, A sees "B changed this to “…” while you were typing." with Keep mine and Use B's; Keep mine saves A's text, Use B's keeps B's, nothing is lost. 6.2 The grid: a `cell-changed` on the same cell asks the same way. 6.3 Different cells of one row: both changes kept, nobody asked (P11). |
| 7 | Undo, with real others | S5 | 7.1 The walk's step from `team.mjs`: A changes a cell, B changes another row, A's undo takes back only A's change. |
| 8 | Shared folder roles | S5 | 8.1 Already built by DG-584 (`table.rows.write`, folder roles widened by the table's `rows` setting). Proof only: the walk's reader step (a folder reader reads, cannot change a row, sees others' changes live) and `describe` answering `rowsRight` per role in a DB test. |
| 9 | Losing access while open | S2 | 9.1 A DB test: after B's folder access is removed, B's stream receives no change written after the removal (the next delivery ends B's stream with `end: access`), and B's next write is refused; the test fails when the per-delivery decision is removed. 9.2 Without any change, B's stream ends within 10 s (the presence beat decides too). 9.3 A signed-out session's stream ends within 60 s. |
| 10 | The 500 cap | S2, S3 | 10.1 With the limit set to 1 in a test, the second stream is 429 `capacity-exceeded`; the browser shows the fallback bar line and still sees B's change within 10 s. 10.2 Default 500 per process and 8 per person, operator settings, never a client choice. |
| 11 | Assistant parity | S1, S5 | 11.1 Every row of the item's "Assistant parity" table works over MCP (rows below), documented in `docs/managed-mcp.md`, contract versions raised, skill updated. 11.2 A fresh assistant session with only MCP and the served skill reads the changes since its last call, writes a cell another person changed and handles `cell-changed`; recorded in this log. If no live assistant session can be run in the build, that run moves to [DG-456](../../DG-456-pilot-acceptance/item.md), as DG-583's did. |

Item acceptance: two browsers see each other's change within 1 s, median of 20 (S5 measures on the hosted build with two processes behind the walk's server, reported with the maximum).

### MCP rows

| In the UI | Over MCP | Slice |
| --- | --- | --- |
| Others' changes | New verb `table changes {table, after, limit?}` (read hint) answers `{verb, table, changes: [{seq, rowId, op, keys, author, via, at, values?}], people, changeSeq, more, here, leftOut, asOf}`, the JSON page of P1 under the same filter; `after` too old is `changes-expired` with "read again". No stream over MCP (polling, as the item says). | S1 |
| The clash | `table write` (`set`, `delete`) with `expectedVersion` is already refused with `cell-changed` carrying current values and their authors (DG-584); only the guide and skill text add "a person changed it: decide as Keep mine / Use theirs, never overwrite silently". | S1 |
| Who is here | `describe` answers `here: [{id, name}]` (people with the table open now; never API-key callers, P12). | S1 |
| Shared folder roles | Existing `shared_folder_*` and `folder_access_*` tools; `describe` answers `rowsRight`: `all`, `own` or `none` for the caller. | S1 |

MCP checks at landing: `pnpm mcp:reference --check`, the tool schema's `inputSchemaHash` fixture (managed-authoring-capabilities), managed-mcp-table, the guide size test, managed-contract after both version bumps (API contract and tool contract; placeholders as the batch's numbering asks).

### Migrations

None. Changes: `table_row_changes` by its primary key `(store_id, seq)` (migration 149). Presence: `asset_presence` (DG-204). Tail: `table_stores.change_seq` joined to `documents.head_revision_id`. If S2's counting test shows the access decision needs a new index, that is a migration built as base+1 and renumbered at landing.

### Checks per slice (planned, none run)

- S1: managed-table-history and managed-table-rows units; managed-contract, managed-route-conformance (new route), managed-mcp-table, managed-authoring-capabilities, managed-mcp-guide-size; `mcp:reference --check`; DB suites managed-table-history and managed-table-rows; words:check.
- S2: a new unit file for the hub (fake clock and counting fake store) and a new DB suite `managed-table-live` (two processes, revocation, presence); managed-revocation-window (new transaction sites); managed-boundary; managed-packaging if a `src/` module is imported; route-conformance.
- S3, S4: the grid and opened-row UI tests (CSS loader), typecheck, `node scripts/audit-ui.mjs`, the walk steps `table-editor` and the new `tables-live`.
- S5: walk step `tables-live`; `planning:check` for any log or item edit.

### Questions

- **Q1 (orchestrator: what a release switches on).** P13 turns the table stream on by default in every deployment, with `ATLAS_TABLE_LIVE=off` to switch it off. Recommended: on, because it shows no reader anything the history route does not, and its cost is one statement per process per second while any table is open. The alternative is off by default with switching on as a pilot step in DG-456. S1 to S5 build the same either way; only the default differs.
- **Open point for S2 (decided by measurement, not a question):** whether the facts the rows read loads to decide `document.read` depend on the person. If they do not, one facts load per table and delivery serves every stream on it; if they do, the load is per stream and the 500 default is measured again before S2 lands.

## 2026-12-18

* **Initialization**: Created roadmap item [item.md](item.md).
