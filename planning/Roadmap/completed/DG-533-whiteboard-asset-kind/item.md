---
type: "Roadmap Item"
title: "Whiteboard asset kind, source contract and lifecycle"
description: "Add a managed whiteboard kind: versioned exact YAML with stable object, frame, layout-cell and step IDs, server validation of geometry and references, revision preconditions, the ordinary lifecycle (create, find, search, move, tag, trash, restore, history, proposals, approval), and the shared scope and authorization contract every later slice uses; reachable through MCP core discovery and the opt-in whiteboard facade."
tags: ["roadmap", "DG-533"]
timestamp: "2026-12-07T14:15:06Z"
status: "done"
mcp: "in-item"
---

# Whiteboard asset kind, source contract and lifecycle

## Goal

Add a managed whiteboard kind: versioned exact YAML with stable object, frame, layout-cell and step IDs, server validation of geometry and references, revision preconditions, the ordinary lifecycle (create, find, search, move, tag, trash, restore, history, proposals, approval), and the shared scope and authorization contract every later slice uses; reachable through MCP core discovery and the opt-in whiteboard facade.

## Why it matters

A board must be a first-class governed asset before any editing, reuse or review surface can rely on it. Defining scopes (board, frame, layout, step, area, selection) and their authorization once keeps the editor, Documents, Stories, exports and MCP consistent.

## Milestones

- [x] Dialect and schema: whiteboard source with ordered objects, connections, frames, layouts with cell IDs, saved overview and ordered steps; parser, normalizer and validator with typed diagnostics and capacity limits
- [x] Hosted kind: create in ordinary folders, blank and approved starters, revisions with expectedRevisionId and etag, stale save rejected without losing the author's edits, a retried save answered from the retry ledger, history, proposals and approval
- [x] Find and search by title, tag and authored text; workspace listings show boards; permission-filtered (the asset picker leg moved to DG-540, see the log of 2026-12-06)
- [x] Shared scope contract: board, frame, layout, step, named area and drawn area scopes with stable addressing, one server-side authorization check and a part-level reference edge, reused by later slices
- [x] MCP: core find and guide return boards; opt-in whiteboards group with whiteboard contract, read (overview then paged objects), create, validate and write; contract, docs and reference updated; tool-list budgets held

## Scope

- Dialect: a `whiteboard` source with ordered objects, connections, frames, layouts with cell IDs, saved overview and ordered steps; style tokens (line style, pattern, color roles); capacity limits for object count, reference fan-out and nesting.
- Hosted kind: registration, creation in ordinary folders, blank and starter creation, exact-YAML revisions, `expectedRevisionId` and `etag` preconditions, history, proposals, approval, trash and restore.
- Stale and repeated saves, as the server really behaves (checked 2026-12-05): a stale save is refused with 412 (If-Match) or 409 (`expectedRevisionId`), and the body is only `{error, code, requestId}`. The server returns neither the head nor the author's edits; the client keeps them. The first-pass wording "returns the author's recoverable edits" was wrong and is removed. A repeated save is answered from the `idempotency_results` ledger only when it carries a retry key; without one the retry gets 412. The whiteboard save therefore always carries a retry key ([DG-534](/Roadmap/completed/DG-534-whiteboard-canvas-editing/item.md) for the browser, this item for MCP).
- Search and listings: title, tag and authored text indexed; permission-filtered results; picker eligibility.
- Shared scope contract: one addressing scheme and one server-side check for board, frame, layout, step, named-area and drawn-area scopes, used by later slices for links, embeds, comments, exports and MCP; and the part-level reference edge those slices write (today `reference_edges` holds document-level edges only).
- MCP: core `find` and `guide`; opt-in `whiteboards` group with the `whiteboard` facade (contract, read, create, validate, write) and a worked example in the guide.

### Model invariants

These hold for every later slice and for the study ([DG-532](/Roadmap/DG-532-whiteboard-editor-study/item.md) has no dependency on this item, so the invariants are the contract between the two). The study may ask to change one, with evidence, until the dialect milestone is ticked; after that a change is a dialect version.

