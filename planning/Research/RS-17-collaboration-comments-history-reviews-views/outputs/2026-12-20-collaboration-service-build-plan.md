---
type: "Research Output"
title: "Collaboration service build plan (DG-530 milestone 2)"
description: "The build plan for DG-530 milestone 2, the governed collaboration service: a start gate (the change stream on in production), the pilot kinds, eight slices in landing order (S1 to S7 with the whiteboard's S5b) with their files, measurable acceptance and checks, how existing write paths behave while a session is open, the proof, the lead's decisions and the items kept for later."
tags: ["research", "output", "RS-17"]
timestamp: "2026-12-31T15:22:21Z"
status: "review"
---

# Collaboration service build plan (DG-530 milestone 2)

> **Superseded in part (2026-12-31).** The owner's 21 decisions of 2026-12-31 replace this document
> where they differ: the engine for typed text, the start gate, the slices and the order of MCP.
> Do not build from it. Read the [plan](2026-12-31-live-drafts-plan.md) and the
> [delivery plan](/Roadmap/plans/2026-12-31-live-editing-plan.md); the new contract is written in
> [DG-659](/Roadmap/DG-659-live-editing-contract/item.md).

Written for the session that builds milestone 2 of
[Real-time collaboration across Atlas assets](/Roadmap/DG-530-real-time-asset-collaboration/item.md).
It turns the [design](2026-12-19-realtime-collaboration-design.md) and the
[contract draft](2026-12-20-collaboration-service-contract-draft.md) into slices that each land as
one commit. Nothing here is shipped. Names first introduced here are marked *(proposed)*; contract
names keep the contract's section numbers. File references were read on `ee661ed93c`.

## 0. Start gate

**No code starts until the change stream runs in production**: `ATLAS_EVENT_STREAM_ENABLED`
(`server/managed/config.mjs:167`) switched on at a release. That switch is an owner step, held
in [pilot acceptance](/Roadmap/DG-456-pilot-acceptance/item.md) (DG-339 log, 2026-12-06). The
item's Scope records the owner decision of 2026-12-20; the lead confirmed on 2026-12-20 that it
holds pure modules too. Until then this plan and the contract may be reviewed and revised; no
branch carries milestone 2 code.

## 1. What milestone 2 must prove

From the item's milestone 2 line and its acceptance:

1. Concurrent edits by two editors **converge**, or surface the documented recoverable conflict
   (contract §3 refused batches, §7 "Changed by X").
2. **Authenticated reconnect** with a resume token, without lost or duplicated operations
   (contract §8).
3. **Bounded retries**: one idempotency key per batch, kept for the session's life (contract §3,
   §10 `collab_applied_keys`).
4. **Timely revocation**: within 5 s while edits flow, within 60 s when quiet, at once on the
   access-change wake (contract §4, §5).
5. **Attributable exact checkpoints**: a checkpoint is an ordinary revision whose contributors are
   recorded (contract §5, §10 `revision_contributors`).
6. **Existing protections hold**: proposal, approval and publication rules are unchanged
   (contract §5, owner decision 2026-12-20 on approval).

Milestone 3 rolls the adapters out to every kind; milestone 4 routes MCP writes into the session
order (contract §6). Milestone 2 builds the service and proves it on two pilot kinds.

## 2. Pilot kinds (lead decision 2026-12-20)

- **Markdown document**: the text-first kind of the design's comparison; splices and `replace`.
- **Whiteboard**: the object kind; id-addressed commands
  (`applyWhiteboardOperations`, `server/managed/whiteboard-operations.mjs:1327`).

Proving one kind of each shape keeps the service from being text-shaped and leaves milestone 3 as
adapter work only. **Markdown first**: S1 to S5 prove themselves on the markdown document; the
whiteboard then follows as its own slice, S5b, before S6. Every other kind keeps today's
single-editor lock while a session is not available for it.

**Switch** `ATLAS_COLLAB_SESSIONS` (name accepted by the lead, 2026-12-20): sessions are off
unless set (off by default). Off, every route answers as today and the lock model is untouched;
the setting is read once at start, like `ATLAS_EVENT_STREAM_ENABLED`. Because the session stream
runs on the change stream's machinery, `ATLAS_COLLAB_SESSIONS` set while
`ATLAS_EVENT_STREAM_ENABLED` is off **fails configuration at start** with a message naming both
settings (chosen over a silent stay-off: a misconfigured switch should be loud, as an invalid
setting is today). S4 tests it.

## 3. Existing write paths while a session is open (lead decision 2026-12-20)

