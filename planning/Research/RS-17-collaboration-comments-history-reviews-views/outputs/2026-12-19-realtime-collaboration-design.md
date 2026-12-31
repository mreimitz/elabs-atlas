---
type: "Research Output"
title: "Real-time collaboration design: inventory, shared rules and sync comparison"
description: "Milestone 1 of DG-530: every managed asset kind and editable surface, the shared draft admission, presence, sync, conflict and publication rules built from the DG-204 lock, and a comparison of a CRDT against server-ordered operations on the YAML editor and the whiteboard, with a recommendation."
tags: ["research", "output", "RS-17"]
timestamp: "2026-12-31T15:22:21Z"
status: "review"
---

# Real-time collaboration design: inventory, shared rules and sync comparison

> **Superseded in part (2026-12-31).** The owner's 21 decisions of 2026-12-31 replace this document
> where they differ: the engine for typed text, the start gate, the slices and the order of MCP.
> Do not build from it. Read the [plan](2026-12-31-live-drafts-plan.md) and the
> [delivery plan](/Roadmap/plans/2026-12-31-live-editing-plan.md); the new contract is written in
> [DG-659](/Roadmap/DG-659-live-editing-contract/item.md).

Written for the owner and the session that builds milestone 2 of
[DG-530](/Roadmap/DG-530-real-time-asset-collaboration/item.md). It is a design, not a contract:
nothing here is shipped. Every claim about current code names `file:line` on main
`12d6da82d4`. Prior decisions this builds on: one editor at a time with realtime later (plan §11
row 1, [RS-17 topic](../topic.md)), and the [draft lock and presence](/Roadmap/completed/DG-204-draft-lock-presence/item.md).

## Summary

- Every managed kind is saved the same way today: the browser sends the **whole source text** as
  a new immutable revision, checked by If-Match and `expectedRevisionId`. One person at a time
  holds the draft lock. Table rows are the one exception: a row store with a version per row.
- The object editors (whiteboard, story studio, chart) already speak a vocabulary of **id-addressed
  commands** that turn one text into the next. MCP uses the same vocabularies on the server.
- Recommendation: **server-ordered operations**, using the same session protocol for every kind:
  - text-first kinds send text splices, transformed on the server;
  - object kinds send their existing commands, re-run on the server against the current draft;
  - the server writes ordinary revisions at checkpoints.

  A CRDT (Yjs) is the strong alternative. It loses on source preservation, server-side validation
  of every edit, revocation and the MCP path (see "Comparison").

## 1. Inventory

### 1.1 Kinds

The registry is `ENTRIES` at `server/managed/asset-kinds.mjs:177`, exported as `ASSET_KINDS` at
`server/managed/asset-kinds.mjs:563`. The draft model is the same for every kind:

- the document row holds `head_revision_id` and `version` (`server/managed/migrations/001-foundation.sql:12`);
- each revision is immutable and stores the whole `source_bytes`, with `parent_revision_id`
  (`server/managed/migrations/001-foundation.sql:13`);
- a proposal pins an exact `submitted_revision_id` (`server/managed/migrations/001-foundation.sql:15`);
- the single-editor lock lives in `editing_locks` (`server/managed/migrations/043-editing-locks.sql:11`).

