---
type: "Documentation"
title: "Editor and authoring"
description: "YAML editing: editor integration, inspector write-back, undo, share and files, and the language service."
tags: ["documentation", "DC-03"]
timestamp: "2026-12-19T12:55:19Z"
status: "current"
---

# Editor and authoring

## Subject

YAML editing: editor integration, inspector write-back, undo, share and files, and the language service.

## Scope

**In:** YAML editing: editor integration, inspector write-back, undo, share and files, and the language service.

**Out:** The managed Internal V1 platform, which is recorded in DC-08.

## Where the code lives

- `src/editor/`
- `src/state/`
- `src/panes/`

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

### DG-12 — Editor integration

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-12](../../Roadmap/completed/DG-12-editor-integration/item.md).

**Shipped:** Editor integration: store, debounced parse → diff → patch, issues panel, Monaco line markers

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-12-editor-integration.md (in the source repository)

### DG-136 — Asset-kind spine and the Document kind

Completed 2026-10-15. Roadmap item: [DG-136](/Roadmap/completed/DG-136-asset-kind-spine-document/item.md).

**Shipped:** A fourth asset kind, the Markdown document (kind doc), next to diagrams. The server reads one asset-kind registry for content inspection, size limits, export, backup and folder sorting; migration 024 adds doc to the stored-kind checks (schema 24) and the contract and client guards accept it. Documents live in Personal and Public Diagrams, Public Templates and Examples and any Shared folder, and are refused in Components and Catalog. The document page shows the Markdown source beside a live safe preview, autosaves revisions and gives readers the preview only; its top bar, wording, unsaved-changes warning and proposal review are a document's. The create dialog has a Document step, history previews documents as rendered Markdown and compares them as exact text. MCP lists and reads documents and refuses every change to one until DG-144. The hosted browser proof's document walk (Step 21g) passed in full inside the full walk on main 6ee67653 (2026-10-15): 581 of 583 checks passed with no uncaught page error on any page.

**Planned vs delivered:** MCP's read-only guard fails closed: a tool runs only when the read succeeds or answers not-found, so an approver who cannot read a Public first-publication draft cannot approve it through MCP while the review read reports capacity exceeded (the web app is unaffected; diagrams behave the same way).; Retired by owner decision (2026-10-15) without a fully green full walk: the two failed checks were the end-of-run 5xx sweep in the owner-transfer and invite walks, not the document walk.

**Known gaps:** After typing in a document whose text has mixed line endings, the editor's single line ending is saved.; A refused shared save shows no line position, because the client error drops the server's diagnostics.; The page's use of the listed kind and the Markdown editor binding are checked against source text, not by rendering the page.; Under load the hosted server can answer 503 service-unavailable when a transaction waits about 2 s for the policy row lock (PostgreSQL 55P03 at stage policy-lock, behind slow library listings or a policy change); the full walk's 5xx sweep fails on it even when the walk's retry then succeeds. Seen on POST /api/v1/folders and GET /api/v1/personal on main 6ee67653; not caused by DG-136.

**Where the code lives:**

- Not recorded.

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

### DG-139 — Document authoring aids and attached images

Completed 2026-10-16. Roadmap item: [DG-139](/Roadmap/completed/DG-139-document-authoring-aids/item.md).