Until milestone 4 routes them in, any write that does not come through the session is refused while
a session is open on that draft, with the recoverable answer the lock gives today (409 `conflict`,
the lock rules in `server/managed/routes/locks.mjs`). This covers the plain REST save, MCP writes,
imports and proposal merges into the draft. Reads are unchanged, except that MCP reads return the
last checkpoint (contract §6 gives writers the live text only once milestone 4 lands). This is the
safe default; the design's §3 Option B is the end state.

## 4. Slices, in landing order

Each slice is one squash commit on main's head, built after the one before has landed. The
migration number is chosen at landing (base + 1), never reserved.

### S1. The pure engine *(proposed folder: `src/collab/`)*

React-free and DB-free, shared by server and browser, so both rebase with the same code.

- Splice rebase: transform a batch of splices against the splices ordered before it (insert
  ties broken by server order, deletes that overlap shrink).
- Command rebase by footprint: an operation's declared footprint (contract §3) decides whether a
  later command still applies, is displaced (contract §7) or is refused; whole-list operations
  re-run on the current list (design §2.3).
- `replace` to splices: a diff against the base text, reusing `lineScript`
  (`server/managed/line-diff.mjs:135`) and its work bounds (`MAX_DIFF_WORK`, `:32`).
- Batch atomicity: a batch applies whole or is refused whole.
- The displaced record for "Changed by X / Put mine back" (contract §7).

Acceptance: a seeded property test drives three simulated clients through 1,000 random
concurrent batches per run on the markdown document and every client ends on the server's text
(the whiteboard cases arrive with S5b); a fixed table covers each text row of design §2.4.

The engine lives in `src/collab/`, shared by server and browser (lead decision 2026-12-20). S1
adds `src/collab/*.mjs` to the server image list in `scripts/build-managed.mjs` (beside
`src/spec/story-reachability.mjs`, `:260`), so the folder ships before its first server importer.

Checks (about 5 min): the new unit file; `managed-packaging` and `managed-shared-spec-staging`,
because S1 touches `scripts/build-managed.mjs` (if the builder leaves the image list to S3, these
two checks move to S3 with it); typecheck of the touched files, Prettier and ESLint on them,
`words:check`.

### S2. Storage

- Migration: the four tables of contract §10, add-only, first line `-- rollback: add-only`
  (`server/managed/schema-version.mjs:26`), and `SUPPORTED_SCHEMA_VERSION` (`:11`) raised to it.
- Runtime grants in `scripts/db-roles-managed.mjs`, pinned by `managed-db-roles`.
- Prune: the operation log is kept 1 h after its checkpoint; applied keys until the session ends
  (contract §8, §10). The prune joins the daily jobs.

Acceptance: the migration applies on an empty database and on the previous schema; the grants test
names every new table; pruning keeps every key of an open session.

Checks (about 15 min): `managed-db-roles` and `managed-migrations` DB suites, the auth-test schema
pin, and the older-schema suites that read new tables if any read path touches them.

### S3. Session services *(proposed: `server/managed/collab-services.mjs`)*

- Join and leave (contract §2), admission through the existing document access check, participant
  rows.
- Batch admission in one transaction: access check, idempotency (session, participant, key),
  applied (client id, client sequence) pairs, the session-wide rate counter on the session row,
  rebase with S1, sequence assignment, append (contract §3, §9).
- Checkpoints as ordinary revisions with `revision_contributors`; the final checkpoint on end.
- The refusal of outside writes while a session is open (§3 above).

- Restore by revision: `{op:"restore", revisionId}` (contract §3) applies that revision's text
  as one `replace` batch in session order.
- The forced checkpoint at 10,000 operations without one (contract §9).

Acceptance: a DB suite *(proposed: `managed-collab`)* shows:

- two editors' interleaved batches converge;
- a retried batch returns its first answer; a key reused with another body is refused with 409
  `idempotency-conflict`;
- a participant whose share is removed is refused on the next batch;
- a checkpoint lists exactly its contributors;
- outside writes during a session each get 409 `conflict`, one test per path of §3: the REST
  save, an MCP write, an import and a proposal merge into the draft; and an MCP read during the
  session returns the last checkpoint's text, not the live text;
- `{op:"restore", revisionId}` applies that revision's text as one `replace` batch; a revision of
  another document, or of one the person may not read, is refused and changes nothing; the
  restoring person is recorded among the next checkpoint's contributors;
- the 10,000th operation without a checkpoint writes one, and the batch carrying it is still
  applied (never refused).

