---
type: "Research Output"
title: "Collaboration service API and MCP contract draft"
description: "A draft of the API and MCP contract for DG-530 milestone 2: joining and leaving a shared draft, submitting operations with a base revision and an idempotency key, the server's acknowledgement and rebase result, presence, checkpoints, revocation, reconnect with a resume token, reused error codes, how MCP writes enter the same ordering, the displaced-edit payload and the limits."
tags: ["research", "output", "RS-17"]
timestamp: "2026-12-31T15:22:21Z"
status: "review"
---

# Collaboration service API and MCP contract draft

> **Superseded in part (2026-12-31).** The owner's 21 decisions of 2026-12-31 replace this document
> where they differ: the engine for typed text, the start gate, the slices and the order of MCP.
> Do not build from it. Read the [plan](2026-12-31-live-drafts-plan.md) and the
> [delivery plan](/Roadmap/plans/2026-12-31-live-editing-plan.md); the new contract is written in
> [DG-659](/Roadmap/DG-659-live-editing-contract/item.md).

Written for the session that builds milestone 2 of
[DG-530](/Roadmap/DG-530-real-time-asset-collaboration/item.md) and for its reviewer. It turns the
[design](2026-12-19-realtime-collaboration-design.md) (option B, server-ordered operations, and
the owner decisions of 2026-12-20 in its §5) into a contract. Nothing here is shipped. It is not
an edit of `schema/managed-api.v1.json`; milestone 2 writes that.

**Every new name in this document is proposed**: routes, fields, frame types, event types, limit
reasons, refusal rules and tables. Each first use is marked *(proposed)*. Anything existing names
the `file:line` it was read at, on main `af1060fcc3`.

## 0. Ground rules carried over

- **Browser session only for the live session.** The session routes follow the DG-204 lock
  routes:
  - a session cookie, then an exact Origin plus the session-bound `X-CSRF-Token` for an unsafe
    method (403 `csrf-invalid`);
  - an identity recheck, then a canonical UUID path;
  - no personal API key (`server/managed/routes/locks.mjs:16-17`).
- **MCP never joins.** An MCP write enters the same ordering from inside its tool (§6), as it
  meets the lock today through the revision hook (`server/managed/routes/locks.mjs:17`).
- **Authorization in every transaction.** Each write runs the save's own write check:
  `document.write`, plus `catalog.write` for a shared catalog asset
  (`server/managed/lock-services.mjs:35`). A non-reader gets 404 `not-found`, and a reader who may
  not write gets 403 `forbidden` (`server/managed/routes/locks.mjs:27`).
- **Read-only draft readers do not join** (owner decision 2026-12-20). They see checkpoints
  through the existing `document.changed` event, which reaches readers of the head
  (`server/managed/event-services.mjs:46`), and the ordinary document read.
- **A kind opts in.** The kind registry (`server/managed/asset-kinds.mjs:177`) gains
  `collaboration: "lock" | "shared"` *(proposed)*. A "lock" kind keeps every DG-204 route and
  behaviour unchanged. The session routes answer 409 `conflict` with the rule
  `collaboration-not-shared` *(proposed)* for a "lock" kind.

## 1. Resources

All paths are *(proposed)* and sit under the existing document path.

| Method and path | Purpose |
| --- | --- |
| `POST /api/v1/documents/{documentId}/session` | join (or rejoin) the document's live session |
| `DELETE /api/v1/documents/{documentId}/session/participants/me` | leave |
| `GET /api/v1/documents/{documentId}/session/stream` | the session's Server-Sent Events stream: operations, presence, checkpoints, revocation |
| `POST /api/v1/documents/{documentId}/session/operations` | submit one batch of operations |
| `GET /api/v1/documents/{documentId}/session/operations/{sequence}` | read one batch's operations, for a frame sent as a reference (§4) *(proposed)*; the stream's access check applies |
| `POST /api/v1/documents/{documentId}/session/presence` | send one presence frame (never stored) |
| `POST /api/v1/documents/{documentId}/session/checkpoints` | ask for a checkpoint now (Save, before a proposal) |

There is one live session per document at a time. The server creates it on the first join and
ends it after the last editor leaves and its final checkpoint is written.

## 2. Join and leave

### Join

`POST .../session`. Body (at most 1 KiB):

```json
{ "clientId": "c-7f3a…", "resume": "opaque resume token, optional" }
```

