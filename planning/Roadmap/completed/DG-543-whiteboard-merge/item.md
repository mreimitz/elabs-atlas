---
type: "Roadmap Item"
title: "Whiteboard merge and consolidation"
description: "An authorized author merges one board into another in Atlas: a preview of transferred content and affected references, transfer with remapped IDs, updates of every active reference, and retirement of the source only when a transaction-time check finds no blocker; the process is resumable after partial completion."
tags: ["roadmap", "DG-543"]
timestamp: "2026-12-20T09:52:04Z"
status: "done"
depends_on: ["DG-541", "DG-542"]
mcp: "excluded: board consolidation runs only in Atlas, from preview through source retirement (owner 2026-12-04)"
---

# Whiteboard merge and consolidation

## Goal

An authorized author merges one board into another in Atlas: a preview of transferred content and affected references, transfer with remapped IDs, updates of every active reference, and retirement of the source only when a transaction-time check finds no blocker; the process is resumable after partial completion.

## Why it matters

Teams duplicate boards; consolidating them must not break documents, Stories, comments or links. This slice builds on proven copy, scoped reference indexing and approvals, so it comes last.

## Milestones

- [x] Preview lists transferred content, affected Document and Story consumers and blockers without protected metadata
- [x] Transfer reuses the copy remapping: overlapping coordinates, duplicate local IDs, layouts, images, groups and internal connectors; the target keeps its own identities
- [x] Reference updates for whole-board, frame and crop consumers, and for Stories through the scenes and documents they place (a Story names a board no other way yet); old links resolve safely; historical pins stay exact
- [x] Partial completion, hidden dependencies, permission changes and late references keep retirement pending; retry yields one set of imported objects and one retirement record
- [x] Managed contract records the merge exclusion; a contract test proves no MCP tool can start or advance a merge, and MCP reads resolve mapped links after one
- [x] Craft review: a named reviewer checks the preview, the progress and the pending-retirement states in Light and Dark before READY (no mock exists)

## Scope

- Merge preview, transfer, reference updates, transaction-time retirement and resumable recovery, in the Atlas UI only; the contract exclusion and MCP read behavior after a merge.
- Outside the first release: [DG-544](/Roadmap/completed/DG-544-whiteboard-launch-acceptance/item.md) does not wait for this item.
- **What does not exist today:** Atlas has no record that one asset replaced another and no link forwarding between assets (searched `server/managed/content-services.mjs` on 2026-12-05). The merge record, the ID map it keeps (source object and scope IDs to target IDs) and forwarding of old scoped links are new and belong to this item.
- **Stages, each a resumable server step with its own idempotency key:** 1 preview (reads only), 2 transfer (one board save on the target), 3 reference updates (one save per consumer the merging author can edit; the others are blockers), 4 retirement check and retirement (one transaction: no live consumer left, no held approval, permissions unchanged since preview), after which the source goes to trash with the merge record pointing at the target.

## Dependencies

- [DG-541](/Roadmap/completed/DG-541-whiteboard-review-recovery/item.md)
- [DG-542](/Roadmap/completed/DG-542-whiteboard-copy-export/item.md)

## Affected interfaces

Read on 2026-12-05.

- **Remapping:** `src/whiteboard/remap.ts` from [DG-542](/Roadmap/completed/DG-542-whiteboard-copy-export/item.md); the merge keeps its ID map.
- **Consumers:** `createUsedIn` in `server/managed/used-in-services.mjs` with part scopes and the unreadable count from [DG-541](/Roadmap/completed/DG-541-whiteboard-review-recovery/item.md); Story consumers through `getStoryConsumers`.
- **Consumer rewrites:** Document embed directives (DG-540) and Story scene references (DG-539) are rewritten through each consumer's ordinary save, so approvals, history and conflicts behave as for a hand edit. Pinned embeds keep their source revision and are not rewritten; the source's revisions stay readable after retirement for exactly those pins.
- **Approvals and history:** the approval and revision services in `server/managed/`; a consumer with a held approval is a blocker until it is decided.
- **New server parts:** a merge record table (a migration), merge routes for preview, start, resume and status, and forwarding of a retired board's scoped links through the ID map in the board read route.
- **Trash:** the existing trash flow; restoring a retired source from trash does not undo the consumers' rewrites and says so.
- **Contract:** new merge operations and a new entry under `x-managed-mcp.exclusions.excluded` in `schema/managed-api.v1.json`; see "Contract wording".
- **Docs:** `docs/managed-mcp.md` (the exclusion row), `docs/managed-platform-contract.md`.
- **Tests to add:** `scripts/tests/whiteboard-merge-plan.test.mjs`, DB suite `managed-whiteboard-merge`, walk step `whiteboardMergeWalk`, additions to `scripts/tests/managed-contract.test.mjs`.

