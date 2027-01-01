---
type: "Roadmap"
title: "Whiteboards: delivery order, dependencies and launch gates"
description: "Delivery order of DG-532 to DG-545 (editor study, the whiteboard kind, canvas editing, precision and line styles, ink, media and clipboard, asset placement, layouts, review and recovery, walkthrough and Story, Document embeds, copy and export, launch acceptance, merge), the reasons for the order, shared fixtures and cast, the MCP budget, the risk register, launch gates traced to fixtures and budgets, and the settled, proposed and open decisions."
tags: ["roadmap", "plan"]
timestamp: "2027-01-01T17:40:00Z"
status: "planned"
---

# Whiteboards

**Place in the order (owner decisions 2027-01-01):** Of this plan DG-532 is open; it runs with live editing in round 2, lane C. See the [implementation plan](2027-01-01-implementation-plan.md).

The owner asked for Atlas Whiteboards as a first-class governed asset and settled the product scope on 2026-12-04 and 2026-12-05. This plan orders fourteen items allocated by the bundle's tool. Nothing here is shipped; every item is `planned`.

The plan was hardened on 2026-12-05 against the code on main: every item now names the functions it extends, what does not exist yet, executable acceptance lines, an interaction specification and its MCP slice. The order changed in four places; the reasons are under "Why the order changed".

Research: [RS-40](../../Research/RS-40-atlas-whiteboards/topic.md), in particular the [concept](../../Research/RS-40-atlas-whiteboards/outputs/2026-12-04-whiteboard-concept.md), [interaction concept](../../Research/RS-40-atlas-whiteboards/outputs/2026-12-04-whiteboard-interaction-concept.md), [media and precision](../../Research/RS-40-atlas-whiteboards/outputs/2026-12-04-whiteboard-media-and-precision.md), [line styles](../../Research/RS-40-atlas-whiteboards/outputs/2026-12-05-whiteboard-line-styles.md), [MCP concept](../../Research/RS-40-atlas-whiteboards/outputs/2026-12-05-whiteboard-mcp.md) and [editor launch acceptance](../../Research/RS-40-atlas-whiteboards/outputs/2026-12-05-whiteboard-editor-acceptance.md).

## Delivery order

| Level | Item | Needs | What it delivers | MCP |
| --- | --- | --- | --- | --- |
| 1 | [DG-532](../DG-532-whiteboard-editor-study/item.md) Editor study and foundation decision | none | Versioned fixtures, the timing harness, a measured baseline on a named desktop and tablet, the editor foundation, fixed thresholds. | n/a |
| 1 | [DG-533](../completed/DG-533-whiteboard-asset-kind/item.md) Whiteboard kind, source contract and lifecycle | none | Exact-YAML board with stable IDs, revisions, search, lifecycle, the scope grammar, the part-level reference edge and the opt-in MCP group. | in-item |
| 2 | [DG-534](../completed/DG-534-whiteboard-canvas-editing/item.md) Canvas editing: objects, selection, undo and saves | DG-532, DG-533 | Objects, selection, groups, frames, connectors, undo and redo, the save loop with in-session recovery. | in-item |
| 3 | [DG-545](../completed/DG-545-whiteboard-precision-line-styles/item.md) Precision and line styles | DG-534 | Snapping, guides, exact dimensions, Clean and Sketch, patterns, Add connected item, Tidy selection. | in-item |
| 3 | [DG-535](../completed/DG-535-whiteboard-ink/item.md) Ink and Smart assist | DG-534 | Pen, brushes, width, colors, whole-stroke erase, Smart assist. | in-item |
| 3 | [DG-536](../completed/DG-536-whiteboard-media-clipboard-quick-actions/item.md) Images, clipboard and quick actions | DG-534 | Board-owned media, drops, paste, Paste as stickies, public image link import, quick actions. | in-item |
| 3 | [DG-537](../completed/DG-537-whiteboard-asset-placement/item.md) Governed asset placement | DG-534 | Picker, Explorer drops, readable tiles, live and approved, placeholders, placement edges. | in-item |
| 3 | [DG-538](../completed/DG-538-whiteboard-layouts/item.md) Layout containers | DG-534 | Grid, Bento, Card, Card grid on one geometry model. | in-item |
| 3 | [DG-541](../completed/DG-541-whiteboard-review-recovery/item.md) Review and recovery | DG-534 | Scoped links, anchored comments, Used in for board scopes, durable recovery, compare, selective restore. | in-item |
| 4 | [DG-539](../completed/DG-539-whiteboard-walkthrough-story/item.md) Walkthrough and Story scene | DG-537, DG-538 | One walkthrough per board, native Story scene, thumbnails, Story PDF. | in-item |
| 5 | [DG-540](../completed/DG-540-whiteboard-document-embeds/item.md) Scoped references in Documents | DG-539, DG-541 | Whole board, step, excerpt or area embeds with live and pinned reads; the real-consumer proof of Used in. | in-item |
| 5 | [DG-542](../completed/DG-542-whiteboard-copy-export/item.md) Copy and scoped export | DG-539 | Board and frame copy, the shared remapping, scoped PNG and ordered PDF, the Whiteboard export exception over MCP. | in-item |
| 6 | [DG-544](../completed/DG-544-whiteboard-launch-acceptance/item.md) Launch acceptance | DG-535, DG-536, DG-540, DG-541, DG-542, DG-545, DG-382, DG-291 | First-release proof on the integrated hosted build and the paired study. | n/a |
| 7 | [DG-543](../completed/DG-543-whiteboard-merge/item.md) Merge and consolidation | DG-541, DG-542 | Merge in Atlas only, resumable, with transaction-time retirement. After the first release. | excluded |
| 8 | [DG-567](../completed/DG-567-whiteboard-stale-proposal-combine/item.md) Combine a stale proposal | DG-533, DG-543 | Combine a stale Public proposal with the current board in Atlas; MCP keeps refusing it. Added when DG-533 retired (owner decision 2026-12-05). | excluded |