| Kind | Registry line | Source | Browser editor and write-back | MCP write |
| --- | --- | --- | --- | --- |
| diagram | `asset-kinds.mjs:179` | YAML (dialect) | Monaco, `onChange={diagramActions.setText}` (`src/panes/editor-pane.tsx:496`) | `diagram_write` (`server/managed/mcp/tools.mjs:1961`); compose tools (`server/managed/mcp/authoring-tools.mjs:332`, `:374`, `:421`) |
| component | `asset-kinds.mjs:198` | YAML | Monaco, as diagram | as diagram |
| catalog-entry | `asset-kinds.mjs:217` | YAML | Monaco, as diagram | as diagram |
| doc | `asset-kinds.mjs:239` | Markdown, owned media | Milkdown visual editor writes the whole body back (`src/document-editor/visual-editor.tsx:439`); source pane (`src/managed/markdown-document-workspace.tsx:680`) | `document_write` (`server/managed/mcp/document-write-tools.mjs:823`); `document_block_put` (`server/managed/mcp/block-tools.mjs:210`) |
| image | `asset-kinds.mjs:265` | YAML descriptor, 8,000 bytes | no editor of its own; created or promoted only (`server/managed/image-asset-services.mjs:823`) | none found |
| story | `asset-kinds.mjs:293` | Markdown slides and envelope | **Mixed.** Story studio: story operations through `dispatchStoryOperations` (`src/spec/story-ops/dispatch.ts:128`, called at `src/story-studio/studio-store.ts:336`), undo stores the text before and after (`:356`). Whole-text writes too: the Monaco source pane, slot typing in Slides (`onSourceEdit`, `src/managed/markdown-document-workspace.tsx:2093`) and studio undo all go through `setText` | `story` verb write, operations through the same dispatch (`server/managed/mcp/story-tools.mjs:478`; `server/managed/routes/mcp.mjs:419`); tool at `server/managed/mcp/story-tools.mjs:988` |
| story-template | `asset-kinds.mjs:319` | YAML | design draft page (`src/managed/profile/design-draft-page.tsx:53`, `:96`) | design tools |
| theme | `asset-kinds.mjs:349` | YAML | design draft page; span splices that refuse a changed target (`src/design/theme-edit.mjs:4`) | `design` (`server/managed/mcp/design-area-tools.mjs:701`) |
| document-design | `asset-kinds.mjs:374` | YAML | design draft page | design tools |
| project | `asset-kinds.mjs:402` | YAML profile | project page (`src/managed/project/project-page.tsx:939`); also `PUT /api/v1/projects/{id}` (`server/managed/routes/projects.mjs:409`) | `project_set` (`server/managed/mcp/project-tools.mjs:220`) |
| product | `asset-kinds.mjs:430` | YAML profile | product page (`src/managed/product/product-page.tsx:1429`) | `product_*_set` (`server/managed/mcp/product-tools.mjs:284`) |
| whiteboard | `asset-kinds.mjs:455` | YAML, owned media | board editor (`src/whiteboard/editor/managed-whiteboard.tsx:253`); every gesture is one text-to-text command (`src/spec/whiteboard-edit.mjs:1`) committed through `host.onChange` (`src/whiteboard/editor/editor-controller.ts:722`) | `whiteboard` verb write, text or operations (`server/managed/mcp/whiteboard-tools.mjs:1639`; `server/managed/whiteboard-operations.mjs:1327`) |
| chart | `asset-kinds.mjs:485` | YAML | chart editor, re-serialized text (`src/chart/chart-editor.tsx:281`) | `chart` verb write, operations (`server/managed/mcp/chart-tools.mjs:877`; `server/managed/chart-operations.mjs:909`) |
| design-package | `asset-kinds.mjs:513` | YAML | package draft page (`src/managed/profile/package-draft-page.tsx:356`) | design tools |
| table | `asset-kinds.mjs:542` | YAML definition; rows in a row store | no browser editor yet (`src/managed/asset-kinds.ts:241`) | `table` verb write, per-row `expectedVersion` (`server/managed/mcp/table-tools.mjs:740`) |

### 1.2 The one save loop

- The browser saves through one shared loop. `send()` (`src/managed/editing/managed-editing.ts:1124`)
  posts `{expectedRevisionId, yaml}` with the etag (`src/managed/editing/managed-editing.ts:1156`).
- The save is debounced by 800 ms (`src/managed/editing/use-managed-editing.ts:334`). So today a
  typing editor writes one **whole-source revision per pause**.
- A conflict is reconciled by reading again and offering "Keep mine" or "Use theirs"
  (`src/managed/editing/managed-editing.ts:1060`). The browser merges nothing.
- A whiteboard alone retries transient failures (`src/managed/editing/managed-editing.ts:1216`).
- Server route: `revisions-create` (`server/managed/routes/documents.mjs:348`).
- The service (`server/managed/content-services.mjs:959`) refuses:
  - a stale If-Match with 412 (`server/managed/content-services.mjs:990`);
  - a non-head `expectedRevisionId` with 409 `conflict` (`server/managed/content-services.mjs:997`).
