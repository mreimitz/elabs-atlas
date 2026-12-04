---
type: "Research Output"
title: "Atlas Whiteboard MCP concept"
description: "Whiteboard authoring, reuse, presentation and lifecycle parity through Atlas MCP, with consolidation and sending sharing emails in Atlas."
tags: ["research", "output", "RS-40"]
timestamp: "2026-12-04T23:07:56Z"
status: "review"
---

# Atlas Whiteboard MCP concept

## Owner decisions and success criteria

Every Whiteboard action available in Atlas is in scope for MCP at the same permission
level. This includes authoring, organization, reuse, presentation, sharing and review,
recovery, and export. The owner confirmed two UI-only workflows. Board consolidation
stays in Atlas from preview through source retirement. Sending sharing emails follows
the existing Atlas rule. Scoped share links, access changes, ordinary copies and
individual content edits are available through MCP.

Find a relevant board, inspect the part it needs, and link to the exact place in Atlas.
With author access, create or edit a draft using native objects, the same Atlas assets an
editor can place, and the same walkthrough that the Story player uses. Check the result
visually and hand it to a person for review. A walkthrough, area or frame created through
MCP must work in the browser, a Document embed and a Story scene through the same saved
revision and authorization model.

## Existing contract and research findings

- Discovery already goes through `find`. Its `search` verb finds readable assets and
  text. Its `parts` verb supplies referenceable targets. The managed kind registry,
  core guide and search selectors need to learn about Whiteboards together. The
  `story` facade already has a contract lookup, bounded ordered operations, dry runs,
  revision checks, rendering and readiness reports. Current Story MCP rendering covers
  slide images. Native Whiteboard scene rendering requires a planned extension.
- The current Used in adapter filters consumers by kind and by the caller's access.
  Whiteboard target scopes and Story and Whiteboard consumers must be added. A filtered
  Used in response cannot prove a source is safe to retire.
- External developer references show two useful patterns. One begins with a small
  spatial search result and retrieves just the relevant canvas content. Another
  pairs a structural outline of a selection with its screenshot. Use these as two
  complementary reads. Atlas needs stable object, asset, scope and revision identities
  in its structured results so clients can refer to an exact stop and edit narrowly.
- The checked-in size test measured 14 core definitions at **58,573 bytes** for the
  tool list payload. The full JSON-RPC response must fit **61,440 bytes** in both
  protocol eras. That leaves less than 2,867 bytes before the transport envelope.
  The existing Story facade alone measured 31,040 bytes in its group. Details about
  styles, geometry and pen commands belong in the Whiteboard contract and guide
  retrieved on demand.

## Surface and product decisions

| Option | Trade-off |
| --- | --- |
| One `whiteboard` facade in an opt-in `whiteboards` group | Recommended. This follows Story discovery, makes board operations easy to find together and adds only small search and guide changes to core. Cached clients must relist or reconnect. |
| Extend generic Document and diagram authoring tools | Fewer new names. Mixing text, diagrams and spatial edits in those contracts adds branches to client schemas and requires owners of existing clients to accommodate new behavior. |
| Put individual Whiteboard tools in core | Easier immediate listing. A full canvas schema would exceed the current headroom and make every client load commands it may never use. |

Use typed canvas operations and scoped reads for the approved parity requirement.
Each GUI action maps to the same command or service where there is one, with equivalent
inputs for device interaction. Clipboard contents become text or image inputs. An explicit
object set or rectangle replaces selection gestures. A step ID or camera rectangle
expresses a viewing action. Clients own their local interaction state and use the same
saved results, routes and revisions. Keep exact YAML as the managed revision format and
use the governed history path for exact-source reads when authorized.

## Proposed tool contract

Names and result shapes are for review. Reuse Atlas facade dispatch, error envelopes,
policy, revision services and the existing hosted HTTP adapters. Browser and MCP writes
use the same validator and persistence rules. Give tools schema-checked inputs and
structured results with the existing text fallback for clients that need it.

