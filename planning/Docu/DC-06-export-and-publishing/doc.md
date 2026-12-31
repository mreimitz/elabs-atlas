---
type: "Documentation"
title: "Export and publishing"
description: "Image export and the self-contained interactive HTML viewer."
tags: ["documentation", "DC-06"]
timestamp: "2026-12-31T13:12:51Z"
status: "current"
---

# Export and publishing

## Subject

Image export and the self-contained interactive HTML viewer.

## Scope

**In:** Image export and the self-contained interactive HTML viewer.

**Out:** The managed Internal V1 platform, which is recorded in DC-08.

## Where the code lives

- `src/io/`
- `src/viewer/`
- `scripts/build-viewer.mjs`

## Delivered increments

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

### DG-141 — Branded PDF and flattened Markdown export

Completed 2026-10-17. Roadmap item: [DG-141](/Roadmap/completed/DG-141-document-pdf-and-markdown-export/item.md).

**Shipped:** A document exports as a branded PDF and as a flattened Markdown zip from the document page's Export menu (PDF, Markdown (zip)). The PDF is laid out in the browser by Paged.js 0.4.3 (exact pin, loaded only on export): a cover with only the fields the document's front matter has, a contents page with page numbers, running header and footer, page numbers after the cover, and 'Internal' in the footer of the internal kinds; one shared branded layout. The zip holds one .md built by DG-144's flattening with includes inlined, figures and story steps as PNG and SVG beside it, attached images, and safe names (stored zip writer with CRC-32, no new dependency). A customer-audience export drops every internal container, internal embed, internal figure element and story step, and a bundle part whose whole body is internal; a customer display always draws for the customer. A research bundle exports its parts in reading order under their titles. Before the file is handed over the browser writes an export record (POST /api/v1/documents/{documentId}/export-records, browser session, Origin and CSRF, 404 for unreadable documents and API keys, 409 when the parts changed): migration 029 extends exports with format, audience, view, publication, customer and creation time and adds export_parts with the server's own resolution of every part, immutable rows, creation-transaction sealing with a durable seal table (export_part_seals, as 002) and composite keys; the runtime gets SELECT and INSERT only and operators alone read records (no list in the app).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** No real customer PDF was saved and reviewed in Chrome or Edge; moved to DG-123 (pilot acceptance); Served notices for Paged.js and its helpers are not built; moved to DG-59 (licences listed in docs/findings/2026-10-17-pagedjs-licences.md); Step 11, image assets (DG-145 ws/ references) in exports, waits for DG-145 on main (owner decision 4: follow-up, not blocking); No front matter field names a customer logo yet; the cover draws one only when passed, and no real logo was tested; In a customer bundle export, a part whose only content is a plain include of an internal section, or only an HTML comment, still prints its title; The restricted-parts warning's focus return and its opening after the menu closes are unit-tested only; No per-person rate limit on the export-record POST (no cookie route has one); references are resolved outside the record's write transaction; The readiness seal-coverage query omits export_part_seals, docs/managed-server.md, docs/managed-storage.md and docs/managed-recovery-seals.md do not name it, and the xid-reuse test forges the xid in one cluster rather than through a real dump and restore; No MCP tool for export records and no idempotency key for the record POST

**Where the code lives:**

- `src/managed/document-export`
- `src/io/zip.ts`
- `src/io/export-menu.tsx`
- `server/managed/export-records.mjs`
- `server/managed/export-record-parts.mjs`
- `server/managed/routes/export-records.mjs`
- `server/managed/migrations/029-document-export-records.sql`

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

### DG-162 — brand-ui blocks: hero, charts, data table

Completed 2026-10-18. Roadmap item: [DG-162](/Roadmap/completed/DG-162-brand-ui-blocks-hero/item.md).

**Shipped:** Hero, chart and datatable are plain directives in the body grammar with the CSV in the document: hero (title, subtitle, picture, lead, links), chart (bar, line, area, pie, donut, scatter, kpi over the CSV body) and datatable (sortable, paged over the CSV body, drawn with @elabs-ai/components-data at the pinned 6.0.0). Each has an in-place form and a live drawing in the editor and is insertable from the toolbar. The chart is one Atlas-drawn SVG on every surface (editor, preview, viewer, paged view and PDF). A save now takes the visual editor's not-yet-reported change first, so an autosave inside Milkdown's 200 ms report debounce no longer drops an inserted block (b699c322, with a fail-without-fix unit test). Verified by pnpm check (5466 pass, 0 fail) and the hosted walk's blocks step.