```text
DG-532 --+
         +-> DG-534 -+-> DG-545 ---------------------------------+
DG-533 --+           +-> DG-535 ---------------------------------+
                     +-> DG-536 ---------------------------------+
                     +-> DG-537 -+                               |
                     +-> DG-538 -+-> DG-539 -+-> DG-540 ---------+-> DG-544 (launch)
                     +-> DG-541 -------------|--^   |            |
                     |                       +-> DG-542 ---------+
                     +-> DG-541, DG-542 ----------------------------> DG-543 (merge, later)
(DG-382 render service on hosted, DG-291 Present mode) ---------------> DG-544
```

DG-532 and DG-533 start in parallel. Six items can run in parallel once DG-534 lands. Simultaneous editing stays in [DG-530](../DG-530-real-time-asset-collaboration/item.md) and does not gate this plan. HTTP load measurement reuses [DG-62](../DG-62-performance-harness/item.md); frame timing needs the new script of DG-532.

## Why the order changed

| Change | Evidence | Effect |
| --- | --- | --- |
| DG-534 split; [DG-545](../completed/DG-545-whiteboard-precision-line-styles/item.md) is new | DG-534 carried seven milestones across two concerns: the object model with its save loop, and precision, styles and arrangement. Every level-3 item needs only the first. | Ink, media, placement, layouts and review start one item earlier; precision gets its own acceptance and craft review. |
| DG-533 stays independent of DG-532 | The study chooses how the canvas is drawn; the stored format, IDs, revisions and access are the same for all three candidates. DG-533 now lists ten model invariants the study must respect (for example: geometry in board units, stable IDs, no renderer state in the source). | Both still start at once, with the coupling written down instead of assumed. |
| DG-541 moved before DG-540 (`depends_on` DG-540 became DG-534) | Comments, scoped links, durable recovery, compare and restore use nothing from Stories or Documents. Used in reads the part-level edge defined in DG-533 and is proven with seeded edges. | Review and recovery arrive four levels earlier; DG-540 depends on DG-541 and carries the browser proof with a real Document consumer. |
| DG-539 no longer depends on DG-291 (Present mode, active) | The scene adapter contract DG-539 needs shipped with DG-289 and is on main (`src/story-player/adapter.ts`). | Story reading, Explore, thumbnails and PDF are not blocked. The presenter-and-audience proof for a board scene is a milestone of DG-544, which waits for DG-291 (owner decision 2026-12-05). |
| DG-544 gains DG-545, DG-540 and DG-291 | DG-545 is new; DG-540 was only reached through DG-541 before that item moved; DG-291 by owner decision 2026-12-05. | The launch proof still waits for every first-release slice. |

