---
type: "Documentation"
title: "Dialect and composition"
description: "The YAML dialect: parser, validator, schema, compiler, reference-first composition and the visual layer block."
tags: ["documentation", "DC-01"]
timestamp: "2026-12-02T11:23:15Z"
status: "current"
---

# Dialect and composition

## Subject

The YAML dialect: parser, validator, schema, compiler, reference-first composition and the visual layer block.

## Scope

**In:** The YAML dialect: parser, validator, schema, compiler, reference-first composition and the visual layer block.

**Out:** The managed Internal V1 platform, which is recorded in DC-08.

## Where the code lives

- `src/spec/`
- `schema/`

## Delivered increments

### DG-09 — Dialect v0 parser (yaml, positions kept), validator with line/col issues, JSON Schema

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-09](../../Roadmap/completed/DG-09-dialect-parser-validator-schema/item.md).

**Shipped:** Dialect v0 parser (yaml, positions kept), validator with line/col issues, JSON Schema

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-09-definition-gaps.md (in the source repository)

### DG-10 — Compiler

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-10](../../Roadmap/completed/DG-10-compiler-to-flowspec/item.md).

**Shipped:** Compiler: dialect → FlowSpec v1 (minimal in-app core) → React Flow nodes/edges

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** No separate findings file; see the roadmap item and the R1 engineering handoff.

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

### DG-137 — Document references and follow-publication resolution

Completed 2026-10-16. Roadmap item: [DG-137](/Roadmap/completed/DG-137-document-references-resolution/item.md).

**Shipped:** Documents reference other assets. Directives with ws/ and catalog/ references and step, node, section and part fragments are parsed with positioned diagnostics, headings carry stable ids, and story steps gain an id key in the dialect. Migration 025 lets documents pin (pin kind doc, schema 25): the server derives a document's pins from its references on every create, save, restore and import, treats them as followed references rather than closure, and refuses approval while a part is still a draft. A follow-publication resolver answers, for a revision (live, or exactly its pins) and for a publication (live, or as approved), each embed's status: published, draft (only for someone who may author the part), restricted (identical to unknown), withdrawn, cycle, too deep or over budget; a part whose policy facts fail is a 503. Saves in the hosted diagram and document editors and MCP diagram writes give id-less story steps and headings ids that avoid the ids the head already has; in the text editor those ids join the person's undo step, and a reference to an id-less step gets the fix-it diagnostic. The document preview draws each embed as a status placeholder without showing heading ids, and a published document offers the as-approved view with the number of parts changed since approval. Evidence: full DB run 474 of 474 on e06449e2; walk Step 21i (documentReferencesWalk) passed in slice runs (118 of 118, and inside DG-138's 113 of 113); pnpm check 4243 pass, 0 fail on 7b8ce372; MCP suite 25 of 25. The full hosted browser walk on main c688cf3a on 2026-10-16 passed 718 of 722 checks: every document step (21g to 21l) passed with no page errors, and the four failures were the end-of-run 5xx sweep catching policy-lock 503s (PostgreSQL 55P03; three POST /api/v1/folders, one GET /api/v1/personal); every feature check after them passed.

**Planned vs delivered:** Owner decision 2026-10-15: ids a save adds join the person's undo step in the text editor, and an id typed past is moved back to the end of its heading, in safe cases only.; Owner decision 2026-10-15: undo on the diagram canvas following the same rule moved to the follow-up DG-149 (canvas undo for save-time ids).; Owner decision 2026-10-15: the slice run's GET /api/v1/personal 503 policy-lock timeouts were accepted as a known gap, with no re-run before the merge to main.; A part whose policy facts fail answers 503 service-unavailable on the references routes (review finding, commit da396cd3); save-time derivation and approval still read such a part as unreadable.; 2026-10-16 fixes on main: a new save-time id never repeats one the head has (commit 623f917f), and MCP saves reserve the replaced revision's step ids (commit 7d4f59c8).; Stored reference diagnostics read back with a generic message per severity, so fix-it texts appear only in a refused save; an operator import always applies the shared-document private-draft rule (assumptions, step 3a).; Retired together with DG-140, DG-138, DG-143 and DG-139 after the one full hosted walk on main c688cf3a; the owner accepted its four policy-lock 503 sweep failures and asked for the fix to be planned as DG-152 (owner decisions 2026-10-16).