- Every revision runs the `beforeRevision` hooks (`server/managed/repositories/content.mjs:255`).
  Among them is the lock refusal (`server/managed/lock-services.mjs:132`).

### 1.3 Media replacement

| Surface | Where | Concurrency today |
| --- | --- | --- |
| Document picture Replace | upload, then a text edit (`src/managed/visual-editor-inserts.tsx:298`; `src/document-editor/node-tools.ts:314`) | the text edit saves like typing |
| Staged upload | `POST /api/v1/documents/{id}/assets` (`server/managed/routes/assets.mjs:211`); service `upload` (`server/managed/asset-services.mjs:580`) | head must equal `expectedRevisionId` (`server/managed/asset-services.mjs:636`): **any other save fails a pending upload** |
| Media library item | `POST .../media/items` (`server/managed/routes/media.mjs:594`) | staged against the current head (`server/managed/media-services.mjs:375`) |
| Whiteboard picture swap | MCP `{op: image, replace}` (`server/managed/whiteboard-operations.mjs:135`) | then a normal save; no browser control found |
| Theme artwork | `POST .../theme-artwork` (`server/managed/routes/theme-artwork.mjs:257`); client `replaceArtworkImage` (`src/design/theme-artwork-client.ts:494`) | refuses a text that changed since read |

Not found: replacing an image asset's picture; video media; a browser table editor.

### 1.4 What exists to build on

- **Lock and presence:**
  - timings are a 20 s heartbeat, a 120 s expiry and 60 s presence (`server/managed/lock-services.mjs:85`);
  - only the holder may append a revision; a write when the lock is free is allowed
    (`server/managed/lock-services.mjs:132`);
  - each change of holder emits `lock.changed` to editors (`server/managed/event-services.mjs:50`);
  - the browser holder beats every 10 s and viewers poll every 20 s (`src/presence/presence-store.ts:39`, `:40`).
- **Change stream:**
  - `GET /api/v1/events` serves Server-Sent Events (`server/managed/routes/events.mjs:73`);
  - its bounds (`server/managed/event-stream.mjs:32`) are a 1 s outbox tail, a 60 s session
    recheck, a 30 min lifetime with resume IDs, and 8 streams per person;
  - it is **off in production** (503 `events-disabled`) until DG-339's event-time step, and the
    page falls back to 30 s polling (`src/managed/change-stream.ts:9`).
- **Merges:**
  - a line three-way merge for Markdown and story (`server/managed/three-way-text-merge.mjs:142`);
  - a YAML three-way merge (`server/managed/three-way-merge.mjs:264`);
  - the choice between them is `reconcileMerge` (`server/managed/proposal-merge.mjs:36`).
- **Proposals:** a revision is in at most one open proposal (`server/managed/review-services.mjs:1120`).
- **Dependencies:** there is no WebSocket and no CRDT package in `package.json`.

## 2. Shared rules

These apply to every kind. A kind joins through an adapter (milestone 3) and declares
`collaboration: "lock" | "shared"` in the kind registry. Until then a kind keeps the DG-204 lock
unchanged, so rollout is per kind and reversible.

### 2.1 Admission

- **Joining a shared draft session** passes the save's own write check: `document.write`, plus
  `catalog.write` for a shared catalog asset. This is the rule `acquire` uses today
  (`server/managed/lock-services.mjs:35`). A non-reader gets `not-found`, so existence never leaks.
- **Read-only draft readers** are people who may read the **draft** but not write it. They do not
  join the live session and see no live edits. They see the latest checkpoint, refreshed when a new
  one lands, and are recorded as viewers as today (owner decision 2026-12-20). A person who can
  read only the publication sees neither: the draft is not theirs to see. This matches the editors-only holder rule (`server/managed/lock-services.mjs:31`).
- **Every operation batch is authorized in its own transaction**, as every save is today. Losing
  access stops the next batch at once, not at the next heartbeat.