Checks (about 20 min): `managed-collab`, `managed-revocation-window` (it counts
`store.transaction` sites), `managed-lock-access`, `managed-db-roles`; and, as the first server
module importing `src/collab/`, `managed-packaging` and `managed-shared-spec-staging`.

### S4. Routes and the session stream

- The routes of contract §1 behind the switch, with the CSRF and body limits of §2 and §3, and
  `schema/managed-api.v1.json` updated with the new paths. The operations route reads its body up
  to the kind's `maxBytes` and refuses a non-`replace` batch over 64 KiB after parsing (contract
  §3); the reference fetch passes the stream's access check and answers a pruned sequence with
  400 `invalid-cursor` (contract §4).
- The session stream on the change stream's machinery (`server/managed/event-stream.mjs`), with
  its own pool of 8 per person, a per-process cap of 500, a 1 MiB buffer and reference frames
  past 64 KiB (contract §4, §9).
- Fan-out: an in-process wake on append, one `LISTEN` connection per process on
  `collab_session`, reconnect with backoff and the cursor rescan while it is down (contract §4).
- Access: the recheck every tick and before each frame from a decision at most 5 s old; the
  access-change wake from the sources contract §5 names.

Acceptance:

- Body limits (contract §3, §9), route tests: a non-`replace` batch of 64 KiB + 1 byte gets 413
  `request-too-large`; a batch holding one `replace` up to the kind's `maxBytes` is accepted;
  `maxBytes` + 1 gets 413; a restore body carrying anything besides `revisionId` is refused with
  400 `invalid-request`.
- Reference frames and stream caps (contract §4, §9): a batch over 64 KiB goes out as
  `{sequence, participantId, name, via, large: true}`, and `GET .../session/operations/{sequence}`
  returns its operations; that fetch is refused for a revoked participant; a pruned sequence gets
  400 `invalid-cursor`; with 500 session streams open in a process, the 501st gets 429
  `capacity-exceeded` while a change stream still opens (the separate counter).
- Listener recovery (contract §4): in a DB test with two app instances on one database, a batch
  on instance A reaches a stream on instance B; after B's `LISTEN` connection is killed, a batch
  on A still reaches B within the 2 s cursor rescan. A unit test with a fake clock shows the
  reconnect backoff starts at 1 s, doubles, and never waits more than 30 s.
- Revocation (milestone point 4): a revoked participant gets `revoked` within 5 s while another
  editor types; at once (before the next tick) on the access-change wake; and within 60 s when the
  session is quiet (unit test, fake clock).
- Switch (§2): a configuration unit test shows `ATLAS_COLLAB_SESSIONS` on with
  `ATLAS_EVENT_STREAM_ENABLED` off fails at start with both names in the message, and that the
  switch off leaves every route as today.

Checks (about 25 min): the stream and configuration unit files, `managed-event-stream` DB suite,
the new two-instance test, `managed-contract`.

### S5. Browser client *(proposed folder: `src/managed/collab/`)*

- Session client: join, local queue with client sequences, optimistic apply, rebase of pending
  work on each incoming batch with S1, resume after disconnect, confirmation of unsent creates
  (contract §8).
- The markdown adapter: the markdown editor's text changes become splices. The whiteboard
  adapter is S5b.
- Undo inside a session is inverse operations, never a whole-text replace (design §4).

Acceptance: unit tests with a fake stream drive disconnect with pending work, reconnect and
duplicate delivery; the text never loses or doubles a character.

Checks (about 10 min): the new unit files with the CSS loader, `audit-ui` for any `.tsx`, Prettier,
ESLint, typecheck.

### S5b. Whiteboard adapter

The whiteboard's operations become session commands (S1's command rebase, S3's admission, S5's
client), on the same service the markdown slices proved. Acceptance: S1's property test and
S3's DB suite gain whiteboard cases (independent object edits converge; two moves of one object
follow design §2.4; a whole-list `arrange` re-runs on the current list). Checks: as S1, S3 and
S5, limited to the whiteboard cases.

### S6. People-facing parts

Presence (contract §5), the "Changed by X / Put mine back" notice (§7), "approval-waiting" for the
draft's editors, history listing checkpoints only, restore by revision (§3).

Acceptance, one unit test per part:

- presence lists an editor who joins and drops one who leaves;
- the notice appears when another person's batch displaces a same-target edit, and Put mine back
  re-applies the displaced edit as a new batch;
- "approval-waiting" shows to the draft's editors only, never to a reader;
- history lists checkpoints only, never single operations;
- restore by revision sends `{op:"restore", revisionId}` and nothing else.