`clientId` *(proposed)* is a random id per browser tab: 8 to 64 characters from
`[A-Za-z0-9_-]`. The set has no colon, so a browser key can never take the `mcp:` form of an MCP
batch key (§6). It scopes the client sequence numbers (§3) and the idempotency keys.

200 answer:

```json
{
  "sessionId": "uuid",
  "participantId": "uuid",
  "kind": "whiteboard",
  "checkpoint": { "revisionId": "uuid", "etag": "\"…\"" },
  "sequence": 412,
  "text": "the session text at `sequence`",
  "participants": [{ "participantId": "uuid", "name": "Kim", "via": "browser" }],
  "limits": { "batchesPerSecond": 20, "operationsPerSecond": 200, "operationsPerBatch": 64, "batchBytes": 65536 },
  "resume": "opaque resume token for the stream"
}
```

- `sequence` is the server's order number of the last applied operation. `text` is the checkpoint
  plus operations `1..sequence`.
- `name` is cleaned as the lock holder's name is (`server/managed/lock-services.mjs:108`).
- Refusals:
  - 404 `not-found`;
  - 403 `forbidden` (a reader who may not write);
  - 429 `capacity-exceeded` when the session already has 16 editors, with limit reason
    `session-full` *(proposed)*;
  - 503 `events-disabled` while the change stream is switched off on this server
    (`server/managed/routes/events.mjs:27`). The dependency recorded in DG-530's Scope is exactly
    this.

### Leave

`DELETE .../session/participants/me`. Sent on `pagehide` as a keepalive request with the CSRF
token, as the lock release is today (DG-204 log, client half). It answers 204 and is idempotent.
A participant that sends nothing for 120 s (the lock's expiry, `LOCK_TIMING` at
`server/managed/lock-services.mjs:85`) is dropped as if it had left.

## 3. Submitting operations

`POST .../session/operations`, with an `Idempotency-Key` header. The key follows the house meaning
of the save key (`server/managed/routes/documents.mjs:126`):

- a repeat with the same key and body replays the first answer;
- the same key with another body is 409 `idempotency-conflict` (`server/managed/routes/domain.mjs:508`).

The client builds the key as `{clientId}:{clientSeq}`. A key is unique per
`(session_id, participant_subject_id, idempotency_key)`, as house MCP keys are per person
(`keyedWrite`, `server/managed/mcp/protocol.mjs:658`, keys on the actor and the key), so two people
never collide and nobody can replay another's answer.

Body: at most 64 KiB for a browser batch of splices and commands. A browser batch holding one
`replace` is bounded by the kind's `maxBytes` instead, and a restore sends only a revision id, so
neither fails on a large document. Today's JSON bodies are read under one route limit
(`readJsonBody(req, limit)`, `server/managed/routes/body.mjs:69`), so this route reads up to the
kind's `maxBytes` plus a small envelope allowance *(proposed)* and, once parsed, refuses any batch
over 64 KiB that is not a lone `replace`. An MCP batch submitted from inside the server (§6) is
bounded by the kind's `maxBytes` instead (`server/managed/asset-kinds.mjs:181`), so a large
`document_write` that works today keeps working in a session.

```json
{
  "clientSeq": 37,
  "baseRevisionId": "uuid of the checkpoint the client's text starts from",
  "baseSequence": 410,
  "operations": [
    { "op": "splice", "at": 1204, "delete": 3, "insert": "api-gw" },
    { "op": "command", "name": "updateObjects", "args": { "ids": ["n12"], "set": { "x": 40 } } },
    { "op": "replace", "text": "whole new source" }
  ]
}
```

- **One batch is one gesture and one undo step, and is atomic:** all of its operations apply, or
  none.
- **Operation forms** *(proposed)*:
  - `splice` is for text-first kinds;
  - `command` names one command of the kind's existing vocabulary: the whiteboard commands
    (`src/spec/whiteboard-edit.mjs:1253`, `:1289`, `:1364`, `:1425`, `:1470`, `:1520`, `:1551`),
    story operations (`dispatchStoryOperations`, `src/spec/story-ops/dispatch.ts:128`) or chart operations
    (`server/managed/chart-operations.mjs:909`);
  - `replace` is a whole-text write (an MCP whole-text write, or a browser edit that rewrites the
    whole text). The server diffs it against `baseSequence` and turns it into splices. A browser
    batch holding a `replace` carries only that operation and is bounded by the kind's `maxBytes`.
  - `restore` *(proposed: `{ op: "restore", revisionId }`)* names a revision of this document;
    the server reads its text and applies it as a `replace`, so the text never travels in the
    request.
  - "Use theirs" sends nothing: the browser drops the person's unsent batches and takes the
    session text it already holds.
  - A story batch may mix `splice` and `command` operations (design §4); they apply in order.