**Known gaps:** Under load the hosted server can answer 503 service-unavailable when a transaction waits about 2 s for the policy row lock (PostgreSQL 55P03 at stage policy-lock); the full walk's 5xx sweep can fail on it, as it did four times on main c688cf3a (owner accepted 2026-10-15 and 2026-10-16; fix planned as DG-152).; Undo on the diagram canvas still records a save's added step ids as their own step; follow-up DG-149.; A part probe spends the shared read budget, so an author who knows a part's id can tell an existing unreadable part from an unknown one by 429 versus 200 (accepted limit).; A history import locks pinned documents in two sorted batches; a resulting deadlock surfaces as the retryable transaction-retry-required.; Restore and import have no save-time read-budget hook; the shared-save refusal is tested for ref-cycle only; the test that a kept pin survives a concurrent trash may not prove its claim.; MCP refused-save diagnostics can shift by one line per added id, and MCP does not give a lost id back to its step.; A heading whose text after a moved id ends in a closing brace can leave the cursor after the id; after an undo, repeated headings and identical steps get fresh ids; typing right after a save that wrote ids starts a new undo step.; Lists and block quotes hold no directives (a documented departure from remark-directive).

**Where the code lives:**

- `server/managed/migrations/025-document-references.sql`
- `server/managed/document-references.mjs`
- `server/managed/document-pins.mjs`
- `server/managed/document-resolution.mjs`
- `server/managed/routes/mcp.mjs`
- `src/spec/dialect/story-step-ids.ts`
- `src/managed/editing/managed-editing.ts`
- `src/managed/editing/editor-write-back.ts`
- `src/managed/document-embeds.ts`
- `src/managed/document-embeds-extension.tsx`
- `src/managed/use-document-references.ts`
- `src/managed/document-heading-ids-extension.ts`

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

### DG-147 — Diagram node docs linking to document sections

Completed 2026-10-17. Roadmap item: [DG-147](/Roadmap/completed/DG-147-node-docs-to-document-sections/item.md).