Checks: those unit files with the CSS loader, `audit-ui`; the walk step of S7 covers them in a
browser.

### S7. Proof and documents

- A walk step *(proposed: `collabWalk`)*: two editors, a read-only participant and a revoked one on
  each pilot kind; independent edits converge; a same-target edit shows the notice; one editor goes
  offline with pending work and reconnects; a checkpoint reopens through history; approval and
  publication use the ordinary flow.
- `docs/managed-policy.md` and `docs/managed-platform-contract.md` describe sessions; the item log
  records the checks.

Checks: the walk step alone (`pnpm gate --walk -- --only collabWalk`); the full proof runs nightly
on merged main by the supervisor.

## 5. MCP

Milestone 2 changes no MCP tool: MCP writes are refused while a session is open (§3 above) with
the existing recoverable `conflict`, which `docs/managed-mcp.md` already documents for the lock.
The `expectedSequence` argument, dry-run rebasing and the contract version bump land with
milestone 4 (contract §6), as the item's `mcp: "in-item"` requires before the item retires.

## 6. Risks

| Risk | Answer in the plan |
| --- | --- |
| Rebase bugs that diverge clients silently | S1's property test runs before any server code; each acknowledgement carries the batch as applied, which the sender adopts in place of its optimistic copy (contract §3); a stale cursor or a pruned reference reloads the checkpoint (contract §4, §8). The contract defines no checksum, so a drifted client is not detected at run time; it is corrected at its next rejoin or page load |
| A listener that drops in production | S4's rescan from each cursor; the two-instance test kills the connection |
| Memory under many open streams | the per-process cap and reference frames (S4) |
| Writes slipping past the session | the outside-write refusal (§3) with its own DB test in S3 |
| A long session never checkpointing | the forced checkpoint at 10,000 operations (contract §9), tested in S3 |

## 7. Lead decisions on the open points (2026-12-20)

1. **Pilot kinds**: both; markdown document first through S1 to S5, then the whiteboard as S5b,
   before S6 (§2).
2. **Switch name**: `ATLAS_COLLAB_SESSIONS`, off by default, read at start.
3. **Engine location**: `src/collab/`, shared; S1's checks name `scripts/build-managed.mjs`,
   `managed-packaging` and `managed-shared-spec-staging`.
4. **Outside writes**: refused with 409 while a session is open, until milestone 4 (§3). This
   matches the owner's decision that an approval waits until editing stops.

## 8. Later items

Kept out of milestone 2 on purpose, so they are not lost:

- **Run-time drift detection** (lead decision 2026-12-20): no hash travels in frames for the
  pilot, so a client whose rebase drifts is corrected only at its next rejoin or page load (§6).
  A later item may add a text hash to each frame, with the client reloading the checkpoint on a
  mismatch; that is a contract addition (§3, §4) with its own test.
- **MCP writes in session order**: milestone 4 (§5, contract §6).
- **Offline editing past the one-hour operation log**:
  [DG-627](/Roadmap/DG-627-long-offline-editing-of/item.md) (contract §8).

# Citations

- [Real-time collaboration across Atlas assets](/Roadmap/DG-530-real-time-asset-collaboration/item.md).
- [Real-time collaboration design](2026-12-19-realtime-collaboration-design.md).
- [Collaboration service API and MCP contract draft](2026-12-20-collaboration-service-contract-draft.md).
- [Hosted events for the rest and read safety nets retired](/Roadmap/completed/DG-339-hosted-events-and-safety-nets/item.md).
- [Pilot acceptance](/Roadmap/DG-456-pilot-acceptance/item.md).
- [Long offline editing of shared drafts](/Roadmap/DG-627-long-offline-editing-of/item.md).
- [Managed configuration](../../../../server/managed/config.mjs).
- [Managed image build](../../../../scripts/build-managed.mjs).
- [Event stream](../../../../server/managed/event-stream.mjs).
- [Whiteboard operations](../../../../server/managed/whiteboard-operations.mjs).
- [Line diff](../../../../server/managed/line-diff.mjs).
- [Schema version](../../../../server/managed/schema-version.mjs).
- [Lock routes](../../../../server/managed/routes/locks.mjs).
- [Database roles](../../../../scripts/db-roles-managed.mjs).
- [Managed API schema](../../../../schema/managed-api.v1.json).
- [Managed policy](../../../../docs/managed-policy.md), [platform contract](../../../../docs/managed-platform-contract.md)
  and [MCP reference](../../../../docs/managed-mcp.md).
