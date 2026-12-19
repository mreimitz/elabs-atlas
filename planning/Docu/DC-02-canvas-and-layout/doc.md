---
type: "Documentation"
title: "Canvas and layout"
description: "Diagram primitives on the canvas (nodes, zones, edges, legend), layout from the spec, manual layout, composite rendering and the visual pass."
tags: ["documentation", "DC-02"]
timestamp: "2026-12-19T14:46:00Z"
status: "current"
---

# Canvas and layout

## Subject

Diagram primitives on the canvas (nodes, zones, edges, legend), layout from the spec, manual layout, composite rendering and the visual pass.

## Scope

**In:** Diagram primitives on the canvas (nodes, zones, edges, legend), layout from the spec, manual layout, composite rendering and the visual pass.

**Out:** The managed Internal V1 platform, which is recorded in DC-08.

## Where the code lives

- `src/nodes/`
- `src/edges/`
- `src/layout/`
- `src/compat/`

## Delivered increments

### DG-03 — One hard-coded diagram on FlowNode/FlowGroupNode/FlowEdge laid out by layoutFlowElk

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-03](../../Roadmap/completed/DG-03-hardcoded-diagram-elk/item.md).

**Shipped:** One hard-coded diagram on FlowNode/FlowGroupNode/FlowEdge laid out by layoutFlowElk

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-03-canvas-states.md (in the source repository), DG-03-elk-nested.md (in the source repository)

### DG-04 — Icon-name scheme vendor/name, ServiceLogo wiring, vendored packs + index

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-04](../../Roadmap/completed/DG-04-icon-scheme-and-packs/item.md).

**Shipped:** Icon-name scheme vendor/name, ServiceLogo wiring, vendored packs + index

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** No separate findings file; see the roadmap item and the R1 engineering handoff.

### DG-05 — ServiceNode (icon + card), ActorNode, DatastoreNode, QueueNode, ExternalNode, NoteNode

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-05](../../Roadmap/completed/DG-05-service-and-actor-nodes/item.md).

**Shipped:** ServiceNode (icon + card), ActorNode, DatastoreNode, QueueNode, ExternalNode, NoteNode

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-05-node-primitives.md (in the source repository)

### DG-06 — ZoneNode

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-06](../../Roadmap/completed/DG-06-zone-node/item.md).

**Shipped:** ZoneNode: kind × owner × provider boundary styles, header, collapse, auto-fit to children

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-06-zone-primitives.md (in the source repository)

### DG-07 — DataFlowEdge

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-07](../../Roadmap/completed/DG-07-data-flow-edge/item.md).

**Shipped:** DataFlowEdge: kind/style/animated/secure/direction/step/protocol/schedule; floating variant for zone endpoints

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-07-edge-primitives.md (in the source repository)

### DG-08 — Spec-driven legend (owners / providers / edge kinds) and title block

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-08](../../Roadmap/completed/DG-08-legend-and-title-block/item.md).

**Shipped:** Spec-driven legend (owners / providers / edge kinds) and title block

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-08-legend.md (in the source repository)

### DG-11 — Layout from spec

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-11](../../Roadmap/completed/DG-11-layout-from-spec/item.md).

**Shipped:** Layout from spec: nested ELK, per-diagram and per-zone direction, notes placement, manual positions

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-11-layout.md (in the source repository)

### DG-114 — Reference parity for connections and hover cards

Completed 2026-10-14. Roadmap item: [DG-114](/Roadmap/completed/DG-114-reference-parity-connections-cards/item.md).

**Shipped:** A connection may name any catalog item or any workspace diagram (protocolRef catalog/... or ws/...) and draws it as a chip with that item's icon and name; missing and unreadable diagrams are reported at the connection. One reference card in two sizes (320 px catalog, 480 px diagram with a 352 px preview) opens on nodes, chips, sequence participants, marketecture tiles and regions, process steps and tree nodes, in the technical and visual views and in the offline published page; protocolRef completion lists ws/ diagrams and every catalog item. Merged in e808a0e9; retired on 0ea18d2f with pnpm check green (3759 pass, 0 fail) and the reference-cards browser proof green in both themes at 1440 and 390 px plus the offline page, three runs in a row.

**Planned vs delivered:** The 352 px preview shows in hover cards only; the inspector and the detail aside keep the 176 px preview, and catalog cards name the item's kind (a2cde568).; Retirement found the browser proof failing at phone width: Radix hands focus back a task after a card closes, and when ? opened a keyboard card in that gap the hand-back moved focus to the node and dismissed the new card. Fixed in details-card.tsx (no hand-back while a card is open) with a deterministic browser step that fails without the fix (0ea18d2f).; The browser proof's visual-view chip lookup is scoped to the visual lens pane: both lens panes stay mounted and the hidden technical chip came first, so the hover could wait on an invisible element (0ea18d2f).

**Known gaps:** ERD tables and process lanes as reference holders, a catalog protocol placed as a node, and published-page participant, tile, region and drill-in subprocess references stay with DG-115; inline expansion of another kind's diagram stays with DG-116.; The hosted browser walk (managed-e2e) was not re-run at retirement; the reference-cards proof runs in an isolated local-mode sandbox.

**Where the code lives:**

- `src/spec/dialect/`
- `src/spec/compose/`
- `src/interaction/`
- `src/edges/`
- `src/nodes/`
- `src/visual/`
- `src/viewer/`
- `src/editor/`
- `tests/reference-cards.mjs`

### DG-115 — References on every element and in published pages

Completed 2026-10-27. Roadmap item: [DG-115](/Roadmap/completed/DG-115-references-every-element-published/item.md).

**Shipped:** ERD tables take catalog/ and ws/ references and process lanes take ws/ diagrams, both with the shared card and read-only drill-in; a catalog protocol placed as a node draws as a service node with a Protocol eyebrow and is kept on publish; published pages keep and embed the ws/ diagrams of participants, tiles, regions, drill-in subprocesses, tables and lanes so cards and drill-in work offline (commit 14270065; pnpm gate --full green on tree 0a9508a5, gate --db 15 suites green, walk publishedDrillInWalk 12/12).

**Planned vs delivered:** Visible change (owner decision 2026-10-27): publishing a diagram whose linked document is missing or unreadable is now refused with a message naming each such document and the diagram that links to it, ending 'Fix or remove the link and publish again'; a diagram that published before (its nested drill-in target missing, the link silently dropped) can now be refused.; Protocols placed as nodes draw as service nodes; such nodes, removed from published pages as private notes until now, appear when a diagram is republished.; The offline-page walk step opens the participant's card by keyboard focus and '?' rather than mouse hover, because the canvas pane intercepts pointer hovers in Playwright.

**Known gaps:** A process lane whose ws/ reference is broken takes keyboard focus but shows no card.; The offline page's card is proven by keyboard only; no browser evidence of a mouse hover opening it.

**Where the code lives:**

- `src/viewer/`
- `src/spec/dialect/`
- `src/nodes/process/`
- `src/interaction/`

### DG-116 — Inline expansion of other kinds' diagrams

Completed 2026-11-24. Roadmap item: [DG-116](/Roadmap/completed/DG-116-inline-expansion-other-kinds/item.md).

**Shipped:** expand: true beside a ws/ ref naming another kind draws that diagram read-only in a frame on an architecture node, sequence participant, tree node, ERD table, marketecture tile or region and process subprocess (a lane reports expand-lane and stays a drill-in); View toggles without saving, Edit writes or removes expand:, a published page draws authored frames as the canvas does and lets readers toggle the rest, stories fit the frame. Landed as 8b1ce02b (feature) and 10d007f1 (MCP guidance); proof on merged main 95c1b585: pnpm gate --full exit 0 (929 s), pnpm gate --db all exit 0 (2537 s); walk step crossKindFrameWalk green on 590d935e (117.5 s).

**Planned vs delivered:** Owner decision 2026-10-27 changed dialect v2 sections 8.10 and 9.11: a file whose expand: true names another kind, which warned expand-kind and drilled in before, now draws a frame; the old-behaviour tests changed are listed in the item log (2026-11-23).; MCP stays n/a (rendering of existing content); the kind guide and authoring prompt were updated as guidance text only, contract version unchanged.

**Known gaps:** A per-step expand or collapse in stories is not part of this item (owner decision 2026-10-27, question 5).; Frames are not resizable; size is the natural layout capped at about 640 x 480.; The local-mode browser scripts tests/process-subprocess.mjs and tests/drill-in-promote.mjs were edited but not run (local mode retires with DG-113).

**Where the code lives:**

- `src/spec/compose/`
- `src/spec/compile/`
- `src/spec/dialect/`
- `src/layout/families/`
- `src/nodes/`
- `src/viewer/`
- `src/state/`

### DG-117 — Layout plan and report

Completed 2026-10-10. Roadmap item: [DG-117](/Roadmap/completed/DG-117-layout-plan-and-report/item.md).

**Shipped:** Layout plan and report: a pure plan step with a per-zone rule trace for architecture (planArchitectureLayout) and marketecture (planLaneGrid); a DOM-free size estimate; layoutReport with canvas and zone sizes, harness metrics, trace, summary and deterministic advisories with YAML patches (peers, label growth, absolute nested direction); spec_guide Layout sections generated from the dialect definitions for both kinds; managed MCP tool layout_report (cost 4, documentId or yaml, optional direction) and a best-effort layout summary on diagram_write.

**Planned vs delivered:** Owner decision: diagram_write keeps cost 2 and adds the layout summary only for saved YAML of at most 16 KiB and at most 40 compiled elements, without the label-growth layout; larger diagrams use layout_report. The 1000 ms budget bounds only the wait, not CPU.

**Known gaps:** Container image build and smoke run (image:managed, smoke:managed) not run; no real external AI client exercised against layout_report; layout sizes are estimates, not browser measurements; the peers advisory patch moves to peers: equal with DG-120's dialect key.

**Where the code lives:**

- `src/layout/layout-plan.ts`
- `src/layout/layout-report.ts`
- `src/layout/layout-advisories.ts`
- `src/spec/dialect/layout-guide.ts`
- `server/managed/mcp/tools.mjs`

### DG-118 — Zone size floors

Completed 2026-10-10. Roadmap item: [DG-118](/Roadmap/completed/DG-118-zone-size-floors/item.md).

**Shipped:** Zone size floors (2026-10-10, integration branch wp/layout-intent): auto-fit floors carry the layout run and band that produced them, so a floor never outlives an edit, direction change or band member hidden since (stale case 382 px to 148 px); zone key notes: inside | margin, default inside, places a zone's notes before its leading border outside the zone; hosted browser replay script tests/zone-floors.mjs and unit regressions in scripts/tests/zone-floors.test.mjs and zone-notes-margin.test.mjs.

**Planned vs delivered:** The owner's 400 px zone never reproduced in the browser; the owner accepted the scripted replay plus the unit-level reproduction of the stale-floor cause as the reproduction.

**Known gaps:** A one-node zone beside a tall sibling in TB still takes the current peer-band height (382 px); handed to DG-120. The visual lens draws no notes for either notes setting. Margin notes checked in the browser for LR only.

**Where the code lives:**

- `src/nodes/use-zone-autofit.ts`
- `src/layout/note-envelopes.ts`
- `src/layout/place-notes.ts`