**Recovery boundary.** DG-534 keeps edits through save failures while the tab stays open (failed save, stale save, lost acknowledgement, with a retry key so a repeat stores once). DG-541 adds what Atlas has nowhere today: unsaved edits that survive reload, crash and a closed tab on the same device for the same person, compared against the current head, and selective restore. DG-536 covers failed and repeated uploads.

**Outside dependencies.** DG-382 (render service on the deployment) and DG-291 (Present mode) are dependencies of DG-544 only; everything render-backed is proven locally in DG-539 and DG-542. The release waits for both (owner decision 2026-12-05).

## Fixtures and cast

Every acceptance table uses these names. The fixtures and the generator are built in DG-532 and DG-533 and reused unchanged; a changed fixture gets a new version number and a new baseline.

| Name | What it is | Where it comes from |
| --- | --- | --- |
| **Author** | A person with edit on the board's folder | Test identities of the hosted walk |
| **Reader** | A person with read on the board and no access to `src-restricted` | same |
| **Outsider** | A person with no access to the board's folder | same |
| **Admin** | A workspace administrator who grants and removes access during a test | same |
| `wb-small` | 12 objects, 2 frames | Seeded per test |
| `wb-representative` | 100 objects, 20 placements, 8 steps | `tests/fixtures/whiteboards/representative-v2.yaml`, generated with seed 40 by `scripts/tests/fixtures/whiteboard-boards.mjs` |
| `wb-stress` | 500 objects, 50 images | `stress-v2.yaml`, seed 41 |
| `src-diagram`, `src-doc`, `src-image`, `src-story`, `src-restricted` | Sources placed on a board; Reader cannot read the last | DG-537 |
| `wb-placed`, `wb-walk`, `wb-zero` | `wb-small` with the five sources placed; the same plus a Bento layout and three steps; a board with an overview and no steps | DG-537, DG-539 |
| `story-wb`, `doc-embeds` | A Story with a board scene between two text scenes; a Document with six board embeds | DG-539, DG-540 |

The file and script names are proposals until DG-532 creates them. Standard injected faults: a failed request (routed 500), a stale save (a second page saves first), a lost acknowledgement (the request reaches the server and its response is aborted), and revocation mid-operation (the request is held, Admin removes access, the request is released). Standard conditions: Light and Dark, keyboard only, reduced motion, and a 390×844 reader wherever an item touches reading.

Rows marked ◆ in the items are bug-shaped and carry fail-without-fix proof.

## MCP budget

Measured on 2026-12-05: the default tool list is 58,573 of 61,440 bytes; MCP contract 4.33.0, API contract 1.66.0. No version number is reserved: each slice takes the next minor when it lands.

- The default list gains at most about 300 bytes (the kind in the `find` enum and in the guide), leaving about 2,500 bytes free. Every item asserts at least 2,000 bytes free.
- Everything else lives in one facade, `whiteboard`, in a new opt-in group `whiteboards`, with a proposed ceiling of 32,768 bytes asserted in `scripts/tests/managed-mcp-guide-size.test.mjs`.

| Slice | Verbs or operations | Estimated bytes in the group | Running total |
| --- | --- | --- | --- |
| DG-533 | `contract`, `read`, `create`, `validate`, `write` (text or at most 64 operations) | 6,000 | 6,000 |
| DG-534 | add, update, remove, reorder, group, frame, connect | 3,500 | 9,500 |
| DG-545 | arrange, tidy, connected, style, guide | 2,000 | 11,500 |
| DG-535 | ink, erase | 1,200 | 12,700 |
| DG-536 | image, stickies | 1,000 | 13,700 |
| DG-537 | place | 1,200 | 14,900 |
| DG-538 | layout, cell | 1,500 | 16,400 |
| DG-541 | `link`, `restore` | 1,500 | 17,900 |
| DG-539 | step | 1,500 | 19,400 |
| DG-542 | `copy`, `render`, `export` | 2,000 | 21,400 |
| DG-540 | none (a directive line in the Document text) | 0 | 21,400 |
| DG-543 | none (excluded) | 0 | 21,400 |
| DG-567 | none (excluded) | 0 | 21,400 |

The whole facade is estimated at about 21,400 bytes, 65% of the proposed ceiling. These are estimates from the size of comparable existing facades, not measurements; each item measures on landing and records the number in its log. If a slice would cross the ceiling, its verbs move to a second opt-in facade in the same group, and the default list is not touched. Other groups grow slightly: `stories` (scene type), `comments` (anchor), `documents` (embed answer), `media` (board owner).