## Ownership

platform-engineer for transfer, retirement and contract; experience-engineer for the preview and progress UI.

## Settled decisions

- Whiteboard is a first-class governed asset. Desktop and tablet get full editing; phones read, explore and present (owner 2026-12-05).
- Simultaneous editing stays in [DG-530](/Roadmap/DG-530-real-time-asset-collaboration/item.md); this item works for one author at a time with revision preconditions. Workshop facilitation is a separate question.
- Merge gets its own slice after copy, scoped reference indexing and approvals are proven, covering partial completion, hidden dependencies, permission changes, late references, resumability and transaction-time retirement checks (owner 2026-12-05).
- Board consolidation stays in Atlas from preview through source retirement; no MCP tool starts or advances it (owner 2026-12-04, RS-40 MCP concept). The managed contract records this exclusion with its date.

## Proposed defaults

- Imported content is placed to the right of the target's content with a gap of 200 units, inside one new frame named after the source board; nothing in the target moves.
- Only a person who can edit both boards and delete the source may start a merge.
- A merge that cannot retire stays "pending" without a time limit and can be resumed or abandoned; abandoning keeps the imported content and the rewritten consumers and leaves the source alive.
- Old scoped links to a retired source answer with the target's equivalent scope for readers of the target, and not-found for everyone else.

## Open decisions

- None.

## Contract wording

Written so `scripts/tests/managed-contract.test.mjs` can enforce it (entry keys, existence of each operation, no tool reference and the pinned date map are checked today).

- A new `excluded` entry: `family: "whiteboard-merge"`, `decided: "2026-12-04"`, `decision` naming the owner decision of 2026-12-04, a `reason` saying that board consolidation runs only in Atlas from preview through source retirement, and `operations` listing every merge operation (preview, start, resume, abandon, status).
- The pinned family-date map in the test gains `"whiteboard-merge": "2026-12-04"` in the same commit.
- **New assertion:** every contract operation whose path lies under the merge route prefix is listed in that entry. A merge operation added later cannot stay outside the exclusion unnoticed.
- The exclusion can only be recorded once the operations exist, so it lands with this item's server routes, not before. Until then the item's `mcp:` field carries the decision.
- Fail-without-fix proof: add a test-only tool that references the start operation, and separately a merge operation missing from the list; the test fails in both cases.

## Acceptance (pass/fail)