### DG-119 — Label budget

Completed 2026-10-11. Roadmap item: [DG-119](/Roadmap/completed/DG-119-label-budget/item.md).

**Shipped:** Connection labels have a budget. A harness metric measures rank growth caused by labels in LR and TB. labelMode (inline, short, numbered; root and per flow) shortens a label to two lines with the full text on hover, or draws a circled number listed in the legend, on the canvas, the visual lens and in exports. labelPlacement (center, beside, turn; root and per flow) places a label next to its line or at a bend after the layout, with collision checks and a numbered fallback. beside is the default for every diagram, with a modest reserved layer gap (at most 48 px LR, 24 px TB): label-driven rank growth falls 39% in LR and 50% in TB across the fixtures, with no numbered marker over a node.

**Planned vs delivered:** Owner decision 2026-10-10: beside by default with a modest reserved gap, numbered fallback; 2026-10-11: the default applies to saved diagrams too, labelPlacement: center restores the earlier look.; The proposal's value name between is center in the dialect, matching the engine.; The layout and kind baseline snapshots did not change (they give labels no size in Node); the before/after metrics are recorded in the item log instead.

**Known gaps:** The visual lens does not honour labelPlacement yet.; No exported viewer HTML check of beside labels; parity rests on the shared placement code and the viewer parity test.; No dark-theme or phone-width review of beside labels.; Dense fixtures with long labels (answers-peers) still draw most labels as numbers on estimate sizing.; The hosted end-to-end script's new label check passed only with a local sidebar shortcut substitution; the committed script waits for a sidebar button the collapsed shell no longer shows.

**Where the code lives:**

- `src/layout/label-placement.ts`
- `src/layout/run-elk.ts`
- `src/edges/label-budget.ts`
- `src/spec/dialect/definitions.ts`

### DG-120 — Peers and stages

Completed 2026-10-10. Roadmap item: [DG-120](/Roadmap/completed/DG-120-peers-and-stages/item.md).

**Shipped:** peers: equal | compare | free on zones, stages on zones and stage on nodes, validated, in the schema and Layout guide. Written equal or compare gives sibling zones one extent and one leading border under any arrangement through a fixed second ELK pass; unconnected children of a parallel (or unarranged) zone default to equal (owner decision); a single-rank member of an automatic band keeps its own extent. compare places the siblings' ranks in shared stage columns through a third ELK pass with zero-size padding ports, adopted only when every column lines up within 1 px, else plain equal with a traced reason. Answers formulation renders as two aligned bands in the browser in LR and TB (stage offsets 0.00 px). The peers.unequal advisory suggests peers: equal.

**Planned vs delivered:** Owner decision: unconnected parallel siblings default to equal (PARALLEL_PEERS_DEFAULT); two Answers corpus snapshots refreshed (structured 1358 and unstructured 596 to both 1358 px).

**Known gaps:** Not checked: composite nodes with measured named handles inside compared zones, stage members inside a note envelope or nested zone, dark theme and phone width; zones cannot take stage, only nodes.

**Where the code lives:**

- `src/layout/semantic-layout.ts`
- `src/layout/layout-from-spec.ts`
- `src/layout/layout-plan.ts`
- `src/layout/run-elk.ts`
- `src/spec/dialect/definitions.ts`
- `src/spec/dialect/validate.ts`
- `tests/peers-compare.mjs`

### DG-121 — Marketecture roles and sheet

Completed 2026-10-10. Roadmap item: [DG-121](/Roadmap/completed/DG-121-marketecture-roles-and-sheet/item.md).

**Shipped:** Marketecture regions take a role (layer, pillar, platform, foundation, hub, aside) whose defaults are applied as a pre-pass behind authored keys; tiles take emphasis (hero, normal, muted) and span; the document takes sheet (16:9 default, 4:3, free). Under a filling sheet the regions fill that aspect in both lenses, and on the Slide lens they stretch to the frame grown by the 1.5x upscale cap. Dialect, validation, schema, layout guide, publishing manifest and renderers (muted role fill, hero accent frame) carry the keys; the Commerce capabilities fixture fills 16:9 with equal pillars and aligned chips from roles alone.

**Planned vs delivered:** Owner decision 2026-10-10: every marketecture, saved ones included, fills 16:9 by default; sheet: free keeps the earlier centred drawing.; Owner decision 2026-10-11: on the Slide lens small drawings stretch their regions to the cap-grown frame instead of sitting centred in an empty ring; tiles keep their size.

**Known gaps:** The light-theme muted fill for platform and foundation regions is faint (oklab 0.9718 against 0.961).; Phone width not checked in the browser; no corpus geometry baseline covers marketecture, so before/after numbers come from the Commerce fixture.; The hosted end-to-end script waits for a Toggle Sidebar button the collapsed shell no longer shows; its marketecture check passed only with a local harness patch (the base fails identically).; Root items are not in the publishing manifest (predates this item).

**Where the code lives:**

- `src/layout/families/lane-grid-sheet.ts`
- `src/layout/families/lane-grid-layout.ts`
- `src/layout/families/lane-grid-model.ts`
- `src/state/marketecture-graph.ts`
- `src/spec/compile/compile-marketecture.ts`

### DG-122 — Relative flow and acts

Completed 2026-10-11. Roadmap item: [DG-122](/Roadmap/completed/DG-122-relative-flow-and-acts/item.md).

**Shipped:** A zone's flow: along follows its parent's direction and flow: across takes the other axis, so nested zones turn with a view switch; one effective-direction rule serves every layout pass; a legacy nested direction stays absolute and still draws as before. The hosted editor's next save and the assistant's diagram_write and diagram_create store a nested direction as flow when the drawing and the issues stay the same (owner decision: convert on next save, no bulk migration); earlier revisions keep direction. Root acts group top-level zones into story acts, one rank band each with a wider gutter, inferred from story steps whose targets are all top-level zones when every flow still runs forward; acts: [] switches them off. Answers drops from 6 to 5 top-level bands and Order platform from 4 to 3, in LR and TB, with no node overlaps; hosted e2e checks both.

**Planned vs delivered:** The REST revision route stores the text it receives; only the editor and the MCP writes convert, so a third-party REST client does not convert (keeps the REST contract, and restore, copy, import and seed never convert).; Acts inference applies only when one act holds two or more zones and no flow runs from a later act back to an earlier one; on Answers only the first story step qualifies, so the gain is one band.

**Known gaps:** The MCP contract version is not bumped for the added converted field of diagram_write and diagram_create.; When several zones convert in one save, a cursor between the changed lines may move.; Published HTML with acts, dark theme and phone widths were not checked in a browser.; The hosted e2e passed only with a probe-only sidebar shortcut patch; the committed script still waits for a Toggle Sidebar button the collapsed shell hides.; Hosted diagnostic code list lacks direction-with-flow and bad-span (pre-existing).

**Where the code lives:**

- `src/layout/zone-direction.ts`
- `src/spec/dialect/acts.ts`
- `src/spec/dialect/upgrade.ts`
- `src/managed/editing/managed-editing.ts`
- `server/managed/mcp/tools.mjs`

### DG-135 — Cross-axis compaction of the architecture layout

Completed 2026-10-14. Roadmap item: [DG-135](/Roadmap/completed/DG-135-cross-axis-compaction-of/item.md).

**Shipped:** Architecture layouts are compacted across the flow after ELK (src/layout/compaction.ts): the stack that sets a container's extent slides into free room beside its layer, zones shrink to their content on demand, routes follow, and the plan trace records compaction.stack / compaction.numbered / compaction.dropped; note envelopes reserve room on one side only; routes are tidied afterwards (src/layout/route-tidy.ts: a detour is replaced by a straight segment or an L where that path is clear). Evidence: docs/findings/DG-135-cross-axis-compaction.md (QTC AWS zone 1123 -> 603 px, no corpus input grew), scripts/tests/layout-compaction.test.mjs with fail-without-fix proof, layout baseline updated (17 technical entries), pnpm typecheck/lint/test/build green in the cloud checkout (3 environment-only failures: git date format, root-user path guards), browser check of the QTC diagram in local mode light and dark.

**Planned vs delivered:** Delivered as an Atlas post-pass on ELK's result rather than ELK options or a second interactive ELK pass; both were tried and recorded in the findings as unreliable.

**Known gaps:** No reordering within a layer, no re-alignment of a chain after a stack moved, frozen stages of start-aligned arrangements and marketecture are not compacted; the hosted instance needs a deploy.

**Where the code lives:**

- `src/layout/`

### DG-138 — Document figures, story figures and cards

Completed 2026-10-16. Roadmap item: [DG-138](/Roadmap/completed/DG-138-document-figures-and-cards/item.md).

**Shipped:** A document's embeds draw as figures. A diagram embed of a published, draft or withdrawn part becomes an image rendered in the browser, lazily near the viewport, one at a time and cached, with a caption and an Open in Atlas link; lens=visual draws the visual lens through a read-only visual canvas. A story step embed draws a figure cropped to the step's targets with its highlight and callouts and the rest dimmed, then the step's title and text; a story embed without a step draws every step as a chapter. Element and catalog embeds show cards, a documentation include shows the diagram's documentation as safe Markdown under the current heading, and internal blocks and embeds carry an Internal mark. Architecture nodes and zones accept audience internal or customer in the dialect; a customer figure omits internal elements with their flows, notes, callouts, step targets and emptied zones and is laid out again. A container embed overrides one source text of its part: migration 026 (revision_override_bases, schema 26) records each override's body hash, source hash and basis revision, and the references routes report sourceChanged, which the preview shows as the note 'Source changed since your override' with the text then and now. Evidence: walk Step 21j (documentFiguresWalk) 34 of 34 and the integration slice 113 of 113, no page errors; full DB run 475 of 475; pnpm check 4241 pass, 0 fail on 01457a09; a 30-figure document measured first figure median about 1.0 s and all figures median 8.8 s. The full hosted browser walk on main c688cf3a on 2026-10-16 passed 718 of 722 checks: every document step (21g to 21l) passed with no page errors, and the four failures were the end-of-run 5xx sweep catching policy-lock 503s (PostgreSQL 55P03; three POST /api/v1/folders, one GET /api/v1/personal); every feature check after them passed.