**Planned vs delivered:** Charts are drawn by Atlas's own SVG, per the owner's same-SVG-on-every-surface rule, so @elabs-ai/components-charts is installed at the pinned 6.0.0 but not used.; The owner chose on 2026-10-18 to retire without a further full walk: the strengthened blocks step that inserts and edits each block in both themes (33a29997) passed 44 of 44 checks in a scratch run of sign-in plus that step; the last full walk (b699c322) ran the earlier version, light insert and edit plus a dark redraw and edit.

**Known gaps:** The full hosted browser walk on main b699c322 passed 1177 of 1183 checks; the 6 failures were all the end-of-run 5xx sweep answering 503 from the PostgreSQL 55P03 policy-lock timeout under load, the known issue planned as DG-152; The ::block{ref} asset form for these blocks is not built; it is recorded in DG-165's log.

**Where the code lives:**

- `src/document-editor/blocks/`
- `src/document-editor/visual-editor.tsx`

### DG-163 — Paged view with zoom in viewer and preview

Completed 2026-10-26. Roadmap item: [DG-163](/Roadmap/completed/DG-163-paged-view-with-zoom/item.md).

**Shipped:** The preview's Pages view lays the document out as the PDF export cuts it (one paginator) on the canvas's desk, with zoom in, zoom out and fit page (buttons, keyboard, pinch and Ctrl/⌘+wheel), several pages side by side at small zooms, the view remembered per person; hosted walk step documentExportWalk (21o) now also checks keyboard zoom (focus lights the cluster, Tab order, Enter and Space, Fit page returns to one fit) and a 390 px phone (sheets fit the width, no sideways scroll): 78/78 on 2026-10-26, each new check shown to fail against a broken product (no focus highlight, Fit page wired to zoom out, fit page ignoring the width).

**Planned vs delivered:** The owner's 2026-10-18 rework removed the page counter and the fit-width button and made the zoom cluster the canvas's; the switch sits on the preview, not in a View menu; since DG-247 the default view is Web, not Continuous. Goal and milestones reworded to match on 2026-10-26.

**Known gaps:** Dark theme on the paged view is checked by referenceDrawingWalk (the paper stays light), not repeated at phone width in documentExportWalk.; Two Ctrl+wheel events in the same animation frame step the zoom once (log 2026-10-17).

**Where the code lives:**

- `src/managed/paged-view.tsx`
- `scripts/tests/managed-e2e-browser.mjs`

### DG-166 — Document designs and print styles

Completed 2026-10-18. Roadmap item: [DG-166](/Roadmap/completed/DG-166-document-designs-print-styles/item.md).

**Shipped:** Documents choose a design: the design front-matter field, else the kind's export style, else plain; new optional fields type, category and subtitle. The whitepaper design draws the cover, running footer with hairline, green H2, uppercase navy H3, green bullets, numbered circles, tables, lead and chapter openers; full-bleed bands use a content fill plus a sideways box-shadow and margin-box fills (the spike's choice), artwork a page-box overlay. The paged view and the PDF read the same design module. Verified by unit tests, the print probe (103 pass, 0 fail) and the hosted walk's whitepaper steps in paged view and PDF.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** The full hosted browser walk on main b699c322 passed 1177 of 1183 checks; the 6 failures were all the end-of-run 5xx sweep answering 503 from the PostgreSQL 55P03 policy-lock timeout under load (five POST /api/v1/folders, one GET /api/v1/personal), the known issue planned as DG-152; the owner chose to retire with this gap on 2026-10-18

**Where the code lives:**

- `src/managed/document-export/`
- `src/managed/document-export/designs/`

### DG-167 — Whitepaper blocks

Completed 2026-10-18. Roadmap item: [DG-167](/Roadmap/completed/DG-167-whitepaper-blocks/item.md).

**Shipped:** The eight whitepaper blocks (callout, quote, features with feature, steps, band, lead, cta, and frame="card") are plain directives in the body grammar with validated attributes and round-trip-safe text, each with an editor view and form, insertable from the toolbar, and drawn alike in preview, viewer, paged view and PDF. Verified by unit tests and the hosted walk step with a band, a quote and a feature grid.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** The full hosted browser walk on main b699c322 passed 1177 of 1183 checks; the 6 failures were all the end-of-run 5xx sweep answering 503 from the PostgreSQL 55P03 policy-lock timeout under load (five POST /api/v1/folders, one GET /api/v1/personal), the known issue planned as DG-152; the owner chose to retire with this gap on 2026-10-18

**Where the code lives:**

- `src/managed/blocks/`
- `src/document-editor/views/`

### DG-168 — Design elements in the catalog and artwork placement