| Entry | What it does |
| --- | --- |
| Core `find` and `guide` | Search by Whiteboard title, tag or authored content. Return readable boards and parts and canonical link or reference syntax. The guide points to the group, its contract and a worked example. Use the existing key preference or request header and relist as the client requires. Listing preference carries no extra access. |
| `whiteboard contract` | Return the supported schema version, objects, operations, selectors, style tokens, validation codes and capacity limits. Advertise the kind and implemented operations in authoring capabilities. Keep large schema sections addressable separately. |
| `whiteboard read` | Start with an overview of board bounds, frames, layouts, named areas and ordered walkthrough stops. Request a page of objects by ID, container, type, or scope. Return canonical links, the resolved board revision and publication when applicable, editable status, and a draft ETag when authorized. |
| `whiteboard create`, `validate`, `write` | Create a draft in an authorized folder. Validate a proposed initial revision or edit without saving. Apply an ordered batch using `expectedRevisionId` and `etag`. Reuse policy checks in dry runs, return diagnostics by operation and item, and commit accepted changes as one new revision. |
| `whiteboard render`, `export` | Use the hosted renderer to preview an exact board view in Light or Dark. Support board, frame, area, selection and step scopes as the UI offers them. Reuse the export service for scoped PNG and ordered PDF. Return the exact scope and revision with an authorized, expiring artifact link. |
| Existing shared tools | Use the current media, history, approval, sharing, copy, comment and activity tools where they already implement the same action. Extend their typed Whiteboard arguments and results where scope is new. Use the specific canvas service for scope-level operations the shared tool cannot express. |

Put board-aware discovery in shared asset listing and search, including reference parts.
Reuse existing history, proposals, sharing, tags, comments and Used in. Adapt their kind
and scope dispatch and test them against a board. Equivalent media workflows use existing
staged upload or Image asset creation and authorized media attachment. Adapt the existing
public-image import service where supported. Its result is an asset or board-scoped media
handle under Atlas authorization. Provide typed data entry for media, text and ink. The
browser owns keyboard shortcuts, clipboard access, pointer gestures and private viewport
state.

### UI action coverage

| UI job | MCP equivalent |
| --- | --- |
| Choose a starter or manage a board | Start a blank or approved starter board. Find, list, open, rename, move, tag, trash or restore through the governed asset lifecycle. |
| Add content from the toolbar, quick menu, Explorer or clipboard | Apply the same placement commands with explicit coordinates, asset and part IDs, or a layout cell ID. Run connected creation and paste-as-stickies with the same preview and result. Stage images by bytes or public image link, then attach, crop, resize, replace or remove them. |
| Select, arrange and style | Resolve a selection by IDs or rectangle using the same membership rules. Apply multi-object edit, resize, group, frame, duplicate, align, distribute, tidy, order, lock or delete in one batch. Support named color roles, permitted styling and board grid and guide settings. Use the same constraint and snapping calculations for operations that request them. |
| Draw, correct and erase | Supply stroke data with brush, stroke width, color and optional pressure. Apply the shared Smart assist fit for supported lines and shapes, preserve the raw stroke when the UI can recover it, and erase eligible strokes by ID or evaluated selection. |
| Walk or present the board | Create, edit, reorder, preview and delete steps. Read the same captions, camera bounds and ordered navigation targets for standalone playback and Story. Step forward or back, jump to a step, explore a selected scope and resolve a return to the active stop. Provide canonical presentation and audience links through the existing Story facilities. Each client holds its active camera and playback position. |
| Review, approve or share | Return scoped links and effective audience access using the shared authorization checks. Manage board access through shared tools. Support anchored threads, replies, resolve, reopen and reattach, plus lock, history, proposals and authorized approval or publication. Exercise each action with the same actor in UI and MCP. |
| Undo, restore or copy | Preserve dry-run and preview before save. The client can cancel or undo an unsaved edit batch. After save, use a revision-checked inverse or selective recovery with dependency diagnostics, and allow reapplying the edit. Reuse whole-board copy and support independent frame or selection copy across boards with new local IDs. |
| Export | Preview and export the same frame, scope or selection to PNG, and render authored frames or steps to ordered PDF with the same titles and theme. |

Atlas's asset access dialog handles sharing email delivery under the existing
managed contract exclusion. Include that behavior in the release coverage review.
Image and export access uses the existing artifact link and media conventions.

### Scoped reads, references and playback

- Support the board overview, a frame or saved area, a drawn rectangle, and a stable
  walkthrough step or ordered excerpt. Object reads may also select explicit IDs. Match the
  browser's available embed scopes and distinguish read filters from shareable embed scopes.
  Use finite board coordinates, a bounded query, a compact default page and an opaque
  cursor tied to the actor, resolved revision, policy context and original query. Report
  truncation and continuation explicitly. Reauthorize on every page.