**Planned vs delivered:** Migration renumbered from 027 to 026 on main because DG-138 reached main before DG-143; its content is unchanged.; Owner decision 2026-10-16: text in kept fields (a title, a description, a step's text) that names an internal element stays as the author wrote it in the customer view (omission, not redaction).; Step 9, a pilot presales user confirming figure fidelity and the override note's wording on a real solution design, moved to DG-123 (owner decision 2026-10-11: live-only steps move there).; The figure cost was measured in a scratch run outside the repository and recorded in the log, not asserted by a test.; Retired together with DG-140, DG-137, DG-143 and DG-139 after the one full hosted walk on main c688cf3a; the owner accepted its four policy-lock 503 sweep failures and asked for the fix to be planned as DG-152 (owner decisions 2026-10-16).

**Known gaps:** Under load the hosted server can answer 503 service-unavailable when a transaction waits about 2 s for the policy row lock (PostgreSQL 55P03 at stage policy-lock); the full walk's 5xx sweep can fail on it, as it did four times on main c688cf3a (owner accepted 2026-10-15 and 2026-10-16; fix planned as DG-152).; Drawing a figure stalls the main thread for 0.1 to 0.27 s once per figure (recorded, not fixed).; No screen requests customer figures yet; DG-141 applies them to exports. A customer chapter of a story the author did not write is refused once anything is removed, and component.extensionPoints is not read by the omission.; An internal list, table or quote that a closing line follows directly can draw outside its mark; closing lines of guidance and unknown outer containers show as text; inline raw HTML in documentation renders as a separate block.; The open link opens the part's current version at the pinned step number; failed part reads are not retried.; Crops of process, tree and sequence steps and of a step inside a collapsed zone are unit-tested only, not seen in a browser.; Overrides of qualified inner elements and of catalog entries are never flagged as source changed.

**Where the code lives:**

- `server/managed/migrations/026-document-override-bases.sql`
- `server/managed/document-overrides.mjs`
- `src/spec/override-source.ts`
- `src/managed/figures/`
- `src/visual/visual-live-canvas.tsx`
- `src/viewer/customer-omission.ts`
- `src/managed/document-embeds-extension.tsx`

### DG-15 — layout

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-15](../../Roadmap/completed/DG-15-manual-layout-and-reparenting/item.md).

**Shipped:** layout: manual — first-drag prompt, positions written back, drag re-parenting between zones

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-15-manual-layout.md (in the source repository)

### DG-170 — Illustration asset contract, validator and inline drawing

Completed 2026-10-18. Roadmap item: [DG-170](/Roadmap/completed/DG-170-illustration-asset-contract/item.md).

**Shipped:** The managed upload validator accepts the illustration contract (data-part, data-role, data-hover, data-axis, data-slot and var(--token[, fallback]) for the six tokens) and still refuses everything it refused before. docs/illustration-standard.md states the contract and design standard. A contract SVG is fetched, sanitised and drawn inline with tokens set on its own root; a plain SVG still draws through an image element; print takes the document design's palette. The hosted walk uploads a contract asset and sees it drawn with the page colours.

**Planned vs delivered:** Screen tokens follow the page theme only: owner decision 2026-10-18 keeps the approved light and dark palette in every diagram style. Resolution from the style profiles was dropped (the Atlas clean profile's accents are border grey).

**Known gaps:** The isolated full walk on 2026-10-18 passed every illustration check (1225 of 1231); the six failures were the known policy-lock 503 flake under load (fix planned in DG-152).

**Where the code lives:**

- `src/illustration/inline`
- `server/managed/asset-validation.mjs`
- `docs/illustration-standard.md`

### DG-174 — Illustration diagram kind, flat projection

Completed 2026-10-18. Roadmap item: [DG-174](/Roadmap/completed/DG-174-illustration-kind-flat/item.md).

**Shipped:** A free-layout illustration diagram kind with the flat projection: elements at [x, y] on an 8 px grid using the marketecture vocabulary, kit primitives and placed assets (art:), normalized, validated and compiled with a schema branch, completions and a spec_guide entry; drawn as a contract SVG through the inline illustration renderer on the canvas and in the published viewer, light and dark; the five whitepaper figures ship as fixtures that validate with zero diagnostics. The hosted walk opens each flat fixture in both themes and steps its story; a parity test proves the viewer compiles every fixture to the same figure and story as the canvas.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Full hosted walk on main e606840c (isolated checkout, 1225/1231): every illustration check passed; the six failures are the end-of-run server-error sweep (five folder creations, one Personal read) answering 503 on the known policy-lock timeout (PostgreSQL 55P03), planned fix DG-152. Retired with this gap by owner decision 2026-10-18.; The unknown-art check only validates the shape of an art: value, not that the asset exists.; Some icons draw as a placeholder inside figures.; The hosted MCP instructions stand at 19,999 of 20,000 characters; further kind detail must go into the kind guide.; The offline (downloaded) viewer draws placed art as the node's icon.; The viewer is proven by the shared node code and the compile parity test, not a browser check of a published page.

**Where the code lives:**

- `src/illustration/kind`
- `src/illustration/kit`
- `src/nodes/illustration`
- `src/spec/compile/compile-illustration.ts`
- `src/spec/dialect/normalize-illustration.ts`
- `src/spec/dialect/validate-illustration.ts`
- `src/spec/dialect/__fixtures__/illustration`
- `scripts/tests/illustration-kind.test.mjs`
- `scripts/tests/illustration-viewer.test.mjs`

### DG-175 — Illustration diagram kind, isometric projection

Completed 2026-10-18. Roadmap item: [DG-175](/Roadmap/completed/DG-175-illustration-kind-isometric/item.md).

**Shipped:** The illustration kind's isometric projection (projection: iso): positions in grid cells [col, row, level], stacks with a vertical gap in levels, a computed painter's depth order and orthogonal connectors along the iso axes, drawn on the canvas and in the published viewer, light and dark; three isometric fixtures (layer pile with a layer-by-layer story, three-slab SaaS diagram, exploded product stack) validate with zero diagnostics. The hosted walk opens an illustration diagram in flat and iso in both themes and steps the layer pile's story.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Full hosted walk on main e606840c (isolated checkout, 1225/1231): every illustration check passed; the six failures are the end-of-run server-error sweep (five folder creations, one Personal read) answering 503 on the known policy-lock timeout (PostgreSQL 55P03), planned fix DG-152. Retired with this gap by owner decision 2026-10-18.; In the iso SaaS fixture one connector label touches a slab edge.; The viewer is proven by the shared node code and the compile parity test, not a browser check of a published page.

**Where the code lives:**

- `src/illustration/kind`
- `src/spec/dialect/normalize-illustration.ts`
- `src/spec/dialect/__fixtures__/illustration`
- `scripts/tests/illustration-iso.test.mjs`
- `scripts/tests/illustration-viewer.test.mjs`

### DG-182 — Solid isometric illustrations (liniqo look)

Completed 2026-10-20. Roadmap item: [DG-182](/Roadmap/completed/DG-182-solid-isometric-illustrations/item.md).

**Shipped:** Isometric illustrations are drawn as solids (box, rounded box, cylinder, cone, extruded outline, panel, pipe): faces toned by facing with a new light and dark side-shade token, outlines on silhouettes and creases only, depth-ordered back to front, with face details (text lines, bars, sparklines, grilles, ports, LEDs, screens, icons) at a thinner detail weight. A scene is a hero on a faded dashed floor grid with a gentle whole-scene float; a plinth appears only when asked (owner, 2026-10-20). The kit stage, six gallery scenes in both themes, the rewritten skill, and illustration diagram files (block, panel, pipe, cone, face details, root scene) all draw the same way. Evidence: branch wp/dg-182-solid-illustrations (af511ceb), pnpm check 5620 pass 0 fail, format check and planning check green, kit fixtures audit 0 findings.

**Planned vs delivered:** Owner, 2026-10-20 during the build: the baseplate is not an enforced default, so the plinth became opt-in in the kit (stage plinth: true) and in YAML (scene plinth: true) instead of a scene default.; Owner, 2026-10-20: ship now, prove later. The hosted walk gained a solid-illustration check (light and dark, floor grid, no plinth, shade token, part-only hover) that was syntax- and lint-checked but not run; running it moved to DG-123.

**Known gaps:** The hosted browser walk with the new solid-illustration check has not been run (moved to DG-123).; Cone and extruded outline have no kit gallery scene of their own; the cone is exercised only by the YAML fixtures.

**Where the code lives:**

- `src/illustration/kit/`
- `src/spec/dialect/`
- `.claude/skills/atlas-illustration/`
- `docs/illustration-standard.md`

### DG-19 — Harvest inventory

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-19](../../Roadmap/completed/DG-19-harvest-inventory/item.md).

**Shipped:** Harvest inventory: every library gap from DG-01…18 with evidence — the input for the P4 track

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** No separate findings file; see the roadmap item and the R1 engineering handoff.

### DG-20 — Visual pass to the Atlas bar (zones, nodes, edges, title block, states, motion)

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-20](../../Roadmap/completed/DG-20-visual-pass/item.md).

**Shipped:** Visual pass to the Atlas bar (zones, nodes, edges, title block, states, motion)

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-20-visual-pass.md (in the source repository)

### DG-206 — Shared right-click context menu for canvas and text

Completed 2026-10-27. Roadmap item: [DG-206](/Roadmap/completed/DG-206-canvas-text-context-menu/item.md).

**Shipped:** A shared right-click menu for parts inside an open asset: on the diagram canvas (node, flow, zone, lane, step and message targets, area marking by marquee, Copy link to here with focus, Shift+F10 and the Menu key; 9e557172) and in a visual document (a selection made first gets Cut, Copy and Paste in edit mode above Mark this section…, a heading or block opened from the keyboard gets Copy link to here and Mark this section…, a chart part and an embedded figure always get the Atlas menu; 08203e17). Evidence: gate --full green and stamped on 08203e17; walk step documentContextMenuWalk 56/56 in light and dark; contextMenuWalk 42 checks at 9e557172; unit tests context-actions.test.mjs and document-context-menu.test.mjs.

**Planned vs delivered:** Supervisor decisions under the owner's overnight rule 2026-10-27, logged for owner review: a selection means one made before the press, so a plain right-click on a word keeps the browser's menu; a heading or block without a selection keeps the browser's menu and opens the Atlas menu from Shift+F10 or the Menu key.; Paste was added to the document menu (supervisor decision 07:45): plain text from the clipboard at the selection through the editor's own paste, edit mode only; a refused clipboard read shows the error toast and changes nothing.; The focus link stops settling once the person clicks, types or scrolls (the review finding from the diagram half).

**Known gaps:** No menu in reading view (supervisor decision 2026-10-27).; Chart part targets depend on the bar order the brand-ui chart draws.; The error toast a document's menu shows still says 'this diagram' (wording from before this item).; A real person gets the browser's clipboard permission prompt on the first Paste; the walk grants it ahead.

**Where the code lives:**

- `src/interaction/`
- `src/document-editor/visual-editor.tsx`

### DG-207 — Comments on diagrams: pins, panel and composer

Completed 2026-10-26. Roadmap item: [DG-207](/Roadmap/completed/DG-207-diagram-comments/item.md).

**Shipped:** Hosted diagrams carry comments: hand-drawn marks and chips on nodes, flows, zones, areas and story steps in both lenses, clusters that open the panel on their threads, a docked Comments panel (filters, Orphaned with Re-attach, on-vN pill), thread view and composer (Comment and Question, mentions, a picture), Add comment on right-click, a drag in comment mode, C and Shift+C, and a persisted toggle. Proven by walk steps diagramCommentsWalk and diagramCommentMarksWalk (commit 75bc4fd3).

**Planned vs delivered:** Numbered pins were replaced by hand-drawn marks in author inks (owner decision 2026-10-24), so the amber token question no longer applies.; Comment mode also opens the composer from a drag on the sheet; an area can still be marked through the right-click menu.

**Known gaps:** Comment surfaces in presentation mode, catalog and image views stay with DG-218; the panel is not drawn while presenting.

**Where the code lives:**

- `src/comments/`
- `src/managed/document-view.tsx`
- `scripts/tests/managed-e2e-browser.mjs`