- **Bounds:** at most 16 editors and 50 viewers per draft. The 50 matches `MAX_VIEWERS`
  (`server/managed/lock-services.mjs:94`). One more editor is refused with a documented result and
  may join read-only.
- **The DG-204 lock in a shared kind:**
  - the lock row becomes the session's lease (one row per document, holder replaced by the session);
  - a person's live presence row with an edit flag replaces the single holder;
  - Ask to take over and Hand over remain only for "lock" kinds.

### 2.2 Presence

- Durable presence stays as it is: `asset_presence`, seen in the last 60 s.
- Live presence is ephemeral and never stored in the database: caret or selection, the object
  being dragged, the step being viewed. It rides the session channel, one frame per person at most
  every 100 ms.
- Names are user data, cleaned as `holderName` does (`server/managed/lock-services.mjs:108`).

### 2.3 Sync

- The server orders every operation of a draft, giving each a sequence number.
- A client sends batches of operations. Each operation carries a client id and a client sequence
  (for idempotency) and names the server sequence it was based on.
- The server rebases each operation to the current sequence (section 3) and validates the result
  with the kind's own validator, then appends it and fans it out to all participants.
- The session's text at sequence *n* is the checkpoint text plus operations 1..*n*.
- **A batch is all or nothing.** It is one gesture and one undo step: every operation in it
  applies, or none does and the batch is refused as a whole (contract draft §3).
- **New ids are made once, by the server.** Today the two paths diverge: the studio names a new
  scene or connection `sc-new` or `cn-new` by counting (`freshId`,
  `src/story-studio/studio-model.ts:1021`; used at `src/story-studio/map-drop.ts:350`), while the
  browser's save runs the story id passes (`src/managed/editing/managed-editing.ts:592`) with
  random ids from Web Crypto (`src/spec/dialect/story-step-ids.ts:101`). Two editors creating at
  once would both get `sc-new`. In a session:
  - creates carry no final id; the server runs the kind's id pass once, at operation admission,
    with random collision-proof ids, and the acknowledgement and the fan-out carry the ids it chose;
  - the client runs no id pass of its own in a session, and maps its provisional ids to the
    server's from the acknowledgement.
- **Every operation declares its footprint**: what it reads and writes, which decides both its
  rebase and the "Changed by X" notice (§2.4).
  - A field operation's footprint is `(object id, field)`; a text splice's is its range.
  - A create's is the new id plus the list it enters; a removal's is the object and every
    reference to it.
  - **Whole-list operations** write a whole ordered list and so own all of it: a route's stops
    (`setStops`, `src/spec/story-ops/scene-ops.ts:446`; `moveStop`,
    `src/spec/story-ops/story-ops.ts:1290`), a slide's build order (`setBuildOrder`,
    `src/spec/story-ops/slide-element-ops.ts:623`), a chart's `setData`, a board's `arrange`.
    Rebasing one re-runs it on the current list: an item another editor added in between is kept,
    in its place, and an item another removed is dropped from the order. Two whole-list operations
    on the same list overlap, so the later wins and the earlier author gets the notice.

### 2.4 Conflict

| Case | Rule | Recovery |
| --- | --- | --- |
| Two text edits at different places | both apply (transformed) | none needed |
| Two text edits overlapping one range | both apply in server order; the later one's insertions land after the earlier's | the displaced author's caret moves with it; a notice offers undo of the other's change |
| Two commands on different objects | both apply | none |
| Two commands on the same object field | the later in server order wins | the overwritten author sees a "Changed by X" notice with "Put mine back" (owner decision 2026-12-20) |
| An update on an object another removed | the removal wins; the update is refused with `not-found` (the refusal reasons of `src/spec/whiteboard-edit.mjs:10`) | the refused author gets "X removed it", with "Restore mine" (re-insert under a new id) |
| Two whole-list operations on one list (route stops, build order) | the later in server order wins; items added or removed by others in between are kept or dropped (§2.3) | the earlier author gets "Changed by X" with "Put mine back" |
| A command that would make the draft invalid or touch a locked object | refused with the kind's reason (`invalid`, `locked`) | sender only; their local optimistic change is rolled back and shown as refused |
| A whole-text write (an MCP whole-text write, a browser edit that rewrites the whole text) during a session | becomes one "replace" operation: a diff against the base sequence it read, then rebased | if the rebase fails, a recoverable `conflict` naming the current sequence |
| Restore or "Use theirs" during a session | a restore names the revision and the server reads its text, then applies it as one "replace"; "Use theirs" sends nothing: the browser drops the person's unsent batches and takes the session text | restore as above; "Use theirs" touches only that person |

