---
type: "Research Output"
title: "Live drafts: revised real-time collaboration concept for people and agents"
description: "A proposed replacement for the December design of DG-530: one live text per draft carried by an open-source text CRDT, commands run in order by the server, agents as first-class participants from the first release, three editor adapters instead of one per kind, a session stream of its own, and what is reused from the open-source market and from Atlas. Nothing here is decided or shipped."
tags: ["research", "output", "RS-17"]
timestamp: "2026-12-31T15:22:21Z"
status: "review"
---

# Live drafts: revised real-time collaboration concept for people and agents

Written for the owner. It proposes to replace the
[December design](2026-12-19-realtime-collaboration-design.md), its
[contract draft](2026-12-20-collaboration-service-contract-draft.md) and its
[build plan](2026-12-20-collaboration-service-build-plan.md) for
[DG-530](/Roadmap/DG-530-real-time-asset-collaboration/item.md). The owner took its decisions on 2026-12-31 (D1 to D10 in the
[plan](2026-12-31-live-drafts-plan.md), each as recommended here); no roadmap item, contract or
code is changed yet. Every new name is *(proposed)*. Outside facts come from the
[landscape source note](../sources/2026-12-31-live-collaboration-landscape.md), cited as L1 to L41.
Code was read on main `ccf6e810b5`; it is cited by file and function, not by line.

## Summary

- **Text stays the truth.** A revision is still the whole source text. While a draft is being
  worked on, one **live text** exists beside it and can always be thrown away and rebuilt from the
  head revision.
- **Three ways into the live text.** Typing is merged by an open-source text CRDT (Yjs). Object
  edits are commands the server runs in order, as it already does for MCP. Agent writes are run by
  the server too, merged or run as commands.
- **Agents come first, not last.** A person's assistant writing into the draft that person has open
  is the most common "two editors" case Atlas has today. It works in the first release, with
  presence, pacing and an undo of its own.
- **Five kinds of editing surface, not one adapter per kind**: source text, rich text, objects,
  fields and rows. Every one of the 16 kinds is built from them, none stays on the lock, and a new
  kind cannot ship without them (owner requirement 2026-12-31, §4.1 and §4.2).
- **The presence faces Atlas already has become the way in**: same place, now a button that opens
  the people list and the All, Quiet, Off switch (§5).
- **No hand-written merge engine.** The December plan's first and riskiest slice (an own text
  transform) is replaced by the library with the widest editor support and use (L28), the one Outline and
  Docmost build on (L10, L11).
- **A stream of its own**, built like the table stream that shipped on 2026-12-22, so the work does
  not wait for the change-stream switch.

## 1. Why revise

Checked against the tree on 2026-12-31:

1. **The visual document editor was never covered.** The December comparison measured the YAML
   editor and the whiteboard. The pilot kind is the Markdown document, whose main editor replaces
   its whole content on an outside change and moves the caret to the end (the comment above the
   outside-change effect in `visual-editor.tsx`).
2. **Agents were sequenced last and made worse on the way.** Today the lock lets the holder's own
   MCP write through (`refuseLockedRevision` excludes the holder). The December milestone 2 refuses
   every MCP write while a session is open, until milestone 4. That breaks the standing rule that an
   agent can do over MCP what a person can do in the UI.
3. **The start gate has a counter-example.** Live changes in tables
   ([DG-589](/Roadmap/completed/DG-589-table-live-changes/item.md)) shipped with their own stream
   (`table-live.mjs`), not behind the change-stream switch.
4. **The fan-out assumed one kind of deployment.** `LISTEN` does not work through a transaction
   pooler (L37), which Atlas supports (`postgres.mjs`, named statements switch), and behind one the
   listener goes silent without failing, so the planned rescan never starts.
5. **The engine was to be written by hand.** Text transform, rebase, resume log, applied keys and
   large-frame handling are each a known source of silent divergence. Mature open code covers all
   of them.

## 2. Principles