### DG-218 — Collaboration parity, accessibility and browser proof

Completed 2026-11-24. Roadmap item: [DG-218](/Roadmap/completed/DG-218-collaboration-parity-proof/item.md).

**Shipped:** Collaboration parity proved in the hosted browser: walk step collaborationProofWalk (flow comment, MCP comment_reply resolving it, Inbox entry naming the resolver, sentence kept through an edit, section orphaned with the hint naming element or section, reader refused by API and screen, keyboard-only at phone width in dark, accessible names) and the compare dialog name check in compareReviewWalk; 6294b112. Combined proof on 9a49e719: gate --full exit 0 (811 s), gate --db all exit 0 (2965 s).

**Planned vs delivered:** The orphaned hint text changed to cover documents as well as diagrams (src/comments/comments-panel.tsx); builder walk steps ran with --only (collaborationProofWalk 49/49, compareReviewWalk 29/29) with a 43/43 mutation failure proof; the whole walk was not rerun for this item.

**Known gaps:** The mention email is not proved: DG-150 has not merged.; The DG-339 ten-session load test was not run.

**Where the code lives:**

- `scripts/tests/managed-e2e-browser.mjs`
- `src/comments/`

### DG-231 — Focal emphasis for architecture diagrams

Completed 2026-10-25. Roadmap item: [DG-231](/Roadmap/completed/DG-231-focal-emphasis/item.md).

**Shipped:** emphasis: focal on architecture nodes, zones and flows (schema, completions, spec_guide, not-for-kind); technical lens draws the accent tint and stroke, focal-touching flows take the accent stroke and marker, other flows muted; emphasis.budget layout_report advisory with a patch demoting the extra focal; viewer, export and document-embed parity test; browser proof in light and dark (next-wp run 2026-10-25).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-232 — Cross-cutting bars

Completed 2026-10-25. Roadmap item: [DG-232](/Roadmap/completed/DG-232-cross-cutting-bars/item.md).

**Shipped:** layoutRole: crosscut on a zone (crosscut: before | after, one bar per side of a parent) with schema, completions and spec_guide; the plan lays the bar across the content, flows into a bar are absorbed into one lifted route per side with one label beside its line and end dots of its own; lifted routes take part in crossing hops; the visual lens draws the bar as a band; a layout_report advisory; lens round trip; walk step 21b2 (next-wp run 2026-10-25).

**Planned vs delivered:** The acceptance wording route.via reads route.crosscut in the build.

**Known gaps:** Refit after a node drag, story markers and selection for absorbed flows, and a single node as a bar (owner decision 2026-10-25: zones only for now) moved to DG-241.

**Where the code lives:**

- Not recorded.

### DG-233 — Stages banner for architecture diagrams

Completed 2026-10-26. Roadmap item: [DG-233](/Roadmap/completed/DG-233-stages-banner/item.md).

**Shipped:** Architecture diagrams can name their phases once in a band of chevrons, and every top-level node and zone sits in its phase column, on canvas, published viewer, export and sketch (audit of main 8e3162e3, 2026-10-26).

**Planned vs delivered:** Dark theme is covered through the tokens only, the top-to-bottom direction is not proven in a browser, and the PNG export is checked through the drawn-element list.

**Known gaps:** None.

**Where the code lives:**

- `src/spec/dialect/`
- `src/spec/compile/`
- `src/layout/`
- `src/panes/`
- `src/io/export.ts`
- `src/viewer/manifest.ts`

### DG-234 — Detail level on the technical lens

Completed 2026-10-27. Roadmap item: [DG-234](/Roadmap/completed/DG-234-detail-level-technical-lens/item.md).

**Shipped:** The technical lens has a per-reader detail level (Faithful, Balanced, Simplified) in view state, the address and the published link, never YAML: Simplified hides subtitles and descriptions, draws each flow as one caps token (protocol first, the rest on hover), folds the deepest zones to 12 or 7 leaves (overview: hint overrides), and draws a nested support zone as a bar; the SVG picture and the interactive HTML export draw the level on screen. Proof 2026-10-27: walk step detailLevelWalk 19/19 (gateway Faithful/Balanced/Simplified, SVG and HTML export at Simplified, lens round trip, lakehouse at all three levels, support and crosscut bars at Simplified); unit test 'at the Simplified level a flow's one token is its protocol when written, else its label' (layout-sketch.test.mjs).

**Planned vs delivered:** The sketch's protocol-first line (layout-sketch.ts, 39ae4b5c) duplicates overviewToken (edges/label-budget.ts): reverting either alone keeps the new sketch test green, reverting both fails it ('the protocol is the token'); the test pins the shared behaviour, not the line.; Fail-without-fix for the new bar check: with detail-level.ts no longer turning a nested support zone into a bar, detailLevelWalk failed exactly on it (supportSimplified.bar false); restored.; The walk's export helper waits up to 15 s for the toolbar Export button: a one-shot visibility probe missed it while the previous export menu closed.

**Known gaps:** A written crosscut bar beside an unfolded support zone starts at the second service at Faithful (DG-232 layout bug, found here, evidence screenshot detail-support-faithful): tracked as DG-266, which holds the release; the walk checks that bar at Simplified only until DG-266 lands.; Review findings 5 and 7 of 2026-10-25 stay open (a level change while the text does not compile draws the faithful compile; the switch shares the lens control's data-slot).

**Where the code lives:**

- `src/spec/compile/detail-level.ts`
- `src/edges/label-budget.ts`
- `src/shell/detail-level-control.tsx`
- `scripts/tests/managed-e2e-browser.mjs`

### DG-235 — Complexity budget advisories and port geometry metrics

Completed 2026-10-25. Roadmap item: [DG-235](/Roadmap/completed/DG-235-budget-advisories-geometry-metrics/item.md).

**Shipped:** Budget advisories (budget.nodes and siblings) with thresholds in one constants module and remedies as patches, documented in spec_guide; portCornerDistance, perpendicularExit and labelStrokeGap in layout metrics and the quality-harness JSON with a refreshed corpus baseline; crossing hop on the lower-priority orthogonal route that survives tidy and compaction, viewer and export parity; findings note docs/findings/2026-10-25-budget-advisories-port-metrics.md (next-wp run 2026-10-25).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-236 — Deployment artifacts and replica badges

Completed 2026-10-25. Roadmap item: [DG-236](/Roadmap/completed/DG-236-deployment-artifacts-replicas/item.md).

**Shipped:** artifacts: [{ name, version }] and replicas: n on architecture nodes (schema, spec_guide); chips stacked inside card and icon nodes with measured text and the node grown to fit; x-n replica badge; cross-zone flows in the link tone, in-zone flows muted, control flows keep their dots; legend entries; viewer and export parity; example and architecture starter rendered in the hosted browser proof (next-wp run 2026-10-25).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Catalog defaults for artifacts and replicas and an editor completion test for both keys were not built; moved to DG-240.

**Where the code lives:**

- Not recorded.

### DG-240 — Deployment catalog defaults and completion test

Completed 2026-11-05. Roadmap item: [DG-240](/Roadmap/completed/DG-240-deployment-catalog-defaults/item.md).

**Shipped:** A catalog part may supply default artifacts (1-8 {name, version}) and replicas (1-999) that an architecture node referencing it inherits; the node's own key wins and artifacts: [] draws none; invalid part values are reported and ignored; migration 068 accepts both keys in hosted catalog metadata (b580d64b8; gate --full green at 40c2545d and --db all green at 241404a0 on 2026-11-05, walk deploymentWalk passed).

**Planned vs delivered:** The editor completion test is coverage, not a fix proof: both keys were already offered before this item.

**Known gaps:** Migration 068 on live Azure data belongs to DG-123 (pilot acceptance).

**Where the code lives:**

- `src/spec/`
- `src/catalog/`
- `server/managed/`

### DG-241 — Cross-cutting bar follow-ups

Completed 2026-11-23. Roadmap item: [DG-241](/Roadmap/completed/DG-241-crosscut-bar-follow-ups/item.md).

**Shipped:** A lifted crosscut route follows a drag (content end on the content border, bar end on the bar, label with it; unchanged when nothing moved) and draws selected, with the story markers of the flows it absorbs, when one of them is selected (6047c019; pnpm gate exit 0 873s on patch-identical 80429b68; crosscutWalk 16/16 on 6047c019)

**Planned vs delivered:** Milestone 3 (single node as a crosscut bar) dropped by owner decision 2026-11-23: a crosscut bar stays a zone only; The refit shows during a drag and while the first-drag prompt waits; manual layout draws no lifted routes, so a kept drag needs nothing more

**Known gaps:** Bridges (hops) on a moved lifted route are dropped until the next layout; No browser check of the absorbed flows' story markers; unit tests only

**Where the code lives:**

- `src/edges/`
- `src/layout/`

### DG-266 — Crosscut bar spans all content beside a support zone

Completed 2026-10-27. Roadmap item: [DG-266](/Roadmap/completed/DG-266-crosscut-bar-beside-support/item.md).

**Shipped:** A written crosscut bar spans its parent's whole content at every detail level, also beside a sibling layoutRole: support zone: planCrosscuts records the authored children (a support tier's layout-only group replaced by its members) as the bar's content, so the bar stretches from the first service and lifts that service's flows with the rest. Unit test 'DG-266: beside a support zone the bar still spans all its content and lifts all its flows' (crosscut.test.mjs, before and after placements) failed without the fix (bar 173..502, content 48..502) and passes with it; walk step detailLevelWalk 19/19 now requires the bar above API to Store at Faithful (442..1045 over content 462..1045); pnpm gate green.

**Planned vs delivered:** None: the fix is the one the item named (authored ids in the bar's content); the plan trace now names the authored children too.

**Known gaps:** None.

**Where the code lives:**

- `src/layout/crosscut.ts`
- `scripts/tests/crosscut.test.mjs`
- `scripts/tests/managed-e2e-browser.mjs`

### DG-27 — Composite rendering

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-27](../../Roadmap/completed/DG-27-composite-rendering/item.md).

**Shipped:** Composite rendering: collapsed node with inner ports, inline zone, expand transition, drill-down with breadcrumb, Open component

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-27.md (in the source repository)

### DG-274 — One avatar colour from identity everywhere

Completed 2026-10-29. Roadmap item: [DG-274](/Roadmap/completed/DG-274-avatar-colour-identity/item.md).

**Shipped:** Every person's avatar initials take one ink hashed from their id (personInk, FNV-1a mod 6) on every hosted surface (comment cards and chips, admin, explorer, access and share dialogs, project cards, page and people, Home, document hero, editing banner, history, mentions, pickers, Settings profile and the sidebar account row), and an open thread's marks draw in the author's same ink; evidence: commit 3962e4c2, pnpm gate --full green in 534s stamping tree 3cbccd8c, pnpm gate --db green (managed-backup) per supervisor, unit tests in scripts/tests/person-surfaces-avatars.test.mjs and scripts/tests/comment-marks-shapes.test.mjs, light and dark screenshots reviewed by the supervisor.