Completed 2026-10-18. Roadmap item: [DG-168](/Roadmap/completed/DG-168-design-elements-catalog-artwork/item.md).

**Shipped:** The catalog has a Design family: nine original SVG pieces (streaks, data lines, swooshes, light and dark variants) under public/icons/design/ with metadata in catalog/design.yaml, served by the catalog API, shown on the hosted Catalog page with a preview and the directive that places each, and found by MCP catalog search. Pieces are referenced as design/<slug> and placed by the design's rules (cover, chapter openers, closing band) and by the ::decoration directive. Verified by unit tests and the hosted walk's decorated cover and Design shelf checks.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** The full hosted browser walk on main b699c322 passed 1177 of 1183 checks; the 6 failures were all the end-of-run 5xx sweep answering 503 from the PostgreSQL 55P03 policy-lock timeout under load (five POST /api/v1/folders, one GET /api/v1/personal), the known issue planned as DG-152; the owner chose to retire with this gap on 2026-10-18

**Where the code lives:**

- `public/icons/design/`
- `catalog/design.yaml`
- `src/catalog/`

### DG-169 — Whitepaper template and footnotes

Completed 2026-10-18. Roadmap item: [DG-169](/Roadmap/completed/DG-169-whitepaper-template-footnotes/item.md).

**Shipped:** A Whitepaper template ships in Public/Templates. Footnotes sit at the foot of the page holding their call in the paged view and the PDF, and in an end list in the continuous view and the viewer. Verified by unit tests and the hosted walk's footnote and template checks in both themes, paged view and PDF.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** The full hosted browser walk on main b699c322 passed 1177 of 1183 checks; the 6 failures were all the end-of-run 5xx sweep answering 503 from the PostgreSQL 55P03 policy-lock timeout under load (five POST /api/v1/folders, one GET /api/v1/personal), the known issue planned as DG-152; the owner chose to retire with this gap on 2026-10-18

**Where the code lives:**

- `workspace/templates/`
- `src/managed/document-export/`

### DG-17 — Export

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-17](../../Roadmap/completed/DG-17-export/item.md).

**Shipped:** Export: PNG, SVG, vector clipboard — slide-ready framing with legend and title

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-17-export.md (in the source repository)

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

### DG-226 — Export and visual gate: server-side PDF and thumbnails, measured rules

Completed 2026-11-24. Roadmap item: [DG-226](/Roadmap/completed/DG-226-export-and-visual-gate/item.md).

**Shipped:** Server-side story PDF of any route and thumbnails through the render service, one render job per person, https-only service address and origins except private hosts (8ad5c9d7, 39f89e5a, 19d9c06c; combined proof on 0363770c green 2026-11-24 (gate --full 1120 s, gate --db, image:render, smoke:render))

**Planned vs delivered:** Live timing and the pilot PDF review moved to DG-123 (c682acc6)

**Known gaps:** MCP access follows in DG-335

**Where the code lives:**

- `server/managed/`
- `infra/azure/`

### DG-416 — Dark diagram canvas and presentation density

Completed 2026-11-22. Roadmap item: [DG-416](/Roadmap/completed/DG-416-dark-canvas-presentation-density/item.md).

**Shipped:** style.canvas dark ground and density: presentation; dark frames and typography on canvas, live view, published viewer, document and story embeds; presentation density measured by the lane-grid family

**Planned vs delivered:** landed on main as squash ef931c0b; builder gate exit 0 (8 steps, 894 unit tests) on fce38b6f; one manual hosted browser check on port 6295

**Known gaps:** no hosted end-to-end browser check added (follow-up DG-423); the 81 reached DB suites and the walk run in the supervisor's proof batch on main

**Where the code lives:**

- `src/layout/families/`
- `src/style/`
- `src/viewer/`

### DG-424 — Visual lens on a diagram kind without one draws the technical lens in documents

Completed 2026-11-22. Roadmap item: [DG-424](/Roadmap/completed/DG-424-visual-lens-on-a/item.md).

**Shipped:** A document embed asking for lens=visual on a diagram kind with only one look (marketecture) draws its technical lens on the page, in the web frame and in the lightbox, as story slides do; an embed of a story step with the visual lens keeps its note. Landed as main 12d50c9c (squash of bed5cc26); pnpm gate green (415 of 1062 unit tests); web-figures DG-424 test fails without the fix; reproduced and checked on pnpm dev:managed before and after with screenshots.

**Planned vs delivered:** Fixed by falling back at render time (the owner's first option), not by rejecting the lens in validation, so existing documents keep working.

**Known gaps:** The document editor's settings-window preview builds its own figure request without the fallback and was not checked; no hosted e2e browser check added (DG-423 carries the deck-fidelity browser checks).

**Where the code lives:**

- `src/managed/figures/`

### DG-43 — Publish

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-43](../../Roadmap/completed/DG-43-publish-interactive-html/item.md).