1. **Text is the truth, the live layer is a companion.** History, proposals, approvals, exports,
   search and MCP reads keep working on revisions.
2. **The server is a peer and the only gate.** Clients never talk to each other. Every change
   arrives in a request that is authorized in its own transaction, as every save is today.
3. **Agents are participants**, with a name, a presence and limits of their own.
4. **Reuse before build.** Code from the open market where the licence allows it; patterns where
   it does not; Atlas's own merges, commands and validators everywhere else.
5. **Reversible per kind.** A kind declares `collaboration: "lock" | "shared"` *(proposed)* in the
   kind registry. A "lock" kind keeps today's behaviour untouched.

## 3. Architecture

### 3.1 The live draft

One row per document that has a live draft *(proposed: `live_drafts`)*, an append-only update log
*(proposed: `live_draft_updates`)*, and `revision_contributors` as in the December contract.

- The live text is one Yjs text. The server holds a copy and is the only relay.
- **Epoch** *(proposed)*: one life of that Yjs document. The server creates it once, in one
  transaction, from the head revision's text, and stores it. No client and no second replica ever
  creates it. This is the one rule that avoids the duplicate-content failure every Yjs project
  meets when stored text is loaded twice (L16, L17).
- Every request names its epoch. A client holding an older epoch drops its local state and rejoins;
  work it had not sent is merged as text with the existing three-way merges
  (`three-way-text-merge.mjs`, `three-way-merge.mjs`), ending in today's "Keep mine / Use theirs"
  only for real conflicts. Jupyter and Lexical document the same trade (L12, L13, L18).
- An epoch ends 30 days after the last participant left (owner decision 2026-12-31, D7), when a maintenance job rewrites sources outside the live path, or when the integrity check
  fails (the live text's hash against the checkpoint's).
- **Everything that appends a revision goes through one function** *(proposed: `applyToDraft`)*.
  With a live draft, the change is applied to the live text (as a diff or a command). Without one,
  it saves as today. REST saves, MCP writes, restore, suggestion accept and imports stop being
  "outside writes" to refuse. Approval into a draft with other active editors stays refused (owner
  decision 2026-12-20).

### 3.2 Three ways in

| Way in | Who uses it | How it merges |
| --- | --- | --- |
| **Typed text**: a Yjs update | Monaco, the visual editor's write-back | The CRDT merges character by character. Updates may arrive in any order and more than once (L15), so resume needs no operation log window, no applied-keys table and no rebase answer |
| **Command**: the kind's existing vocabulary | whiteboard canvas, chart editor, story studio, MCP operations | The server takes the draft's row lock, runs the command on the current text with the executor MCP already uses (`whiteboard-operations.mjs`, `chart-operations.mjs`, `dispatchStoryOperations`), validates, and writes the minimal text difference into the live text. Same field twice: the later wins, the earlier author gets "Changed by X / Put mine back" (contract draft §7, kept). This is the model Figma, Hex and tldraw run (L1 to L4) |
| **Agent write** | MCP tools | Commands as above; anchored edits and whole-text writes as in §6 |

A command editor shows its own change at once as a local overlay and drops the overlay when the
server's update for that command arrives. It never writes the command's result into its own copy
of the live text, so nothing is applied twice.

### 3.3 Transport

- **Up:** `POST .../live/updates` *(proposed)* carries one batch of Yjs updates about every 80 ms
  while a person types (L32 uses the same cadence); `POST .../live/commands` carries a command
  batch with an idempotency key; `POST .../live/presence` carries a presence frame, never written to the database.
- **Join and resume:** `POST .../live` sends the client's state vector and gets back the epoch and
  exactly the updates it lacks (L15). The same call resumes after any outage.
- **Down:** `GET .../live/stream`, server-sent events, built like `table-live.mjs`: own caps per
  person and per process, session and access recheck, a lifetime setting for hosts that cut
  requests, resume by sequence.