**Planned vs delivered:** Reverses DG-207-b (stored ink wins) by owner decision 2026-10-29 (option B, one avatar colour everywhere): subjects.marker_color is still stored and sent as markerColor, but no colour reads it, so every commenter's colour changed once and two people may share an ink.; The initials letters mix 45% ink instead of DG-273's 50%, because the light coral initials read 4.44:1 at 50%; every ink now clears 4.5:1 in light (4.7-6.2:1) and dark (5.6-6.0:1). The six-ink palette is unchanged.; Two avatars the design system draws itself also take the wash: the Settings profile picture (inline) and the sidebar NavUser row (data-person-ink wrapper plus one rule in src/index.css).

**Known gaps:** A resolved thread's marks and author avatar stay pencil grey (owner confirmed 2026-10-29: no change); people not known by id (handed-over folder former owners, groups) keep grey initials.; No server change and no migration: markerColor stays in the API, database and backup export.

**Where the code lives:**

- `src/comments/marks/ink.ts`
- `src/managed/person-avatar.tsx`
- `src/comments/`
- `src/settings/profile-section.tsx`
- `src/shell/access-section.tsx`

### DG-285 — Premium authoring surfaces, visual craft and motion

Completed 2026-11-01. Roadmap item: [DG-285](/Roadmap/completed/DG-285-premium-workspace-craft/item.md).

**Shipped:** Premium authoring surfaces, visual craft and motion: the RS-24 anatomy mapped onto shared tokens; the element edit modal's frame, touch targets, tab problem mark, nested picker layers and revoked-access state on DG-286's modal; the link form, find and replace, the visual insert gallery, artwork exit, the reference picker's Choose-then-Configure steps and the referenced-diagram popup; contrast, surface ladder, 8 px radius and 120/160/200 ms motion in both themes; canvas craft (title card, legend sheet on a phone, Overview and Read labels); the RS-24 Web type scale; menu geometry; honest loading and three distinct open failures; figure-to-diagram motion with a way back; presentation continuity of camera and paused flow. Evidence: everything landed on main; the last landing is 94d23ce3. gate --full on 47633d0f found 10 unit failures. Eight were stale menu pins, fixed by 94d23ce3. Two MCP pins were already fixed by later main commits. gate --full on 94d23ce3 was still running at retirement time. gate --db all on 47633d0f failed 4 suites: managed-document-kind, managed-template-import, managed-mcp-document-write and managed-free-personal. All four are in the folder-rules area (Components/Catalog refusals, free-form Personal) owned by the free-folders work DG-297 to DG-301. They are not in these items' files. The full browser walk on 47633d0f was still running. elementEditCraftWalk passed 50/0, and elementEditModalWalk passed 28/0. craftProofWalk passed up to and including the figure motion; its remaining steps are pending in the full walk.

**Planned vs delivered:** Supervisor defaults recorded in the item: the selection toolbar stays 38 px; surfaces keep the neutral the organization grey rather than RS-24's green tint; the reference picker stays the 1,024 px xl size; the element modal keeps DG-286's tabs instead of RS-24's collapsible groups and the shared dialog shell's header and footer bands; the menu anchor gap stays brand-ui's 6 px. The ten gaps of the M6 acceptance pass were built afterwards in 47633d0f.

**Known gaps:** RS-24 A19 on representative target hardware moved to DG-123 (pilot acceptance). The craftProofWalk steps after the figure motion (A15 canvas, A16 presentation, menus, A14 contrast, A19 traces, 200 % zoom, A20 export) are pending in the full walk; their results, and those of gate --full on 94d23ce3, are not claimed here.

**Where the code lives:**

- `src/chrome/`
- `src/interaction/`
- `src/managed/`
- `src/shell/menu-geometry.css`
- `src/index.css`

### DG-286 — Edit diagram elements in a modal

Completed 2026-11-01. Roadmap item: [DG-286](/Roadmap/completed/DG-286-element-edit-modal/item.md).

**Shipped:** Edit diagram elements in a modal: in edit mode, right-click Edit… and Delete… open one tabbed modal with a live preview for any node, zone, connection or the diagram itself, in architecture, sequence, process, tree, marketecture and data model diagrams; Save writes one exact edit and one undo step, with discard and conflict checks and read-only component elements; a connection's ends stay as drawn; identity is changed or removed through the reference picker with a comparison step; Add node here… places a node at the click or in a zone; links in the file format, validator, schema, completions and MCP, the picker's link mode, one kind-icon registry used everywhere, the node badge, card links, story links that open present mode and locked links. Evidence: everything landed on main; the last landing is 94d23ce3. gate --full on 47633d0f found 10 unit failures. Eight were stale menu pins, fixed by 94d23ce3. Two MCP pins were already fixed by later main commits. gate --full on 94d23ce3 was still running at retirement time. gate --db all on 47633d0f failed 4 suites: managed-document-kind, managed-template-import, managed-mcp-document-write and managed-free-personal. All four are in the folder-rules area (Components/Catalog refusals, free-form Personal) owned by the free-folders work DG-297 to DG-301. They are not in these items' files. The full browser walk on 47633d0f was still running. elementEditModalWalk passed 28/0. Design review PASS by the supervisor.

**Planned vs delivered:** A connection's From and To are not edited in the modal; they change by redrawing or in source (owner 2026-11-01). Self-loops and duplicate connections warn but stay allowed. Editing moved into this modal instead of RS-24's docked Properties inspector; the modal's frame, touch targets and tab problem mark were refined by DG-285.

**Known gaps:** The results of gate --full on 94d23ce3 and of the full browser walk on 47633d0f are not claimed here.

**Where the code lives:**

- `src/interaction/`
- `src/state/element-edit.ts`
- `src/links/`
- `src/spec/dialect/`

### DG-305 — Versioned standalone illustration authoring toolkit

Completed 2026-12-19. Roadmap item: [DG-305](/Roadmap/completed/DG-305-atlas-illustration-toolkit/item.md).

**Shipped:** A coding-capable client installs the authoring package and builds detailed native illustrations with the versioned standalone toolkit (atlas-illustration-build/1, toolkit 1.1.0): deterministic bytes, stable semantic parts, pinned recipes and profiles, unsupported versions refused; the three samples are reviewed in light and dark, at phone width and at 4x on their joints, and a saved toolkit illustration is keyboard-reachable on the hosted canvas with every declared part a stop and Escape resetting (docs/findings/2026-12-19-illustration-toolkit-acceptance.md).

**Planned vs delivered:** The visual receipts were reviewed by a separate reviewer agent from screenshots, not by a person; a person's look moved to DG-456 (lead 2026-12-19).; The 2026-11-01 integrated gate was red; the acceptance rests on the focused suites, the walk step illustrationAuthoringWalk (green 50/50, red when the runtime skips a part) and the nightly proofs on main since then, not on that run.; The 2026-11-01 engine receipt was superseded: toolkit 1.1.0 (DG-358) changed the samples' SVG, so all three samples were recaptured and re-receipted.

**Known gaps:** Hosted concurrent peak memory and latency of the builder are not measured here; they belong to the hosted builder (DG-306).; Only the three samples carry visual receipts; another input needs its own.

**Where the code lives:**

- `src/illustration/authoring/`
- `scripts/illustration-author.mjs`
- `scripts/tests/managed-e2e-browser.mjs`

### DG-316 — Equal line labels share only where the lines run together

Completed 2026-11-23. Roadmap item: [DG-316](/Roadmap/completed/DG-316-line-labels-share-by-side/item.md).

**Shipped:** Shared flow captions group by the side each flow meets the shared box; a caption split after layout places each flow's own label beside its route; per-flow shareLabel: false (dialect v1/v2, schema, editor help, viewer manifest, MCP dialect guide) keeps a flow's own label (64d07d8a; pnpm gate exit 0 1076s on patch-identical 4b6a323f; 5 reached DB suites green 134s; walk shareLabelWalk+labelPlacementWalk 12/12 60s; shared-label-place.test.mjs 8 tests with fail-without-fix proof)

**Planned vs delivered:** Contract stays 3.14.0: shareLabel reaches MCP as guidance text and the capabilities hash only, no tool or argument change

**Known gaps:** No inspector control for shareLabel (a new control needs the owner per the ui-controls rule; open decision); The change reaches 150 DB suites; tonight's --db all on main covers the ones not run; The retiring local-mode script tests/flow-label-groups.mjs was not run

**Where the code lives:**

- `src/edges/group-flow-labels.ts`
- `src/spec/dialect/`
- `scripts/tests/shared-label-place.test.mjs`

### DG-415 — Diagram theme fills and outlines

Completed 2026-11-22. Roadmap item: [DG-415](/Roadmap/completed/DG-415-diagram-theme-fills-outlines/item.md).

**Shipped:** Diagrams and components take theme-role fills and solid or dashed outlines; renderers pick contrasting ink; new diagram.infra role; spec_schema carries the keys and the MCP contract version is bumped

**Planned vs delivered:** landed on main as squash ef931c0b; builder gate exit 0 (8 steps, 894 unit tests) on fce38b6f; one manual hosted browser check on port 6295

**Known gaps:** no hosted end-to-end browser check added (follow-up DG-423); the 81 reached DB suites and the walk run in the supervisor's proof batch on main

**Where the code lives:**

- `src/spec/dialect/`
- `src/nodes/`
- `src/style/`
- `schema/`

### DG-416 — Dark diagram canvas and presentation density

Completed 2026-11-22. Roadmap item: [DG-416](/Roadmap/completed/DG-416-dark-canvas-presentation-density/item.md).

**Shipped:** style.canvas dark ground and density: presentation; dark frames and typography on canvas, live view, published viewer, document and story embeds; presentation density measured by the lane-grid family

**Planned vs delivered:** landed on main as squash ef931c0b; builder gate exit 0 (8 steps, 894 unit tests) on fce38b6f; one manual hosted browser check on port 6295

**Known gaps:** no hosted end-to-end browser check added (follow-up DG-423); the 81 reached DB suites and the walk run in the supervisor's proof batch on main

**Where the code lives:**

- `src/layout/families/`
- `src/style/`
- `src/viewer/`

### DG-417 — Marketecture two-way arrows, layer label cells and legend

Completed 2026-11-22. Roadmap item: [DG-417](/Roadmap/completed/DG-417-marketecture-arrows-label-cells-legend/item.md).

**Shipped:** a <-> b arrow sugar and direction key with heads at both ends; titlePlacement: cell and titleFill on horizontal regions; legend none, auto or a label map drawn inside the sheet

**Planned vs delivered:** landed on main as squash ef931c0b; builder gate exit 0 (8 steps, 894 unit tests) on fce38b6f; one manual hosted browser check on port 6295

**Known gaps:** no hosted end-to-end browser check added (follow-up DG-423); the 81 reached DB suites and the walk run in the supervisor's proof batch on main; a two-way arrow between adjacent rows draws short, readable only at zoom

**Where the code lives:**

- `src/spec/dialect/`
- `src/edges/`
- `src/nodes/marketecture/`

### DG-427 — Marketecture: a two-way arrow between neighbours keeps a minimum length

Completed 2026-11-22. Roadmap item: [DG-427](/Roadmap/completed/DG-427-marketecture-a-two-way/item.md).