- Resolve revision live, revision pinned, publication live and publication approved using
  the shared resolver. A page sequence stays on the initial board revision even while the
  board is edited. The result discloses which revision was read and when access changes
  require the client to start a new read. Shareable links and references use existing Atlas
  identity and pinning conventions. An embed scope constrains composition.
- Extend the canonical Document directive and its existing write and validation path.
  `find parts` returns valid selectors and examples for the board. Render the selected
  content in the API, Document UI, export and Story under the same rules. On the Story
  side, extend scene reference validation and supported editing operations where needed.
  Reuse story readiness to diagnose unavailable scopes, inaccessible dependencies, and
  broken step targets. A zero-step board presents its overview. A board with three steps
  yields three navigable beats in authored order before the Story advances. Reverse,
  direct jump, captions and approved reference handling stay in the Story adapter.
- Return a viewer-safe projection of asset tiles and image status. Users allowed to see
  the board alone can read its own content and navigate its steps with a neutral
  placeholder at an unavailable tile. Apply the same protection to its underlying
  identifier, source title, text and image in previews, errors, crops, cursors, search
  results, pin inspection and export. Author access to the board and access to its nested assets
  are evaluated separately. Exact-source output is available only when its disclosure is
  authorized. Typed edits to other objects preserve opaque references on the server.
  Changes that remove or touch a protected reference use the same action policy as in
  the editor. Board text, captions and filenames returned to a client are user data.

### Write what the browser can show

- Use operations with explicit fields for adding notes, text, shapes, connectors, ink,
  images and Atlas asset tiles. Include move, resize, rotate where supported, reorder,
  lock, group, ungroup and delete. For frames and Grid, Bento, Card and Card grid layouts,
  support membership, cell assignment, sizing and spans. Apply typed operations for
  style changes, aliases within the batch, named areas, and add, edit, remove and reorder
  walkthrough steps. Reuse computed layout boxes, attachment rules and anchor validation.
- Style inputs use the same adaptive Light and Dark roles and the same object-specific
  bounds as the editor. The [line style contract](2026-12-05-whiteboard-line-styles.md)
  covers changing the board default, setting or clearing selected object overrides, and
  reading authored and resolved line styles and patterns. Pen inputs use the saved stroke
  or recognised shape representation
  with the supported widths, style and normalized geometry. Browser Smart assist and snap
  gestures resolve to editable geometry. Optional alignment actions, when exposed, use
  the same layout command as the UI. Bulk creation and resizing use stable IDs. Per-batch
  aliases support connecting items and focusing a newly added frame before the final IDs
  are assigned.
- Validate the final graph and its dependency budget before committing. Treat an invalid
  batch as a unit and report the operation index, item and field when safe to disclose.
  Stale saves return Atlas's precondition failure and let the client reread and reapply
  the narrow edits. A dry run creates no revision or attachment and generates no active
  review side effects. Reserve authoritative ID mappings for committed work.
- Follow Atlas's Personal draft and proposal rules for changes affecting Public. Reuse
  the existing guarded live-edit policy where applicable. Reuse the proposal and approval
  tools for ordinary board publication. Display verified asset titles in approval prompts
  per the existing MCP convention. Implement documented retry semantics for all writes,
  with replay for the same keyed request, a conflict for different inputs under the
  same key, and current authorization on any replay that exposes protected state.
  Respond to bounded work with the existing actionable capacity and retry guidance.

### Consolidation stays in Atlas

Record the owner decision as a contract exclusion for the merge family with the
associated hosted operations. Verify merge-specific preview, preparation, run status,
completion and retirement are reachable only through the authorized Atlas workflow.
Shared MCP copy, write, approve and trash services still authorize ordinary actions.
Merge-held changes and the retirement transition require merge workflow authority.

Readers using an old reference or archived pin over MCP see the same outcome as in
Atlas. An approved historical pin resolves the retained source revision under current
access rules. An eligible old link resolves the mapped scope on the surviving board
after both access checks. Used in and current board reads show authorized current
references after the merge.

## Example journey

1. Find the architecture diagram and the rollback runbook through `find` and resolve
   the runbook's relevant part. Discover `whiteboard` and fetch its contract.