**Shipped:** A diagram node's own docs may link to a section of a hosted document (ws/<document id>#section:<heading id>, or #part:<part path>/section:<heading id> in a research document); any other ws/ docs value gets one docs-section-link warning, never an error. In the hosted app the node's card shows one Open linked section action in place of Open docs (also on a document figure's card); its dialog reads nothing until opened, then reads the document as the viewer (the head for someone who may author it, else its current publication), cuts the section with DG-146's part and section reader, keeps an internal mark, and offers Open document, which opens the document scrolled to that heading. Any failed read shows one fixed line, byte for byte the same for an unknown and an unreadable document; a section the document does not hold shows another fixed line. A published standalone HTML diagram shows nothing for a section link: the publisher writes every ws/ docs value as an empty value and the viewer build swaps the action for an adapter that draws nothing. The docs field description and generated schemas name both forms. Browser walk Step 21q covers the flow. Main 0897d9b6; orchestrator gates: pnpm check 4807/0, format, planning, build:managed, the section-link browser check, content-workflows database suite 29/29, document slice 108/108.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Edit mode, the phone's Preview tab and presenting at a section were not checked in a browser; the live check moved to DG-123.; The research-part link form is covered by component and unit tests only, not by the browser walk.; Document exports (DG-141, not on main yet) were not checked with a section link.; The viewer build's forbidden-module check was not seen stopping a build on a real leak.; In the published viewer an element node whose own docs was a section link falls back to its catalog's web link; the hosted card shows the section action instead.; The docs-section-link warning is given for zones and nodes only.

**Where the code lives:**

- `src/spec/dialect/docs-link.ts`
- `src/managed/document-section-link.tsx`
- `src/managed/section-heading-line.ts`
- `src/viewer/create-snapshot.ts`
- `src/viewer/adapters/document-section-link.ts`

### DG-172 — Illustration reuse references: image slots and art on tiles and nodes

Completed 2026-10-18. Roadmap item: [DG-172](/Roadmap/completed/DG-172-illustration-reuse-references/item.md).

**Shipped:** ::image takes label, icon, accent and highlight for the asset's declared slots. art: on marketecture tiles, architecture nodes and illustration elements draws design/<slug>, catalog/illustration-primitives/<slug> or ws/<id> inline, with the icon's supply precedence, in canvas and viewer; any other value is unknown-art.

**Planned vs delivered:** Reuse of the kit's drawings goes through the catalog's Illustration Primitives folder, which art: names directly, instead of the RS-14 design family (owner decision 2026-10-18).

**Known gaps:** The hosted walk step for the Illustration Primitives folder (illustrationPrimitivesWalk) was not run: owner decision 2026-10-18 to close out without it.

**Where the code lives:**

- `src/spec/dialect/art.ts`
- `src/illustration/inline/art-source.ts`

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

### DG-183 — Free-drawn animated SVG illustrations

Completed 2026-10-20. Roadmap item: [DG-183](/Roadmap/completed/DG-183-free-drawn-animated-svg/item.md).

**Shipped:** An illustration file holds a freely drawn SVG (root svg plus a parts map of titles and documentation per data-part); Atlas draws it on the canvas, in the viewer, the export and documents with hover part cards, its walkthrough story, declared draw-on, flowing-line and pulse motion and the drawing's own SMIL and keyframes, all at rest under reduced motion and in print; hosted saves and MCP writes refuse an unsafe drawing as a bad-svg error at its YAML position; the kit writes motion markers and wraps a build into a file; the MCP kind guide and skill teach it. Evidence: pnpm check 5654/5654, format and planning checks green at 9ec5280d; DB suite green with the MCP subtest 27/27 after the contract fix

**Planned vs delivered:** Hosted diagnostic messages stay generic by contract; the bad-svg and unknown-part codes were added to the hosted contract enum so the code and the YAML line reach MCP clients; The hosted walk ran once (185/186) and stopped at an older step, the starter History panel not closing on Escape, before the new drawing checks; the owner moved that run to DG-123

**Known gaps:** Draw-on is skipped for shapes whose length the browser cannot measure; pulse replaces the scene float on the same part

**Where the code lives:**

- `src/spec/dialect/`
- `src/illustration/`
- `src/nodes/illustration/`
- `server/managed/svg-contract.mjs`
- `server/managed/mcp/`
- `mcp/skills/atlas/`

### DG-221 — Registry entry, source grammar, compiler and validator

Completed 2026-10-24. Roadmap item: [DG-221](/Roadmap/completed/DG-221-registry-entry-source-grammar/item.md).

**Shipped:** Presentation source grammar and pure compiler shared by server and client: slide splitter and header parser, ::slot, :::box, ::notes, ==key phrase==, reveal/only/{.fragment}, visibility flags, generated ids on save (idempotent); typed primitive vocabulary with parent rules and budgets; custom-HTML sanitizer with every removal a diagnostic; brand rules L-106, L-108..L-110 and reference rules L-301..L-303 through an injected resolver; the expected.json fixture runner is part of pnpm gate and every fixture in tests/fixtures/presentations/ passes. Asset kinds presentation and presentation-template in the server and client registries, migration 039 widening the stored-kind checks, the stored-kind enums in schema/managed-api.v1.json, MCP tool contract 1.11.0: every diagram and Markdown tool refuses a presentation naming presentation_write and a template as changed in Atlas; a person decides their proposals; operator import refuses presentations/ and presentation-templates/ as not-a-document. Inspection keeps both kinds unvalidated until DG-222 supplies the template contract.

**Planned vs delivered:** Owner decision 2026-10-24: the measured fixtures L-201, L-202, L-203 (and the measured L-107) need the rendered DOM; the runner checks their static stage and lists them as pending; DG-223 owns the measured stage (milestone added there).; Owner decision 2026-10-24: the pilot deck's real text wins over the template contract's budgets (card title 48, comparison sides 32, highlight 72), with role-named tones and two contrast pairs adjusted; the template contract carries the amendment.; The fixtures settle two contract wordings: the template is named corporate (not org-corporate) and an unknown slot is L-003. The kind id is presentation-template (hyphen, as the item, concept and every kind id); the MCP contract's presentation_template underscore is for DG-222/DG-227 to correct.

**Known gaps:** Not run on the merged result: pnpm gate --db all and the hosted browser walk (machine load average 120-210 from parallel sessions). The implementer's --db run passed 28 suites including migration 039; managed-mcp timed out on public_get on base code too, so its new proposal-kind assertions have not run on PostgreSQL. DG-222's end-of-item walk covers both.

**Where the code lives:**

- `server/managed/presentation-source.mjs`
- `server/managed/presentation-html.mjs`
- `server/managed/presentation-compile.mjs`
- `server/managed/asset-kinds.mjs`
- `server/managed/migrations/039-presentation-kinds.sql`
- `scripts/tests/presentation-fixtures.test.mjs`

### DG-222 — Brand template asset, manifest, class vocabulary and `.potx` importer

Completed 2026-10-25. Roadmap item: [DG-222](/Roadmap/completed/DG-222-brand-template-asset-manifest/item.md).

**Shipped:** Brand templates are a document kind (presentation-template): one YAML document whose versioned manifest derives the compiler contract (deep-equal to the test contract), a layered stylesheet stack with a fixed class vocabulary, recolourable inlined icons, and the corporate 1.0.0 template seeded as starter content. Approval enforces semver rules under a lock on the template name and returns a migration report for a major step. Administrators import a .potx master into the catalog design section within fixed bounds. The template's page shows every layout, surface and primitive in a sandboxed frame; a contract route serves the derived contract.

**Planned vs delivered:** The template write tool over MCP stays with DG-227; MCP refuses template writes.

**Known gaps:** Owner screenshot review of the corporate template's preview page moved to DG-123.

**Where the code lives:**

- `server/managed/presentation-templates.mjs`
- `server/managed/presentation-render.mjs`
- `src/managed/template-preview.tsx`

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

### DG-243 — Flow animation styles

Completed 2026-10-26. Roadmap item: [DG-243](/Roadmap/completed/DG-243-flow-animation-styles/item.md).

**Shipped:** Flow motion is a short green beam (none, pulse or continuous at slow, medium or fast); only data flows move by default, at a speed set by their schedule, and pause and reduced motion stop it (audit of main 8e3162e3, 2026-10-26).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- `src/particles/`
- `src/edges/`
- `src/spec/dialect/`
- `src/spec/compile/`
- `server/compose-edits.mjs`
- `server/managed/mcp/`

### DG-26 — Dialect v1 + composition core

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-26](../../Roadmap/completed/DG-26-dialect-v1-composition/item.md).