**Shipped:** A two-way marketecture arrow between adjacent siblings is at least 40 px long (two 9 px heads and 22 px of line): the gap it crosses widens, counting the padding between each end and the gap; a pinned gaps entry stays as written; one-way, channel and grid arrows lay out as before (71d7dac9; pnpm gate exit 0 in 1099 s on de046a76, 832 of 1069 unit tests; new marketecture-two-way-arrow-length test fails 3 of 4 without the fix).

**Planned vs delivered:** The reservation reuses the labelled-arrow gap reservation in the lane-grid layout instead of a separate pass; dialect-v2 §8 gains one sentence. No DB suite is reached; the marketecture rendering walk step runs in the next full walk after the one on 577b1c15.

**Known gaps:** Arrows that are not between adjacent siblings (rows 1 and 3, cross-region) are not lengthened; a pinned gaps entry can still make a two-way arrow shorter than 40 px.

**Where the code lives:**

- `src/layout/families/`

### DG-438 — Diagram walk contrast fixes: selected node outline and field edges

Completed 2026-11-23. Roadmap item: [DG-438](/Roadmap/completed/DG-438-diagram-walk-contrast-fixes/item.md).

**Shipped:** The canvas selection and path outlines draw in the on-surface brand rung (--primary-text), 6.88:1 light and 12.61:1 dark; the neutral pack's field edge (--input) reads at 3:1 or more on every surface in both themes (landed 852dd61b; supervisor walk --only craftProofWalk,toolbarsWalk green on 852dd61b, 325 s)

**Planned vs delivered:** The owner's every-field choice was asked for the light theme; toolbarsWalk measures dark too, so the same 3:1 rule moved dark --input from 0.38 to 0.56 lightness in this item (agreed with the supervisor, no follow-up); canvas-craft.test.mjs pinned the old var(--primary) outline; its regex now names var(--primary-text), the flush-outline intent unchanged

**Known gaps:** The owner may later narrow the darker field edge to the link form only; reversible in the pack's light.css and dark.css

**Where the code lives:**

- `src/index.css`
- `pack/neutral/theme/`
- `scripts/tests/selection-field-contrast.test.mjs`

### DG-463 — Marketecture presentation density: filling pillars, full bullets, readable chevrons

Completed 2026-11-29. Roadmap item: [DG-463](/Roadmap/completed/DG-463-marketecture-presentation-density-filling/item.md).

**Shipped:** Under density: presentation, marketecture pillar tiles share their column's height, size: bullet items keep their bullet and wrap left-aligned at 18 px without an ellipsis, and chevron stage captions and bullets draw at 18 px uncut; caption nodes carry density. Landed on main as e6d31182 (squash of wp/deck-fixes); pnpm gate exit 0 (1121 s) on the rebased branch; walk step deckLayoutFitWalk green (53 s) with screenshots in .evidence/managed-e2e/

**Planned vs delivered:** Kinds skill text updated in the same item; the kind baseline hash of the presentation deck fixture moved because captions now carry density (review round 1).

**Known gaps:** Chevron columns stay at the stage height, so short stages leave empty space below their bullets.

**Where the code lives:**

- `src/layout/families/`
- `src/nodes/marketecture/`
- `src/spec/compile/compile-marketecture.ts`

### DG-468 — Frameless diagram canvas and one frame per embed

Completed 2026-11-29. Roadmap item: [DG-468](/Roadmap/completed/DG-468-frameless-diagram-canvas/item.md).

**Shipped:** style.canvas accepts none for architecture and marketecture (v0 and v1); other kinds refuse it with not-for-kind. The generated schema says default draws a framed ground panel, dark a dark one, none no panel. canvas none draws no ground panel, border, radius or shadow; regions and tiles draw on the host surface in light and dark. One frame per embed (owner decision 2026-11-29, One frame everywhere): an embed whose document frame is plain or card draws the diagram without its ground panel; with frame=none the diagram's own canvas is the only frame. The guide's write rules name canvas none and the rule; MCP tool contract 4.13.0. Proof: diagramFrameWalk (a canvas-none marketecture alone and embedded with frame=none, computed-style and edge-pixel checks in light and dark) and the diagram-fills unit tests. Landed in fb104ff3 and d39632bd.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** The published viewer and export drawing of canvas none is proven by unit tests and code reading, not by a browser step.

**Where the code lives:**

- `src/spec/dialect/definitions.ts`

### DG-470 — Illustration kit: camera as a parameter and exact curves

Completed 2026-11-29. Roadmap item: [DG-470](/Roadmap/completed/DG-470-illustration-kit-camera-as/item.md).

**Shipped:** The illustration kit's camera carries its view direction (azimuth, elevation): orthographic() projects solids for any angle, iso() is its fixed case and stays bit-identical, and dimetric() adds the 2:1 view (azimuth 45, elevation 30, ground axes at 26.57 degrees) with correct face visibility and depth order; primitives draw solids for any camera that sees all three faces and refuse others by name. An arcs option of drawSolids and decalNodes, off by default, writes circular footprints, rounded corners and circular face details as exact arc commands: the RS-15 line look spike subject drops from 50,256 to 18,066 bytes, shows no facet at 4 times and is accepted by the SVG contract. Every fixture this checkout can build (17 of 21) keeps its bytes; release-1.1.0 source pins re-hashed for camera, solid, scene and primitives, toolkit 1.1.0 unchanged (compatibility review in the item log). Main 9767f3ae, pnpm gate --base 39a00cbc green in 964 s.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** The four icon fixtures (screen-card, cloud-platform, analytics-dashboard, ai-model) cannot be built in this checkout, which has no organization illustration icon set; with stand-in icons they are identical between base and head, but their committed bytes were not rebuilt.; A 2:1 sidecar keeps projection iso and names the camera in its camera record; defining that record in the illustration standard is carried to DG-471.

**Where the code lives:**

- `src/illustration/kit/camera.mjs`
- `src/illustration/kit/solid.mjs`
- `src/illustration/kit/scene.mjs`
- `src/illustration/kit/primitives.mjs`
- `scripts/tests/illustration-camera.test.mjs`
- `scripts/tests/illustration-camera-view.test.mjs`
- `scripts/tests/illustration-camera-2to1.test.mjs`
- `scripts/tests/illustration-arcs.test.mjs`

### DG-471 — Line look profile for object figures

Completed 2026-11-30. Roadmap item: [DG-471](/Roadmap/completed/DG-471-line-look-profile-for/item.md).

**Shipped:** A line look profile for object figures (atlas-line/1): every face filled with the ground, one 1 px outline, a 0.5 px crease ring on solids (none on repeated or thin ones), three new line tokens (ink-edge, ink-mid, ink-mark) with theme roles, and one hero part drawn as an accent line by default, a dark line, or a solid accent part whose side tone is computed from each theme's accent; fitted to a 5:4 plate over every declared pose, with its own audit rules (one hero, no text, tops above sides). Three fixtures (line-compute-store, line-crate, line-gauge) built byte-identically with zero findings, and a contact sheet in RS-15 outputs. In print without the whitepaper design, a line figure prints a darker accent of the theme's own (4.5 against the paper); every existing picture keeps its print colours. Hosted builds and MCP accept the profile with optional hero and dense (contract 4.15.0, docs/managed-mcp.md row, kind guide, skills, docs/illustration-standard.md). Hosted browser walk lineIllustrationWalk: canvas, document, print, exported viewer, theme preview. Existing assets keep their bytes; the shaded profiles still refuse 0.5 px and have no crease. Commits 0a5eaa51 and 71ccdd66.

**Planned vs delivered:** A theme's own hex accent under a line figure in plain print is darkened only when it measures under 4.5 on white (lead judgement inside the owner's 4.5 goal); a whitepaper print with an own accent such as #009845 stays at 3.60, outside the decision's scope.

**Known gaps:** Owner review of the contact sheet and of the known limit (0.5 px lines lighter on ordinary-resolution screens) moved to DG-456. Phone width not covered by the browser walk.

**Where the code lives:**

- `src/illustration/kit/tokens.mjs`
- `src/illustration/kit/solid.mjs`
- `src/illustration/authoring/profiles-v1.mjs`
- `src/illustration/inline/print-tokens.ts`
- `src/illustration/inline/tokens.ts`
- `server/managed/mcp/authoring-capabilities.mjs`
- `scripts/tests/helpers/line-illustration-walk.mjs`

### DG-472 — Figure model: an object described as data

Completed 2026-12-02. Roadmap item: [DG-472](/Roadmap/completed/DG-472-figure-model-an-object/item.md).

**Shipped:** An object figure is written as data (illustration body figure, atlas-figure/1; nothing in the file runs): validated in a pure module, its still derived in the line look and four named frames derived deterministically without a GPU, accepted by the dialect as one of four illustration bodies, and built, validated and previewed through hosted MCP (illustration_build, illustration_validate, illustration_preview take figure beside the unchanged recipe input; contract 4.17.0). Landed as d06b993a; re-verified on dce3d08a: 21 unit files 410 of 410, mcp:reference --check matched, walk figureModelWalk 29 of 29 (77 s).

**Planned vs delivered:** Milestone 1 stopped at the round trip; the owner accepted face marks (at most 32 per figure) and a hero family of 2 to 12 parts on 2026-11-30. Milestone 4 stopped on three missing kit capabilities; the owner had them built in this item in the kit's own modules (a line render with no hero, a render into a given plate, a solid turned off its extrusion axis), all byte-neutral for existing fixtures, with per-part line tones and family copies added in milestone 3. Milestone 4's human review of the frames was not recorded and moved to DG-456; the milestone is ticked on its unit tests.

**Known gaps:** No database suite builds or saves a figure (managed-illustration-build has no figure case); the save through MCP is proven only by the walk step figureModelWalk.; The audit's sameTraces falsely refuses a cylinder family at some fractional offsets (pre-existing; no model reaches it; an audit change is the owner's).; The hero drawing is not chosen in the file in version 1 (documented exclusion, docs/dialect-v2.md section 16).; Live hover and click, the published viewer and a real PDF file were not exercised by the browser step; on a phone-width canvas the fitted figure's 1 px lines read paler.

**Where the code lives:**

- `src/illustration/figure/`
- `src/illustration/kit/`
- `src/spec/dialect/`
- `server/managed/illustration-build-services.mjs`
- `server/managed/mcp/illustration-tools.mjs`

### DG-473 — Illustration skill: object figures

Completed 2026-12-19. Roadmap item: [DG-473](/Roadmap/completed/DG-473-illustration-skill-object-figures/item.md).

**Shipped:** The illustration skill offers object figures end to end: family first, one plan message with three concepts, the object, the hero and its one move, the assembly table, the line look, the figure model through MCP with its named frames, and (stage 3) the live figure: the intro, the hero's answer to hover and click, turn and zoom within limits, the keyboard walk, reduced motion, the five styles with the embed's override, and a story step driving progress and state, with what not to promise (new reference live-figures.md; authoring package 1.8.0; no MCP contract change). Evidence: stages 9767f3ae, 32e4c767, ec3c68b3 and wp/DG-473-s3; illustration-skill-object-figures 8 of 8 with a revert proof (5 of 8 red on the base text).