2. Create a migration review draft. Preview and apply an ordered edit batch with two
   frames, a bento layout, asset placements, risk stickies, a connector and three
   steps. Use the returned stable IDs to render the rollback area and verify the draft.
3. Submit the board for approval through the ordinary proposal flow. Use canonical
   scope selectors to feature only the rollback area in a Document. Add the approved
   board to a Story scene, then check readiness and the three inherited beats. A
   reviewer can open each authoring and presentation target at the same saved view.

## Delivery and proof

Schedule MCP alongside each relevant hosted slice. Keep the shared kind, schema,
selectors, resolution and revision behavior usable by all three entry points. Deliver
Story support with the native scene and Document reuse with the embed resolver. Map
each in-scope UI action and hosted operation to an existing tool or a Whiteboard verb
before freezing the source schema. Mark hosted Whiteboard capability slices
`mcp: "in-item"` at roadmap intake. Record the dated owner exclusion for the
merge operations in the rollout item and the managed contract.

| Acceptance slice | Observable proof |
| --- | --- |
| Discover and inspect | A fresh key can find a board and learn where to enable board authoring. A client can read an overview, one frame and a second page. On the concept's 100-object, 20-placement, eight-step fixture, scope reads and previews meet the measured limits set for release, including under a narrower reader's permissions. |
| Create and verify | Create a draft from a diagram, runbook and image. Arrange them with notes, resized objects, a grid and a connector, then add three steps. Open the resulting exact revision in Atlas, compare geometry and captions, and render both themes. |
| Review and reuse | Start from an approved board, save a Personal draft and propose it. Insert the whole board, a two-step excerpt and a crop in a Document. Add the board to a Story, advance through each step, and compare live and approved versions after a source updates. Test browser, MCP, Pages and relevant exports. |
| Handle stale and failed operations | Submit a failed batch, a dry run, a conflicting edit and a retry after losing the response. Verify zero partial changes, no duplicate assets or revisions, and actionable diagnostics. Revoke access between read pages, before a render link is fetched and before a write result is replayed. Verify there is no metadata or image leak. |
| Verify parity and both UI-only flows | For each in-scope UI job, execute its equivalent over MCP with authorized and restricted actors. Compare saved state, diagnostics, artifacts or viewing targets. Run a merge in Atlas, then check that ordinary MCP reads resolve mapped links and preserved historical pins. Verify the MCP registry excludes merge and sharing-email operations, and shared tools cannot advance a merge or trigger an email send. |
| Ship and operate the contract | Validate OpenAPI and the generated MCP tool reference and guides. Run real `tools/list` and calls in modern and classic modes, within the 61,440-byte default list, 8,000-character initialization guidance and 20 KiB per guide section limits. Preserve the three-request core cold start through a useful discovery result. Check group discovery in a client that caches tool lists. Cover repeated writes in the contract audit. Log duration, payload size bands, diagnostic codes and retry outcomes without board text, media URLs or protected dependency detail. |

Client proof should cover an actual supported MCP host as well as transport tests with fake
adapters. Verify managed PostgreSQL persistence and restart recovery for ledger entries,
authorized render and export with representative readers, and the documented browser
journey. Current evidence is a checked-in contract audit and baseline tests. Board tools,
limits, native scene rendering and the merge boundary still need implementation and proof.

# Citations

- [Atlas Whiteboard concept](2026-12-04-whiteboard-concept.md) and
  [interaction concept](2026-12-04-whiteboard-interaction-concept.md).
- [Hosted MCP contract](../../../../docs/managed-mcp.md) and
  [managed API schema](../../../../schema/managed-api.v1.json).
- [Story MCP adapter](../../../../server/managed/mcp/story-tools.mjs),
  [find and Document tools](../../../../server/managed/mcp/document-tools.mjs) and
  [Used in services](../../../../server/managed/used-in-services.mjs).
- [Managed platform reference and Story contracts](../../../../docs/managed-platform-contract.md)
  and [repeated writes](../../../../docs/managed-repeated-requests.md).
- [Group registry](../../../../server/managed/mcp/groups.mjs),
  [MCP budgets](../../../../server/managed/mcp/budgets.mjs),
  [guide and size tests](../../../../scripts/tests/managed-mcp-guide-size.test.mjs) and
  [transport tests](../../../../scripts/tests/managed-mcp.test.mjs).
- External protocol and canvas developer references are recorded in ignored local
  research evidence.