### 2.5 Checkpoints and publication

- **Checkpoints:** the server writes a revision through the ordinary content path, so all
  `beforeRevision` hooks run:
  - after 30 s of quiet;
  - at most every 2 minutes while edits flow;
  - when the last editor leaves;
  - on demand (Save, a proposal, an approval).

  The revision's `actor_id` is the person whose operation closed it. A new
  `revision_contributors(revision_id, subject_id)` table lists everyone whose operations it holds,
  so history attributes all of them.
- **Proposals and approvals do not change:**
  - a proposal pins an exact checkpoint revision;
  - submitting forces a checkpoint first;
  - review and approval read that revision, never the live session;
  - later operations go to the next checkpoint, as later saves do today;
  - stale-proposal reconcile (`server/managed/proposal-merge.mjs:36`) is unchanged.
- **Approving or publishing into a document with a live session:**
  - today an approval writes a revision into the target, and someone else's live lock refuses it
    with 409 `locked` (`server/managed/review-services.mjs:1516`; owner decision 2026-10-25 in
    the DG-204 log). Image promotion passes the same refusal on
    (`server/managed/image-asset-services.mjs:308`);
  - shared rule: the refusal stays while the session has an active editor other than the
    approver, and that editor sees who is waiting to approve (owner decision 2026-12-20, §5).
- **History and restore:**
  - history lists checkpoints only, never single operations;
  - restore during a session names the revision; the server reads its text and applies it as one
    "replace" operation (2.4), visible to everyone at once, so a large document never travels in
    the browser's batch.
- **Revocation:**
  - batches are authorized per transaction;
  - the session channel rechecks the session every 60 s, as the event stream does
    (`server/managed/event-stream.mjs:36`);
  - that recheck covers the sign-in only today, so the session channel also rechecks **document
    write access** at every tick, and before each fanned-out frame from a cached decision at most
    5 s old (contract draft §4);
  - an access-change wake *(proposed)* drops the cached decisions on **any access-relevant event for
    the actor**, not only for the document: shares, folder moves, group membership, SCIM updates,
    tenant role, API-key revocation, the browser session ending;
  - a revoked participant's channel closes, and their unsent operations are refused with
    `forbidden`. They are not silently dropped: the client keeps them as a local copy the person can
    export.
- **Reconnect:**
  - the client resumes from its last server sequence;
  - the server replays operations since then, and answers any client operation already applied
    (same client id and sequence) with its original sequence, so a retry never duplicates an edit;
  - past the retained operation log (one hour after its checkpoint), the client reloads from the
    checkpoint and offers its unsent operations for re-applying;
  - the applied `(client id, client sequence)` pairs are kept for the session's whole life, longer
    than the operation log, so a late retry is still recognised as a duplicate;
  - an unsent batch that creates something is never re-applied silently after a reload: the person
    confirms it first, since the server cannot tell whether it already holds that object.

## 3. Comparison of sync approaches

Measured against one text-first editor (diagram YAML in Monaco) and one object editor (the
whiteboard).

### Option A: CRDT (Yjs)

- **Text (Monaco):**
  - the `y-monaco` binding is mature, with per-user undo (`Y.UndoManager`);
  - concurrent edits merge character by character, so they converge, but the result can be
    invalid YAML (two inserts into one list at different indentation). Validation happens only
    after the merge, on the next save.