**Planned vs delivered:** Milestone 5 closed by decision: the evaluation kit (three object briefs, one explanation brief, pass checks, what each run records, the evidence table per client kind) is in the log; the runs need real external clients and a person and moved to DG-456 on 2026-12-19 (lead, no subagent rehearsal).; Stage 3 adds no tool or argument: the live figure, the styles and the story drive were shipped by DG-474, DG-476 and DG-475, and the skill teaches them; the skill test reads the runtime's limits from its documentation.

**Known gaps:** No client kind has run the object-figure journeys yet; the coding-capable and MCP-only runs and the reviewer who names the object are in DG-456.; A shader style (dots, pencil, walls) cannot be seen in the MCP preview; the skill tells the client to say so in its report.

**Where the code lives:**

- `mcp/skills/atlas-illustrations/`
- `scripts/tests/illustration-skill-object-figures.test.mjs`

### DG-474 — Live figures: assembly, hero response, turn and zoom

Completed 2026-12-02. Roadmap item: [DG-474](/Roadmap/completed/DG-474-live-figures-assembly-hero/item.md).

**Shipped:** A figure model (atlas-figure/1) draws live over its still on the canvas and in a published page: it assembles (stack, draw or none intro), its hero answers hover, click and leave, and it turns and zooms within limits, with keyboard part walk, touch and reduced motion; the engine and three 0.160.0 are bundled and load only where a figure is shown; print, exports and a page without WebGL keep the still. Landed as 41df61b6 (walk test fix 8cdabc28). Parity 12 of 12 cases within tolerance (docs/findings/2026-11-30-live-figure-parity.md). Re-verified on main 56c787c9 on 2026-12-02: unit illustration-live-adapter, -boundary, -host, -mount, -runtime, check-live-build and audit-ui 86/86; hosted walk step liveFigureWalk green in 328 s (an earlier run that day, beside another session's gate, failed only the reduced-motion intro comparison for one fixture, a screenshot timing race; the re-run passed).

**Planned vs delivered:** Built while DG-472 (figure model) stays active: the live runtime draws the figure model code already on main (src/illustration/figure/); DG-472's open milestones (six real models, the dialect figure body, hosted MCP build) do not hold anything DG-474 delivers.

**Known gaps:** Frame time on a named real phone is an owner step, moved to DG-456.; Known limits: the engine keeps its zoom private, so after an engine-side zoom reset the runtime did not see, one Escape may be swallowed; the managed image build does not run the live build check (the ordinary production build does); the development viewer plugin can pair template and live files from different builds (development only).; The walk's reduced-motion check compares the first drawn frame with the settled one by screenshot and can fail under machine load when the intro finishes before the first screenshot.

**Where the code lives:**

- `src/illustration/live/`
- `src/nodes/illustration/use-live-figure.ts`
- `scripts/check-live-build.mjs`

### DG-476 — Figure styles on screen and in print

Completed 2026-12-19. Roadmap item: [DG-476](/Roadmap/completed/DG-476-figure-styles-on-screen/item.md).

**Shipped:** A figure is shown in one of five styles chosen by its file or the embedding host (line, accent part, dots, pencil, textured walls): live on screen, as an engine frame at paper density in the browser print and a document's PDF, in the render service's story PDF and scene image, and on the offline published page (20 MB frame budget per page); MCP's illustration build, validate and preview take style and hero (5.14.0). Evidence: slices 3dc343235, 05eb8e11b, 24cc6d0d8, 927f78724 and the slice 5 walk proof (figureStylesWalk with the render service, 205 of 205).

**Planned vs delivered:** Milestone 7 proven by machine (print media, the render service's PDF and scene image, the offline page); a real print-dialog print and the owner's viewing moved to DG-456.; Frames are the plate's natural size times 300/96, not the placed width at 300 dpi; the page holds at most 2 WebGL contexts at once (the vendored engine unedited), not 1.; A hero given with a non-line style is left out with a warning by the MCP build, not refused (the dialect only warns).

**Known gaps:** Pencil and walls not drawn through the render service (dots and line measured); the 20 MB page budget proven by unit test only; a reader's own browser print cannot reach the server log; no server log line for the offline page (the author is told instead).

**Where the code lives:**

- `src/illustration/`
- `src/managed/figures/`
- `src/viewer/figure-frames.ts`
- `src/io/publish-figure-frames.ts`
- `server/managed/mcp/illustration-tools.mjs`
- `scripts/tests/helpers/figure-styles-walk.mjs`

### DG-86 — Canvas entry, lens control and navigation

Completed 2026-10-10. Roadmap item: [DG-86](/Roadmap/completed/DG-86-ui-canvas-entry-lens-navigation/item.md).

**Shipped:** Opening a diagram plays the canvas entry, the lens control and the navigation map follow the drafting concept (2a2ea722, f8de0fb9, merge 4c927ba9); pnpm check green 2026-10-10 on hosted-parity (3029 pass, 0 fail)

**Planned vs delivered:** Reversed on 2026-10-07: the lens control became icon-only and the visible L key badge was removed (b50bda3e, 52a71f96); the key stays announced through aria-keyshortcuts

**Known gaps:** None.

**Where the code lives:**

- `src/panes/canvas-entry.ts`
- `src/shell/top-bar.tsx`

### DG-89 — Drafting texture layer

Completed 2026-10-10. Roadmap item: [DG-89](/Roadmap/completed/DG-89-ui-drafting-texture-layer/item.md).

**Shipped:** Home and the canvas carry the drafting texture: hairline rails, drafting marks, canvas sheet marks and a Project/Sheet/Scale title block (95932cb8, 835ab137); pnpm check green 2026-10-10 on hosted-parity (3029 pass, 0 fail)

**Planned vs delivered:** Owner round 2 removed the 80 px paper lines and the Home dot field, so the acceptance wording about canvas paper and the dot field no longer applies

**Known gaps:** None.

**Where the code lives:**

- `src/home/landing-parts.tsx`
- `src/chrome/title-block.tsx`

### DG-91 — Diagram kind spine: kind key, layout family registry, Create dialog

Completed 2026-10-04. Roadmap item: [DG-91](/Roadmap/completed/DG-91-diagram-kind-spine/item.md).

**Shipped:** Diagram kind spine: root kind key (dialect v2, read only under diagram "2"; v0/v1 byte-identical), LayoutFamily registry with the ELK path as layered, kind-aware top bar, title badge and notice, legend and export sheet, one Create dialog with illustrated kind cards, roles and kind-specific starters, and MCP diagram_create(kind, starter), spec_schema(kind), catalog_search(usableIn). Merges 5e119d5, D2, 6ac4beb, 49c3fd8+bfba2ee, da84a9f; evidence docs/findings/2026-10-04-dg91-acceptance.md (pnpm check 1322/1322, upgrade pixel-identical, create-dialog 23/23, kind-chrome 13/13).

**Planned vs delivered:** Owner no-V1-impact rule: DIALECT_VERSION stays "1" and the managed engine's readable versions stay 0/1, so the internal platform reports diagram "2" files as unsupported; the Create dialog and starters write architecture as diagram "1" without kind (the mock previewed "2").; kind is read only under diagram "2"; a root kind key in a v0/v1 file stays an unknown-prop warning (compile and managed equivalence baselines prove v0/v1 unchanged).; Components are written by one exclusive createUniqueFile write instead of the components/create route, which only wrote blank text; New component… is kept as a second entry opening the Create dialog with Component preselected (RS-08 section 6).; LayoutFamily also has relayout (zone-fold relayout); layout-from-spec.ts is unchanged because it is the layered implementation; the MCP listing tool is workspace_tree (the item said diagram_list) and it hides starters/; schema/managed-api.v1.json untouched.

**Known gaps:** No vocabulary, layout engine, lenses, legend or sheet ratio for any kind but architecture (DG-92 to DG-96); catalog_search usableIn is a no-op until DG-93.; Not verified: screen reader; published offline viewer for a non-architecture kind; older tests/*.mjs browser scripts (workspace-recovery, r1-demo-tour and others) resolve Playwright through the stale ../../home/package.json path and cannot run in this checkout.

**Where the code lives:**

- `src/spec/dialect/`
- `src/layout/families/`
- `src/chrome/kind-chrome.ts`
- `src/home/create-dialog.tsx`
- `src/workspace/starters-core.ts`
- `server/mcp/tools/`

### DG-92 — Sequence diagram kind

Completed 2026-10-04. Roadmap item: [DG-92](/Roadmap/completed/DG-92-sequence-kind/item.md).

**Shipped:** Sequence diagram kind under diagram "2" + kind: sequence: participants, messages (sync/async/return/self/create/destroy, sugar ->, ->>, -->), nested fragments (alt with else, par with and), notes; deterministic in-house sequence layout family with activation bars, fragment padding, sheets and a geometry check; renderers with UML heads and protocol chips; drawn in canvas, live view and the offline viewer (sequence notes published); stories over messages; Full/Compact lenses, message-kind legend, per-sheet export; participant reorder under layout: manual writing only the order; Create option and four starters (blank, request-response, HTTPS handshake with TLS 1.3 PSK alt, OAuth code with PKCE); catalog protocols as kind: protocol with usableIn. Merges 3cb05e6, 33f92e0, d49f9d4, e889131, d6589ea, eeb0b23; evidence docs/findings/2026-10-04-dg92-acceptance.md (pnpm check 1515/1515; browser suites 38+29+13+4+13+23 all passing).

**Planned vs delivered:** Owner decision: par operands use and (Mermaid convention), alt keeps else; published sequence files include their notes while architecture still omits notes.; Authored message positions are 1-based; notes gained after for vertical placement and participants an icon override; ws/ participant refs are dropped on publish because they supply nothing to the picture yet.; Stories draw the Full lens while a step is selected; exports with more than one sheet offer one PNG/SVG file per sheet (there is no PDF export); the Auto/Manual control shows only for kinds with their own layout family.

**Known gaps:** Not verified: Firefox/WebKit, screen reader, touch or phone-width dragging, Alt+arrow reorder on Windows/Linux, #dev/spec-check page in a browser, drill-down or component preview of a sequence file; any text edit re-lays out the whole sequence.; catalog usableIn is stored but not filtered (DG-93); the internal platform still reports diagram "2" files as unsupported by design.

**Where the code lives:**

- `src/spec/dialect/`
- `src/spec/compile/compile-sequence.ts`
- `src/layout/families/sequence.ts`
- `src/nodes/sequence/`
- `src/edges/message-edge.tsx`
- `src/state/sequence-graph.ts`
- `src/story/sequence-story.ts`
- `workspace/starters/sequence/`

### DG-93 — Marketecture kind and lane-grid layout family

Completed 2026-10-05. Roadmap item: [DG-93](/Roadmap/completed/DG-93-marketecture-kind/item.md).

**Shipped:** Marketecture kind under diagram "2" + kind: marketecture: nestable regions (panel, band, column, row, grid, stack, hub; direction, gap, padding, align, justify, weight, columns, chevron connector), tiles chip/tile/card/bullet with members and badges, captions, badges and arrows (straight/elbow, a -> b sugar), ids derived when omitted; in-house lane-grid layout family (bottom-up intrinsic sizes, top-down distribution, integer deterministic rects, geometry check, 16:9 sheet with a 1.5x upscale cap); renderers in canvas, live view and offline viewer; Slide/Canvas lenses, 16:9 export, theme: org selects the organization visual profile; reorder tiles and resize region weights under layout: manual (order and weights only, no free xy); nine starters (blank, stack, pillars, hub, capability map, journey and three showcases: AI foundation, platform overview, Answers/MCP ecosystem); the architecture visual lens laid out by lane-grid with lane-layout.ts removed and exact parity; Promote lens to marketecture diagram; drill-in references across kinds (navigation only, read-only &into= route, 16-hop bounded chain, none in published files) and replacement review for tiles, regions and participants; catalog usableIn facet with org-capabilities and connectivity parts, Capabilities and Connectivity roots, Use in row and tile snippets, MCP catalog_search(usableIn) and kind-filtered ref completions. Merges 447084e, 03a2aa3, 5f2b52b, 4cb41ef, d1e4ad9, 0ccb85e, 022c857, 6e22b48; evidence docs/findings/2026-10-05-dg93-acceptance.md (pnpm check 1799/1799; browser suites 63+12+23+8+23+13+38 passing, visual-lens parity 37/37 DOM digests).

**Planned vs delivered:** Owner decision: the three reference pictures are not in the repository, so the showcase starters are good-looking original examples built from the RS-08 §1 descriptions rather than copies.; Owner decision: navigation-only links may point both ways; drill-ins take no part in cycle detection or depth limits, inline expansion keeps both (refines RS-08 §5).; No marketecture legend: tiles draw no categories and the organization profile forbids per-node colour.; In a region with spare room and no weights, the first resize hands that spare room to the resized pair (documented in docs/dialect-v2.md §8.9).; The visual lens keeps today's router on lane-grid rectangles (exact parity); the engine's own arrows serve authored marketecture only.

**Known gaps:** Not verified: Firefox/WebKit, screen reader, touch or phone-width dragging and resizing, story playback or presenting with a drill-in open, drilling inside a published viewer, a 17-hop bounce in a browser (unit-tested), the #dev/spec-check page and Monaco completions for the kind in a browser.; A nested marketecture opens in the Slide lens, so a small file is drawn small; small kind starters sit at the 1.5x cap with generous empty sheet.; Pre-existing browser failures unchanged by DG-93 (lens-navigation, lens-motion, lens-recovery, layout-composition, publish-viewer) and older tests/*.mjs scripts that still resolve Playwright through a stale path are follow-ups.

**Where the code lives:**

- `src/layout/families/`
- `src/spec/dialect/`
- `src/spec/compile/compile-marketecture.ts`
- `src/nodes/marketecture/`
- `src/edges/mk-arrow-edge.tsx`
- `src/state/marketecture-graph.ts`
- `src/visual/lens-lane-grid.ts`
- `src/visual/promote-lens.ts`
- `src/interaction/drill-refs.ts`
- `workspace/starters/marketecture/`
- `catalog/parts/<org>-capabilities.yaml`
- `catalog/parts/connectivity.yaml`

### DG-94 — Process diagram kind with swimlanes

Completed 2026-10-05. Roadmap item: [DG-94](/Roadmap/completed/DG-94-process-kind/item.md).

**Shipped:** Process kind under diagram "2" + kind: process: lanes (persona catalog refs supply title and icon), optional phases, ten step types (start, end, task, decision, gateway exclusive/parallel, document, data, event, annotation with at, subprocess), next edges with a -> b: label sugar or map form (label, condition, default, step), direction default TB, strict lanes, positioned diagnostics; in-house swimlane-layered layout family (ELK layered ranking with model order and phase partitions, lane and phase banding with measured headers, an own orthogonal router with branch side rules, labels at the branch origin, default marks, 24 px final segments, deterministic work budget; checkProcessGeometry); renderers for every step shape, lane and phase bands, next and association edges; drawn on canvas, live view, drill-down, preview and the published viewer; lane legend; stories over next edges; export at the layout size; Create offers Process with Blank, With swimlanes, Approval and the Sales hand-off showcase; four personas (developer, data steward, executive, support engineer); drag within a lane under layout: manual writing only the step's cross-axis position; subprocess drill-in (navigation only, any kind) and inline expansion of process subprocesses (prefixed ids, host lane and phase, cycle and depth limits). Merges 3688a78, 5ad1a6d, 8211303, 91eedbc, aa832a4, 196c22e, 613af78, c436da1, 0646e9e; evidence docs/findings/2026-10-05-dg94-acceptance.md (pnpm check 2356/2356; process-activation 50/50, process-render 13/13, process-drag 24/24, process-subprocess 13/13; sales hand-off zero geometry errors and zero edge-node crossings in TB and LR).

**Planned vs delivered:** Owner decision: the owner's sales hand-off picture is not in the repository, so the acceptance starter is an original sales hand-off flowchart built from the item's description.; Drag within a lane ships as dragging across the flow only: a step keeps its row and slides sideways within its lane and phase (position written relative to the cell); free placement inside the cell produced against-flow edges and overlaps in most measured drops.; Layout pass 3 is an in-house orthogonal router instead of ELK INTERACTIVE re-routing (interactive mode moved fixed nodes; the fixed algorithm routed through shapes); the DG-95 ERD family reuses the router with its own defaults.; Inline expansion places the child's steps in the host step's lane and phase with the host kept as the entry and no frame; published files keep expansions (child embedded) and drop drill-ins.

**Known gaps:** Not verified: Firefox/WebKit, screen reader, real touch devices, story playback with motion on.; Narrow lanes give a dragged step only a small sideways range; Re-layout under Manual keeps written positions; a step dropped onto another step can get a line through its label; about 430 unrelated edge-overlap pairs across a 360-layout random sweep are reported as info, not errors.; tests/create-dialog.mjs and tests/kind-chrome.mjs expectations went stale through DG-95/DG-96 (Data model selectable; no undrawn stand-in kind left); owned by those items.

**Where the code lives:**

- `src/spec/dialect/normalize-process.ts`
- `src/spec/dialect/validate-process.ts`
- `src/spec/dialect/process-edit.ts`
- `src/spec/compile/compile-process.ts`
- `src/spec/compose/expand-process.ts`
- `src/spec/flow-spec/process.ts`
- `src/spec/flow-spec/process-layout.ts`
- `src/layout/families/swimlane-layered.ts`
- `src/nodes/process/`
- `src/edges/process-edge.tsx`
- `src/state/process-graph.ts`
- `src/story/process-story.ts`
- `src/layout/use-process-drag.ts`
- `workspace/starters/process/`

### DG-95 — Entity-relationship kind with organization data-model import

Completed 2026-10-06. Roadmap item: [DG-95](/Roadmap/completed/DG-95-erd-kind/item.md).

**Shipped:** ERD diagrams (kind: erd) draw in Atlas: schemas, entities and typed columns (pk, fk, nullable, pii), relations with crow's-foot cardinality attached to column rows, view modes (all columns, keys, names) that keep relations attached, a star-schema arrangement with the fact centred and dimensions on ring 1, organization hints (synthetic key, link table, data island, fact/dimension), renderers adapted from the brand-ui data-model block, ERD starters, and a From the organization app import that maps organization tables-and-keys into ERD text. Evidence: merges 62db365, 009e769, cb7d955, f429d98, 257184f, 8299566, 5c16576, d2fd925, 43921b1; pnpm check green on main (2497 tests, 2495 pass, 0 fail at 6efaf3f); docs/findings/2026-10-05-dg95-erd-activation/ and docs/findings/2026-10-05-dg95-erd-render/.

**Planned vs delivered:** The published @elabs-ai/components-data has no entity node or relation edge, so the table node and relation edge were copied from the brand-ui copy-own data-model block with a provenance note (owner decision 2026-10-05).; Below zoom 1 crow's-foot end marks are enlarged to at least 9 px on screen, capped by the stub, so they read at fit-to-screen (orchestrator decision).

**Known gaps:** Acceptance bullet 2 (Demo Banking through the vendor's MCP server) is proven on a hand-made banking sample only; the owner waived the real-model check for retirement on 2026-10-06 and it is tracked as DG-101 (created, not scheduled).; Follow-ups recorded in the DG-95 log: starters/ writability and non-atomic exclusive create in the local file service, a shared font wait for every family, one generic keep-layout helper, penalised track reservation in DG-94's router, completions inside map-form entity/column/center, and story playback over an ERD in a browser.

**Where the code lives:**

- `src/spec/dialect/`
- `src/layout/families/`
- `src/nodes/erd/`
- `src/edges/`
- `src/state/erd-graph.ts`
- `server/mcp/org-erd.mjs`
- `workspace/starters/erd/`

### DG-96 — Tree kind: tidy tree and radial variants

Completed 2026-10-06. Roadmap item: [DG-96](/Roadmap/completed/DG-96-tree-kind/item.md).

**Shipped:** Tree diagrams (kind: tree) draw in Atlas: nested nodes with title shorthand, catalog and ws/ refs, dashed labelled cross links; tidy TB/LR (d3-hierarchy) and radial variants with cross links routed clear of cards; a story step frames a whole subtree; ws/ drill-in navigates; export and offline viewer parity; Create starters Blank, Capability tree (60 nodes, LR) and Decomposition (radial); manual sibling reorder by drag or Alt+arrow with atomic, comment-preserving YAML write-back. Evidence: merges f835a08, 1a9a391, 53d1e5d, 3050dd8, acca25a, 9bd52b3, 974d218, fix 6efaf3f; pnpm check 2497 tests, 2495 pass, 0 fail on main; tests/tree-activation.mjs 32/32 in the orchestrator's own run; docs/findings/2026-10-06-dg96-tree-activation/, docs/findings/2026-10-06-dg96-tree-render/, docs/findings/2026-10-05-dg96-tree-parity/.

**Planned vs delivered:** Tidy cross links use a deterministic orthogonal channel router (the layout contract's cross route became a 1+3k cubic spline) after three rounds of single-curve tuning traded card crossings against hugs, labels and speed.; The Capability tree starter opens left to right (owner decision 2026-10-06): top-down it is 6528 px wide and fits at about 12 %.; d3-hierarchy (the one new dependency) draws tidy trees after a parity test against ELK mrtree; radial uses the family's own wedge and ring placement because ELK radial overlapped.; Alt+arrow is claimed on the canvas only in edit mode on cards of the reorder kinds (tree, marketecture, sequence, process), with held repeats tracked until key-up; elsewhere it stays the browser's Back/Forward. direction-ignored is info, and the shape toggle never deletes an authored direction.

**Known gaps:** The pre-existing YAML reader crash on self-referencing or exploding aliases is tracked as DG-98 (created, not scheduled); until then editor completions on valid alias-using tree files may offer ids the compile does not produce.; Not verified: touch dragging, real OS key auto-repeat, Safari and Firefox, presenting and the font-priming late re-layout in a browser.; Latent edge cases recorded in the DG-96 log: touching-card reach caps in radial routing (cards never touch today) and widget-in-card keyboard handling (no widgets live inside cards).

**Where the code lives:**

- `src/spec/dialect/`
- `src/spec/compile/compile-tree.ts`
- `src/layout/families/`
- `src/nodes/tree/`
- `src/edges/`
- `src/state/tree-graph.ts`
- `src/story/tree-story.ts`
- `src/interaction/card-keys.ts`
- `src/layout/use-tree-reorder.ts`
- `workspace/starters/tree/`