1. Geometry is in board units, finite numbers with at most two decimals, on an unbounded plane with the origin inside it; negative coordinates are ordinary. Nothing in the source is in screen pixels, and zoom never changes stored values.
2. Every object, frame, layout, layout cell and step has an ID that is unique in the board, never reused after deletion within a revision chain, and unchanged by move, resize, restyle, regroup or reorder. Copies get new IDs.
3. Order is explicit: the object list is the z-order, the step list is the walkthrough order. No renderer infers order from coordinates.
4. A connector binds to an object ID and an anchor on it, never to coordinates of the bound object; an unbound end is a free point.
5. A frame owns nothing by containment alone: membership is an explicit list, so moving a frame moves its members and a tidy never changes membership silently.
6. A governed placement stores the asset ID, an optional part, the resolution (live or approved) and its box; it never stores derived content (title, preview, text) of the source.
7. Style is by role (line style, pattern, color role), never by literal color, so Light and Dark render from one source.
8. Presence, selection, viewport and undo history are never in the source.
9. The source is exact YAML: a save of unchanged content produces the same bytes, and comments and key order written by a person survive a tool write that does not touch them.
10. Capacity limits (proposal until the study measures them): 2,000 objects, 200 placements, 100 steps, 20 layouts with 48 cells each, nesting depth 4, source at most `MAX_ASSET_SOURCE_BYTES`.

## Dependencies

- None; can start now.

## Affected interfaces

Every seam below was read on 2026-12-05; line numbers are for orientation and will drift.