- **Between replicas** (owner decision 2026-12-31, D20: Redis is required): Redis carries updates,
  commands and presence from the replica that received them to every other; presence lives there
  with an expiry and is never written to the database; limits are counted there once for all
  replicas. PostgreSQL stays the durable log and the only truth. This replaces the tail per draft
  and the optional `LISTEN` proposed earlier. The [plan](2026-12-31-live-drafts-plan.md), section
  7, has the scale target (D19), the load spike and the rest.
- **No WebSocket in the first release.** The server refuses HTTP upgrades today (`app.mjs`), the
  CSRF and session checks are per request, and both server-sent events and WebSockets are cut by
  serverless hosts alike (L40, L41). Yjs over plain HTTP is a published, open pattern (L26, L27,
  L30, L32). The transport sits behind one seam, so a WebSocket can replace it later.

### 3.4 Checkpoints, validity, history

Unchanged from the December design: a checkpoint is an ordinary revision through the content path
(after 30 s of quiet, at most every 2 minutes, when the last editor leaves, on Save, before a
proposal), with its contributors recorded, people and agents told apart.

New: **a held checkpoint.** A shared save refuses invalid YAML (platform contract, "Invalid YAML
may be saved only as a private draft"). While two people type, the text can be invalid for a
moment. The live text is durable in its own tables, so the checkpoint simply waits; editors see
"not saved as a version yet" with the diagnostic. A proposal or approval still needs a valid
checkpoint.

### 3.5 Undo

- Typed text: Yjs's undo manager, scoped to one's own changes (L31). The Monaco binding does not
  wire it by itself, so the adapter routes the editor's undo keys to it; spike A proves that undoing
  one's own typing never removes another person's. This replaces the December plan's inverse
  splices.
- Commands: inverse commands, as in the December design.
- An agent's batch: one unit with its own scope, offered to people as "Undo" on the batch (L31).

## 4. Five editing surfaces, every kind

Each kind keeps its own editor and views. A view is built from one or more of five surfaces. A
surface is made live once, and every kind that uses it follows. A to C below are as proposed
before; D and E are new on 2026-12-31, when the owner asked that it work for every kind.

**A. Monaco** (every surface that edits source text in Monaco: diagrams, components and catalog
entries in the editor pane, and the source panes of documents, stories, charts and story designs).
The open binding connects the live text to the Monaco model the editor already exposes (`onMount`
in `editor-pane.tsx`), keeps the caret stable and draws other people's carets and selections with
their names (L19). One adapter covers seven kinds.

**B. The visual document editor** (Milkdown on ProseMirror). The shared truth stays the Markdown
text, so the editor needs a bridge:

- **Out:** the existing write-back (`mergeWriteBack`, `blocksOf`) already turns an edit into new
  text that leaves untouched blocks byte-identical. The bridge writes the minimal difference into
  the live text.
- **In:** when the live text changes, the bridge parses the new text and applies only the
  difference to the editor as steps kept out of the person's undo history, so the caret maps
  through instead of jumping. Small open helpers compute such steps (L23); `prosemirror-changeset`
  is already in the dependency tree. Nothing is applied during input-method composition; it waits.
- **Presence:** who is in which block, as an avatar in the margin. Exact carets show in the source
  pane at first and follow in the visual editor as a later step (owner decision 2026-12-31, D9).
- **Fallback, if the spike misses its targets:** block claims. One person at a time per block in
  the visual editor, shown openly; edits in other blocks merge. Notion ran at block granularity
  until 2025, silently (L9); Atlas would say who holds the block.
- **Not chosen:** Milkdown's own collaboration plugin (L20). It makes the editor tree the shared
  document, so the server could not produce Markdown without running the editor, the source pane
  and MCP could not co-edit, and byte preservation would end. Outline and Docmost accept that
  because their editor tree is their truth (L10, L11); Atlas's truth is text.

**C. Objects** (a whiteboard's board, a diagram's canvas, a chart's drawing, the story page's
routes and scenes, a slide's boxes). Their editors send commands (§3.2) and draw from the live
text plus their overlay. Their source panes use adapter A. A mixed
kind such as story needs no special sequencing, because typing and commands end in the same live
text.

**D. Fields** (the pages made of fields: product, project, image details, theme, document design
and design package settings, table columns, workbook settings; and every inspector beside an object
editor, such as a scene's or a chart's). A field edit is a command (`setField` *(proposed)*): two
people in different fields both win, the same field twice follows the object rule with "Changed by
X". A text field shows the other person's cursor while they type in it.

**E. Rows** (a table's rows, a workbook's tables, a chart's data). Live since
[DG-589](/Roadmap/completed/DG-589-table-live-changes/item.md) with its own stream. It keeps that
stream and joins the shared faces, people list and view level in phase 1.

### 4.1 All sixteen kinds

View names other than the story's (Story, Slides, Source) are indicative; the kind's real views
decide.

**While a kind is partly live** (owner decision 2026-12-31, D16): a view that is not live yet stays
one editor at a time and is read-only while others edit the draft live; a live view is live. A
kind's lock is gone when its last view is live. The first release makes one kind live completely,
documents (D15); the [plan](2026-12-31-live-drafts-plan.md), section 3, has the order after that.

| Kind | Views | Surfaces |
| --- | --- | --- |
| Document | Document, Source | rich text, source text |
| Diagram, Component | Diagram, Source | objects, source text |
| Catalog entry | Source, Details | source text, fields |
| Whiteboard | Board | objects |
| Chart | Chart, Source | objects, fields, rows, source text |
| Story | Story, Slides, Source | objects, fields, rich text (slide text), source text |
| Table | Rows, Columns | rows, fields |
| Workbook | Tables, Settings | rows, fields |
| Product, Project | Page | fields |
| Image | Details | fields |
| Theme, Document design, Design package | Settings | fields |
| Story template | Source, Settings | source text, fields |

### 4.2 The rule for every kind, now and later

Owner requirement 2026-12-31: live collaboration works for all current kinds and is mandatory for
every future one.

- **Declared in the registry.** Every kind names, per view, the surfaces it is built from
  *(proposed: `collaboration.surfaces`)*. A kind without it fails the kind registry tests
  (`managed-asset-kinds.test.mjs` and its client twin).
- **The lock is a waiting state, not a choice.** The tests hold a list of kinds still on the lock.
  It may only shrink, a new kind may never be added to it, and it is empty when the last phase lands.
- **Only a surface adapter draws other people.** A kind's editor draws no presence of its own; one
  check enforces it, as `asset-bar.test.mjs` does for the document bar. The adapters read the view
  level and the per-person filter from one store, so no kind can ignore them.
- **One shared proof.** The walk step of the plan runs per kind from the registry: two people, a
  reader, a removed person and an assistant.
- **Assistants too.** What a person can edit live on the kind, an assistant can edit over MCP in
  the same draft (the project's MCP rule).
- **Written where contributors look:** a rule file for asset kinds in `.claude/rules/` and a
  section in `CONTRIBUTING.md`.

## 5. What people see, and how they turn it down

The picture is the [prototype](prototype/live-collaboration-prototype.html): every kind, people and
assistants, light and dark. It was rendered and driven in Chrome with no console errors; its
screenshots are in the git-ignored `.local/research/live-drafts-2026-12-31/shots/`.

**Reused, enhanced, replaced** (owner requirement 2026-12-31: build on the presence Atlas has):

- **The faces in the tab strip** (`PresenceAvatars`, DG-204) stay where they are. Enhanced: the
  stack is a button; several people can be ringed as editing, each in their own ink; an assistant
  is a square with a spark in the ink of the person it works for; a small mark shows when the view
  level is not All. It opens the people list. It replaces no control.
- **The people list** is the one new surface: who is where, in the words of the kind ("Scene 3:
  title", "Line 15, typing"); a row goes to that place; a switch per person hides that person's
  marks; the view level sits below.
- **One's own row** carries "Show my cursor": off keeps the face and "is here" and sends no
  position (owner decision 2026-12-31, D13). An assistant's row carries **Pause**, for anyone who
  may edit the asset (D11), and the list carries the asset's assistant setting (D12, §6). Folder
  rules set by administrators and folder owners bound all of these (D21).
- **Follow** is one action on a row, for a person or an assistant, ended by any scroll or key
  press; it arrives with the first release and then with each surface (D14).
- **The editing banner** ("X is editing", "Ask to take over") stays for a kind whose surface is not
  live yet and is gone on a live kind. It is removed when the lock list of §4.2 is empty.
- **The document bar** keeps the saved state, once: "Saved 12:04", or "Not saved as a version yet"
  while a checkpoint is held (§3.4). No second badge or banner.
- **One notice slot** carries what needs the person: a replaced change with its way back, lost
  access. Nothing else interrupts.
- A person's colour is their ink, the one their avatar and comment marks use (`ink.ts`).
- The control rules hold (`.claude/rules/ui-controls.md`): bare icons with tooltips, one accent
  (Done), a state shown once, no new button kinds.

**View levels** (owner requirement 2026-12-31: people can show or hide collaborators or minimise
the visual interactions):

| Level | Source and rich text | Objects | Fields | Rows |
| --- | --- | --- | --- | --- |
| All | cursors with names, selections, a short tint on a change | outline and name on a held object, pointers, live moves | outline and face on a field someone is in | a short tint on a changed cell |
| Quiet | thin cursors, names on hover, no tint | thin outline, no names, no pointers, a move shows when it lands | a thin edge mark | no tint |
| Off | nothing | nothing | nothing | nothing |

- At every level other people's edits still arrive, and the notice slot, the saved state and one's
  own selection still show.
- A computer that asks for reduced motion starts on Quiet.
- **Assumed, not decided.** The owner was asked on 2026-12-31 and answered only about the first
  prototype (it drew a story as a whiteboard; corrected). Until he decides: three levels; the level
  is remembered per person; All is the default; in Off the faces stay, dimmed; any single person or
  assistant can be hidden; an assistant is a square with a spark; the notice button reads "Put
  back" (two words, as the control rules ask; the wording of 2026-12-20 was "Put mine back").

**A theme requirement.** Live cursors need six inks that can be told apart and clear 3:1 on the
canvas in every theme. Read from the tokens (not checked on screen): the neutral pack maps the six
inks to its chart ramp, where four are very light (two pale blues, a grey, a pale lime) and three
are blues. The theme token test has to cover the inks before phase 1 ships; the prototype's colours
are examples.

## 6. Agents

An MCP call acts as the key's person. In a live draft it also becomes a **participant**.

- **Presence.** "Kim's assistant", with a status (`reading`, `writing: <heading>`), drawn
  differently from a person, gone 15 s after the last call. When agent identity on keys
  ([DG-635](/Roadmap/DG-635-agent-identity-keys/item.md)) lands, the key's agent name shows. The
  pattern is common to every comparable product (L30, L32, L35).
- **Reads** return the live text, its `sequence` and the participants with the block each is in,
  to callers who may write; others get the last checkpoint (owner decision 2026-12-20). A
  `changes` read *(proposed)* answers what changed since a sequence and by whom, as tables do.
- **Writes**, best first:
  1. **Commands** (whiteboard, chart, story operations): the same path as the browser. The tools
     keep their names.
  2. **Anchored edits** *(proposed tool surface)*: replace or insert at a heading id, or find and
     replace inside one section. Atlas already stamps a stable id on every heading. The change
     touches only that range, so it merges with people working elsewhere. Electric's agent tools
     and Doco's block ids are the same idea (L30, L36).
  3. **Whole-text writes** (`document_write`, `diagram_write`): a three-way merge of the text the
     agent read, the agent's text and the live text, with the merges Atlas already has. A clean
     merge is applied; a real overlap answers `conflict` with the regions and the current
     sequence. An agent never overwrites a person by arriving later.
- **Pacing.** A token bucket per agent, counted once for all replicas (D20), separate from people's limits, and presence on an
  interval. An agent writes 25 to 100 times faster than a person; without this it starves the
  others (L31).
- **Where a person is typing.** If an agent write would change the block a person's caret is in,
  the write is refused with `busy-range` naming the person, and the hold ends after 30 s without
  input (owner decision 2026-12-31, D4). Elsewhere the edit applies directly.
- **Pause.** Anyone who may edit the asset can pause an assistant there: its writes are refused
  with `paused` *(proposed)*, naming the person, until resumed or 10 minutes pass (owner decision
  2026-12-31, D11).
- **The asset decides how assistants write** (D12): **edit** (the start value), **suggest only**,
  or **off**, changed from the people list by anyone who may edit. Suggest only exists where
  suggestions exist, documents at first.
- **Open from the [market gap review](2026-12-31-live-drafts-market-gaps.md), proposed:** more
  states and a line of what the assistant is doing, notes people leave for it, a rule for two
  assistants in one draft, an audit row per batch (G1).
- **Review mode.** `mode: "suggest"` *(proposed)* on a document write lands the change as a
  suggestion to accept or reject, on the suggestions Atlas already has
  ([DG-209](/Roadmap/completed/DG-209-comment-suggestions/item.md)). Tiptap sells the same as a
  separate product (L33, L34).
- **No browser open:** the write is an ordinary save, or goes through the stored live draft. People
  see it when they next open the document.

## 7. What is reused

| From | What | Licence as stated | Use |
| --- | --- | --- | --- |
| Yjs, y-protocols, lib0 | text CRDT, state-vector sync, awareness, undo manager | MIT (L15) | the live text, on server and browser |
| y-monaco | Monaco binding with remote carets | MIT (L19) | adapter A |
| y-indexeddb | durable local copy | MIT as published (not re-read on 2026-12-31) | long offline, the last phase |
| step recreation helper | document difference as editor steps | Apache-2.0 fork (L23) | adapter B, or about 150 own lines on `prosemirror-changeset` |
| y-durable-streams | protocol for Yjs over HTTP with compaction | Apache-2.0 (L26, L27) | pattern for §3.3; storage stays PostgreSQL |
| agent-native, Electric | POST plus events, row lock per server write, agent presence and tools | read as patterns (L30, L32) | §3.3 and §6 |
| Hocuspocus | WebSocket Yjs server | MIT (L24) | only if the owner chooses WebSockets (plan, D6) |
| Atlas | lock and presence, table stream, three-way merges, line diff, command executors, validators, write-back, heading ids, suggestions, MCP idempotency | own | everything else |

Not usable as code: tldraw sync (production licence key, L5), the Liveblocks server (AGPL, L29),
Tiptap's agent and tracked-changes products (paid, L34), Docmost and HedgeDoc (AGPL applications).
Their designs are still evidence.

## 8. Against the December design

| Topic | December | Revised |
| --- | --- | --- |
| Typed text | own splice transform (slice S1) | Yjs |
| Object edits | server-ordered commands | the same, kept |
| Agents | milestone 4; refused until then | first release; participants with presence, pacing, undo |
| Visual editor | not covered | bridge, with a spike and a fallback |
| Rollout | an adapter per kind (15; the registry now has 16) | five surfaces for all 16 kinds, enforced for new kinds |
| What people see | not designed | the existing faces as the entry, a people list, three view levels |
| Resume | operation log window, applied keys, reference frames | state-vector sync; keys only for commands |
| Outside writes | refused with 409 | applied to the live text |
| Fan-out | change-stream machinery, `LISTEN` | own stream, tail first, `LISTEN` optional |
| Start gate | change stream on in production | none (owner decision 2026-12-31, D2) |
| Long offline | separate comparison in DG-627 | same epoch merges by itself; ended epoch merges as text |

Kept from December: the kind inventory, admission and bounds (16 editors, 50 viewers), read-only
readers on checkpoints, checkpoint cadence and contributors, proposals and approvals unchanged,
revocation bounds (5 s while edits flow, 60 s when quiet, at once on an access change), the
"Changed by X" payload for commands.

## 9. Risks

| Risk | Answer |
| --- | --- |
| Two people in one YAML scalar produce invalid YAML | visible carets, live diagnostics, the held checkpoint; structure edits go through commands |
| The bridge misbehaves in the same paragraph | spike B with hard targets; block claims as fallback |
| An epoch is created twice and content doubles | one creation rule, epoch on every request, hash check at each checkpoint |
| Row contention: one draft row update per batch | measured in spike A; the batch interval adapts |
| A request per batch is slower than a socket | measured in spike A against targets; the transport seam keeps a socket possible |
| Agents flood a draft | token bucket, one undo unit per batch, typing-zone rule |
| Size of the live state | Yjs garbage collection on, compaction on checkpoint; measured in spike A |
| A theme whose inks look alike makes cursors useless | the theme token test covers the six inks (§5) |
| A kind draws presence of its own and ignores the view level | only surface adapters draw other people; one check (§4.2) |

# Citations

- [Landscape source note](../sources/2026-12-31-live-collaboration-landscape.md), L1 to L41.
- [Delivery plan and owner decisions](2026-12-31-live-drafts-plan.md).
- [December design](2026-12-19-realtime-collaboration-design.md), [contract draft](2026-12-20-collaboration-service-contract-draft.md) and [build plan](2026-12-20-collaboration-service-build-plan.md).
- [Real-time collaboration across Atlas assets](/Roadmap/DG-530-real-time-asset-collaboration/item.md), [Long offline editing of shared drafts](/Roadmap/DG-627-long-offline-editing-of/item.md), [Agent identity on keys](/Roadmap/DG-635-agent-identity-keys/item.md).
- [Draft lock and presence](/Roadmap/completed/DG-204-draft-lock-presence/item.md), [Live changes and presence in tables](/Roadmap/completed/DG-589-table-live-changes/item.md), [Suggest a change](/Roadmap/completed/DG-209-comment-suggestions/item.md).
- [Lock services](../../../../server/managed/lock-services.mjs), [table stream](../../../../server/managed/table-live.mjs), [application server](../../../../server/managed/app.mjs), [PostgreSQL store](../../../../server/managed/postgres.mjs).
- [Three-way text merge](../../../../server/managed/three-way-text-merge.mjs), [three-way YAML merge](../../../../server/managed/three-way-merge.mjs), [line diff](../../../../server/managed/line-diff.mjs).
- [Whiteboard operations](../../../../server/managed/whiteboard-operations.mjs), [chart operations](../../../../server/managed/chart-operations.mjs), [story operation dispatch](../../../../src/spec/story-ops/dispatch.ts).
- [Visual editor](../../../../src/document-editor/visual-editor.tsx), [write-back](../../../../src/document-editor/engine/write-back.ts), [source blocks](../../../../src/document-editor/engine/blocks.ts), [editor pane](../../../../src/panes/editor-pane.tsx).
- [Kind registry](../../../../server/managed/asset-kinds.mjs), [platform contract](../../../../docs/managed-platform-contract.md).
- [Prototype](prototype/live-collaboration-prototype.html), [market gap review](2026-12-31-live-drafts-market-gaps.md).
- [Presence faces](../../../../src/presence/presence-avatars.tsx), [editing banner](../../../../src/presence/editing-banner.tsx), [person inks](../../../../src/comments/marks/ink.ts), [tab strip](../../../../src/shell/doc-tabs.tsx).
- [Control rules](../../../../.claude/rules/ui-controls.md), [story page design target](../../../../scripts/spikes/rs32/design/v2/README.md).
- [Kind registry test](../../../../scripts/tests/managed-asset-kinds.test.mjs), [neutral theme](../../../../pack/neutral/theme/light.css).