**Shipped:** Dialect v1 + composition core: reference-first nodes (ref: catalog/… and ws/…), expand, dotted ids, component:, description/docs/status, resolver, propagation, v0→v1 and reference-first migration (R1 cut)

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-26-dialect-v1.md (in the source repository), DG-26-inline.md (in the source repository)

### DG-36 — Visual layer in the dialect

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-36](../../Roadmap/completed/DG-36-visual-layer/item.md).

**Shipped:** Visual layer in the dialect: visual: block (boxes, lanes, pills, hides, flow overrides), zone roles, derivation rules, materialize, catalog capability field

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-36.md (in the source repository)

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

### DG-417 — Marketecture two-way arrows, layer label cells and legend

Completed 2026-11-22. Roadmap item: [DG-417](/Roadmap/completed/DG-417-marketecture-arrows-label-cells-legend/item.md).

**Shipped:** a <-> b arrow sugar and direction key with heads at both ends; titlePlacement: cell and titleFill on horizontal regions; legend none, auto or a label map drawn inside the sheet

**Planned vs delivered:** landed on main as squash ef931c0b; builder gate exit 0 (8 steps, 894 unit tests) on fce38b6f; one manual hosted browser check on port 6295

**Known gaps:** no hosted end-to-end browser check added (follow-up DG-423); the 81 reached DB suites and the walk run in the supervisor's proof batch on main; a two-way arrow between adjacent rows draws short, readable only at zoom