**Shipped:** Authors insert references without typing ids. The document source editor gains Atlas slash commands (diagram, story step, whole story, element, catalog entry, section of a document, diagram documentation, internal block and image) and an @ and [[ picker over the existing search and list reads, with fragment completion for step, section and node, inserting directives with resolved ws/ references; autosave waits while the picker is open. Resolved titles show beside ids in the source, and a restricted reference shows no title. An embed inspector in the document side panel shows the directive at the cursor with its target, lens, a step picker with thumbnails, override state and Open source; choosing a step rewrites only the step attribute and one undo reverts it. Images can be uploaded or pasted: the server sniffs the bytes and accepts PNG, JPEG, WebP and safe SVG up to 16 MiB, stages them for the document, links them to the revision from asset: image references on save, copy and restore, and serves them only to readers of that revision, proposal or publication with nosniff, a restrictive content security policy and private caching. Migration 028 (schema 28) keeps the staging records and the bytes in the database behind a byte-store interface. A sanitisation review of the preview pipeline added a hostile-document corpus test and a nesting depth limit. Evidence: walk Step 21k (documentAuthoringWalk) passed in slice o-2 (138 of 139; only the accepted policy-lock 5xx sweep failed); full DB run 549 of 549 in 54 suites; pnpm check 4467 pass, 0 fail on 87d3dd83. The full hosted browser walk on main c688cf3a on 2026-10-16 passed 718 of 722 checks: every document step (21g to 21l) passed with no page errors, and the four failures were the end-of-run 5xx sweep catching policy-lock 503s (PostgreSQL 55P03; three POST /api/v1/folders, one GET /api/v1/personal); every feature check after them passed.

**Planned vs delivered:** Owner decisions 2026-10-15: image bytes are stored in the database behind a byte-store interface (no Blob Storage work), and the embed inspector is a section in the document side panel.; Autosave waits while the reference picker is open and saves once when it closes (orchestrator decision, finding C); explicit saves still go.; An upload now holds autosave so it cannot end in a 412 or 409 (review fix d1582eec).; Sanitisation finding F1 (deep nesting made the renderer throw) is fixed with a depth limit of 100; findings F2 to F7 are recorded, not fixed.; Image housekeeping (backup, clean-up of unlinked uploads, read limits, Cmd/Ctrl+S during an upload) moved to the follow-up DG-151.; Retired together with DG-140, DG-137, DG-138 and DG-143 after the one full hosted walk on main c688cf3a; the owner accepted its four policy-lock 503 sweep failures and asked for the fix to be planned as DG-152 (owner decisions 2026-10-16).

**Known gaps:** Under load the hosted server can answer 503 service-unavailable when a transaction waits about 2 s for the policy row lock (PostgreSQL 55P03 at stage policy-lock); the full walk's 5xx sweep can fail on it, as it did four times on main c688cf3a (owner accepted 2026-10-15 and 2026-10-16; fix planned as DG-152).; Follow-up DG-151 (attached image housekeeping): image bytes are not in the nightly backup; uploads no document links are never cleaned up; the content request buffers the whole image with no per-person limit on concurrent reads; an explicit Cmd/Ctrl+S during an upload can still race it.; Sanitisation findings recorded, not fixed: parse cost grows faster than the text in the Markdown library (F2); HTTPS in capitals gets no new-tab rel (F3); directive attributes and unlabelled text directives never show (F4); a paragraph inside a paragraph and reference-form images draw nothing useful (F5, F6); an entity-encoded asset: address renders an image the server does not record (F7).; No per-person upload quota, no pixel-dimension cap, EXIF and GPS metadata kept; the 15-second request timeout may cut off a 16 MiB upload; SVGs that use style, foreignObject or colons in text attributes are refused.; The image scanner over-matches in indented code and HTML comments and misses an escaped exclamation mark; reference-style images and raw img tags are not linked; images of included documents are not served through the publication or proposal routes.; The autosave hold ends on Escape or blur; a pasted image does not replace a selection; accepting a completion takes two undos to remove (library filterText follow-up); the step picker is not exercised in a browser.; A GET /api/v1/public 500 seen in some slice runs is recorded, not traced.

**Where the code lives:**

- `server/managed/migrations/028-document-asset-uploads.sql`
- `server/managed/asset-validation.mjs`
- `server/managed/asset-services.mjs`
- `server/managed/document-assets.mjs`
- `server/managed/byte-store.mjs`
- `server/managed/repositories/asset-uploads.mjs`
- `server/managed/routes/assets.mjs`
- `src/managed/authoring/`
- `src/managed/document-asset-images-extension.tsx`
- `src/documentation/documentation-markdown.tsx`
- `scripts/tests/document-sanitisation-corpus.test.mjs`

### DG-14 — Inspector via SchemaForm from the node/edge/zone definitions; edits write back to YAML preserving comments and order

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-14](../../Roadmap/completed/DG-14-inspector-and-write-back/item.md).

**Shipped:** Inspector via SchemaForm from the node/edge/zone definitions; edits write back to YAML preserving comments and order

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-14-inspector-write-back.md (in the source repository)

### DG-140 — Document kinds, front matter and templates

Completed 2026-10-16. Roadmap item: [DG-140](/Roadmap/completed/DG-140-document-kinds-and-templates/item.md).

**Shipped:** Documents have kinds. One server registry defines four kinds (solution design, reference architecture, product description, research) with their required front-matter fields, suggested sections with guidance and export style; the document check reports one diagnostic per missing, empty, wrongly typed or out-of-range field and per unknown kind. A solution-design template ships in the image as starter content and is seeded once as a published document in Public/Templates. The Create dialog's Document step shows a Blank card and the four kinds with illustrations; Start from lists the kind's outline and its readable templates, and Create sends the template's published text with the name filled in for {{title}} and no template link. The document page lists unfilled placeholders as fields to fill in (one undo takes back a fill alone) and shows front-matter problems on their lines; the editor preview, reading page and revision preview show a section's guidance only while that section is empty. No migration. Evidence: walk Step 21h (documentTemplateWalk) 27 of 27 in slice runs with no page errors; pnpm check 3977 pass, 0 fail on 1c0f918d; full DB run 434 of 434; image build and smoke test on 42abfd9c with the template in /app/starter-content/templates/. The full hosted browser walk on main c688cf3a on 2026-10-16 passed 718 of 722 checks: every document step (21g to 21l) passed with no page errors, and the four failures were the end-of-run 5xx sweep catching policy-lock 503s (PostgreSQL 55P03; three POST /api/v1/folders, one GET /api/v1/personal); every feature check after them passed.

**Planned vs delivered:** Templates are offered from their published text only, so a document in Public/Templates that was never published is not listed (lead assumption, step 4a).; A template whose header cannot take the name blocks Create and says why, instead of leaving {{title}} in the text (review fix, step 4a).; The renderer extension seam built here (commit ca21ccf8) is shared with DG-137, which cherry-picked it; guidance follows the editor preview's rule on the reading page and in the revision preview too (lead assumption, step 4b).; An unclosed guidance block, or one spanning a heading, reads as ordinary content instead of hiding later sections (coordinator review fix e2461ca5).; Retired together with DG-137, DG-138, DG-143 and DG-139 after the one full hosted walk on main c688cf3a; the owner accepted its four policy-lock 503 sweep failures and asked for the fix to be planned as DG-152 (owner decisions 2026-10-16).

**Known gaps:** Under load the hosted server can answer 503 service-unavailable when a transaction waits about 2 s for the policy row lock (PostgreSQL 55P03 at stage policy-lock); the full walk's 5xx sweep can fail on it, as it did four times on main c688cf3a (owner accepted 2026-10-15 and 2026-10-16; fix planned as DG-152).; An unclosed guidance block in a file whose last line is three or more spaces with no final line break still reads as closed.; A paste right after a field fill staying out of the fill's undo step, and the lazy template load with its cancellation, are covered by code reading and fake-editor tests, not a browser.; Phone width and dark theme were not checked.; The client's code-fence rules duplicate DG-136's body split; parity tests hold them to the server's (accepted).; A server whose starter content is already complete, such as the live server, does not receive the template through the starter seed; the Templates folder owner adds it there. No owner review of the template's wording is recorded.; Seen outside this item: the Create dialog's default folder is the Personal root while create-target names Personal/Diagrams (DG-127).

**Where the code lives:**

- `server/managed/document-kinds.mjs`
- `server/managed/document-inspection.mjs`
- `workspace/templates/solution-design.md`
- `scripts/build-managed.mjs`
- `src/managed/document-kinds.ts`
- `src/managed/document-front-matter.ts`
- `src/managed/document-placeholders.ts`
- `src/managed/document-guidance.ts`
- `src/managed/document-guidance-block.tsx`
- `src/managed/document-fields-panel.tsx`
- `src/managed/document-create-templates.ts`
- `src/home/document-create-start.tsx`
- `src/home/document-kind-illustrations.tsx`

### DG-142 — Seamless document and section includes

Completed 2026-10-16. Roadmap item: [DG-142](/Roadmap/completed/DG-142-document-section-includes/item.md).

**Shipped:** A document includes another document or one of its sections seamlessly: headings re-levelled under the heading the include stands under, the included part's figures, cards and images resolved in place for the reader, and a provenance card (source, owner, publication number or Draft, Open) on hover or keyboard focus, hidden in print. Cycles, depth past 3 and budgets show placeholders, and a missing section shows a note. The expansion module and the section rule are ready for the MCP flattened read, the Markdown export and node docs.

**Planned vs delivered:** Owner decision 2026-10-16: the boundary is a line on hover; the passage reads as the document's own text and the margin line and card appear only on hover or keyboard focus.; Added after the security review: a source budget of 4,000,000 bytes of distinct included document text per resolution, so section includes cannot make one read parse many large documents.; The provenance card uses the shared library's Card, Text and ProseLink revealed by the passage's own CSS, because the library's hover card cannot be reached by Tab; no compatibility bridge was needed.

**Known gaps:** Checked in Chromium only: Firefox, Safari, screen readers and high-contrast mode were not tried.

**Where the code lives:**

- `server/managed/document-includes.mjs`
- `server/managed/document-resolution.mjs`
- `src/managed/figures/document-include.tsx`
- `src/managed/figures/include-provenance.tsx`

### DG-143 — Used in, owner notifications and reader change marks

Completed 2026-10-16. Roadmap item: [DG-143](/Roadmap/completed/DG-143-document-change-awareness/item.md).

**Shipped:** Atlas knows where every asset is used. Migration 027 (schema 27) adds the reverse reference index reference_edges, backfilled from every live head and current publication and kept exact in the same transaction as every head or publication change, plus notification_entries and reader_marks. GET /api/v1/documents/{documentId}/used-in lists the live diagrams, components and documents whose draft, publication or both pin an asset and that the viewer may read, paged; a Used in entry in the File menu opens it for every kind, and the hover card shows it for a ws/ target. Document owners get in-app inbox entries when a part they use gets a new publication, moves to the trash, or changes text one of their overrides recorded; entries are checked again on every read, kept to 500 per person, and shown under a bell with an unread badge in the top bar, with mark read and mark all read. Nothing is emailed. Opening a document records the reader's visit (POST /api/v1/documents/{documentId}/visit); on the next visit a changed part's embed carries an Updated marker and the page lists what changed, with compare or open. Evidence: walk Step 21l passed all 19 change-awareness checks in the integration slice (144 of 147; only the accepted policy-lock 5xx sweep failed); full DB run 535 of 535; pnpm check 4290 pass, 0 fail; independent security review PASS. The full hosted browser walk on main c688cf3a on 2026-10-16 passed 718 of 722 checks: every document step (21g to 21l) passed with no page errors, and the four failures were the end-of-run 5xx sweep catching policy-lock 503s (PostgreSQL 55P03; three POST /api/v1/folders, one GET /api/v1/personal); every feature check after them passed.

**Planned vs delivered:** Owner decision 2026-10-15: this item builds the in-app inbox only; email per change, the daily digest and their settings (step 8) moved to the follow-up DG-150.; Owner decision 2026-10-15: the inbox is a bell beside the theme switcher with a popover; no left-rail entry, full page or email settings.; Migration renumbered from 026 to 027 because DG-138 took 026 on main; a database that applied the old 026 must be reset.; Technical defaults set by the orchestrator, not owner policy: Used in is ordered by title; the as-approved view shows Updated from the live answer; the backup role has no access to notification_entries or reader_marks; the inbox fan-out cap moved to DG-150.; The live check of the bell, Used in and the Updated marker after the next release, and the reset of databases that applied the old 026, moved to DG-123 (owner decision 2026-10-11: live-only steps move there).; Retired together with DG-140, DG-137, DG-138 and DG-139 after the one full hosted walk on main c688cf3a; the owner accepted its four policy-lock 503 sweep failures and asked for the fix to be planned as DG-152 (owner decisions 2026-10-16).

**Known gaps:** Under load the hosted server can answer 503 service-unavailable when a transaction waits about 2 s for the policy row lock (PostgreSQL 55P03 at stage policy-lock); the full walk's 5xx sweep can fail on it, as it did four times on main c688cf3a (owner accepted 2026-10-15 and 2026-10-16; fix planned as DG-152).; The inbox fan-out has no recipient cap and runs inside the trash transaction under the policy lock; follow-up DG-150 (change notification email, digest and inbox fan-out limit).; Used in is ordered by the source's current title, so a publication-only reader can infer the relative order of draft titles (never their text).; The as-approved view shows the Updated marker from the live answer.; Reader marks are not backed up, so after a restore every reader's next visit counts as a first visit; two concurrent first visits both answer first; a visit resolved before a concurrent publication reports the change again next time.; The default read budget stops the unread count at about 73, so the badge shows 73+ before it could reach 100.; An override source that changes from B to unreadable and back to B can notify twice; the time approval spends on the override check is not measured.; Untested: catalog-pin exclusion from the index, a possible deadlock in the retention delete under concurrent approvals, and the 503 when the directory is down.; The Updated marker was not checked in dark theme or at phone width; its placement on story, element and documentation embeds is unit-tested only.

**Where the code lives:**

- `server/managed/migrations/027-reference-edges.sql`
- `server/managed/used-in-services.mjs`
- `server/managed/notification-services.mjs`
- `server/managed/reader-marks-services.mjs`
- `server/managed/routes/used-in.mjs`
- `server/managed/routes/inbox.mjs`
- `server/managed/routes/reader-marks.mjs`
- `src/managed/used-in.ts`
- `src/managed/used-in-panel.tsx`
- `src/managed/used-in-card.tsx`
- `src/managed/inbox.ts`
- `src/managed/inbox-button.tsx`
- `src/managed/reader-marks.ts`
- `src/managed/reader-marks-view.tsx`

### DG-145 — Image asset

Completed 2026-10-17. Roadmap item: [DG-145](/Roadmap/completed/DG-145-image-asset/item.md).

**Shipped:** Image assets (DG-145): a new document kind image (migration 030, schema 30) holds one picture with its title, alt text, caption and credit, edited as text beside the picture. A picture attached to a Markdown document is promoted from the editor side panel's image section into a chosen folder as an Image asset; the document's reference is rewritten to ws/<id>, idempotently, and only from a shared original (a private copy or draft is refused with 409). An Image asset has its own page with preview, history, publication through Review and Used in; documents draw it in the preview and the export record lists it as image parts. Hosted MCP tool contract 1.9.0 reads an Image asset's head and etag for rename, trash and history restore.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** The Markdown zip and the PDF do not write an Image asset's picture yet (the export record lists it), and no browser step or PDF test exports a document that holds one: DG-155.; After a proposal with no target document is approved into Public, references stay on the Personal draft (owner decision 2026-10-17): DG-156.; Replacing an Image asset's picture is not built (owner decision 2026-10-16); no item is allocated unless the owner asks.; History previews and a proposal's Markdown preview draw ws/ images as their alt text, and after a promote the sidebar and folder lists show the new Image asset only once they next load.; history_restore of an Image asset through MCP is tested with unit fakes only; a promote refusal that reaches the dialog shows the generic conflict sentence (the button is hidden for a private copy or draft).; Image parts count toward the 2,000-part export limit (documented); a development database that applied an earlier migration 030 from DG-145's branches fails the checksum and needs pnpm dev:managed:reset --yes.; The live check (promote, caption, approval into Public, Used in, no promote on a private copy) moved to DG-123.

**Where the code lives:**

- `server/managed/image-asset-services.mjs`
- `server/managed/routes/image-assets.mjs`
- `server/managed/migrations/030-image-asset.sql`
- `server/managed/export-record-parts.mjs`
- `src/managed/image-asset-preview.tsx`
- `src/managed/authoring/image-inspector.ts`
- `scripts/integration/managed-image-promote.test.mjs`

### DG-146 — OKF research bundles

Completed 2026-10-16. Roadmap item: [DG-146](/Roadmap/completed/DG-146-okf-research-bundles/item.md).

**Shipped:** OKF research bundles: a research document (front matter kind: research) is one document revision holding a tree of parts (::part{path=notes/...|outputs/...|sources/...} markers, each with its own front matter). Server and editor check the OKF rules (type and status per folder, title, description, tags, timestamp, Citations as warnings; a topic type or status outside the choices is a warning). The bundle is proposed and published as one unit. The bundle page shows a parts list on the right, grouped like folders, each part opening to its chapters; picking a part or chapter changes the address (#part:<path>, #part:<path>/section:<id>), and ws/ links and includes with part= open or draw one part. History and review compare use the same list, marking parts added, removed or changed, with each part's own diff and the whole-text diff. Parts exist only in research documents; in any other document a ::part line is one warning. Hosted browser walk step 21n researchBundleWalk.

**Planned vs delivered:** Parts are recognised by a front-matter line kind: research (a line rule shared by server and browser), not by the parsed YAML; an unusual YAML form of the kind key does not make a research document.

**Known gaps:** Presentation and canvas-only modes show no parts list, so a presented bundle cannot move between parts (no item allocated).; MCP cannot read or write one part, and the flattened MCP read does not know part markers (DG-144 area; no item allocated).; Not checked in a browser: phone width, light and dark themes, a screen reader; Chromium only.

**Where the code lives:**

- `server/managed/research-bundle.mjs`
- `server/managed/document-references.mjs`
- `src/managed/bundle-parts.ts`
- `src/managed/bundle-parts-list.tsx`
- `src/managed/part-diff.ts`

### DG-149 — Canvas undo joins save-time ids to the edit

Completed 2026-11-02. Roadmap item: [DG-149](/Roadmap/completed/DG-149-canvas-undo-save-ids/item.md).

**Shipped:** On the hosted canvas one undo takes back the person's change together with the story step ids and zone flow conversion its save wrote back (historyActions.amend joins the write-back to the current step); after a canvas undo or redo the save sends the ids without writing them into the canvas or its history, so redo stays (0e8f45a8)

**Planned vs delivered:** Evidence: proof on main ef5033a3 (2026-11-02): gate --full green including the unit test managed-canvas-undo-save-ids ('one canvas undo takes back a change and its save-time ids; the save after it writes nothing back'), which drives the real managedEditing save path against a scripted server; full walk canvasUndoSaveIdsWalk passed (change, save, one undo restores the earlier text with no new ids and no unsaved mark); Planned as a V2 item; delivered in the 2026-11-01 batch

**Known gaps:** None.

**Where the code lives:**

- `src/state/history.ts`
- `src/managed/editing/use-managed-editing.ts`

### DG-153 — Resizable sidebar and the file explorer

Completed 2026-10-26. Roadmap item: [DG-153](/Roadmap/completed/DG-153-sidebar-sash-and-explorer/item.md).

**Shipped:** The explorer's error panel is tested: a jsdom test mounts the real browser with a failing listing and proves the reason and Try again are shown and that Try again reloads the folder; a failed next page keeps the items with a small panel whose Try again continues. Mutation proof: removing the panel's Retry, making Retry a no-op or hiding the small panel each fails the test. pnpm gate green.

**Planned vs delivered:** The explorer was reworked by the owner on 2026-10-17 after the first build (centred full-size dialog, no Explorer button in the sidebar row, Show in Explorer, compact cover cards); the milestones now describe that design, which the code and walk check.

**Known gaps:** The error panel is proven in a Node jsdom test, not by a hosted walk step; making a real listing fail on purpose in the walk was not attempted.

**Where the code lives:**

- `src/explorer/`

### DG-157 — Document Media folder and picture upload dialog

Completed 2026-10-18. Roadmap item: [DG-157](/Roadmap/completed/DG-157-document-media-and-upload-dialog/item.md).

**Shipped:** Every Markdown document has its own Media folder of pictures, with sub-folders, rename, move and delete; it appears when the document is expanded in the sidebar and is browsed in the explorer with a preview. The / Image command opens an upload dialog for several pictures at once with per-file progress and the server's own refusal sentence, a choice of sub-folder, and inserts only the pictures the person ticks at the caret. A pasted picture is still added at once, into the Media folder root, with an Adding picture notice that turns into the error if the upload fails. Pictures already in documents are filed as Picture N, a save that shows a picture deleted from Media files it again, a picture the saved text uses cannot be deleted, a copy's Media holds the pictures its text uses, and readers see only published pictures. The slash menu opens above the line when there is no room below. Server: migration 032 (schema 32) adds document_folders and document_media with routes to list, upload, create, rename, move and delete.

**Planned vs delivered:** Inside a document's Media folder the explorer's column layout (DG-153) shows the list, because the column view browses library folders only (open decision for the owner).; The slash menu fix is a patch of the published editor package (patches/@elabs-ai__components-editor@6.0.0.patch) until the package fixes it at the source; an upstream report is a follow-up for the package owner.

**Known gaps:** The full hosted browser walk (steps 21k, 21p and 21r) has not run on main since DG-153 merged; before that merge 21k passed 27/27, 21p 35/35 and 21r 67/67 on a scratch runner. The owner checked the feature by hand on 2026-10-18 and accepted it. On main 982746df: pnpm check, format check and the full database run (702/702) passed.

**Where the code lives:**

- `server/managed/migrations/032-document-media.sql`
- `server/managed/repositories/document-media.mjs`
- `src/explorer/media-actions.tsx`
- `src/managed/media-store.ts`
- `patches/@elabs-ai__components-editor@6.0.0.patch`

### DG-158 — Visual document editor engine and shared toolbar shell

Completed 2026-10-27. Roadmap item: [DG-158](/Roadmap/completed/DG-158-visual-document-editor-engine/item.md).

**Shipped:** Documents open in a Visual editor beside Source and the result, on an Atlas-owned ProseMirror engine that writes back only the blocks the author changed (link reference definitions included), remembered per person, with the fixed top bar and the floating bubble and node toolbars. Evidence: a64065d6 (round-trip of both templates and the sanitisation corpus, preference test, walk step 21t6 visualRoundTripWalk 23/23 in both themes at 1440 px and on a phone, no revision without an edit), toolbar shell walked by DG-194 step 21t5, compat:corpus 22/22, gate --full green and stamped.

**Planned vs delivered:** Diagram page milestone not built here: superseded by the owner decision of 2026-10-19 recorded in DG-164's notes (added in 24417e62): the minimal tool row was taken off the diagram page because it duplicated the top bar's controls, and no second toolbar shows until DG-164's tool set is agreed. DG-164 owns it.; The toolbar shell's proof is DG-194's walk step 21t5 (floating bar, top bar folding into More at 390 px, Alt+F10, both themes, touch); DG-194 rebuilt the floating bar.

**Known gaps:** Observed 2026-10-17, still open: an HTML comment shows as text in the visual editor and in view mode.

**Where the code lives:**

- `src/document-editor/`

### DG-159 — Block structure: drag and move, page break, column grid

Completed 2026-10-27. Roadmap item: [DG-159](/Roadmap/completed/DG-159-block-structure-drag-and/item.md).

**Shipped:** Every block in the visual editor has a handle to drag it (with a drop line) or move it with Alt+Arrow, each one undo step; a page break block breaks the page in the Pages view and the PDF; a column grid (2-4 columns, optional ratio) is edited per column and drawn the same in the preview, the viewer and the PDF, stacked on a phone. Evidence: 32d4438c (undo test, walk step 21w structureBlocksWalk with drop line, page break and phone checks, each failing without its rule), gate --full green and stamped.

**Planned vs delivered:** The PDF page break is proven through the Pages view, which is the PDF's own layout (layoutPrintDocument), in the walk; the hand-run print probe also checks it.

**Known gaps:** The 2026-10-17 note that a column showed an extra blank line after a reference was inserted into it was not rechecked.

**Where the code lives:**

- `src/document-editor/`
- `server/managed/document-references.mjs`

### DG-16 — Undo/redo, share URL (compressed YAML in the hash), load/save .yaml

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-16](../../Roadmap/completed/DG-16-undo-share-files/item.md).

**Shipped:** Undo/redo, share URL (compressed YAML in the hash), load/save .yaml

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-16-undo-share-files.md (in the source repository)

### DG-160 — Reference picker dialog with hierarchy, search and preview

Completed 2026-10-26. Roadmap item: [DG-160](/Roadmap/completed/DG-160-reference-picker-dialog-with/item.md).

**Shipped:** The reference picker lists from the app's existing reads only (folders, mine and shared documents, library, catalog, GET /api/v1/search) with no client-side permission filter; every embed form writes a complete directive the parser reads back; the dialog opens from the toolbar and the slash menu in Visual and Source mode and keeps keyboard focus (also at phone width); typing @ in Source mode opens the same quick menu as Visual mode. Walk steps referencePickerWalk, referencePickerLoadingWalk, referencePickerInsertWalk, referencePickerSourceWalk and referenceMentionSourceWalk passed 138/138 twice on the branch and 202/202 with mentionMenuWalk and blockPanelWalk after the rebase onto b90feee3

**Planned vs delivered:** Owner 2026-10-26 (option C): the typed trigger is the @ quick menu (DG-191) in both modes, replacing the DG-139 inline suggestions only for a line @; the dialog opens only from the toolbar and the slash menu, with no Browse all row; other DG-139 Source suggestions are unchanged; The picker waits up to 500 ms for a closing menu before it opens, and its result tree restarts per result set to work around the published Tree keeping a stale active row (brand-ui 6.0.0)

**Known gaps:** Real touch input on a phone and a keyboard-only path into the phone More > Insert submenu were not verified; that submenu runs about 8 px past the left edge at 390 px; Found, not changed: the preview's caption hint still says an empty caption shows the diagram's title; no part= form for include; Visual writes &#x22; and Source &quot; for a quote in a caption; a Source insert on the empty last line leaves no trailing newline

**Where the code lives:**

- `src/managed/reference-picker/`
- `src/managed/authoring/`
- `src/document-editor/mention-menu.tsx`

### DG-161 — Media editor for pictures and embedded diagrams

Completed 2026-10-27. Roadmap item: [DG-161](/Roadmap/completed/DG-161-media-editor-for-pictures/item.md).

**Shipped:** A picture or an embedded diagram figure can be cropped, resized and aligned in the media editor, with caption and text alternative; the width is set in percent or pixels (a '% | px' switch that converts at the text width, pixels 16-1600 and never drawn wider than the text), and a 'Lock shape' switch keeps the crop window's shape; the same drawing applies in the editor, preview, viewer and PDF. Evidence: commit 53a39e8a, pnpm gate --full green (stamp 4a44f42f), media-editor-round-trip 9/9, print probe 110/110, walk step blockEditorShellWalk 72/72 in light and dark.

**Planned vs delivered:** The owner decided the two open dialog questions on 2026-10-27: the '% | px' switch with Full alignment percent only, and a 'Lock shape' switch with no Shift-drag; both are recorded in the item.; The '% | px' switch also applies to stories, whose width is in percent like pictures and figures; catalog cards keep their span.; The block handle's Edit entry and the walk crop of a picture and a figure in both themes were delivered by DG-195.

**Known gaps:** Observed 2026-10-17 and not rechecked since: the dialog re-centres when its height changes, the Height field can wrap to a second row, number fields can show '00', and the 'How it will look' preview can clip the caption.; A diagram figure's first render can take more than 8 s; not addressed here.

**Where the code lives:**

- `src/document-editor/`
- `src/managed/figures/`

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

### DG-165 — Document block assets: folder, deep links and MCP

Completed 2026-11-24. Roadmap item: [DG-165](/Roadmap/completed/DG-165-document-block-assets-folder/item.md).

**Shipped:** Every built-in block a document holds is a document-scoped asset in its own Blocks folder, referenced by ::block{ref="blk/<id>"}, opened standalone by deep link on a per-kind Form beside YAML, with a diagram view pinning its ws/ diagram through publication; MCP has four block tools

**Planned vs delivered:** Landed in eight parts over runs 2026-11-22 (3) to (6); the Gates milestone was met by the supervisor proof: gate --full and --db all on 95c1b585 (exit 0) plus the whole walk on 1ef8573f (840/840)

**Known gaps:** The non-blocking part-8 findings (pinsRefIds DB tests, rewriteViews numbering and rollback) were carried to DG-414

**Where the code lives:**

- `server/managed/`
- `src/managed/`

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

### DG-169 — Whitepaper template and footnotes

Completed 2026-10-18. Roadmap item: [DG-169](/Roadmap/completed/DG-169-whitepaper-template-footnotes/item.md).

**Shipped:** A Whitepaper template ships in Public/Templates. Footnotes sit at the foot of the page holding their call in the paged view and the PDF, and in an end list in the continuous view and the viewer. Verified by unit tests and the hosted walk's footnote and template checks in both themes, paged view and PDF.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** The full hosted browser walk on main b699c322 passed 1177 of 1183 checks; the 6 failures were all the end-of-run 5xx sweep answering 503 from the PostgreSQL 55P03 policy-lock timeout under load (five POST /api/v1/folders, one GET /api/v1/personal), the known issue planned as DG-152; the owner chose to retire with this gap on 2026-10-18

**Where the code lives:**

- `workspace/templates/`
- `src/managed/document-export/`

### DG-176 — Chart editor: brand-ui charts from a spec, edited in a modal

Completed 2026-10-26. Roadmap item: [DG-176](/Roadmap/completed/DG-176-chart-editor-modal/item.md).

**Shipped:** Charts in documents are brand-ui charts drawn from a spec and edited in a modal (rail, stage with Light/Dark/Print, inspector, data grid; the scale type); Edit chart opens on the hosted build. Hosted proof 2026-10-26 on main 364597a2: walk steps brandBlocksWalk and twoChartEditWalk 44/44 on a fresh database; print probe 108/108 after its stale chapter-artwork check was fixed (c5ee95ca), both chart checks (bars at full height, chart fits the text width) passing.

**Planned vs delivered:** The print probe's two remaining failures were DG-166's whitepaper chapter-artwork check gone stale with DG-179 (foot art yields to text on a full page; verified by disabling the yield: 106/106). The probe now ends with a short Summary chapter whose art must draw and checks that the full Overview page's art yields; it fails without the chapter rule (104/108) and without the yield (106/108).

**Known gaps:** An outline-only bar fill and value labels beyond bar, line and area need brand-ui support (Known limits).

**Where the code lives:**

- `src/document-editor/`
- `scripts/tests/document-print-probe.mjs`

### DG-177 — One settings window for every document reference

Completed 2026-10-18. Roadmap item: [DG-177](/Roadmap/completed/DG-177-reference-settings-window/item.md).

**Shipped:** Every document reference (diagram, picture, story, element, catalog entry) opens one settings window from its Edit button, a double-click or Insert, with a live preview and only its kind's settings: text (title, description, footer), look (background, dots, title card, legend, card frame), size and a Shows row with Change; references draw clean by default, and a catalog entry is its icon with details on hover (commits f54c2370, d942ed2d; pnpm check 5528 pass 0 fail; walk step 21y 16/16)

**Planned vs delivered:** The hosted browser proof was run as the single reference-drawing step against a local hosted server on the shared development database, because Docker could not start a throwaway database; the full walk was not rerun; Ticking Description starts empty for a diagram, which has no document-level description; title starts from the diagram's own title

**Known gaps:** No server-rendered unit test of the settings window itself (a dialog portal); it is covered by the browser walk step

**Where the code lives:**

- `src/document-editor/`
- `src/managed/figures/`
- `src/managed/visual-editor-inserts.tsx`
- `server/managed/document-references.mjs`

### DG-184 — Document contents panel for reading and pages view

Completed 2026-10-27. Roadmap item: [DG-184](/Roadmap/completed/DG-184-document-contents-panel/item.md).

**Shipped:** The reading view's contents panel, with every milestone proven: unit tests for the heading choice, click hold, marked entry and phone panel (document-contents.test.mjs), and now a page test that the panel stands beside a document only while reading it, never while editing, presenting, for an Image asset or a research bundle (bundle-parts.test.mjs; each of the four cases fails with its rule removed). Walk step documentExportWalk (21o) passed 78/78 on main 5e5d3a7b, after DG-247 made the Web view the default.

**Planned vs delivered:** The closing gaps were tests only; no product code changed in this round.

**Known gaps:** None.

**Where the code lives:**

- `src/managed/document-contents-panel.tsx`
- `src/managed/markdown-document-workspace.tsx`

### DG-185 — Referenced documents read as part of the host

Completed 2026-10-20. Roadmap item: [DG-185](/Roadmap/completed/DG-185-referenced-documents-read-as/item.md).

**Shipped:** A whole referenced document reads as a chapter of the host: its title becomes a heading one level below where it sits (renamable or hidden with title= / heading=false, also from the reference's Edit window), its headings shift under it, it starts on a new page in the pages view and the PDF, its own page breaks still break, and its cover, contents page and a closing full-page band are left out; preview, published copy, PDF, Markdown export and the MCP flattened read agree (commits 4faa8641, 7bc64e44; pnpm check 5703 pass, 0 fail).

**Planned vs delivered:** Reverses DG-142's no-title rule (owner decision 2026-10-20). The full hosted walk ran once (1138/1141): every DG-185 step passed except the Edit-window step, whose expectation of the editor card was wrong; corrected and re-run alone on a dev server at the owner's request (2026-10-20: test only the fixed parts, no full walk). The same walk exposed two unrelated failures, fixed with it: the Insert menu ran past the window bottom (now scrolls), and the Design shelf check read placement text that had moved to a hover hint.

**Known gaps:** Section and part includes have no settings window. A band not marked as a full page is kept. A heading equal to the title is not repeated (an assumption, not an owner decision). The PDF and contents panel were not reviewed by eye.

**Where the code lives:**

- `server/managed/document-includes.mjs`
- `src/managed/figures/`
- `src/managed/document-export/paged-layout.ts`
- `src/document-editor/`

### DG-186 — Overlay layer manager and Escape contract

Completed 2026-10-25. Roadmap item: [DG-186](/Roadmap/completed/DG-186-overlay-layers-escape-contract/item.md).

**Shipped:** Escape closes exactly the topmost open layer (menu, list, popover, dialog, the Explorer's Details panel, selection, Explorer, picture editing, inspector, edit mode) and nothing beneath it; dropdowns close on Escape and return focus; leaving edit mode with a change that could not be saved asks Keep editing or Leave, and Leave keeps it as the draft. Evidence: main gate --full green on 0ef28aa8; escapeLayersWalk and explorerWalk passed in the step-isolated full walk of 2026-10-25 20:59 UTC.

**Planned vs delivered:** The Explorer's Details panel (DG-190) became a layer above the selection; the keyboard contract names it (commit 1ac92eec).

**Known gaps:** None beyond the plan.

**Where the code lives:**

- `src/shell/`
- `src/explorer/`

### DG-189 — Dialog migration: editors, catalog and Explorer

Completed 2026-10-25. Roadmap item: [DG-189](/Roadmap/completed/DG-189-dialog-migration-editors-catalog/item.md).

**Shipped:** The remaining dialogs (catalog Edit entry with the image picker stacked over it, Delete entry, catalog folder tree, the Explorer as a footer-less frame, media, component, editor and workspace-tree dialogs) use the shared dialog shell; Publish component has the standard footer with the replacements review as a second step. Evidence: main gate --full green on 0ef28aa8; catalogScopeWalk and componentPublishWalk passed in the step-isolated full walk of 2026-10-25 20:59 UTC.

**Planned vs delivered:** Owner decision 2026-10-25: the Explorer moved onto the shell through a new frame variant instead of staying an exception.

**Known gaps:** None beyond the plan.

**Where the code lives:**

- `src/catalog/`
- `src/explorer/`
- `src/editor/`

### DG-191 — Editor suggestion menu for slash, mention and Insert

Completed 2026-10-26. Roadmap item: [DG-191](/Roadmap/completed/DG-191-editor-suggestion-menu/item.md).

**Shipped:** One suggestion menu: / opens it at any word start with the block list as its single item source (aliases such as pic), toolbar Insert opens the same list as a searchable palette, and @ in the visual editor lists recent and matching diagrams, documents and catalog entries from the reference picker's reads and inserts the picker's own directive (1a5a0ca8; @ and caret fix 423bfb12). Walk: suggestionMenuWalk, mentionMenuWalk 105/105 on a fresh database; unit tests with fail-without-fix proof.

**Planned vs delivered:** Found and fixed on the way: a save that only adds heading ids replaced the whole visual document and put the caret at the end; the ids are now set in place outside the undo history.

**Known gaps:** The @ trigger is Visual mode only; Source mode keeps the picker dialog (DG-160 audits the Source-mode trigger).

**Where the code lives:**

- `src/document-editor/suggest/`
- `src/document-editor/mention-menu.tsx`
- `src/managed/reference-picker/`

### DG-193 — Block handle menu and Block side panel

Completed 2026-10-26. Roadmap item: [DG-193](/Roadmap/completed/DG-193-block-handle-block-panel/item.md).

**Shipped:** Document blocks lose their grey label bars; the block handle has a menu (Edit, Turn into within the family, Duplicate, Move up/down, Copy anchor link, Delete; Cmd+D, Cmd+Backspace, reachable with Tab) and Edit opens a Block panel docked at the workspace's right edge with brand-ui controls; walk blockPanelWalk passed twice (202/202 checks, 2026-10-26 14:21 and 14:25 runs) with documentWalk, brandBlocksWalk, twoChartEditWalk, structureBlocksWalk, suggestionMenuWalk, mentionMenuWalk and referencePickerWalk

**Planned vs delivered:** The panel shows only the tabs a block has settings for (a band: Appearance and Layout), not always all three; Copy anchor link uses the block's heading id and is disabled for a block without one; The panel docks right of the preview (the preview gives up the room, the editor keeps its width) and coexists with the Details panel; with the editor alone it docks right of the editor; Duplicate was added to the fixed document toolbar as well as the floating block toolbar; Tab from the text reaches the caret block's handle menu (keyboard access, not in the plan)

**Known gaps:** The phone overlay and the editor-only docking were not checked in a browser; the panel's mobile layout was out of scope; The image block's crop entry in the handle menu (DG-161 open gap) goes with DG-195

**Where the code lives:**

- `src/document-editor/`
- `src/managed/markdown-visual-pane.tsx`
- `src/managed/markdown-document-workspace.tsx`

### DG-194 — Bubble toolbar and node toolbars

Completed 2026-10-27. Roadmap item: [DG-194](/Roadmap/completed/DG-194-bubble-and-node-toolbars/item.md).

**Shipped:** Selected text shows a bubble toolbar (marks, link popover with Open, Copy and Remove, Highlight as :mark[...], Turn into, column and table controls); the fixed top bar holds Undo, Redo, Style, Lists, Structure, Insert and Search and replace (marks too with Top bar only) and never re-flows; figures, pictures and charts get a node toolbar (Align, Width Full, Half or Card, Caption on or off, Replace, Open diagram, Edit, Delete) with a side resize handle; Settings > Personal chooses Top bar + bubble or Top bar only; Source mode swaps in the Markdown source toolbar. Evidence: 6e9eda57, e09b7e3b, 76a6eb34; walk step toolbarsWalk 191/191 (light, dark, 390 px, touch); gate --full green on 76a6eb34.

**Planned vs delivered:** The fixed bar keeps Lists and Structure beyond the planned Undo, Redo, Insert, Search (owner decision 2026-10-27: nothing else offers them).; View mode and zoom were added to the bar (owner decision 2026-10-27 morning) and taken out again the same day: they stay in the result's header switch and the pages' corner cluster.; A long touch press shows the block handle (owner decision 2026-10-26); Cmd/Ctrl K in the text opens the link popover.

**Known gaps:** Highlight has no shortcut; Search binds no Cmd/Ctrl F and is find-only in a read-only document.; The side handle is about 8 by 40 px and is not on inline Markdown images; a one-step mouse move into a left-opened Radix submenu still closes it.

**Where the code lives:**

- `src/document-editor/toolbar/`
- `src/document-editor/document-tools.tsx`
- `src/document-editor/views/`
- `src/settings/personal-tab.tsx`

### DG-195 — Block-editor shell and Figure editor

Completed 2026-10-26. Roadmap item: [DG-195](/Roadmap/completed/DG-195-block-editor-shell-figure/item.md).

**Shipped:** Editing a figure or picture opens one block-editor dialog (block-editor-shell.tsx on the DG-188 dialog shell): a header with thumbnail, full title, kind, location, Open and Replace; Content, Appearance and Layout tabs; crop as a mode behind a Crop button with Show everything; width with a number field that redraws the preview within 200 ms; Replace as a step inside the same dialog. A picture has no Appearance tab. The block handle's Edit opens it. Apply writes the old dialog's directive (media-editor-round-trip, 15 fixtures). Walk step blockEditorShellWalk plus 12 affected steps green twice (547/547 checks). Landed on main 6fcd83e6.

**Planned vs delivered:** The same commit closes three DG-160 audit gaps recorded in this subject: a Source insert on the empty last line keeps the trailing line break; Source writes &#x22; for a caption quote like the visual serializer; the caption hint says an empty caption shows nothing. Each has a test that fails without the fix.; Also closes two DG-161 gaps: the block handle's Edit entry and the walk crop of a picture and a figure in both themes.; Interpretations the item left open: Layout's height is the picture's shape; Page break is include's newPage; a picture's On a card sits in Layout; the same-kind refusal is a footer message instead of a toast; Escape in Replace goes back to the tabs; the width number takes any whole number (the old slider stepped by 5); the crop stage is capped at 32dvh so crop mode fits at 1440x900; the header's location costs one extra read; the figure editor does not offer Apply and keep editing; pictures have no Open or Replace, included documents no Replace.

**Known gaps:** Phone width, pointer-dragging the crop handles and keyboard-only crop are not browser-checked (fields typed only).; The picture dialog's subtitle still mentions the diagram (unchanged wording).

**Where the code lives:**

- `src/document-editor/`
- `src/managed/reference-picker/`
- `src/managed/authoring/`

### DG-196 — Chart editor rebuilt as tabs

Completed 2026-10-26. Roadmap item: [DG-196](/Roadmap/completed/DG-196-chart-editor-stepper/item.md).

**Shipped:** The chart editor runs on the block editor shell with the tabs Type, Data, Refine, Annotate and Layout and the preview always beside them; Insert / Chart opens it on Type with Bar preselected and Insert chart in the footer; the Data grid fills the left column and pasted rows reach the preview within 500 ms (9 ms measured); a click on the chart's title opens Annotate with Title focused; Apply writes and keeps the editor open; Escape, Cancel and the close button ask first when a change is not applied. Evidence: commit dfed9be8, pnpm gate --full green (395 s), walk slice documentWalk, brandBlocksWalk, twoChartEditWalk, dialogShellWalk, blockEditorShellWalk, chartEditorTabsWalk green on the rebased tree (177 s), chart-editor-round-trip.test.mjs (21 fixtures captured before the rebuild equal the new saved head), chart-editor-probe.mjs 35 PASS, print probe 108 passed.

**Planned vs delivered:** Interpretations: editing an existing chart also opens on Type; Cancel also asks when a change is not applied and Keep editing returns focus where it was; a chart inserted and never applied is removed again on Cancel (a separate undo step); no category chip is selected at first and a recipe no longer changes the category; Paste guesses the header row (years count as names) with a switch to override; a Segment chooser makes the existing Segment section reachable without clicking the preview; the preview sits on the right in a 2 to 3 split; Apply is disabled when the CSV has problems; Position is greyed out at 100 % width.; The shell (block-editor-shell.tsx) gained caller-held tabs, tab labels, previewSide, fill-height columns, Apply labels and disabling, and a dirty dismiss guard (brand-ui useDialogDismissGuard) that the figure editor can adopt.

**Known gaps:** Phone width and reduced motion not browser-checked (mobile layout below the large breakpoint is out of scope).; The preview's theme starts on Light in the dark app, as the old editor did.

**Where the code lives:**

- `src/document-editor/views/chart-editor/`
- `src/document-editor/views/chart-editor-dialog.tsx`
- `src/document-editor/block-editor-shell.tsx`
- `src/document-editor/blocks/fresh-charts.ts`

### DG-202 — Icon browser in the reference picker and the Catalog

Completed 2026-10-27. Roadmap item: [DG-202](/Roadmap/completed/DG-202-icon-browser/item.md).

**Shipped:** The reference picker has a fifth switch, Icons: the dialog body becomes a picture grid of catalog icons with a vendor filter beside the search box, Recent (icons this person inserted, per account) as the first row and the chosen icon's name beside Insert; a tile inserts the same ::catalog directive as the list row. The explorer's Catalog grid shows a vendor's entries as icon tiles under a search box and a vendor filter. Search ranks name-start and alias matches first; Amazon Simple Storage Service has the alias S3. Evidence: 3c3bb484, pnpm gate --full green (tree stamped), walk slice 346/346 incl. iconBrowserWalk.

**Planned vs delivered:** Readings accepted by the supervisor for the owner 2026-10-27: the explorer's icon search covers all of the current vendor's folders; its vendor filter goes to that vendor and offers no All vendors; folders inside a vendor still show as cards; the picker's Recent is narrowed by vendor and search too; the @ menu does not count as used.; The explorer's catalog entry card checks (unit test and walk) now assert the icon tile, per owner decision Q2; the card's description line is not shown in the grid (list and details keep it).

**Known gaps:** Recent is kept per account in this browser only, not on the server.

**Where the code lives:**

- `src/catalog/`
- `src/managed/reference-picker/`
- `src/explorer/`

### DG-206 — Shared right-click context menu for canvas and text

Completed 2026-10-27. Roadmap item: [DG-206](/Roadmap/completed/DG-206-canvas-text-context-menu/item.md).

**Shipped:** A shared right-click menu for parts inside an open asset: on the diagram canvas (node, flow, zone, lane, step and message targets, area marking by marquee, Copy link to here with focus, Shift+F10 and the Menu key; 9e557172) and in a visual document (a selection made first gets Cut, Copy and Paste in edit mode above Mark this section…, a heading or block opened from the keyboard gets Copy link to here and Mark this section…, a chart part and an embedded figure always get the Atlas menu; 08203e17). Evidence: gate --full green and stamped on 08203e17; walk step documentContextMenuWalk 56/56 in light and dark; contextMenuWalk 42 checks at 9e557172; unit tests context-actions.test.mjs and document-context-menu.test.mjs.

**Planned vs delivered:** Supervisor decisions under the owner's overnight rule 2026-10-27, logged for owner review: a selection means one made before the press, so a plain right-click on a word keeps the browser's menu; a heading or block without a selection keeps the browser's menu and opens the Atlas menu from Shift+F10 or the Menu key.; Paste was added to the document menu (supervisor decision 07:45): plain text from the clipboard at the selection through the editor's own paste, edit mode only; a refused clipboard read shows the error toast and changes nothing.; The focus link stops settling once the person clicks, types or scrolls (the review finding from the diagram half).

**Known gaps:** No menu in reading view (supervisor decision 2026-10-27).; Chart part targets depend on the bar order the brand-ui chart draws.; The error toast a document's menu shows still says 'this diagram' (wording from before this item).; A real person gets the browser's clipboard permission prompt on the first Paste; the walk grants it ahead.

**Where the code lives:**

- `src/interaction/`
- `src/document-editor/visual-editor.tsx`

### DG-247 — Web presentation and grid for documents

Completed 2026-10-26. Roadmap item: [DG-247](/Roadmap/completed/DG-247-web-presentation-grid/item.md).

**Shipped:** Documents open in a new Web view, now the default in the view controls and the editor's result pane: a container-query grid with the named lines full, wide, body and margin (contract §6), each top-level block placed on a track by its role from one role table, rhythm rules R1-R4, and a layout report entry {block, role, track, rule} per block; a wide diagram sits on the wide track, a band spans the full width, and below 40rem every block stacks on the body track. Pages is unchanged, Continuous stays selectable. Proof: contract adapter test over all seven fixtures (this item's keys pass, the rest run as todo naming their item); hosted walk step webPresentationWalk (light, dark, phone) plus documentWalk, createDialogWalk, brandBlocksWalk, structureBlocksWalk, referenceDrawingWalk, suggestionMenuWalk and whitepaperWalk green on the merged tree; brand-ui audit --strict clean

**Planned vs delivered:** Contract clarifications written into RS-20's contract: avgCell is the mean of each content column's longest cell; a measured table's rule reads table[<facts>]; R2 exempts galleries and measured tables; block ids are name#n (a heading with an id is 'heading <id>'); children of full blocks are placed but rhythm runs only over top-level blocks; a stored 'continuous' without the web flag reads as Web; A diagram narrower than the wide track keeps its natural width inside it (contract §5: author width and align apply inside the assigned track); The walk caught the phone grid widening past the pane (body at 48px, sideways scroll at 390px); the phone container now uses its own one-column template

**Known gaps:** Margin blocks take their own row until DG-253 flows them beside the body; The hero's subgrid is DG-249's; brand-ui audit scans the TSX only; web-grid.css uses lengths and no colours

**Where the code lives:**

- `src/managed/document-web/`
- `src/managed/markdown-document-workspace.tsx`
- `src/managed/preview-view-store.ts`

### DG-248 — Section menu inside the document

Completed 2026-10-28. Roadmap item: [DG-248](/Roadmap/completed/DG-248-document-section-menu/item.md).

**Shipped:** The Web presentation, in the reader and at the top of the editor's result pane, draws a sticky section menu derived from the document's own headings (RS-20 contract §4): the document entry (menu-title, else title, else a lone opening heading), chapters at the relative chapter level with section dropdowns, includes as groups, ::menu rename and hide with stray-menu and bad-value diagnostics, overflow under More, scroll spy, a reading-progress line and a compact tree menu at phone width; the contents panel is hidden in Web and stays in Continuous and Pages. Code 5b5f4150. Proof: contract adapter test over all seven fixtures (04-menu-levels and the ::menu entries of 02-roles-diagnostics pass, 35 pass, 11 todo each naming a later item); hosted walk menu checks in documentExportWalk (menu reach, More, phone compact tree); final proof on main eb44ce23: isolated full walk 3247/3256 with all 9 sequence-failing steps passing alone, DB all suites green, gate --full stamped on f1aa281e, c62debd3 and eb44ce23; brand-ui audit --strict clean on web-section-menu.tsx

**Planned vs delivered:** Menu title rule (decision 2026-10-28, written into RS-20's contract §3 and §4): a lone opening heading is the menu's title and chapters start one level below it; includes keep their literal levels; Contents and Comments tabs (decision 2026-10-27): the DG-184 contents-panel walk checks moved to the Continuous view unchanged; Web adds menu-reach, comment-thread and reply checks

**Known gaps:** Band and FAQ headings (DG-253) and gallery and story entries (DG-252) run as todo in the contract test until those items land; brand-ui audit scans the TSX only; the rendered cross-theme review is the walk's light and dark captures

**Where the code lives:**

- `src/managed/document-web/`
- `src/managed/markdown-document-workspace.tsx`
- `server/managed/document-references.mjs`

### DG-249 — Main and sub heroes with picture backgrounds

Completed 2026-10-28. Roadmap item: [DG-249](/Roadmap/completed/DG-249-document-heroes-picture-backgrounds/item.md).

**Shipped:** Every document opens in the Web view with a main hero (authored :::hero or synthesised from front matter with the kind's default variant); a hero under an h2 is a sub hero taking that heading (split alternates sides, plain numbers itself); band, dark quote and ::image background=true draw a picture background. Commits 68c502b6 and 169ef552. Final proof on main eb44ce23: isolated full walk 3247/3256 with all 9 sequence-failing steps passing alone; DB all green; gate --full stamped on f1aa281e, c62debd3 and eb44ce23.

**Planned vs delivered:** An opening band merges into the hero's dek and lends its tone and picture; a first heading that repeats the title is drawn once as the hero title, keeping its contents entry and comment anchors. Print keeps the paper's existing hero block.; Regression fix 169ef552: the band's new image key fell into a Content tab of the Block panel (blockPanelWalk red); it now sits under Appearance, with a unit test shown to fail without the fix and blockPanelWalk 47/47 alone.

**Known gaps:** None beyond the deviations; hosted walk checks live in webPresentationWalk (light and dark).

**Where the code lives:**

- `src/managed/document-web/`
- `src/document-editor/block-panel.tsx`
- `server/managed/document-references.mjs`

### DG-250 — Metrics and FAQ blocks for documents

Completed 2026-10-28. Roadmap item: [DG-250](/Roadmap/completed/DG-250-document-metrics-faq/item.md).

**Shipped:** A :::metrics block (CSV value,label,note, at most 8 records) draws MetricCards in the card tone and plain tiles between hairlines in the rule tone and on paper; four tiles take the full track. A :::faq block turns each heading into a question: an accordion by default (the section address opens that answer), a list in one or two columns with style=list, always the list on paper. Commit 32241dcb. Final proof on main eb44ce23: isolated full walk 3247/3256 with all 9 sequence-failing steps passing alone; DB all green; gate --full stamped on f1aa281e, c62debd3 and eb44ce23.

**Planned vs delivered:** Each CSV problem carries its own code (ragged, empty, no-data, empty-name); the data table keeps wrong-type. An faq with no question shows its text as written. inFaq marking comes from DG-248's bindMenus rather than a second pass.

**Known gaps:** None; hosted walk checks live in webPresentationWalk (light and dark).

**Where the code lives:**

- `src/managed/document-web/`
- `server/managed/document-references.mjs`

### DG-251 — Expand and lightbox for every document figure

Completed 2026-10-28. Roadmap item: [DG-251](/Roadmap/completed/DG-251-figure-expand-lightbox/item.md).

**Shipped:** Every figure the Web presentation draws (diagram, story step, include, framed picture, Markdown image) has a decimal data-figure-id, is focusable and carries a faint Expand corner control; Expand opens a fitted vector lightbox with title, Open in Atlas, caption and provenance, a carousel for sequences, and an &figure=<id> deep link (commit ae932a2d).

**Planned vs delivered:** The lightbox also zooms like a photo viewer (supervisor decision 2026-10-27): pinch, double tap or click, wheel, + / - / 0 and buttons, drag to pan; zoom stays in the lightbox and resets on close and on the next figure.; Figure ids are decimal (f-0..f-N in document order); RS-20 contract section 8 was updated to say so.; Walk steps webPresentationWalk and figureLightboxWalk cover ids, Expand, fitted vector picture, deep link, carousel, zoom reset and phone double tap. Final proof on merged main eb44ce23: gate --full stamped (also on f1aa281e and c62debd3), DB all green, isolated full hosted walk 3247/3256 with all 9 sequence-failing steps passing alone.

**Known gaps:** None.

**Where the code lives:**

- `src/managed/figures/`
- `src/routes/use-hash.ts`

### DG-252 — Galleries in documents and their print sequences

Completed 2026-10-29. Roadmap item: [DG-252](/Roadmap/completed/DG-252-document-galleries/item.md).

**Shipped:** A :::gallery{style columns caption pages} block holds image, diagram, story and element figures; a story without a step expands to one tile per step (P7). The Web view draws grid tiles, a feature (lead plus BentoGrid) or a strip of expanding panels that stack as cards on a phone, and every item opens the lightbox as one carousel sequence. Print forms: sheet (2-up), feature (lead full width, the rest 2-up), sequence (one figure per page); a strip is adaptive, measured in the Paged.js afterPageLayout pass, so tall panels print one per page, and pages= overrides the form. The flattened Markdown export writes a gallery as a list of its figures. The Continuous preview view is retired: the switch offers Web and Pages, and a stored Continuous choice opens in Web. Commit 0f3dadb9 (fixture 06 and the gallery rows of 01 and 02 pass in the contract adapter test; gate --full stamped on its tree; documentGalleriesWalk and webPresentationWalk pass alone in light and dark).

**Planned vs delivered:** Every gallery and its caption stand on the one shared Web column (owner rule 2026-10-28): the strip keeps its full role track for the contract but its gallery is placed on wide; grid pictures start on their labels' left edge; feature card media runs edge to edge from the card's top. documentGalleriesWalk asserts these as fatal geometry checks. Walk correction: webPresentationWalk's diagram check now asserts the one-column rule (diagram edges equal paragraph edges) instead of a wider diagram track.

**Known gaps:** The metrics block still spans the full track minus the gutter, outside the one shared column; webPresentationWalk asserts that layout today, so changing it needs its own item.

**Where the code lives:**

- `src/managed/blocks/gallery-block.tsx`
- `src/managed/document-web/`
- `src/managed/document-export/`
- `scripts/tests/managed-e2e-browser.mjs`

### DG-28 — Language service

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-28](../../Roadmap/completed/DG-28-language-service/item.md).

**Shipped:** Language service: schema completions/hover, id completions, icon + component completions with previews, snippets, quick-fixes

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-28-language-service.md (in the source repository)

### DG-283 — Atlas links open in Atlas tabs, with link icons, hover preview and Preview/Open

Completed 2026-10-31. Roadmap item: [DG-283](/Roadmap/completed/DG-283-atlas-links-stay-in-atlas/item.md).

**Shipped:** A plain click on an Atlas link (a full Atlas address or an in-app hash route) opens or focuses its Atlas tab in the same browser tab, in documents (reading and editing), diagram detail cards, story captions, project pages and figures; Ctrl/Cmd-click and outside links keep the browser's behaviour, and the authored address is unchanged for export and print. Every link shows a globe (outside) or the target's asset-type icon (Atlas). Hover or keyboard focus shows a link card: Atlas title, type, folder and summary (one identical card for missing and unreadable targets), or the outside page's title, summary and picture from a guarded server fetch (GET /api/v1/link-info) with skeleton and address fallback. The card carries quiet Preview and Open buttons; Preview opens a large modal with the Atlas asset read-only or the outside page framed, or a refusal message with Open in new browser tab. The hosted policy allows https pictures and frames; security review in docs/findings/2026-10-31-dg283-link-details-security.md. Landed as 1c92da47 with follow-up f9c6b1a9 (an included passage's provenance card keeps a plain Open).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Live https check of a plain click on a project page's Atlas link (project links accept https only; the walk runs on http; proven in jsdom): moved to DG-123.; Outside-link details from a real public page and outbound reachability or approval from Azure Container Apps (all tests use local servers): moved to DG-123.; brand-ui follow-up, not changed here: the link preview card has no action slot, so Preview and Open are composed around it in Atlas.

**Where the code lives:**

- `src/links/`
- `src/interaction/surface-link.tsx`
- `server/managed/link-info.mjs`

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

### DG-318 — Link previews for Atlas pages and a card for sites that refuse framing

Completed 2026-11-07. Roadmap item: [DG-318](/Roadmap/completed/DG-318-link-previews-atlas-pages-cards/item.md).

**Shipped:** A link's Preview now shows Atlas product pages (read-only reading page) and the projects board (read-only) inside Atlas instead of 'no preview'; links to Atlas's earlier Azure address are recognised as Atlas links, moved onto the current address, and open and preview inside Atlas; an outside site that refuses framing or times out shows the brand link card with its title, summary, site name and picture plus the reason and Open in new browser tab (65e9ceeac; pnpm gate green, links-classify and links-layer unit tests, walk step atlasLinksWalk passed alone)

**Planned vs delivered:** Folders were dropped from milestone 1 (owner decision 2026-11-07): hosted folders have no link address, so a folder preview would first need a new copy-link control and route, which was not requested

**Known gaps:** Folder links and folder previews: no folder link address exists; left out by owner decision 2026-11-07, can return as its own item; Live check that the earlier Azure address and real refusing outside sites behave the same on the deployed server (tests use local servers): moved to DG-123

**Where the code lives:**

- `src/links/`
- `src/managed/product/product-page.tsx`
- `src/managed/project/projects-board.tsx`

### DG-327 — Visual editor I: theme editor and story design master and layouts

Completed 2026-11-11. Roadmap item: [DG-327](/Roadmap/completed/DG-327-theme-story-design-editor/item.md).

**Shipped:** Design owners edit a theme draft (colours in light and dark, fonts, logos, inherited or overridden, contrast chips, live preview of slide, page, diagram and illustration) and a story design draft (master parts, layouts, duplicate layout, source split) visually on the draft's own page in Personal; New theme starts an unlinked draft that publishes into Design > Themes on approval; every edit writes back through span splices that keep comments (main ae9cd25e8; walk themeEditorWalk and storyDesignEditorWalk green; theme and story design editor harnesses pass; pnpm gate green; brand-ui audit --strict clean).

**Planned vs delivered:** Drafts are edited on their page in Personal, not inside Design as the DG-322 prototype drew (owner decision 2026-11-10).; No design-critic PASS: after six critic rounds the owner chose to wrap up and approved the look from screenshots on 2026-11-11.; The supervisor's full proof (pnpm check, gate --full) has not run on the landed commit; evidence is pnpm gate, the named walk steps, harnesses and DB suites on wp/editor.

**Known gaps:** Follow-ups from critic round 6: invalid-colour message from the first keystroke; propose dialog says Reviewed by you. before review; story layout fixture footer boxes overlap; some harness shots taken before the page settles.; Document design editor and artwork stay in DG-328; deleting layouts stays source only.

**Where the code lives:**

- `src/design/`
- `src/spec/design-splice.mjs`
- `src/story-editor/rect-layer.tsx`

### DG-372 — Document reader: reading frame and type

Completed 2026-11-21. Roadmap item: [DG-372](/Roadmap/completed/DG-372-reader-frame-and-type/item.md).

**Shipped:** The Web view reads on a frame of its own: a 608 px text measure with a 280 px lane beside it, wide blocks across both, an empty rail column on the left (its content is DG-375), and five width templates that stack below 640 px. Web type scale body 19/31, dense blocks 16/26 minimum, h2 30/36; Web chapters are h2 (Pages unchanged); spacing by role; a paper surface for the reading pane; the footnotes list takes the lane. Page breaks draw nothing on the web (owner decision D10, 2026-11-21); the visual editor keeps its mark and the Pages view and the PDF still break the page. Landed in fad1f19 (with DG-373 and DG-376) and 73bb703; measured 68.2 characters per full line at 1392 px, no running text below 16 px.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-373 — Document reader: masthead and trust strip

Completed 2026-11-21. Roadmap item: [DG-373](/Roadmap/completed/DG-373-reader-masthead-trust-strip/item.md).

**Shipped:** Web view masthead and trust strip (fad1f19): the synthesised main hero draws as a masthead on the wide track with eyebrow, title h1, dek and a trust strip (owner, state, date, reading time with included documents, references chip, Copy link, Copy Markdown without an export record), text on the body's start line, at most 400 px at 1440 by 900 (293 px measured, first paragraph at 742); heroPicture, referencesChip and readingMinutes pass their RS-33 fixtures; a qualifying picture sits beside the title, kept in shape; Web chapters h2, sections h3, subsections h4, Pages and PDF unchanged; document-heroes and web-type-scale updated; documentReaderWalk and customerStoryWalk green light and dark at 1392 and 390 px.

**Planned vs delivered:** Reading time follows includes one level deep. A document with no authored hero opens with the masthead, so a customer story's eyebrow is the kind's label and category without the customer's name (contract 3 section 2).

**Known gaps:** None.

**Where the code lives:**

- `src/managed/document-web/masthead.tsx`
- `src/managed/document-web/masthead-extension.tsx`
- `src/managed/document-web/hero-picture.ts`
- `src/managed/document-web/reading-time.ts`

### DG-374 — Document reader: figure system

Completed 2026-11-22. Roadmap item: [DG-374](/Roadmap/completed/DG-374-reader-figure-system/item.md).

**Shipped:** Every figure in the Web view sits in one frame with a size class (wide, body or lane, from its natural width unless an authored width, align or crop wins), a reserved box before it draws, a number, a caption line, provenance and a draft or withdrawn badge; stories take one number per step, galleries letter their items, element cards are numbered, and the lens switch sits in a drawn figure's controls. Lane groups replace R3, and comments and section editing still address the blocks inside a group. Every figure draws its frame before the references answer and remembers its drawn size (atlas:figure-size:v1, 500 entries), so a repeat visit keeps its scroll height from first paint. Landed as d6b461f.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-375 — Document reader: outline rail

Completed 2026-11-22. Roadmap item: [DG-375](/Roadmap/completed/DG-375-reader-outline-rail/item.md).

**Shipped:** The Web view has an outline rail from 1040 px wide (chapters and sections from the document's outline, progress line, percent read and minutes left, the current heading by the reading line, one open chapter, a figures tab, Up, Down, Enter and the [ and ] keys) and below that width a 40 px Contents bar with the current heading and percent; the older chapter overflow is retired. On a Web document route the masthead's title is the page's one h1 and the top bar keeps the name as a plain crumb. Landed as f0e954d.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-376 — Document reader: bands, tinted sections and dense blocks

Completed 2026-11-21. Roadmap item: [DG-376](/Roadmap/completed/DG-376-reader-bands-and-dense-blocks/item.md).

**Shipped:** Web view bands and dense blocks (fad1f19): bandForm passes its RS-33 fixture (the opening band and a band that opens with a heading keep their form, print forms unchanged); a band over 120 words is marked long and drawn as a tinted section in the page's scheme on the wide track, text on the body track at 16/26, a 10 % theme tint of its tone, 12 px radius; stat callout (metrics with tone=rule: 56 px number, 20/28 sentence, hairlines) and pull quote (26/36, attribution 14/20); no designed block below 16/26; documentReaderWalk green light and dark at 1392 and 390 px: tallest band 100 px (152 at 390), no running text below 16 px, lowest contrast 4.65:1.

**Planned vs delivered:** The stat callout is the metrics block with tone=rule (one record, or a strip of 2 to 4); the dialect refuses columns=1. The 480 px band limit excludes the tinted long section (982 px at 1392), which the concept treats as a section rather than a band.

**Known gaps:** None.

**Where the code lives:**

- `src/managed/document-web/band-form.ts`
- `src/managed/document-web/web-bands.css`
- `src/managed/document-web/web-blocks.ts`

### DG-377 — Document reader: archetypes and the hub

Completed 2026-11-22. Roadmap item: [DG-377](/Roadmap/completed/DG-377-reader-archetypes-and-hub/item.md).

**Shipped:** A document reads as an article, a reference or a hub: the front matter's reader key chooses (another value is a warning) or the document's shape decides. A reference sets its body at 17/27 with numbered sections, the numbers also in the headings' accessible names; a hub draws directory rows (meta from the resolved asset, restricted links as plain text) and routes cards; tables with equal headers share one column template. In the Web view an include right under a heading becomes one outline chapter named by that heading and draws no opener that repeats the included title (M1, M2); the Pages view keeps today's levels. The document guide the MCP serves teaches reader, hub blocks and include headings; MCP contract 3.9.0, no tool or argument changes. Landed as 691f378.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-378 — Document reader: the end of the document and reader affordances

Completed 2026-11-22. Roadmap item: [DG-378](/Roadmap/completed/DG-378-reader-end-and-affordances/item.md).

**Shipped:** The Web reader ends with its end matter in the contract's order: notes, the assets the page uses (one row per resolved embed with title, kind and state), a closing band, previous and next in the folder by the folder's order for documents the reader may open, and a colophon, on the text track in the caption role. Footnotes stand in the lane beside the paragraph that refers to them, open as a popover without a lane, and are always listed at the end. Every heading's anchor copies its section link on hover and focus and is keyboard reachable. A repeat visit keeps its scroll height from first paint. Landed as 3f234fd.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** No walk check yet with a second reader who cannot open a neighbouring document; previous and next read the reader's own server-scoped folder listing. Carried to DG-379's browser step with its two readers.

**Where the code lives:**

- Not recorded.

### DG-379 — Document reader: changed since your last visit

Completed 2026-11-22. Roadmap item: [DG-379](/Roadmap/completed/DG-379-reader-changed-since-last-visit/item.md).

**Shipped:** DB suite managed-changed-since-visit and walk step readerChangedSinceVisitWalk (two revisions, two readers and the owner); DG-378 carry-overs: failed references read lifts the assets hold, failed folder listing gives no neighbours, previous and next skip a draft the reader cannot open.

**Planned vs delivered:** Sections are compared by heading id in a new linear-time pure function rather than history.compareRevisions, which is line-based and carries no heading ids; a research part boundary ends a section.

**Known gaps:** None.

**Where the code lives:**

- `server/managed/document-section-changes.mjs`
- `server/managed/view-services.mjs`
- `src/managed/document-web/since-visit.tsx`

### DG-407 — Document reader: keyboard focus follows section links

Completed 2026-11-22. Roadmap item: [DG-407](/Roadmap/completed/DG-407-document-reader-keyboard-focus/item.md).

**Shipped:** In the Web view, following an in-page section link (a heading's section link, an outline rail or Contents entry, the masthead's first-change link) moves keyboard focus to the target heading through one helper; the heading's section link announces the copy in a status region; footnote back links keep returning focus to their reference. Pages, PDF, the visual editor and product and project pages are unchanged. Commit c9ceda76.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-409 — Research bundle walk: Create writes no design line

Completed 2026-11-23. Roadmap item: [DG-409](/Roadmap/completed/DG-409-research-create-design-line/item.md).

**Shipped:** researchBundleWalk declares the starter-content setup the other document-design steps declare, so run alone its tenant has a published document design and the DG-329 check (Create names the design between kind and type) holds; Create itself was correct (no published document design: no design line). Landed 54b8c40f; the step alone failed without the fix (39 s) and passed with it (68 s)

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- `scripts/tests/managed-e2e-browser.mjs`

### DG-410 — Document figures walk: the figure step stays attached

Completed 2026-11-22. Roadmap item: [DG-410](/Roadmap/completed/DG-410-document-figures-walk-the/item.md).

**Shipped:** In the Web presentation, Markdown nested inside a document (included documentation under a ## heading) now takes the outer heading base, so its # heading sits one level below the heading it is under (h3 under h2); Pages and PDF keep their levels. Landed as main 2d470c85 with the unit test 'nested Markdown under a ## heading sits one level below it, in Web and in Pages' (fails without the fix). The walk step documentFiguresWalk passed 28 of 28 checks in 44 s on the landed head (before: 17 of 18, the heading at level 5 under level 3).

**Planned vs delivered:** The step's failure on its current head was the heading-level check, not the detach error the item was opened for; the fix is in the product, not in the walk step.

**Known gaps:** The 'Element is not attached to the DOM' detach error the item was opened for did not recur in any run on this head, and its cause is not traced.; pnpm gate on 77bfe38b exited 1 after 822 s: 4 Pages-view unit tests (paged-tab-switch, paged-view-contents-zoom) failed under load and passed 9 of 9 run alone on the same head; tonight's whole unit run on merged main confirms.

**Where the code lives:**

- `src/documentation/documentation-markdown.tsx`
- `scripts/tests/web-heading-elements.test.mjs`

### DG-414 — Document blocks hardening

Completed 2026-11-24. Roadmap item: [DG-414](/Roadmap/completed/DG-414-document-blocks-hardening/item.md).

**Shipped:** The block page's leave guard holds browser Back without the Navigation API, the diagram-view refusal sits beside its row and clears, MCP block refusals carry hints, and the untested block service cases have tests

**Planned vs delivered:** Milestones 1 to 4 landed in run 2026-11-22 (6); Gates met by the supervisor proof: --db all on 95c1b585 (exit 0) and documentBlocksWalk plus documentBlocksExplorerWalk in the whole walk on 1ef8573f (840/840)

**Known gaps:** The resealIn pinsRefIds branch stays uncovered by a DB test (judged unreachable at reseal time)

**Where the code lives:**

- `server/managed/`
- `src/managed/`

### DG-436 — Twelve document-area walk steps pass on main again

Completed 2026-11-23. Roadmap item: [DG-436](/Roadmap/completed/DG-436-twelve-document-area-walk/item.md).

**Shipped:** Landed as cf76de18: the twelve document-area walk steps that failed on a717fb40 pass again, each traced to an outdated expectation (stored heading ids, new menu entries, shipped labels) or a product regression fixed with fail-without-fix proof: the Web diagram figure shows Updated again, and the explorer list's Name header and owner name truncate instead of widening a narrow list. customerStoryWalk clears the sidebar cookie so the wide track is measured as designed. Supervisor proof on main cf76de18: the whole walk passed all twelve steps.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** With the sidebar open at 1440 px a row of four figures shows two by two (track 824 px, below the 896 px four-column breakpoint); default taken (acceptable), recorded in the owner's open decisions.

**Where the code lives:**

- `scripts/tests/managed-e2e-browser.mjs`
- `src/managed/figures/diagram-figure.tsx`
- `src/explorer/explorer-browser.tsx`

### DG-485 — Search modal: reference lookup (insert mode)

Completed 2026-12-02. Roadmap item: [DG-485](/Roadmap/completed/DG-485-search-reference-lookup/item.md).

**Shipped:** The search window has an insert mode (f374248e): the reference picker, the block form's Replace step and the unlocked choose-only pickers open it with the chip 'Insert into <title>', part-type tabs, 'Whole assets' and 'Parts' sections and a preview showing the exact line before Insert writes it; the request is objective reference with partTypes and target, so nothing the target may not reference is listed. The @ mention menus of the visual and source editors search through the same reference search (8104b77e), debounced, never showing an older query's answer, with an inline waiting or failed line at the picker's deadline; catalog entries stay local and a bare @ reads no documents. Walk steps referencePickerWalk, referencePickerInsertWalk, referencePickerSourceWalk, blockEditorShellWalk, documentBlocksWalk, mentionMenuWalk, referenceMentionSourceWalk and documentAuthoringWalk green; DB suite managed-search-ranked green; landing gates green on f374248e and on the 46bf5b71 stack.

**Planned vs delivered:** Server change against the item's boundary, by lead decision 2026-12-02: partTypes ["asset"] alone now answers whole documents only (referenceStatement, unit test in search-query.test.mjs, tightened managed-search-ranked block), as contract 3 already states; no API or MCP contract bump.; Milestone 3 (the picker's old search path is removed) is met for the insert picker, the unlocked choose-only pickers, the block form and the @ mention menus; searchPicks stays for the locked pickers (stop condition 2) and the identity pickers (stop condition 1), which move in DG-524 (supervisor decisions 2026-12-02).; The @ mention menus take option A (supervisor 2026-12-02): typed text through the reference search, catalog entries local; options B (drop the Catalog group and the bare-@ list) and C (a contract change so the reference objective answers catalog entries and an empty query) were rejected. A bare @ now lists Recent and catalog entries only, and typed queries also list parts.

**Known gaps:** No 'Used recently in your documents' section in insert mode.; No tab counts and no load more in insert mode.; No match snippets under part rows (the server sends none).; The insert-mode preview is hidden below 901 px.; The legacy search (part index not built) ignores target.; The catalog entry and icon pickers keep their own search (DG-516).

**Where the code lives:**

- `src/shell/search-modal/`
- `src/managed/reference-picker/`
- `src/document-editor/`
- `server/managed/search-query.mjs`

### DG-516 — Search modal: catalog and icon pickers search through the modal

Completed 2026-12-02. Roadmap item: [DG-516](/Roadmap/completed/DG-516-search-catalog-icon-pickers/item.md).

**Shipped:** The catalog entry and icon choosers open the search window (landed f3f957ca; gate green 502 s; walk catalogChooserWalk + iconBrowserWalk 35/35 on c67d0a5b). They cover a new product from a catalog entry, a product's icon, an element's icon, and an element identity that names catalog entries only. Catalog entries are ranked as the palette ranks them and grouped by vendor while nothing is typed; icons appear as a named glyph grid with a vendor select and Recent first, navigated with the arrow keys. The client reads /api/catalog/all; MCP n/a.

**Planned vs delivered:** Milestone 1: the contract names a browser read (/api/catalog/all) instead of a server reference search answering catalog entries and icons (decision Q1).; The modal takes its own catalog source, not insert mode, and shows no tab row; Escape clears the query first; a click chooses at once.; Milestone 2 reworded: the insert pickers keep their own Catalog and Icons views (decision Q3).; The reference picker's catalog-only identity mode and its workspace switch were removed as dead code once their callers moved.

**Known gaps:** The insert pickers (authoring aids, visual-editor panel) keep their own Catalog and Icons views and search (decision Q3, no item allocated).; Below 901 px the catalog chooser hides its preview, as the search window's other previews do.

**Where the code lives:**

- `src/shell/search-modal/`
- `src/managed/reference-picker/`
- `src/catalog/icon-grid.tsx`

### DG-524 — Search modal: locked and identity reference pickers

Completed 2026-12-02. Roadmap item: [DG-524](/Roadmap/completed/DG-524-search-locked-identity-pickers/item.md).

**Shipped:** The element edit modal's identity picker (Change…) finds diagrams, components and products through the server's reference search with the edited diagram as target, so the diagram itself and every document that includes it are never offered; catalog entries stay local; the search is debounced, newest wins, gives up at the picker's deadline and says loading and failure once in its result area; the picker's old search (searchPicks) is gone, an empty kind view lists the person's lists and the Catalog view searches the catalog locally (landed as 8b11b367; gate green 534 s, 329 unit files; DB suite managed-subject-key-migration green; walk elementEditIdentityWalk and elementEditProductIdentityWalk 36/36, earlier six picker steps green)

**Planned vs delivered:** Pickers locked to a folder (product draft, project pick) keep their own complete title search of their loaded folder by recorded decision (supervisor 2026-12-02, log decision Q2) instead of the server's reference search; milestone 2 was reworded to that decision; Behaviour change: the identity picker used to leave out nothing (it opened with no document); it now leaves out the edited diagram and every document that includes it (lead fix after the walk caught it, test element-edit-identity-target)

**Known gaps:** No search by words inside a product or project picker; a lock argument on the reference search would add it (contract and MCP); The element edit modal's add-node chooser still opens with no document, so the search window it hands over to sends no target and can offer an includer of the open diagram (new follow-up item)

**Where the code lives:**

- `src/managed/reference-picker/`
- `src/interaction/element-edit-modal.tsx`

### DG-526 — Element edit: Add node chooser leaves out the open diagram and its includers

Completed 2026-12-02. Roadmap item: [DG-526](/Roadmap/completed/DG-526-add-node-chooser-target/item.md).

**Shipped:** Landed as 3099045d (gate green 394 s, 186 unit files; DB suite managed-subject-key-migration green): the element edit's Add node chooser passes the open diagram as target, so neither the diagram nor any diagram that includes it is offered; rendered test with fail-without-fix proof, walk elementEditAddNodeWalk 21/21

**Planned vs delivered:** The chooser searches in place through the identity search (DG-524), not through the search window; milestone 1 reworded to say so

**Known gaps:** None.

**Where the code lives:**

- `src/interaction/element-edit-modal.tsx`

### DG-555 — Chart workbench

Completed 2026-12-07. Roadmap item: [DG-555](/Roadmap/completed/DG-555-chart-workbench-core/item.md).

**Shipped:** Charts have their own editor inside Atlas: the Create dialog starts from the reader's question and shows illustrated chart forms; the chart stands on a sheet with its settings beside it, following what is selected; Chart, Data and Source views; undo and redo; previews for text column and phone, light and dark, and colour vision. Hosted proof 2026-12-07 at e16509163 (main 0d69d7c06 plus two chart fixes): walk steps chartCreateWalk and chartEditWalk, 122 of 122 checks.

**Planned vs delivered:** The old chart dialog was to be removed here and was not. A chart written directly in a document is still edited in the old dialog, because it is the only visual editor for those charts. Its removal, with the generic chart form, moved to DG-557 after the conversion (product call 2026-12-07).; The editor leaves out some options of the chart library; each is listed with its reason in the item's log.

**Known gaps:** Two chart editors exist until DG-557: the new one for chart assets, the old dialog for charts written directly in a document.; No editor for the range of an axis.; A document's area chart set to percent is drawn as amounts (DG-576); on a threshold card the marker touches the value above it.; A stream chart keeps the empty space where its value axis was.

**Where the code lives:**

- `src/chart/`
- `src/managed/charts/`

### DG-561 — Chart checks

Completed 2026-12-19. Roadmap item: [DG-561](/Roadmap/completed/DG-561-chart-checks/item.md).

**Shipped:** Charts are checked as they are authored: each check has a severity and a one-click route to its fix, all are listed in one workbench panel with a count, publishing refuses a chart with a blocking check (422 naming the chart and the fix, each problem carrying its route; drafts still save, earlier publications stand), and MCP create, write, validate and dry runs answer the same check results (landed 8b6f21ab5, contract renumbered to MCP 5.3.0 in cd814d336; DB suites managed-chart 12/12 and managed-owned-charts 44/44, chart-publish-checks 8/8, managed-mcp-chart 34/34)

**Planned vs delivered:** Milestone 3 changed by decision: no folder setting; a blocking check refuses publishing everywhere, UI and MCP alike (chart-track product call, RS-42 Product calls and the item log, 2026-12-19); Bars from zero became a warning instead of blocking, so an authored waterfall zoom stays publishable

**Known gaps:** The refusal on the review page shows the chart's fix sentence but has no link that jumps to the check's route; the route is carried in the answer for a later UI step; No browser walk step approves a chart, so the refusal is proven by DB and unit tests only (owner 2026-12-18: server-side items close on DB proof); Restoring history re-inserts earlier publications without re-running the checks, by design

**Where the code lives:**

- `src/chart/`
- `server/managed/`
- `src/managed/`

### DG-563 — Chart devices: panels, reference marks, emphasis and computed text

Completed 2026-12-19. Roadmap item: [DG-563](/Roadmap/completed/DG-563-chart-devices/item.md).

**Shipped:** Charts carry devices on every form: panels by a column or by series with shared or own scales, column counts, a baseline and computed panel titles; reference lines, bands, a target per row and two-colour thresholds, all draggable; computed values in headline, subheader, notes, panel titles and key figures; rule-based headline suggestions; and emphasis that sets whole series or single values apart (rows, bars, slices, cells, points, panels, waterfall steps) by click on the chart, per walkthrough step too. MCP reads and sets every device (contract 4.74.0, 4.78.0 at the 12-18 landing). Evidence: walk steps chartEditWalk and chartOnChartWalk (36/36 on 2026-12-19), chart-emphasis-drawing 11/11, chart-checks 29/29, fail-without-fix proofs in the item log.

**Planned vs delivered:** Single-value emphasis on a waterfall needed a two-line addition to the existing chart library patch (docs/brand-ui-updates.md) so the automatic chart hands it the selection states; it is removed once a library release does this.; The heat grid needed no new drawing: the 12-17 verdict that it could not set a cell apart came from a test page without an in-view observer. A drawing with no plot area of its own is now read as a whole, so a cell's selection toolbar has a place.; Delivered in five parts (computed text, single-mark emphasis, panels, reference marks, suggestions and MCP) landed 12-18; emphasis on cells and waterfall steps and the walkthrough-step proof followed on 12-19 with no MCP or API version change.

**Known gaps:** Areas, streams, rank lines and funnels colour whole series only; the check emphasis-whole-series says so instead of drawing something wrong.; Clicking a waterfall step to select it is not walked in the browser; the walk proves the waterfall's read view, the unit tests prove the drawing.

**Where the code lives:**

- `src/chart/`
- `src/spec/chart-schema.mjs`
- `patches/@elabs-ai__components-charts@6.0.0.patch`

### DG-565 — Driver trees and hierarchy charts

Completed 2026-12-19. Roadmap item: [DG-565](/Roadmap/completed/DG-565-chart-driver-tree/item.md).

**Shipped:** Driver trees are a chart form: one row per item with its parent, operator and values per period; parents are worked out from their children and a tree that does not add up is a blocking check; each item is a card with its value, a small line and its change, the operator on each connector, down or to the right; the largest driver is set apart and can be named in headline and notes; walkthrough steps open chosen branches and readers open and close them, and on a phone the tree is an indented list. The same group also draws a plain tree (no operator), a flow (sankey) and a network (force layout), each with a starter, with a list of links on a phone and the warning check links-drawn for rows left out. MCP covers every form (5.6.0 to 5.12.0, API 1.104.0 to 1.109.0). Commits ba659c403 (A), 9ed896c7b (B), 593eaab8a (C), d5932b4b4 (D); walk step chartTreeWalk 32/32 on part D; lead unit runs on each landing.

**Planned vs delivered:** The connectors end a little short of the child cards; that is the chart library's drawing and is left as it is.; Readers may open and close branches at any time, not only after the authored order; at a step their choice lasts until the step changes (product call, RS-42 Driver tree round).; The funnel was already drawn before this item; part D added flow, plain tree and network.

**Known gaps:** Emphasis is not drawn on a flow or a network: the library's sankey and network take no per-node colour that keeps one accent.; A flow or a network shows at most 60 names; rows past that are left out and named by the check links-drawn.

**Where the code lives:**

- `src/spec/chart-tree.mjs`
- `src/spec/chart-links.mjs`
- `src/chart/`

### DG-576 — Percent area charts in documents

Completed 2026-12-07. Roadmap item: [DG-576](/Roadmap/completed/DG-576-percent-area-charts/item.md).

**Shipped:** An area chart in a document that is set to percent is drawn as shares of 100 percent, with percent on the axis and both the share and the amount in the tooltip, on the page, in print and in a published document. documentPercentAreaWalk passed on main at b905d59459.

**Planned vs delivered:** The conversion of a percent area to a chart asset moved to DG-557, because that conversion does not exist yet.

**Known gaps:** The settings curve, analytics, nulls and y2 do not affect a percent area. A chart with a negative value shows a sentence that explains why it cannot draw shares. The chart editor does not offer percent areas.

**Where the code lives:**

- `src/chart/chart-shares.mjs`
- `src/document-editor/`
- `server/managed/document-references.mjs`

### DG-577 — Source editor keeps the first typed character

Completed 2026-12-18. Roadmap item: [DG-577](/Roadmap/completed/DG-577-source-editor-first-character/item.md).

**Shipped:** Typing over a line selected backwards (Shift+Home or Shift+ArrowLeft) in a document's Source editor, the diagram YAML editor and the documentation editor keeps every typed character, the first one included: the Monaco patch writes every selection into the editor's text input left to right. Evidence: c312a1c2b8; walk sourceTypeOverWalk 9/9 (2026-12-18, load 6.4); unit monaco-backward-selection 3/3, two of them failing with the base's patch and lockfile reinstalled; eslint, prettier, words, planning clean.

**Planned vs delivered:** Firefox and Safari were not reproduced: no matching browser build may be installed on this machine. The cause was read from the code instead (the collapsed selection is the HTML rule, the input reading is browser-independent), and the check in those real browsers moved to DG-456 (lead decision 2026-12-18).; The documentation editor has no browser step of its own; it runs the same patched Monaco with the same editContext false setting, and the unit test drives Monaco's own modules.

**Known gaps:** The check in real Firefox and Safari, now a pilot step in DG-456.

**Where the code lives:**

- `patches/monaco-editor@0.55.1.patch`

### DG-596 — One formula language for all Atlas assets

Completed 2026-12-18. Roadmap item: [DG-596](/Roadmap/completed/DG-596-formula-language/item.md).

**Shipped:** One formula language (Excel syntax, keys in braces, Atlas grammar and checker, functions from formula.js behind one adapter) used by chart computed columns, :value and :calc in documents and story slides, and named values and :calc on whiteboards; the formula editor with names, functions, parameter help, hover, fixes, a live result and a function list, a plain field on phones; an operator command in the operations image converts stored chart formulas with a per-chart proof; MCP guide topic formulas, warnings and chart rules (tool contract 5.0.0, API 1.99.0) and the served skill's formulas reference.

**Planned vs delivered:** No engine passed all six measurements; the fallback was taken: the Atlas grammar with the functions of formula.js (finding 2026-12-18-formula-engine-choice).; Old stored chart formulas draw with the DG-559 language until the conversion rewrites them; the conversion leaves a chart it cannot reproduce unchanged and lists it.; Over MCP a whole-chart write holding an old formula is saved with an old-formula-syntax warning instead of refused; addColumn and setColumn refuse it, with a suggestion only when the converted formula passes the chart's rules. Formula problems in documents, stories and whiteboards reach assistants as warnings only.; The editor refuses to save a formula that uses itself; the dash is for a cycle that appears later.; The prototype's editor scenarios 1 to 9 run in the document calculation card, since table columns are DG-583.; The two generic editor additions for the shared component library were not proposed: that library is another repository; Atlas sets the Monaco options itself.

**Known gaps:** The conformance workbook's cached values were written by Atlas, not saved by Microsoft Excel; the Excel save and re-run are in DG-456.; The chart formula conversion has not run on a production copy or live; no cloud job runs it (DG-456).; A fresh assistant session over MCP, and dark mode, phone width, paged view and PDF in a browser, are not proven (DG-456).

**Where the code lives:**

- `src/spec/formula`
- `src/editor/formula`
- `src/spec/chart-formula.mjs`
- `src/spec/document-formulas.mjs`
- `scripts/convert-chart-formulas.mjs`
- `docs/formula-language.md`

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