Exclusions, both written so `scripts/tests/managed-contract.test.mjs` enforces them: the Whiteboard export exception (DG-542, "Contract wording") and the merge exclusion (DG-543, "Contract wording"). Share emails stay under the existing exclusion of 2026-10-11.

## Risk register

| Risk | Likelihood | Impact | Retired earliest by | Signal to watch |
| --- | --- | --- | --- | --- |
| The preferred editor foundation fails the study (frame budget or stylus on the tablet) | Medium | High: DG-534 restarts on another candidate | DG-532 | Any gesture over its starting target on `wb-representative` after one round of focused fixes; the study then measures the next candidate on the same fixture |
| Asset tile previews blow the frame budget (20 placements drawing at once) | Medium | High: boards with placements feel slow, the main Atlas-specific value | DG-532 measures stand-in tiles; DG-537 proves real ones | Frame interval during pan on `wb-representative` with tiles loading; more than 6 preview requests in flight |
| Nested references leak through thumbnails, PDF or copies (a restricted source visible inside a board inside a Story or Document) | Medium | Critical: an access breach | DG-537 (tile), then DG-539 (thumbnail, Story PDF), DG-540 (Document), DG-542 (export, copy) | Any ◆ leak row red; text of `src-restricted` in a PDF text layer, alt text or API answer |
| MCP budget headroom runs out | Low for the default list, medium for the group | Medium: a slice cannot land its MCP part | DG-533 sets the group and its ceiling | Default list under 2,000 bytes free, or the group over 28,000 bytes before DG-539 |
| Tablet stylus latency too high | Medium | High for the tablet promise; desktop unaffected | DG-532 (240 frames per second footage), then DG-535 | Pen-to-ink delay over the threshold fixed by the study on the named tablet |
| Story player coupling causes delays (the scene type must be added in seven places; Present mode is still being built) | Medium | Medium: DG-539 slips, and with it DG-540 and DG-542 | DG-539 | A scene-type list missed (diagnostic L-410 in a walk); `presentWalk` red after the adapter lands |
| The comment geometry is tied to the flow canvas | Medium | Medium: DG-541 grows | DG-541 | The second geometry provider needs changes in the comment panel itself |
| Durable pending edits expose one person's unsaved work to another on a shared device | Low | High | DG-541 | Row R10 red |
| Board export depends on a render service that is not yet on the deployment | Medium | Medium: the release waits (owner decision) | DG-382, checked in DG-544 | DG-382's hosted milestone still open when DG-542 lands |
| The paired study cannot be staffed or misses its target | Medium | Medium: launch call without user evidence | DG-544 | Fewer than six sessions scheduled when DG-542 lands |
| Acceptance names (walk steps, suites, fixture files) drift from what builders create | High | Low | each item | A READY message that cites a different test name without updating the item |

## Launch gates

The first release is DG-532 to DG-542 plus DG-545 and DG-544. Merge (DG-543) follows it.

| Gate | Fixture | Budget or condition | Proven in | Rerun in DG-544 |
| --- | --- | --- | --- | --- |
| Foundation | `wb-representative`, `wb-stress` | Baseline measured on the named desktop and tablet; thresholds fixed from it; three planted regressions turn the check red | DG-532 (S rows) | G3 |
| Open and frame interval | `wb-representative` | Starting targets: open at most 2 s at the 95th percentile with a 50 ms round trip (40 cold opens); frame interval at most 20 ms at the 95th percentile (5 runs of at least 200 frames) | DG-532, DG-534 | G1, G2 |
| Stress | `wb-stress` | Starting target: frame interval at most 33 ms at the 95th percentile; worst pauses recorded | DG-532 | G1 |
| Precision | `wb-small` | Release lands on the shown snap target at 25%, 100% and 400% zoom, both sides of the origin; exact coordinates through undo, redo and reload | DG-545 (P rows) | G9 |
| Failed save and retry | `wb-small` | Failed upload, failed save, stale save, lost acknowledgement: zero lost edits, duplicates or duplicate uploads | DG-534 (E rows), DG-536 (M rows), DG-541 (R9 to R11) | G4 |
| Permissions and leaks | `src-restricted` in `wb-placed`, `story-wb`, `doc-embeds` | Allowed and refused cases on every surface; placeholders in browser, API, MCP, search, thumbnails, PDF, copy and export; revocation mid-operation delivers nothing | every item (◆ rows) | G5, G7, G8 |
| MCP parity | the journey board | Each in-scope job over MCP as Author and Reader equals the browser's result; budgets of "MCP budget" hold | every in-item slice | G6, G13 |
| Access and devices | `wb-small`, `wb-walk` | Keyboard only, reduced motion, Light and Dark, 390×844 reader | every UI item | G9 to G11 |
| First-use tasks | six tasks, two content sets | Six people, counterbalanced; at least five of six complete each task unassisted; median time at most 110% of the comparison class (starting targets, formative) | DG-544 | G14 |