- **Whiteboard:**
  - binding the YAML as `Y.Text` merges the byte-preserving output of two commands line by line,
    and the same object's lines interleave;
  - modeling the board as `Y.Map` per object instead means rewriting the editor away from its
    text-to-text commands (`src/spec/whiteboard-edit.mjs:1`) and re-serializing on save. That
    loses the byte-for-byte source preservation those commands promise
    (`src/spec/whiteboard-edit.mjs:17`) and the project rule "preserve source text, comments and
    undo when editing YAML".
- **Server validation and authorization:**
  - Yjs updates are opaque binary;
  - checking each one (kind validator, locked objects, size limits per kind,
    `server/managed/asset-kinds.mjs:181`) means decoding the document on the server per update;
  - standard providers (`y-websocket`) authorize the connection, not each update.
- **Revocation:** needs a custom provider that closes the socket. Updates the revoked peer already
  sent to other peers' local state are merged anyway.
- **Reconnect:** strong, since offline edits merge on return. This is the CRDT's real advantage.
- **MCP:**
  - an MCP write is text or a command list, so the server must turn it into a Yjs update;
  - that is a diff for text, and for the whiteboard requires the `Y.Map` model above.
- **Transport:** WebSocket, which Atlas does not serve today. A new dependency and a new
  protocol to secure.
- **Database cost:**
  - a Yjs update log per draft plus periodic state snapshots (tombstones grow until garbage
    collection);
  - YAML revisions still have to be serialized at each checkpoint, so there are two stores of the
    same content.

### Option B: server-ordered operations (OT-style, revision checked)

- **Text (Monaco):**
  - Monaco change events already carry ranges, and a splice operation `{at, delete, insert}`
    transforms with the classic text OT rules (insert/insert ties broken by sequence);
  - the server applies the operation, runs the kind's parser, and refuses an operation that breaks
    the document beyond the editor's own tolerance (a refused operation is the sender's only);
  - Monaco keeps its own undo, which the adapter turns into inverse operations.
- **Whiteboard:**
  - the operations are the existing commands (`insertObjects`, `updateObjects`, `removeObjects`,
    `arrange`, `group`: `src/spec/whiteboard-edit.mjs:1253`, `:1289`, `:1364`, `:1470`, `:1520`);
  - they are id-addressed, so rebasing is **re-running the command on the current text**. No
    transform function is needed, and the result keeps every untouched byte;
  - the server already runs these commands for MCP (`server/managed/whiteboard-operations.mjs:1327`),
    and the chart operations the same way (`server/managed/chart-operations.mjs:909`);
  - story operations go through one entry, `dispatchStoryOperations`
    (`src/spec/story-ops/dispatch.ts:128`): the studio calls it at
    `src/story-studio/studio-store.ts:336`, MCP through `server/managed/routes/mcp.mjs:419` and
    `server/managed/mcp/story-tools.mjs:478`.
- **Story is a mixed kind.** Besides its operations, the source pane, slot typing in Slides
  (`src/managed/markdown-document-workspace.tsx:2093`, a whole-text `SourceEdit`) and studio undo
  write the whole text through `setText`. Its adapter therefore sends splices and commands in one
  ordered stream (§4).
- **Server validation and authorization:** every operation runs through the same validators and
  refusal reasons as today, and each batch is authorized in its transaction. Revocation is
  immediate at the next batch.
- **Reconnect:**
  - resume from a sequence with idempotent client ids;
  - no long offline editing, since operations are held at most until the session's log retention
    (out of this item by owner decision 2026-12-20; moved to
    [DG-627](/Roadmap/DG-627-long-offline-editing-of/item.md));
  - a short outage (seconds to minutes) is invisible.