**Where the code lives:**

- `src/spec/dialect/`
- `src/edges/`
- `src/nodes/marketecture/`

### DG-426 — Marketecture: an empty diagram warns, and bands or tiles point to the right key

Completed 2026-11-22. Roadmap item: [DG-426](/Roadmap/completed/DG-426-marketecture-an-empty-diagram/item.md).

**Shipped:** A marketecture with no regions (absent, null or an empty list) gets one empty-marketecture warning on regions (else on kind) and still compiles; unknown-prop on root bands/layers/rows names regions with type: band and children:, and on a region's tiles/items (any depth) names children:, code and severity unchanged. Landed as 0cb1e781; pnpm gate green (861 of 1068 unit files, 803 s); new scripts/tests/marketecture-guessed-shape.test.mjs with fail-without-fix proof; every shipped marketecture stays free of both.

**Planned vs delivered:** Milestone 3's dialect guide row is a marketecture rule line in the MCP kind guide plus a dialect-v2 section 8.6 row, not a contract diagnostic-meanings row: marketecture codes are not in the managed-api Diagnostic enum, so the tool contract stays 3.13.0 (only the capabilities snapshot's kind-guide hash changed).; The three DB suites the gate reports as reached (managed-facts-reads, managed-listing-cost, managed-review-publication) were not run per branch; they run in the next proof batch on merged main, not tonight's on 577b1c15.

**Known gaps:** No editor quick fix rewrites a guessed bands/tiles file into regions; the warning names the shape only.

**Where the code lives:**

- `src/spec/dialect/`
- `server/managed/mcp/kind-guide.mjs`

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

### DG-98 — Bounded YAML reader for every caller

Completed 2026-10-26. Roadmap item: [DG-98](/Roadmap/completed/DG-98-bounded-yaml-reader-for/item.md).

**Shipped:** The YAML reader walks a document iteratively: an alias inside the value it names, aliases nested over 64 deep, or over 100,000 values read through aliases stop the read with one positioned yaml-syntax issue instead of a stack overflow or a stall, for the compile, the hosted engine (MCP), the viewer and the editor; valid alias files read as before. The editor's tree and erd endpoints read the buffer as the compile does, aliases included (pnpm gate --full green, scripts/tests/bounded-yaml.test.mjs 8/8, all 8 fail on the old source).

**Planned vs delivered:** The stop reuses the existing yaml-syntax code rather than a new issue code, so the managed API's code list does not change.; The published viewer already refused cyclic or oversized values through its own bounded() check in src/viewer/manifest.ts; its test asserts a clean refusal rather than a new message.; The architecture branch of the editor endpoint list keeps its own node walk, which never resolves aliases; only tree and erd buffers moved to the dialect's reader.; DG-96 P1d leftovers folded in: idSeed is pure, resolveTree applies the normalize placement rule itself (duplicate dropped, depth limit kept), a reused parsed source must come from the same text.

**Known gaps:** No hosted browser walk step: the change has no new UI; the editor path is covered by the unit test through endpointMetadata.

**Where the code lives:**

- `src/spec/dialect/`
- `src/editor/`