Performance values are starting targets until DG-532's device and network evidence fixes them.

## Owner decisions (settled)

- Whiteboard is a first-class governed asset. Desktop and tablet get full editing; phones read, explore and present (2026-12-05).
- Simultaneous editing stays in DG-530; workshop facilitation is a separate question (2026-12-05).
- First-release editing: pen, brushes, width, theme colors, Smart assist; text, notes, shapes, connectors, images, groups, frames and layouts; universal resize, multi-select and marquee, snapping, guides, exact dimensions, undo and redo; Add connected item, Paste as stickies, Tidy selection; right-click, keyboard and tablet quick actions (2026-12-05).
- Explorer drops, the asset picker, external image drops and paste, and stored public image link import reuse the media pipeline and fetch protections; placements show readable content with Open asset (2026-12-05).
- Grid, Bento, Card and Card grid share one geometry model across editor, connectors, rendering and Story (2026-12-05).
- Clean and Sketch line styles with Solid, Dashed and Dotted as a separate pattern; a changed board default updates followers and keeps overrides (2026-12-05).
- One ordered walkthrough per board, inherited by a native Story scene (2026-12-05).
- Documents embed the whole board, one step or excerpt, or a named or drawn area, live or approved (2026-12-05).
- MCP parity for authoring, arrangement, lifecycle, references, playback and export; share links, access changes and copy over MCP; core discovery plus an opt-in `whiteboard` facade in a `whiteboards` group (2026-12-05).
- Board merge stays in Atlas (2026-12-04, recorded as an MCP exclusion by DG-543); sending sharing emails stays in Atlas (2026-10-11, unchanged).
- AI clients may export boards (2026-12-05): a narrow Whiteboard-only exception to the `exports` exclusion of 2026-11-12. An AI client gets a short-lived link to a scoped PNG or ordered PDF under the same permission checks; every other export stays browser-only. DG-542 amends the exclusion entry and the contract document.
- Merge gets its own slice after copy, scoped reference indexing and approvals are proven (2026-12-05).
- The first release waits for the hosted render proof (DG-382) and for Present mode (DG-291); neither proof moves to pilot acceptance and nothing ships with a named gap (2026-12-05).
- The desktop reference device for the study and the launch proof is the owner's development Mac; the tablet is the owner's Android tablet; model details are recorded with the baseline (2026-12-05).
- Deferred: workshop tools, unapproved external board migration, new engagement features.

## Proposed defaults (accepted by the owner 2026-12-05)

The owner accepted these as written on 2026-12-05; a change needs evidence and a log entry in the item that makes it. Each item lists its own; the ones that shape several items:

- Editor foundation: Atlas's own canvas primitives first; an alternative only if the study shows recurring failures after focused fixes.
- Snap capture 8 px, release 12 px; grid 16 board units; placed images capped at 480×360 board units.
- First starters: blank, Architecture review, Decision board.
- Whole-stroke erase only; flat previews with no nested board or Story players.
- Story PDF: one readable board view per scene, step titles as text where space allows.
- Scope links spelled `&frame=`, `&object=`, `&layout=`, `&step=`, `&area=`, `&rect=` (DG-533).
- The `whiteboards` group ceiling of 32,768 bytes.
- Unsaved edits kept in the browser only, at most 14 days (DG-541).
- Board export rendered on the server for the browser and for AI clients; links live 5 minutes; at most 30 pages (DG-542).
- Paired study with six people (DG-544).
- Test, fixture and file names in the items.

## Open decisions

- Whether a missed first-use target blocks release or ships with a recorded gap (DG-544, when results are in).

## Visual references

Visual states and every unmocked state are described in words in each item's "Interaction specification". The map from items to mock images stays in ignored local evidence and is not part of this bundle.