- **MCP:** the contract change is drafted in the
  [collaboration service contract draft](2026-12-20-collaboration-service-contract-draft.md) §6.
  - Whiteboard, story and chart writes with operations become `command` batches in the session,
    with the person as one more participant; the tools keep their names and verbs, and their
    answer gains the session's sequence and notices.
  - Whole-text writes (`diagram_write`, `document_write`, and the story, chart and whiteboard
    `text` form) become a "replace" operation diffed against the revision they read, or a
    documented recoverable `conflict`.
  - **Dry runs and previews never enter the session.** `dryRun: true` on story, chart and
    whiteboard writes (`server/managed/mcp/story-tools.mjs:541-570`, its schema at `:620`;
    `server/managed/mcp/chart-tools.mjs:611`,
    `server/managed/mcp/whiteboard-tools.mjs:1149`) is rebased and checked against the session
    text at the current sequence; it takes no sequence, no rate charge and emits no frames, and
    returns the would-be rebase and notices. The story write's navigation `previews`
    (`server/managed/mcp/story-tools.mjs:482`) are computed the same way.
  - **Figure checks** (a story figure step checked against the scene's illustration as read,
    `server/managed/mcp/story-tools.mjs:1160`) run at admission against the session text, inside
    the batch's transaction; a failed check refuses the whole batch.
- **Transport:**
  - operations go up as `POST` batches; fan-out rides the existing Server-Sent Events stream with
    its resume IDs, rechecks and bounds;
  - its 1 s outbox tail is too slow for live typing, so the session adds an in-process wake on
    append (plus Postgres `LISTEN/NOTIFY` across replicas; a lost listener reconnects with backoff
    while streams rescan from their cursors, and a batch too large for one frame goes out as a
    reference: contract draft §4);
  - the stream must first be switched on in production (DG-339's event-time step);
  - a WebSocket can replace the transport later without changing the operation model.
- **Database cost:**
  - one operation-log row per batch (batched every 100–250 ms, a few hundred bytes each), pruned an
    hour after its checkpoint;
  - checkpoint revisions at most every 2 minutes;
  - this is less than today, where an 800 ms debounce writes a whole-source revision per pause, up
    to 2 MB for a board (`server/managed/asset-kinds.mjs:457`).

### Trade-offs at a glance

| Concern | A: CRDT (Yjs) | B: server-ordered operations |
| --- | --- | --- |
| Keeps YAML byte-for-byte, comments and key order | text yes; whiteboard only as `Y.Text`, with interleaving risk | yes, by the existing commands |
| Each edit validated and authorized on the server | costly (decode per update) | built in |
| Revocation | at connection close; peers may already hold the edits | at the next batch |
| Long offline editing | strong | not supported (short outages only) |
| MCP interplay | new conversion layer | existing operation vocabularies |
| New dependencies or transport | Yjs, binding, WebSocket | none at first (SSE + POST); wake path |
| Database | update log + snapshots + revisions | operation log + fewer revisions |
| Work per kind | binding or model rewrite | splice adapter (text kinds) or existing commands (object kinds) |

## 4. Recommendation

**Option B**: server-ordered operations, with a shared session contract and one adapter per kind.

- Text-first kinds send splices:
  - diagram, component, catalog entry, doc source, theme, story template, document design, design
    package, project, product;
  - the Milkdown visual editor sends the splice of its whole-body write-back.
- Object kinds send their commands:
  - whiteboard, chart;
  - tables keep their per-row versions and only gain the fan-out.
- Story is mixed. Its adapter sequences splices (source pane, slot typing) and commands (studio)
  in one ordered stream. In a session:
  - undo becomes the inverse commands or inverse splices of the person's own batch, never a
    whole-text replace, which would undo other people's edits too;
  - creates take their ids from the server (§2.3), so `freshId` is not used in a session;
  - the studio's `finish(text)` hook (`src/story-studio/studio-store.ts:334`, DG-612's title fill)
    cannot run on the server as a text function. It becomes a named story operation in the same
    batch, re-run on the server after the batch's other commands. Until that operation exists, the
    gesture that needs the hook is refused in a session with a clear message.
- The image descriptor stays on the lock: it is 8,000 bytes and has no editor of its own.

Milestone 2 then builds:

1. the session tables (`collab_sessions`, `collab_operations`, `revision_contributors`; add-only migration);
2. the operation route and the wake path;
3. checkpoints through the content path;
4. the `collaboration` field in the kind registry.

## 5. Owner decisions and dependency

The owner answered the open points on 2026-12-20:

1. **Dependency.** Option B's fan-out needs the change stream switched on in production
   (DG-339's event-time step) before milestone 2 starts. It stands as a dependency of DG-530.
2. **Overwritten field.** The overwritten author sees a "Changed by X" notice with "Put mine back"
   (§2.4). No silent last-writer-wins.
3. **Read-only draft readers** see checkpoints only, not live edits (§2.1).
4. **Long offline editing** is not in DG-530. It becomes a later, separate item:
   [DG-627](/Roadmap/DG-627-long-offline-editing-of/item.md), which depends on DG-530.
5. **Approval into a live session** stays refused until the other editors stop, which is today's
   protection (§2.5).

## 6. Review findings folded in (2026-12-20)

A read-only review of this design found six points; each is folded into the section named.

| Finding | Where it is now |
| --- | --- |
| F1: story operations enter through `dispatchStoryOperations` | §1.1 story row; §3 Option B |
| F2: story is a mixed kind; session undo is inverse operations | §1.1 story row; §3 Option B; §4 |
| F3: creates diverge; the server runs the id pass once at admission | §2.3; §4 |
| F4: the studio's `finish(text)` hook | §4 |
| F5: the MCP contract change, dry runs, previews, figure checks | §3 Option B, pointing to the contract draft §6 |
| F6: recheck on access events for the actor; keep client sequences; atomic batches; footprints | §2.5 Revocation and Reconnect; §2.3; §2.4 |

A second review, of the contract draft, led to eight further lead decisions (2026-12-20), recorded
in that draft's §11 point 4; the revocation recheck and dry-run rules above match them.

A re-review of both documents (2026-12-20) found two citation slips, now fixed (the story dry run,
the build-order function), and three contract points: large frames, a lost listener and the restore
of a large document. The first two are in the contract draft §4 and §9; restore now names the
revision (§2.4, §2.5 History and restore).

Two lead decisions on the contract draft's open points (2026-12-20) are recorded in that draft's
§11: a refused operation is 409 `conflict` with rule `operation-refused`, and the 10-minute
displaced window stays, tuned in milestone 3.

# Citations

- [Real-time collaboration across Atlas assets](/Roadmap/DG-530-real-time-asset-collaboration/item.md).
- [Draft lock and presence](/Roadmap/completed/DG-204-draft-lock-presence/item.md).
- [Long offline editing of shared drafts](/Roadmap/DG-627-long-offline-editing-of/item.md).
- [RS-17 topic](../topic.md).
- [Kind registry](../../../../server/managed/asset-kinds.mjs).
- [Lock services](../../../../server/managed/lock-services.mjs).
- [Content services](../../../../server/managed/content-services.mjs).
- [Revision hooks](../../../../server/managed/revision-hooks.mjs).
- [Change stream](../../../../server/managed/event-stream.mjs) and [its browser side](../../../../src/managed/change-stream.ts).
- [Shared save loop](../../../../src/managed/editing/managed-editing.ts).
- [Whiteboard edit commands](../../../../src/spec/whiteboard-edit.mjs).
- [Collaboration service contract draft](2026-12-20-collaboration-service-contract-draft.md).
- [Story operation dispatch](../../../../src/spec/story-ops/dispatch.ts), [story operations](../../../../src/spec/story-ops/story-ops.ts), [scene operations](../../../../src/spec/story-ops/scene-ops.ts) and [slide element operations](../../../../src/spec/story-ops/slide-element-ops.ts).
- [Story studio store](../../../../src/story-studio/studio-store.ts), [studio model](../../../../src/story-studio/studio-model.ts) and [map drop](../../../../src/story-studio/map-drop.ts).
- [Story step ids](../../../../src/spec/dialect/story-step-ids.ts).
- [Markdown document workspace](../../../../src/managed/markdown-document-workspace.tsx).
- [MCP route](../../../../server/managed/routes/mcp.mjs) and [MCP story tools](../../../../server/managed/mcp/story-tools.mjs).
- [Whiteboard operations](../../../../server/managed/whiteboard-operations.mjs).
- [Proposal merge](../../../../server/managed/proposal-merge.mjs).
- [Review services](../../../../server/managed/review-services.mjs).
- [Foundation migration](../../../../server/managed/migrations/001-foundation.sql).