- **Creates.** A `command` that creates names a provisional id *(proposed: `tempId`)*. The server
  runs the kind's id pass once, at admission, and the acknowledgement's `ids` *(proposed)* maps each
  provisional id to the id it chose; the fan-out carries the chosen ids only (design §2.3).
- **Footprint.** Each applied operation in the acknowledgement and the stream carries its
  footprint *(proposed: `footprint`)*: the object fields, text range or whole list it wrote
  (design §2.3).
- **Base.**
  - `baseSequence` is the last server sequence the client had applied when it made the batch.
  - `baseRevisionId` must be the session's current checkpoint or one whose operations are still
    kept (§8). Otherwise the answer is 409 `conflict`, which means "rejoin". This is the session
    form of today's `expectedRevisionId` check (`server/managed/content-services.mjs:997`).

### Acknowledgement

200 answer, the same for an applied batch and a replay:

```json
{
  "result": "applied",
  "sequence": 413,
  "rebased": true,
  "operations": [ "…the batch as applied, after rebase…" ],
  "displaced": [ "…§7 notices this batch caused, addressed to others…" ],
  "replayed": false
}
```

- `rebased` is true when other batches arrived between `baseSequence` and `sequence`. The client
  replaces its optimistic copy of the batch with `operations`.
- `replayed` mirrors the MCP retry answer's `replayed` (`server/managed/mcp/protocol.mjs:647`).

### Refused batches

A refused batch changes nothing. Its answer reuses the house codes:

| Situation | Answer | Existing code at |
| --- | --- | --- |
| A command refused by its kind (`not-found`, `locked`, `wrong-type`, `duplicate-id`, listed at `src/spec/whiteboard-edit.mjs:10`; `bad-argument`, for example `:218`), or text the kind's parser refuses beyond the editor's tolerance | 409 `conflict`, rule `operation-refused` *(proposed)*, plus `operation` (the index) and `reason` (the kind's own word), both *(proposed)* extensions of the error body | `conflict` at `server/managed/routes/domain.mjs:293`; rules at `server/managed/store-errors.mjs:154` |
| The base is no longer kept | 409 `conflict` | as above |
| Lost write access | 403 `forbidden`; with lost read access, 404 `not-found` | `server/managed/routes/locks.mjs:27` |
| Too many batches or operations (§9) | 429 `capacity-exceeded`, with a limit `reason` `session-rate` and a `Retry-After` header, both *(proposed)* extensions: today's HTTP 429 carries neither | `server/managed/routes/domain.mjs:96-102`; reasons exist only on the MCP side (`server/managed/store-errors.mjs:24`, used by `server/managed/mcp/errors.mjs:349-351`) |
| Browser batch body over 64 KiB (a batch holding one `replace`: over the kind's `maxBytes`) | 413 `request-too-large` | `server/managed/routes/domain.mjs:873` |
| Text past the kind's `maxBytes` (for example `server/managed/asset-kinds.mjs:181`) | 413 `request-too-large` | as above |
| Malformed body or header | 400 `invalid-request` | `server/managed/routes/domain.mjs:48` |
| Same key, other body | 409 `idempotency-conflict` | `server/managed/routes/domain.mjs:508` |
| Store failure | 503 `service-unavailable` | `server/managed/routes/domain.mjs:43` |

The client rolls back its optimistic copy of a refused batch and shows the refusal to its sender
only (design §2.4).

## 4. The session stream

`GET .../session/stream` serves Server-Sent Events. It reuses the change stream's machinery and its
checks, in the order of `server/managed/routes/events.mjs:16-24`:

- the server setting;
- the session cookie;
- the identity recheck;
- one `Last-Event-ID`;
- bounds;
- the resume id.

It also reuses the 30-minute lifetime (`EVENT_STREAM_LIMITS`, `server/managed/event-stream.mjs:32`).

**Access, not only sign-in.** The change stream's 60 s recheck authenticates the sign-in again
and nothing more (`recheckMs`, `server/managed/event-stream.mjs:20`); it never rechecks access to a
document. The session stream adds *(proposed)*:

- a recheck of the participant's **document write access** at every recheck tick;
- the same check before sending each `operations` or `presence` frame, answered from a cached
  decision at most **5 seconds** old. Five seconds bounds what a revoked person can still see to a
  few seconds of edits, while a busy session costs at most one access query per participant every
  5 s;
- an **access-change wake** *(proposed)*: no event type for an access change exists today
  (`EVENT_RULES`, `server/managed/event-services.mjs:45`). Its sources are share changes, folder
  moves, group membership changes, SCIM updates and API-key revocation; each drops the cached
  decisions of the people it touches, so the next frame rechecks at once.

**Own pools and buffers** *(proposed)*:

- session streams have their own per-person pool of 8, separate from the change stream's
  `perActor` 8 (`server/managed/event-stream.mjs:40`), so an open session never starves the
  change stream or the other way round;
- a session stream may buffer 1 MiB of unread frames, against the change stream's 256 KiB
  (`maxBufferedBytes`, `server/managed/event-stream.mjs:39`), which holds only about four 64 KiB
  frames. Past 1 MiB the stream is closed; the browser reconnects with its resume token and the
  server replays from it (§8), so nothing is lost. Each frame's SSE `id` is an opaque resume token
*(proposed)* that encodes the session and sequence, sealed like the change stream's resume IDs
(`server/managed/event-stream.mjs:108`);
- a batch whose operations exceed 64 KiB goes out as a reference *(proposed)*:
  `{ sequence, participantId, name, via, large: true }`, without the operations. The browser
  fetches them with `GET .../session/operations/{sequence}` *(proposed)*, or reloads the
  checkpoint and resumes past that sequence. No frame is then larger than about 64 KiB, so the
  1 MiB buffer always holds many frames and a large MCP batch (up to the kind's `maxBytes`) can
  never loop a stream through close, resume and replay. The fetch passes the stream's own
  access check: a participant row and the cached decision at most 5 s old (§5). A sequence
  already pruned from the kept log answers 400 `invalid-cursor`, as a too-old resume token does
  (§8), and the browser reloads the checkpoint;
- session streams have a per-process cap of their own, 500 *(proposed)*, like the change
  stream's `perProcess` (`server/managed/event-stream.mjs:41`). Without it the worst case is
  200 sessions × 16 streams × 1 MiB, about 3.2 GiB; with it, 500 × 1 MiB.

Frame types, all *(proposed)*:

| `event:` | Data | To |
| --- | --- | --- |
| `operations` | `{ sequence, participantId, name, via, operations }`, or past 64 KiB `{ sequence, participantId, name, via, large: true }` (above) | every participant; the sender sees its own as confirmation |
| `presence` | `{ participantId, name, caret?, selection?, objectIds?, step? }` | every other participant |
| `participants` | `{ joined?: […], left?: […] }` | every participant |
| `checkpoint` | `{ revisionId, sequence, contributors: [{ subjectId, name }] }` | every participant |
| `displaced` | §7 | the overwritten author only |
| `approval-waiting` | `{ name }`: someone waits to approve into this draft (owner decision 2026-12-20; the approval itself is refused, §5) | the editors |
| `revoked` | `{ reason: "forbidden" \| "not-found" }`; the stream closes after it | the revoked participant only |
| `ended` | `{ revisionId }`: the final checkpoint; the stream closes | every participant |

Frame delivery: an in-process wake on append, with Postgres `LISTEN/NOTIFY` across replicas
*(proposed)*. The outbox tail of 1 s (`tailMs`, `server/managed/event-stream.mjs:34`) is too slow
for typing.

- `LISTEN` holds its connection, so each server process opens **one dedicated listener
  connection** outside the query pool *(proposed)*, on channel `collab_session` *(proposed)*. The
  `NOTIFY` payload carries only the session id and the sequence; frames are read from the tables.
- If the listener connection drops, the process reconnects with backoff (1 s, doubling to 30 s)
  and listens again *(proposed)*. While it is down, and once right after it returns, each session
  stream rescans the operation table from its own cursor every 2 s *(proposed)*, as the change
  stream's `fallbackMs` rescan does (`server/managed/event-stream.mjs:35`, 30 s there). A lost
  listener costs latency, never a stall; frames from the same process keep coming from the
  in-process wake.
- PostgreSQL needs no grant for `LISTEN` or `NOTIFY`. The new tables (§10) do need runtime grants
  in the role SQL that `scripts/db-roles-managed.mjs` applies, and `managed-db-roles`
  (`scripts/tests/managed-db-roles.test.mjs`) pins those grants, so milestone 2 updates both.

## 5. Presence, checkpoints, approval and revocation

**Presence.**

- `POST .../session/presence`, body at most 1 KiB, answers 204.
- It requires a participant row for the caller in this session, and the same cached access
  decision as the stream (§4, at most 5 s old). Without either it answers 404 `not-found` or 403
  `forbidden`, as a batch does.
- It is never written to the database. The durable viewer record stays `asset_presence`
  (`server/managed/migrations/043-editing-locks.sql`).
- More than 10 frames a second from one participant are dropped, not refused, since presence is
  lossy by nature.

**Checkpoints.**

- `POST .../session/checkpoints`, with an `Idempotency-Key`, answers 201 with the existing
  Revision shape of `revisions-create` (`server/managed/routes/documents.mjs:348`).
- The checkpoint is written through the ordinary save path, so every `beforeRevision` hook runs
  (`server/managed/repositories/content.mjs:255`). The lock hook (`server/managed/lock-services.mjs:132`)
  admits the session's own write.
- The server also checkpoints by itself: after 30 s of quiet, at most every 2 minutes, and at
  session end (design §2.5).
- Each checkpoint writes `revision_contributors` *(proposed)* for attribution.
- A proposal pins a checkpoint: submitting forces one first. A revision is still proposed only
  once (`server/managed/review-services.mjs:1120`).

**Approval into a live session.**

- It stays refused while another editor is active (owner decision 2026-12-20).
- It is the existing 409 `locked` naming an active editor (`lockedError`,
  `server/managed/routes/domain.mjs:58`; the check `heldByOther`,
  `server/managed/review-services.mjs:1516`, extended to session editors).
- The editors receive `approval-waiting`.

**Revocation.**

- The next write of a revoked participant fails in its own transaction (§3).
- Their stream gets `revoked` at the next frame or recheck tick that finds the access gone:
  within 5 s of the change while edits flow, within 60 s on a quiet session, and at once when the
  access-change wake *(proposed)* fires (§4). Its sources: shares, folder moves, groups, SCIM,
  API-key revocation, and the browser session ending.
- Their unsent batches stay in the browser as a copy they can export. They are never silently
  dropped and never applied.

## 6. MCP writes in the same ordering

MCP keeps its tools and verbs. On a "shared" kind with a live session, the tool submits one batch
to the session from inside the server, with the person as its participant (`via: "mcp"`
*(proposed)*). With no live session, it saves exactly as today.

| Tool | Today | In a live session |
| --- | --- | --- |
| whiteboard write with operations (`server/managed/mcp/whiteboard-tools.mjs:1639`) | operations applied to text (`server/managed/whiteboard-operations.mjs:1327`), then a save | `command` operations; rebased by re-running |
| chart write (`server/managed/mcp/chart-tools.mjs:877`) | chart operations, then a save | `command` operations |
| story write (`server/managed/mcp/story-tools.mjs:988`) | story operations, then a save | `command` operations |
| `diagram_write` (`server/managed/mcp/tools.mjs:1961`), `document_write` (`server/managed/mcp/document-write-tools.mjs:823`), `document_block_put` (`server/managed/mcp/block-tools.mjs:210`), `project_set` (`server/managed/mcp/project-tools.mjs:220`), design (`server/managed/mcp/design-area-tools.mjs:701`), compose (`server/managed/mcp/authoring-tools.mjs:332`) | whole text with `expectedRevisionId` | one `replace` operation with `baseRevisionId` set to the revision the model read and `expectedSequence` *(proposed)* set to the `sequence` the read returned |
| table write (`server/managed/mcp/table-tools.mjs:740`) | per-row `expectedVersion` | unchanged; rows stay in the row store |

- **Base sequence.** A `replace` diffs against its base sequence (§3). A model that read at
  sequence 413 and sent only `baseRevisionId` would be diffed against the checkpoint, re-applying
  every operation after it. So every MCP write in a session carries `expectedSequence`
  *(proposed)*, echoed from the read. A write without it, on a document with a live session,
  answers `conflict` naming the current sequence.
- **etag and If-Match in a session.** Today a write needs the etag and `expectedRevisionId` of
  the latest read (for example `server/managed/mcp/chart-tools.mjs:879`). In a live session the
  etag check is **replaced by `expectedSequence`**: the etag names a checkpoint, which does not
  move while operations flow, so it would pass stale reads. `expectedRevisionId` stays and must
  be a checkpoint whose operations are still kept (§3).
- **Size.** An MCP batch is bounded by the kind's `maxBytes`, not by the browser's 64 KiB (§3).
- **Dry runs** *(proposed)*. A `dryRun: true` write (story, chart, whiteboard, design:
  `server/managed/mcp/story-tools.mjs:541-570` (schema at `:620`), `server/managed/mcp/chart-tools.mjs:611`,
  `server/managed/mcp/whiteboard-tools.mjs:1149`, `server/managed/mcp/design-area-tools.mjs:98`)
  is validated and rebased against the session text at the current sequence. It takes no
  sequence, is not counted against `session-rate`, emits no frames, and returns the would-be
  `session: { rebased, displaced }` alongside the tool's usual dry-run answer.
- **Idempotency.**
  - The tool's `idempotencyKey`, already passed to the content services (`keyedOptions`,
    `server/managed/mcp/documents.mjs:268`), becomes the batch key `mcp:{key}`, unique per
    `(session_id, participant_subject_id, idempotency_key)` (§3).
  - The same key with another body answers MCP `conflict`, as MCP answers a mismatched retry
    today.
  - Without one, the generic retry key (`server/managed/mcp/protocol.mjs:647`) supplies it.
  - A retry replays the acknowledgement and never applies twice.
- **Results.**
  - The tool's answer keeps its shape and gains `session: { sequence, rebased, displaced }`
    *(proposed)*.
  - A refusal answers with the existing MCP codes and hints (`server/managed/mcp/errors.mjs:266`):
    `conflict` for an expired base or a refused operation, with `reason`; `forbidden`;
    `not-found`; `limit-reached` for `session-rate` and `session-full` (the `limit-reached`
    mapping, `server/managed/mcp/errors.mjs:324`); `locked` for approval into a live session.
- **Reads.** An MCP read of a document in a live session answers the live session text and its
  `sequence` *(proposed)* **only to a caller with write access**, so the model's next write rebases
  from what it saw. A read-only caller gets the latest checkpoint, as a read-only reader does in
  the browser (owner decision 2026-12-20, §0).
- **Version.**
  - Adding `session`, the read's `sequence` and the `expectedSequence` argument is a minor bump
    of `MCP_CONTRACT_VERSION`
    (`server/managed/mcp/authoring-capabilities.mjs:104`) and of the API contract's
    `serverInfo.version` in `schema/managed-api.v1.json`;
  - `expectedSequence` changes the tools' input schemas, so the capabilities fixture's input
    schema hashes (`scripts/tests/fixtures/authoring-capabilities.v1.json`, checked by
    `scripts/tests/managed-authoring-capabilities.test.mjs`) change with it;
  - documented rows go in `docs/managed-mcp.md`;
  - the skill reference is updated (DG-530 `mcp: "in-item"`).

## 7. "Changed by X / Put mine back"

When a batch overwrites a field or range another participant wrote within the last 10 minutes
*(proposed)*, the overwritten author gets one `displaced` frame. It is also listed in the
submitter's acknowledgement, without the author's own text.

```json
{
  "type": "displaced",
  "sequence": 413,
  "by": { "participantId": "uuid", "name": "Kim", "via": "browser" },
  "target": { "kind": "field", "objectId": "n12", "path": ["x"] },
  "mine": { "value": 120 },
  "theirs": { "value": 40 },
  "putBack": {
    "baseSequence": 413,
    "operations": [{ "op": "command", "name": "updateObjects", "args": { "ids": ["n12"], "set": { "x": 120 } } }]
  }
}
```

- **Target forms** *(proposed)*:
  - `field` is an object field, for the whiteboard, chart and story;
  - `range` is a text range after the rebase, as `{ at, length }`, for text kinds;
  - `object` is a removed object. Its `putBack` re-inserts it under a new id ("Restore mine",
    design §2.4).
- **Put mine back** submits `putBack.operations` as a new batch with a fresh key. When the target
  changed again after `putBack.baseSequence`, it is refused as an ordinary 409 `conflict` with rule
  `operation-refused`, and the notice goes away.
- **Text** in `mine` and `theirs` is capped at 2 KiB each. A longer displaced range carries
  `truncated: true`, and `putBack` holds the full operations.
- **Over MCP,** the notices a write caused come back in its `session.displaced`. Notices addressed
  to the MCP caller (a model) are not stored: the model reads again before its next write.

## 8. Reconnect

- **Stream.** The browser reconnects with `Last-Event-ID` set to the last resume token. The server
  replays every frame after that sequence.
- **Token too old.** A token older than the kept log, or from another session, is 400
  `invalid-cursor` (`server/managed/routes/domain.mjs:79`; the change stream does the same,
  `server/managed/routes/events.mjs:22`). The browser then rejoins (§2) and offers its unsent
  batches for re-applying.
- **Unacknowledged batches** are resent with their original `Idempotency-Key`. One already applied
  replays its acknowledgement (§3), so nothing is lost or duplicated.
- **Applied keys outlive the log.** `(client_id, client_seq)` stays recorded for the session's
  whole life, past the one-hour operation log, so a late resend is still recognised.
- **Unsent creates are confirmed.** After a rejoin, a batch that creates something is offered to
  the person, never re-applied by itself.
- **Operation log retention:** one hour after the checkpoint that includes the operations.
  Offline editing longer than that is [DG-627](/Roadmap/DG-627-long-offline-editing-of/item.md).

## 9. Limits

| Limit | Value | Over the limit |
| --- | --- | --- |
| Editors per session | 16 | 429 `capacity-exceeded`, `session-full` *(proposed)* |
| Durable viewers recorded | 50, as `MAX_VIEWERS` (`server/managed/lock-services.mjs:94`) | not recorded |
| Batches per editor per second, per server process | 20 | 429 `capacity-exceeded`, `session-rate` and `Retry-After: 1` *(proposed)* |
| Operations per editor per second, per server process | 200 | as above |
| Operations per batch | 64 | 400 `invalid-request` |
| Browser batch body | 64 KiB; a batch holding one `replace`: the kind's `maxBytes`; a restore sends only a revision id | 413 `request-too-large` |
| MCP batch (internal) | the kind's `maxBytes` | 413 `request-too-large` |
| Batches per session per second (all editors, all processes) | 100, counted on the `collab_sessions` row inside the batch's transaction | 429, `session-rate` |
| Presence frames per participant per second | 10 | dropped |
| Session text | the kind's `maxBytes` (`server/managed/asset-kinds.mjs:181`, `:457`) | 413 `request-too-large` |
| Operations without a checkpoint | 10,000 | forces a checkpoint; never refused |
| Session streams per person | 8, a pool of their own, separate from the change stream's `perActor` (`server/managed/event-stream.mjs:40`) | 429 `capacity-exceeded` |
| Unread frames buffered per session stream | 1 MiB | the stream closes; the browser resumes (§8) |
| Operations carried in one frame | 64 KiB; a larger batch goes out as a reference (§4) | never refused |
| Reference fetch of a sequence past the kept log (§4) | the operation log's retention (§8) | 400 `invalid-cursor`; the browser reloads the checkpoint |
| Live sessions per server process | 200 | 429 `capacity-exceeded`, `session-full` |
| Session streams per server process | 500, a cap of their own, like the change stream's `perProcess` (`server/managed/event-stream.mjs:41`) | 429 `capacity-exceeded` |

Per-editor limits are per server process, as the house limiters are: N processes allow N times
the rate (`server/managed/mcp/rate-limit.mjs:1-4`). The session-wide limit is exact across
processes because it is counted on the session's row.

The two new limit reasons go into `LIMIT_REASONS` (`server/managed/store-errors.mjs:24`) with
their advice in the MCP `LIMIT_HINTS` (`server/managed/mcp/errors.mjs:366`).

## 10. Storage (for milestone 2's migration)

- **Proposed tables:**
  - `collab_sessions(id, document_id unique while open, checkpoint_revision_id, sequence, rate_window_start, rate_window_count, started_at, ended_at)`;
  - `collab_operations(session_id, sequence, participant_subject_id, client_id, client_seq, idempotency_key, base_sequence, operations jsonb, applied_at)`,
    unique on `(session_id, sequence)` and on `(session_id, participant_subject_id, idempotency_key)`;
  - `collab_applied_keys(session_id, participant_subject_id, client_id, client_seq, sequence)`, kept until the session
    ends, so retries are recognised after `collab_operations` is pruned;
  - `revision_contributors(revision_id, subject_id)`.
- The migration is add-only, and its first line is `-- rollback: add-only` (the migration rule in
  `.claude/rules/managed-server.md`).
- The runtime role needs grants on the new tables; see §4 for the role SQL and the
  `managed-db-roles` test.

## 11. Decided points

1. **Lead decision 2026-12-20:** an operation refused by its kind is a 409 `conflict` with rule
   `operation-refused` *(proposed rule name)*, as in §3. One failure path for HTTP and MCP; a 200
   with `result: "refused"` was the alternative and is not taken.
2. **Lead decision 2026-12-20:** the 10-minute window for `displaced` notices (§7) stays, and is
   tuned in milestone 3.
3. **Dry runs and figure checks** (from the design review): a `dryRun: true` write is rebased and
   checked at the current sequence and enters no batch (§6); a story write's figure check runs at
   admission inside the batch's transaction, and a failure refuses the whole batch (design §3,
   Option B).
4. **Lead decisions 2026-12-20 on the contract review**, all folded in:
   - HTTP 429's limit `reason` and `Retry-After`, and the `operation` and `reason` fields of a
     refused operation, are marked as proposed extensions of the error body (§3, §9);
   - an MCP write in a session carries `expectedSequence`, which replaces the etag check there, and
     counts in the contract bump and the capabilities fixture (§6);
   - keys are unique per session, participant and key; browser client ids cannot take the MCP key
     form; MCP's mismatch answer stays `conflict` (§2, §3, §6);
   - dry runs take no sequence, no rate charge and no frames, and return the would-be session
     block (§6);
   - MCP batches are bounded by the kind's `maxBytes`; 64 KiB applies to browser batches (§3, §9);
   - per-editor limits are per process; the session-wide counter is on the session row; session
     streams have their own pool and a 1 MiB buffer; the listener connection and role grants are
     named (§4, §9, §10);
   - the stream rechecks document write access every tick and before each frame from a decision
     at most 5 s old; presence needs the participant row and the same decision; the access-change
     wake is proposed, with its sources (§4, §5);
   - MCP reads give live session text to writers only (§6).
5. **Re-review fold-in (2026-12-20)**, lead calls on the second contract review:
   - a batch over 64 KiB goes out as a reference frame that the browser fetches, and session
     streams have a per-process cap of 500 (§4, §9);
   - a lost listener reconnects with backoff while each stream rescans from its cursor (§4);
   - a restore names the revision and the server reads its text; "Use theirs" sends nothing; a
     browser `replace` is bounded by the kind's `maxBytes` (§3, §9);
   - two citations corrected: the story dry run (`story-tools.mjs:541-570`) and the build-order
     function (design §2.3).
   - after the re-read (PASS, two notes): the session route reads its body up to the kind's
     `maxBytes` and refuses a non-`replace` batch over 64 KiB after parsing (§3); a reference
     fetch passes the stream's access check, and a pruned sequence answers 400
     `invalid-cursor` (§4, §9).

# Citations

- [Real-time collaboration across Atlas assets](/Roadmap/DG-530-real-time-asset-collaboration/item.md).
- [Real-time collaboration design](2026-12-19-realtime-collaboration-design.md).
- [Long offline editing of shared drafts](/Roadmap/DG-627-long-offline-editing-of/item.md).
- [Draft lock and presence](/Roadmap/completed/DG-204-draft-lock-presence/item.md).
- [Lock routes](../../../../server/managed/routes/locks.mjs) and [lock services](../../../../server/managed/lock-services.mjs).
- [Domain errors](../../../../server/managed/routes/domain.mjs) and [store errors](../../../../server/managed/store-errors.mjs).
- [Document routes](../../../../server/managed/routes/documents.mjs).
- [Change stream route](../../../../server/managed/routes/events.mjs), [stream](../../../../server/managed/event-stream.mjs) and [event rules](../../../../server/managed/event-services.mjs).
- [MCP errors](../../../../server/managed/mcp/errors.mjs), [MCP protocol](../../../../server/managed/mcp/protocol.mjs) and [MCP document helpers](../../../../server/managed/mcp/documents.mjs).
- [MCP contract version](../../../../server/managed/mcp/authoring-capabilities.mjs) and [its capabilities test](../../../../scripts/tests/managed-authoring-capabilities.test.mjs).
- [MCP rate limits](../../../../server/managed/mcp/rate-limit.mjs).
- [Database roles](../../../../scripts/db-roles-managed.mjs) and [their test](../../../../scripts/tests/managed-db-roles.test.mjs).
- [Kind registry](../../../../server/managed/asset-kinds.mjs).
- [Review services](../../../../server/managed/review-services.mjs).
- [Whiteboard edit commands](../../../../src/spec/whiteboard-edit.mjs).