Shared cast and fixtures (defined once in the [delivery plan](/Roadmap/plans/2026-12-05-whiteboards-plan.md), "Fixtures and cast"): **Author** (edit on the board's folder), **Reader** (read on the board, no access to the restricted source), **Outsider** (no access to the folder), **Admin**; boards `wb-small` (12 objects, 2 frames), `wb-representative` (100 objects, 20 placements, 8 steps) and `wb-stress` (500 objects, 50 images).

Extra fixtures: `wb-src` (a layout, an uploaded image, a group, an internal connector, 3 steps, object IDs that collide with the target's, geometry overlapping the target's) and `wb-dst`; consumers of `wb-src`: `doc-whole`, `doc-frame`, `doc-crop`, `doc-pinned`, `story-excerpt`, and `doc-hidden` (the merging author cannot read it); a comment anchored on an object of `wb-src`.

| # | Fixture | Actor and access | Action | Observable result | Proof |
| --- | --- | --- | --- | --- | --- |
| J1 | plans built from consumer lists with blockers | n/a | Build the stage plan and the ID map | Stages in order; each blocker typed; the map is total for objects, frames, layouts, steps | Unit `whiteboard-merge-plan.test.mjs` |
| J2 | all of the above | Author (edit on both) | Open "Merge into another whiteboard", choose `wb-dst` | The preview counts objects, lists the five readable consumers by name and "1 place you cannot open" as a blocker; nothing is written | Walk `whiteboardMergeWalk`; DB suite `managed-whiteboard-merge` |
| J3 ◆ | same | Author | Inspect the preview response | No ID, title or folder of `doc-hidden` anywhere in it | DB suite |
| J4 | without `doc-hidden` | Author | Run the merge | `wb-dst` keeps every own ID and position; the imported frame holds the source content, still editable, with layout, image, group and connector intact | DB suite and walk |
| J5 | same | Reader of the consumers | Open each consumer after the merge | Whole, frame, crop and Story excerpt show the same content from `wb-dst`; Story order unchanged; `doc-pinned` shows the exact pinned source revision | Walk; DB suite |
| J6 | same | Reader | Open an old scoped link to `wb-src`; open the comment | The link lands on the equivalent scope in `wb-dst`; the thread is on the mapped object | Walk |
| J7 ◆ | same | Outsider of `wb-dst` who could read `wb-src` | Open the old link | Not-found; no title of `wb-dst` | DB suite |
| J8 ◆ | a consumer with a held approval | Author | Run the merge | Transfer and the other rewrites done; status "Waiting"; the source is still alive and readable; after the approval is decided, "Resume" retires it | DB suite and walk |
| J9 ◆ | same | Author; Admin | Admin removes Author's delete right on the source between preview and retirement | Retirement refused at transaction time; status "Waiting" with the reason; nothing is undone | DB suite |
| J10 ◆ | same | another author | Embeds `wb-src` in a new Document after the preview | Retirement finds the late reference and stays pending, naming it if readable | DB suite |
| J11 ◆ | same | Author | The response of the transfer step is aborted; "Resume"; then the whole merge is started again by a double click | One set of imported objects, one rewrite per consumer, one retirement record, one audit entry per stage | DB suite `managed-whiteboard-merge` |
| J12 | same | Reader of `wb-src` only; Author with read on `wb-dst` only | Try to start a merge | Refused on the server; the menu entry is absent | DB suite; walk |
| J13 | the contract | n/a | Run the contract test | The assertions of "Contract wording" hold | `managed-contract.test.mjs` |
| J14 ◆ | the contract with the two planted changes | n/a | Run the contract test | Fails for each | Planted regression, quoted in READY |
| J15 | after J4 | Author's key | `whiteboard read` of `wb-src` by ID and by old scoped link; list tools | Reads answer the mapped target scope; no tool or verb mentions merge | `managed-mcp.test.mjs`, DB suite `managed-mcp` |
| J16 | same, Dark, keyboard only | Author | Run J2 and J4 with the keyboard | Same results; focus lands on the status after each stage | Walk |

- Bug-shaped checks (marked ◆) each carry fail-without-fix proof: revert only the non-test change, see the test fail, restore, see it pass; the READY message quotes both results.

Proof needed: unit (plan, map), DB (transfer, retirement, resumability, access), walk step `whiteboardMergeWalk`, contract test with planted regressions, MCP negative test.

## Interaction specification

Tokens, components, save states and the base keyboard map are those of [DG-534](/Roadmap/completed/DG-534-whiteboard-canvas-editing/item.md); only what this item adds is written here. Every transition is instant under reduced motion.

No mock exists for this item.

**Entry:** "Merge into another whiteboard…" in the board menu, shown only to a person who may edit and delete this board.

**Step 1, choose the target:** the shared picker limited to whiteboards the person can edit.

**Step 2, preview** (dialog "Merge whiteboards"): a summary line ("{n} items will move into {target}."), three lists: "Will be updated" (consumers by name and kind), "Stays as it is" (pinned references, with "Pinned references keep showing the version they were pinned to."), and "Needs attention" (blockers, each with its reason: "Waiting for approval", "You cannot edit this document", "{n} places you cannot open"). The primary button reads "Merge" when there is no blocker and "Merge and wait" when there is one, with the explanation "The original whiteboard stays until everything is resolved." Buttons: "Cancel".

**Step 3, progress:** the dialog shows four rows (Move content, Update references, Check, Retire original), each with a state icon and text: waiting, running, done, needs attention. It can be closed; the merge continues and the board shows a banner.

**Banner on the source and the target while pending:** "This whiteboard is being merged into {target}." (on the target: "Content from {source} was merged in. The original is not retired yet.") with "View status", and for the starter "Resume" and "Stop merging". "Stop merging" asks: "Stop merging? Moved content and updated references stay; the original whiteboard is kept."

**Done:** toast "Merge complete. {source} was moved to the trash." The source's old links lead to the target.

**Errors:** a failed stage shows "This step could not be completed. Nothing was lost." with "Try again".

**Keyboard:** the dialog's lists are ordinary lists; focus moves to the status row that changed; live changes are announced politely.

**Phone:** the entry is not offered under 600 px width; the banner is shown.

## Visual states

- No mock exists for merge. The interaction specification above describes every state; the craft review captures each in Light and Dark and those captures become the reference.

## Test / gate

`pnpm gate` while building, plus the database suites (`pnpm gate --db` or one named suite) and the walk steps (`pnpm gate --walk -- --only <step>`) the change reaches. When MCP tools, guides or skills change: `pnpm mcp:reference --check`, `scripts/tests/managed-contract.test.mjs`, `scripts/tests/managed-authoring-capabilities.test.mjs` and `scripts/tests/managed-mcp-guide-size.test.mjs`. `pnpm words:check` before READY. The full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-40](/Research/RS-40-atlas-whiteboards/topic.md)
- RS-40 outputs: [Whiteboard concept](/Research/RS-40-atlas-whiteboards/outputs/2026-12-04-whiteboard-concept.md), [MCP concept](/Research/RS-40-atlas-whiteboards/outputs/2026-12-05-whiteboard-mcp.md)