- **Registry:** one new entry in `ENTRIES` of `server/managed/asset-kinds.mjs` (lines 147 to 417; the header says a new kind is one more entry "unless the kind brings a new `format` or `compare` mode": this one brings both) and its mirror `ASSET_KINDS` in `src/managed/asset-kinds.ts` (a `Record<DocumentKind, …>`, so the build fails until every map has the kind) plus the `DocumentKind` union in `src/managed/guards.ts`.
- **Database:** a new migration after `129-…` that widens the kind check of `080-design-kinds-slots.sql` and `reference_edges_kind_check` of `078-story-kinds.sql`, and adds the part-level target to `reference_edges`.
- **Source validation:** `inspectContent` in `server/managed/content-compatibility.mjs` (switches on the registry `format`; an unknown format throws "Unknown managed content kind."). `server/managed/asset-validation.mjs`, named in the first pass, validates uploaded images and is not the seam.
- **Saves:** `prepareSave` in `server/managed/content-services.mjs` (If-Match, then `expectedRevisionId`, both re-checked in the transaction), `server/managed/preconditions.mjs`, the retry ledger (`retryFor`, `contentBinding` in `content-services.mjs`; MCP side `server/managed/mcp/retry-keys.mjs`). Kind-neutral today; the kind adds nothing here but tests.
- **Hard-coded kind lists that must learn the kind or be shown not to need it** (each is a line in the builder's checklist): `search-query.mjs` (`HIDDEN_KINDS`, `PART_TYPES`, `partLink`), `used-in-services.mjs` (`SOURCE_KINDS`), `restore-services.mjs`, `revision-digest.mjs`, `view-services.mjs`, `repositories/content.mjs`, `repositories/read-models.mjs`, `mcp/document-tools.mjs` (`WANTS`, `FIND_KIND`), `mcp/tools.mjs`, `mcp/kind-guide.mjs`, `mcp/authoring-capabilities.mjs`. There are 119 `kind === "<literal>"` checks in 37 server files; the builder greps them and lists each as "handles whiteboard" or "not reached".
- **Search:** `src/spec/search-fields.ts` (per-kind text extraction; a whiteboard branch for sticky, text, shape label, frame title and step caption) and `src/spec/search-parts.ts` (part rows; frames and steps become parts), `server/managed/search-text.mjs` (written in the save transaction, kind-neutral).
- **Scope addressing and links:** `partLink` in `server/managed/search-query.mjs` and the client grammar in `src/routes/use-hash.ts`. No link addresses a region today. This item adds `&frame=<id>`, `&object=<id>`, `&layout=<id>`, `&step=<id>`, `&area=<name>` and `&rect=<x>,<y>,<w>,<h>` (proposal for the spelling) and one server function that resolves a scope and checks the caller's read on the board.
- **MCP:** `server/managed/mcp/groups.mjs` (`TOOL_GROUPS`, `MEMBERS`: a tenth group `whiteboards`), `server/managed/mcp/budgets.mjs`, a new `server/managed/mcp/whiteboard-tools.mjs` modelled on `server/managed/mcp/story-tools.mjs` (verb facade, `etag` plus `expectedRevisionId`, text or at most 64 operations per write).
- **Contract and docs:** `schema/managed-api.v1.json` (the kind appears in 28 enums; `x-managed-mcp` tools), `docs/managed-platform-contract.md`, `docs/managed-mcp.md` (generated by `pnpm mcp:reference`), `docs/managed-repeated-requests.md`.
- **Create:** `src/home/create-dialog.tsx` (`CreateDialog`, kind toggle), `src/managed/document-kinds.ts` (`DOCUMENT_KIND_CHOICES`), `src/home/starters.ts` (`IMPLEMENTED_KINDS`), `src/managed/document-create-templates.ts` (a `loadWhiteboardTemplates` beside the three loaders), the folder "new" menu in `src/managed/menu-entries.tsx`.
- **Tests that pin kind lists and must be updated, not weakened:** `scripts/tests/managed-asset-kinds.test.mjs` (including its drift test over contract enums and migrations), `managed-asset-kinds-client.test.mjs`, `kind-icon-registry.test.mjs`, `managed-authoring-capabilities.test.mjs` (snapshot in the pack's fixtures; `inputSchemaHash` moves with any schema byte), `managed-mcp-guide.test.mjs` (its list of facades a text may name gains `whiteboard`), `db-suite-order.test.mjs`.
- **Callers that must keep passing:** every existing kind's create, save, search and copy suites; the default `tools/list` size test.

## Ownership

dialect-engineer for the source format and schema; platform-engineer for the hosted kind, scope checks and MCP.

## Settled decisions

- Whiteboard is a first-class governed asset. Desktop and tablet get full editing; phones read, explore and present (owner 2026-12-05).
- Simultaneous editing stays in [DG-530](/Roadmap/DG-530-real-time-asset-collaboration/item.md); this item works for one author at a time with revision preconditions. Workshop facilitation is a separate question.
- Presence, selection and transient viewport stay outside revision data; geometry and references are validated on the server; undo stays local.
- MCP discovery: core `find` and `guide` plus an opt-in `whiteboard` facade in a `whiteboards` group, within the tool-list budgets (owner 2026-12-05).
- Scoped share links, access changes and ordinary copies are available through MCP; sending sharing emails stays in Atlas (existing exclusion, owner 2026-10-11).

## Proposed defaults

Accepted as written by the owner on 2026-12-05; a change needs evidence and a log entry.

- First starters: blank, Architecture review and Decision board.
- Link spelling for scopes as listed under "Scope addressing and links".
- Capacity limits as listed in invariant 10.
- A ceiling for the `whiteboards` group's own `tools/list` size: 32 KiB (32,768 bytes), asserted in `managed-mcp-guide-size.test.mjs`. No opt-in group has an asserted ceiling today; the `stories` group, one facade, measures 31,040 bytes.

## Open decisions

- None.

## Acceptance (pass/fail)

Shared cast and fixtures (defined once in the [delivery plan](/Roadmap/plans/2026-12-05-whiteboards-plan.md), "Fixtures and cast"): **Author** (edit on the board's folder), **Reader** (read on the board, no access to the restricted source), **Outsider** (no access to the folder), **Admin**; boards `wb-small` (12 objects, 2 frames), `wb-representative` (100 objects, 20 placements, 8 steps) and `wb-stress` (500 objects, 50 images).

| # | Fixture | Actor and access | Action | Observable result | Proof |
| --- | --- | --- | --- | --- | --- |
| K1 | valid and invalid sources in `scripts/tests/fixtures/whiteboards/` (one file per diagnostic code) | n/a | Parse, normalize, validate | Each invalid file yields exactly its typed diagnostic with a path; each invariant 1 to 9 has one violating file | Unit (`src/spec` test) |
| K2 | `wb-small` with a hand-written comment and unusual key order | n/a | Parse and write back unchanged; then change one object's x | Bytes identical in the first case; only that line differs in the second | Unit |
| K3 | a source one object over each capacity limit | Author | Save | Refused with the capacity diagnostic naming the limit; nothing stored | Unit and DB suite `managed-whiteboard` |
| K4 | empty folder | Author; Reader; Outsider | Create a blank board and one from each starter | Author: 201 and the board lists in the folder. Reader and Outsider: refused, no row created | DB suite `managed-whiteboard` |
| K5 | `wb-small` | Author in two sessions | Session 2 saves, then session 1 saves with the old etag | 412 with body `{error, code, requestId}` only; head unchanged; exactly one new revision | DB suite |
| K6 | `wb-small` | Author | Save with a retry key; repeat the identical request | Second answer equals the first; one revision; a repeat with the same key and a different body is refused | DB suite (`managed-content-idempotency` extended) |
| K7 | `wb-small` | Author, then Admin revokes edit between prepare and commit (test seam in the suite, no environment switch in server code) | Save | Refused as for a reader; no revision | DB suite |
| K8 | `wb-small` in a folder Outsider cannot read | Outsider | Read by ID, search its sticky text, list the folder, resolve each scope link | Not-found on each; the refusal carries no title, ID echo beyond the request or geometry | DB suite, one assertion per surface |
| K9 | `wb-small` | Reader | Resolve board, frame, layout, step, named-area and rectangle scopes | Each resolves to the stored geometry; a scope naming a missing ID gives a typed "target missing" answer | DB suite |
| K10 | `wb-small` | Author | Proposal, approval, trash, restore, history list | Same results as for a diagram of the same folder policy | DB suite |
| K11 | seeded workspace | a fresh API key of Author | `find` with `kind: "whiteboard"` and with free text from a sticky | The board is returned with a link; Outsider's key gets nothing | `managed-mcp.test.mjs` and DB suite `managed-mcp` |
| K12 | `wb-representative` | Author's key, group enabled | `whiteboard` verb `read` twice (overview, then second page), `validate` with an invalid text, `write` with an old etag, `write` repeated after a dropped response with the same retry key | Overview then page 2; validate stores nothing; conflict names the live revision ID and says to read again; one revision after the repeat | `managed-mcp-whiteboard.test.mjs`, DB suite |
| K13 | registry | n/a | `tools/list` default; with `whiteboards`; server instructions; each guide section | Default at most 61,440 bytes in both eras with at least 2,000 bytes left; `whiteboards` group at most 32,768 bytes; instructions under 8,000 characters; sections at most 20 KiB; three-request cold start still reaches a result | `managed-mcp.test.mjs`, `managed-mcp-guide-size.test.mjs` |
| K14 | empty folder, Light then Dark | Author, pointer; then keyboard only | Create dialog: choose Whiteboard, name it, open, reload, find it in search and in the reference picker | Board opens empty with its editor shell; listed in search and picker with the whiteboard icon | Walk step `whiteboardCreateWalk` in `scripts/tests/managed-e2e-browser.mjs` |
| K15 | `wb-small` | Reader at 390×844 | Open the board link | Board renders read-only, pans and zooms by touch; no edit control exists | Same walk step, phone part |

- Bug-shaped checks (K5, K6, K7, K8): each test is shown to fail with the guard removed (revert only the non-test change, see the test fail, restore).
- No protected content in logs: the suite greps the server log of K8 for the board title and sticky text and finds neither.

Proof needed: unit (spec), DB (kind, revisions, retry, search, scope checks), MCP (contract, capabilities, guide size), walk step.

## MCP slice

- **Tool:** one facade `whiteboard` in a new opt-in group `whiteboards` (enabled with `tools_enable` or the `atlas-tool-groups` header, like `story`).
- **Verbs and arguments in this item:**
  - `contract`: no arguments; answers the dialect version, capacity limits, object types, scope grammar and operation list.
  - `read`: `documentId`, optional `revisionId`, `scope` (board by default), `cursor`, `limit`; first answer is the overview (title, counts, frames, steps, bounds, etag, head revision), later pages are objects in list order. Restricted placements appear as `{id, box, access: "restricted"}` and nothing else.
  - `create`: `folderId`, `title`, exactly one of `text` or `starter`, optional `retryKey`.
  - `validate`: `text`, or `documentId` with `operations`; stores nothing; answers diagnostics.
  - `write`: `documentId`, `etag`, `expectedRevisionId`, exactly one of `text` or `operations` (at most 64), optional `retryKey` (generated and returned when omitted, as `story` does). Operations in this item: `add`, `update`, `remove`, `reorder` for objects, frames and steps by ID.
- **Core:** `find` gains `whiteboard` in its kind enum (`FIND_KIND`); `guide` gains kind `whiteboard` for verbs `start` and `write` with one worked example.
- **Docs rows:** `docs/managed-mcp.md` gains the group row, the facade's verb table and the budget measurement, all regenerated by `pnpm mcp:reference`; `docs/managed-repeated-requests.md` gains the whiteboard save row.
- **Versions:** MCP contract next minor after the version on main at landing (4.33.0 on 2026-12-05); API contract next minor (1.66.0 on 2026-12-05). The builder reads both at landing; no number is reserved here.
- **Budget, measured 2026-12-05 with `managed-mcp-guide-size.test.mjs`:** default `tools/list` is 58,573 of 61,440 bytes (legacy-era definitions; about 170 more in the modern era), so about 2,700 bytes remain. This item spends from it only the enum value in `find` and the kind in `guide`: at most 300 bytes together, asserted in K13. The facade itself is outside the default list. The whole facade planned across all slices must fit the proposed 32,768-byte group ceiling; see the budget table in the delivery plan. If a later slice would exceed it, that slice moves verbs into a second opt-in facade instead of raising the ceiling.

## Interaction specification

This item's only screens are creation and the empty board.

- **Create dialog** (`CreateDialog`): the kind toggle gains "Whiteboard" after Story with the whiteboard icon; arrow keys move between kinds, Enter confirms. Starters show as cards (blank first). Creating shows the button's pending state; failure keeps the dialog open with the inline message "The whiteboard was not created. Try again." and focus on the button.
- **Empty board:** the editor shell with an empty dotted canvas and one centred hint in muted text: "Double-click to add a note, or pick a tool." The hint disappears on the first object and never returns for that board. Read-only viewers see "This whiteboard is empty." instead.
- **Loading:** the shell renders at once; the canvas shows a skeleton of three grey frames for at most the open budget, then content. No spinner over the whole page.
- **Error:** if the board cannot be read: "This whiteboard could not be loaded." with "Try again"; if the reader has no access the ordinary not-found page, with no board title.
- **Motion:** none beyond the dialog's standard open and close (`--duration-base`, 160 ms in Atlas; instant under reduced motion).

## Visual states

- Create menu lists Whiteboard beside the other asset kinds; a new board opens empty with the editor shell.

## Test / gate

`pnpm gate` while building, plus the database suites (`pnpm gate --db` or one named suite) and the walk steps (`pnpm gate --walk -- --only <step>`) the change reaches. When MCP tools, guides or skills change: `pnpm mcp:reference --check`, `scripts/tests/managed-contract.test.mjs`, `scripts/tests/managed-authoring-capabilities.test.mjs` and `scripts/tests/managed-mcp-guide-size.test.mjs`. `pnpm words:check` before READY. The full proof runs once, on merged main, by the test supervisor.

## Linked research

- [RS-40](/Research/RS-40-atlas-whiteboards/topic.md)
- RS-40 outputs: [Whiteboard concept](/Research/RS-40-atlas-whiteboards/outputs/2026-12-04-whiteboard-concept.md), [MCP concept](/Research/RS-40-atlas-whiteboards/outputs/2026-12-05-whiteboard-mcp.md)