**Shipped:** Publish: self-contained interactive HTML (viewer bundle — both lenses, story, particles, catalog descriptions, icons inlined; read-only) + folder → static site + embed

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-43.md (in the source repository)

### DG-467 — Document chooses the frame around a diagram embed

Completed 2026-11-29. Roadmap item: [DG-467](/Roadmap/completed/DG-467-embed-frame-choice/item.md).

**Shipped:** A ::diagram embed takes frame=none|plain|card (card, today's frame, stays the default); a document design's figures.diagram-frame sets the default and the embed's own frame wins. none draws edge to edge with the caption, Open in Atlas, the draft badge and the expand control kept as overlays; plain draws a hairline border and radius without fill; on paper none and plain draw unframed and card keeps the DG-167 white card. The document guide and the skill's document reference list the values; MCP tool contract 4.13.0. Proof: diagramFrameWalk (computed styles and an edge-pixel check per frame, light and dark, 20 of 20) and the web-figures and document-references unit tests. Landed in fb104ff3 and d39632bd.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** The walk's edge-pixel check was never run against an embed that does draw a panel, so its sensitivity rests on the computed-style check before it and on arithmetic.

**Where the code lives:**

- `src/managed/figures/web-figure-frame.tsx`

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

### DG-568 — Document Web reader: smaller text, figures on the text width, diagrams without cards

Completed 2026-12-07. Roadmap item: [DG-568](/Roadmap/completed/DG-568-document-web-reader-smaller/item.md).

**Shipped:** The document Web reader uses smaller text (body 15/24 px), and every block except full-bleed fills stands on the 632 px text width; diagrams draw without a card unless the author writes a frame; galleries and column sections fit the text width.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** On main, not in a published release yet.

**Where the code lives:**

- `src/managed/document-web/role-tracks.ts`
- `src/managed/document-web/web-grid.css`

### DG-569 — Design pictures resolve through their own theme

Completed 2026-12-17. Roadmap item: [DG-569](/Roadmap/completed/DG-569-design-pictures-resolve-through/item.md).

**Shipped:** A design's picture resolves through the theme of the design that names it, then the default theme, then the release: on screen, in the PDF, in the hosted published view, in the Web reader's hero and in an assistant's document check (0efa882f31)

**Planned vs delivered:** Frozen design pictures from before themes held artwork are served too, by their hash and only when the bytes match it

**Known gaps:** The exported HTML file holds no design pictures and draws a tile's icon, which is its contract; a figure already drawn follows a later change of the default theme's picture only after a reload

**Where the code lives:**

- `server/managed/design-resolution.mjs`
- `src/catalog/design-overrides.ts`

### DG-571 — Document design print roles

Completed 2026-12-07. Roadmap item: [DG-571](/Roadmap/completed/DG-571-document-design-print-roles/item.md).

**Shipped:** A Basic document design can set the weight and colour of the descriptor and the contents rows, draw a light aside as a border, print one fixed line at the bottom left of the cover, and place the cover title with its own offset and maximum width. The paged view, print and the exported PDF show them, and the design editor and the MCP design tools write them (MCP 4.44.0).

**Planned vs delivered:** The acceptance text named a server PDF; a document's PDF is made by the reader's browser from the same print pages, so the exported PDF was checked.

**Known gaps:** The comparison of designs without the new roles was made before the approval fix and the rebase: 16 of 16 PDF pages and 38 of 40 screenshots identical, the other two different by 2 and 3 pixels in the zoom toolbar.

**Where the code lives:**

- `src/managed/document-export/designs/basic-roles.ts`
- `server/managed/document-design-schema.mjs`

### DG-581 — A document design decorates the closing band

Completed 2026-12-18. Roadmap item: [DG-581](/Roadmap/completed/DG-581-closing-band-artwork/item.md).

**Shipped:** A document design can place artwork and a logo in a document's closing band (zone rule on: closing): drawn in the last band when nothing printed follows it, on whatever page it lands, in the page view and the PDF; the design editor shows a Closing band page; MCP API 1.95.0 / MCP 4.74.0 accepts, returns and previews the rule. Evidence: commit on 744b9f0e9, walk documentClosingBandWalk 43/43, document-closing-band.test.mjs 9/9 (fail-without-change 9/9), DB hosted-design-review 24/24 and managed-mcp-design-area 17/17.

**Planned vs delivered:** The rule is named on: closing (option 1); the closing band is the body's last outermost band when nothing printed follows it; a closing logo resolves its theme role as an every zone does; story designs refuse the rule naming the zone. B4 needed no version rule change (a same-name move is a patch already), so its DB test has no revert proof.; Contract numbers were renumbered at landing to API 1.95.0 / MCP 4.74.0 because DG-542 slice A landed first with 1.94.0 / 4.73.0.

**Known gaps:** A dragged (rect) closing zone keeps its centre as a share of the page, and band art is not clipped to the band, so where the real closing band sits elsewhere than the editor's sample band the picture can fall outside the band, over text above it. Anchored zones (the default) stay in the band. Follow-up item to be allocated: place a dragged closing zone by its share of the band.

**Where the code lives:**

- `src/managed/document-export/designs/`
- `server/managed/document-design.mjs`

### DG-598 — A dragged closing zone stays inside the closing band

Completed 2026-12-19. Roadmap item: [DG-598](/Roadmap/completed/DG-598-a-dragged-closing-zone/item.md).

**Shipped:** A closing zone placed by hand in a document design is drawn at its place inside the closing band, wherever the band lands on the last page and however tall it is, in the paged view and the PDF; its stored place is unchanged (the editor's sample page box), read through the sample band's fixed frame, so existing designs keep their look in the editor without a version. The closing band clips its artwork at its top and bottom (side bleed kept), and the editor's sample closing page clips the same way, so closing art never draws over the text above.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-607 — Design system: usage, health and DESIGN.md export

Completed 2026-12-31. Roadmap item: [DG-607](/Roadmap/completed/DG-607-design-system-usage-design-md/item.md).

**Shipped:** A design system's Usage and export page shows usage by kind and health items with their fixes, and exports DESIGN.md by Download and Copy; GET /api/v1/design-systems/{system}/export?format=design-md; MCP design read part=usage and part=design-md (API contract 1.134.0, tool contract 5.41.0; commit 8a79e683c)

**Planned vs delivered:** The round trip is tested with Atlas's own DESIGN.md parser, written in this item before the importer; the DG-609 import reuses it; The export row held DESIGN.md only; CSS variables, token JSON and brand pack went to follow-up DG-628, since built (lead decision 2026-12-20)

**Known gaps:** No All N assets link, no pinned share in the version legend, no MCP card draft line (prototype items)

**Where the code lives:**

- `src/design/`
- `server/managed/`

### DG-628 — Design system export formats

Completed 2026-12-31. Roadmap item: [DG-628](/Roadmap/completed/DG-628-design-system-export-formats/item.md).

**Shipped:** A design system downloads as DESIGN.md, CSS variables, design tokens JSON and a brand pack, under the read permission, over HTTP and the MCP design tool (API contract 1.140.0, tool contract 5.46.0; commit 712888c67)

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- `server/managed/`
- `src/design/`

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

### DG-97 — Catalog entry images and uploaded icons

Completed 2026-10-05. Roadmap item: [DG-97](/Roadmap/completed/DG-97-catalog-entry-images/item.md).

**Shipped:** Any catalog entry's image can be changed from Edit entry: a picker over the whole icon library plus SVG/PNG upload (POST /api/catalog/image, stored in catalog/images/ as custom/<name>, served at /icons/custom/ behind the local guard). A shipped product's own logo can be replaced and restored; the replacement draws wherever the icon name is drawn, in the app, exports and published HTML. Merged in 060d0bd; evidence in docs/findings/2026-10-05-dg97-catalog-images.md; pnpm check green on the merge (2173/2173 Node tests), format:check, planning:check and lint:claude green.

**Planned vs delivered:** An independent review found six issues before merge (original-logo preview, replacement loops, stale uploads after a hand deletion, hyphen typing, two SVG rule gaps, a 500 on a malformed URL); all fixed and retested in the browser before the merge.; The ESLint config now ignores .claude/worktrees/**, because nested agent checkouts made pnpm check fail in the main checkout.

**Known gaps:** Deleting or renaming an uploaded image from the app; for now a file is removed from catalog/images/ by hand.; The managed runtime: its static icon registry and iconIndexHash do not include uploads, and POST /api/catalog/image is an inventory target only.; A static build without the dev server knows neither uploads nor replacements (custom/ names warn unknown-icon, replaced logos draw their original).

**Where the code lives:**

- `server/catalog-fs.mjs`
- `server/workspace-plugin.mjs`
- `src/catalog/catalog-merge.ts`
- `src/catalog/image-picker.tsx`
- `src/catalog/entry-editor.tsx`
- `src/icons/icon-library.ts`
- `src/icons/library-sync.ts`
