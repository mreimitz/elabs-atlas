---
type: "Documentation"
title: "Workspace, catalog and MCP"
description: "Local workspace and catalog services, examples and templates, the MCP server and the live view URL."
tags: ["documentation", "DC-07"]
timestamp: "2027-01-01T04:06:04Z"
status: "current"
---

# Workspace, catalog and MCP

## Subject

Local workspace and catalog services, examples and templates, the MCP server and the live view URL.

## Scope

**In:** Local workspace and catalog services, examples and templates, the MCP server and the live view URL.

**Out:** The managed Internal V1 platform, which is recorded in DC-08.

## Where the code lives

- `server/`
- `mcp/`
- `catalog/`
- `workspace/`

## Delivered increments

### DG-103 — Catalog, starters, templates and components in hosted Atlas

Completed 2026-10-10. Roadmap item: [DG-103](/Roadmap/completed/DG-103-catalog-starters-templates-and/item.md).

**Shipped:** Hosted Atlas ships the release catalog, built-in catalog selections, starters and diagram format 2 in the managed engine (c7be8f1f), and a read-only catalog in the hosted sidebar and entry pages (094333c1); pnpm check green 2026-10-10 on hosted-parity (3029 pass, 0 fail)

**Planned vs delivered:** The release-only catalog was replaced on 2026-10-07 by DG-108's editable database catalog, which also mounted the catalog API routes; 'Workspace stays out of the Azure image' and 'no seeding on Azure' were overruled by DG-109 (starter content in the runtime image, 98e95428)

**Known gaps:** Catalog ref suggestions in the hosted Monaco editor were never verified in a browser

**Where the code lives:**

- `server/managed/`
- `src/catalog/`

### DG-108 — Editable database catalog in hosted Atlas

Completed 2026-10-10. Roadmap item: [DG-108](/Roadmap/completed/DG-108-editable-database-catalog-in/item.md).

**Shipped:** Hosted Atlas keeps an editable catalog in PostgreSQL (migration 012, server/managed/routes/catalog.mjs, 27a39fbe); the catalog is part of the git backup; pnpm check green 2026-10-10 on hosted-parity (3029 pass, 0 fail)

**Planned vs delivered:** Delivered as planned.

**Known gaps:** The sidebar 'Create Templates/Components folder' action sends a root without owners and gets a 400 (logged in DG-109); needs its own fix; schema/managed-api.v1.json still marks the implemented catalog routes as target-only in the local-operation list (contract drift)

**Where the code lives:**

- `server/catalog-core.mjs`
- `server/managed/routes/catalog.mjs`

### DG-13 — Examples

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-13](../../Roadmap/completed/DG-13-examples/item.md).

**Shipped:** Examples: lakehouse on AWS, on-prem Analytics Server with DMZ, ClickHouse Cloud stack, Analytics Cloud with Data Gateway; sidebar switcher

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-13-examples-review.md (in the source repository)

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

### DG-144 — Document MCP tools and drafting guidance

Completed 2026-10-16. Roadmap item: [DG-144](/Roadmap/completed/DG-144-document-mcp/item.md).

**Shipped:** Hosted MCP document tools, acting as the person with a personal API key: document_read (the stored Markdown, metadata and reference table resolved as the person), document_read_flattened (one Markdown text with embedded parts and includes as the person may read them; every unreadable, unknown or raced part is one neutral note), reference_search, document_create (blank, from text or from a Public/Templates template), document_write and document_validate (the editor's save and heading-id rules; validate is always a dry run) and template_fields. Rename, move, trash, restore (deleted and from history) and submit for publication accept documents through the same services and checks as their HTTP routes (owner decision 2026-10-16); review, approve, reject, request changes and withdraw of a document proposal stay with a person and are refused over MCP. Document drafting guidance in spec_guide (kind doc), the server instructions, the atlas-diagram skill and docs/managed-mcp.md; the managed API schema lists the seven tools (tool contract 1.8.0). The editor's heading-id save rules moved into a shared server module with a linear code-span finder and a 4096-character bound per heading.

**Planned vs delivered:** Scope widened by owner decision 2026-10-16: besides the seven new tools, MCP renames, moves, trashes, restores and submits documents; approval decisions stay human.

**Known gaps:** Browser coverage is the document walks on Chromium only (190/190 checks); the MCP tools themselves are covered by unit and PostgreSQL tests, not by a real external LLM client.; Trashing a document hides its publication; its open proposals stay submitted but cannot be decided until the document is restored. Moving a document changes its publication's audience and reviewers, as the HTTP route does.; The MCP server instructions are at 19,983 of the 20,000-character cap; the next addition needs room made first.; Follow-ups not done: submitted-kind hardening of the proposal guard; a refusal may name a tool not registered for the session; an over-budget part is fetched once before it is cut; no early ETag check before write preparation; component_replace does not check kind (already on main); lostHeadingIds is quadratic in heading count (editor only, the person's own browser).; Recorded notes below review threshold: the root text of a flattened read is not neutralized (an author can fake a part-unavailable note in their own document); included code fences get a backslash before a leading quoted [; document_validate is a read tool that runs a rolled-back write transaction.

**Where the code lives:**

- `server/managed/mcp/document-tools.mjs`
- `server/managed/mcp/document-write-tools.mjs`
- `server/managed/mcp/document-flatten-tool.mjs`
- `server/managed/document-flatten.mjs`
- `server/managed/document-heading-ids.mjs`
- `server/managed/mcp/document-guide.mjs`
- `server/managed/mcp/documents.mjs`
- `server/managed/mcp/tools.mjs`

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

### DG-168 — Design elements in the catalog and artwork placement

Completed 2026-10-18. Roadmap item: [DG-168](/Roadmap/completed/DG-168-design-elements-catalog-artwork/item.md).

**Shipped:** The catalog has a Design family: nine original SVG pieces (streaks, data lines, swooshes, light and dark variants) under public/icons/design/ with metadata in catalog/design.yaml, served by the catalog API, shown on the hosted Catalog page with a preview and the directive that places each, and found by MCP catalog search. Pieces are referenced as design/<slug> and placed by the design's rules (cover, chapter openers, closing band) and by the ::decoration directive. Verified by unit tests and the hosted walk's decorated cover and Design shelf checks.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** The full hosted browser walk on main b699c322 passed 1177 of 1183 checks; the 6 failures were all the end-of-run 5xx sweep answering 503 from the PostgreSQL 55P03 policy-lock timeout under load (five POST /api/v1/folders, one GET /api/v1/personal), the known issue planned as DG-152; the owner chose to retire with this gap on 2026-10-18

**Where the code lives:**

- `public/icons/design/`
- `catalog/design.yaml`
- `src/catalog/`

### DG-171 — Illustration authoring skill and parametric kit

Completed 2026-10-18. Roadmap item: [DG-171](/Roadmap/completed/DG-171-illustration-authoring-skill-kit/item.md).

**Shipped:** The atlas-illustration skill kit (flat and isometric cameras, primitives, depth sort, contract outline renderer, audits, light and dark captures, SKILL.md workflow). Its eight ready-made drawings ship as the catalog's own Illustration Primitives folder (root before Vendors), shown on the Catalog page, explorer, sidebar tree and MCP catalog search like any root folder. Existing hosted catalogs gain the folder once at startup (migration 033 receipt, recorded in catalog history, edits kept); new tenants get it from the seed.

**Planned vs delivered:** The drawings go to a new Illustration Primitives catalog folder, not the design family (owner decision 2026-10-18).

**Known gaps:** The hosted walk step for the Illustration Primitives folder (illustrationPrimitivesWalk) was not run: owner decision 2026-10-18 to close out without it.

**Where the code lives:**

- `.claude/skills/atlas-illustration`
- `public/icons/illustration-primitives`
- `catalog/illustration-primitives.yaml`
- `server/managed/illustration-primitives-catalog.mjs`
- `server/managed/migrations/033-illustration-primitives-catalog.sql`

### DG-172 — Illustration reuse references: image slots and art on tiles and nodes

Completed 2026-10-18. Roadmap item: [DG-172](/Roadmap/completed/DG-172-illustration-reuse-references/item.md).

**Shipped:** ::image takes label, icon, accent and highlight for the asset's declared slots. art: on marketecture tiles, architecture nodes and illustration elements draws design/<slug>, catalog/illustration-primitives/<slug> or ws/<id> inline, with the icon's supply precedence, in canvas and viewer; any other value is unknown-art.

**Planned vs delivered:** Reuse of the kit's drawings goes through the catalog's Illustration Primitives folder, which art: names directly, instead of the RS-14 design family (owner decision 2026-10-18).

**Known gaps:** The hosted walk step for the Illustration Primitives folder (illustrationPrimitivesWalk) was not run: owner decision 2026-10-18 to close out without it.

**Where the code lives:**

- `src/spec/dialect/art.ts`
- `src/illustration/inline/art-source.ts`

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

### DG-189 — Dialog migration: editors, catalog and Explorer

Completed 2026-10-25. Roadmap item: [DG-189](/Roadmap/completed/DG-189-dialog-migration-editors-catalog/item.md).

**Shipped:** The remaining dialogs (catalog Edit entry with the image picker stacked over it, Delete entry, catalog folder tree, the Explorer as a footer-less frame, media, component, editor and workspace-tree dialogs) use the shared dialog shell; Publish component has the standard footer with the replacements review as a second step. Evidence: main gate --full green on 0ef28aa8; catalogScopeWalk and componentPublishWalk passed in the step-isolated full walk of 2026-10-25 20:59 UTC.

**Planned vs delivered:** Owner decision 2026-10-25: the Explorer moved onto the shell through a new frame variant instead of staying an exception.

**Known gaps:** None beyond the plan.

**Where the code lives:**

- `src/catalog/`
- `src/explorer/`
- `src/editor/`

### DG-21 — Workspace service

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-21](../../Roadmap/completed/DG-21-workspace-service/item.md).

**Shipped:** Workspace service: Vite dev middleware, workspace/ folder, autosave, versions, live reload

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** No separate findings file; see the roadmap item and the R1 engineering handoff.

### DG-211 — MCP comment tools

Completed 2026-10-26. Roadmap item: [DG-211](/Roadmap/completed/DG-211-mcp-comment-tools/item.md).

**Shipped:** An assistant with a person's API key lists, reads, creates, replies to and resolves comments through seven MCP tools, acting as that person with their rights; the thread shows in the browser's Comments panel under the person's own name with no channel badge (features c59ee61e and 6a502bbd; DB suite managed-mcp-comments; walk step keysWalk 26 of 26 on 2026-10-26, its panel check reading the screen).

**Planned vs delivered:** The browser proof first read the comment API from the person's page; on 2026-10-26 a screen check was added that opens the thread link and reads the Comments panel.

**Known gaps:** The inbox line 'resolved by <owner>' after an assistant resolves a thread belongs to DG-210 (comment notifications, its comment-resolved event), which is still planned.

**Where the code lives:**

- `server/managed/mcp/`

### DG-227 — Story MCP tools, story facade and authoring skill

Completed 2026-12-19. Roadmap item: [DG-227](/Roadmap/completed/DG-227-mcp-tools-spec-guide/item.md).

**Shipped:** One story MCP tool with verbs (contract, read, create, from-document, write, validate, render, readiness, import-template) now also reads and chooses template versions (template-panel, template-migration, publication-contract, proposal-contract, template-review, review-stories; contract 5.16.0), with output schemas per verb and the routes' permission checks (commits 4cd21adfc, cc6e25f97).

**Planned vs delivered:** The six story_* tools became one story facade (owner decisions RS-29, contract 4.0.0, no alias); from_document is spelled from-document. DG-228's template version operations, first a planned exclusion, were added as six verbs in contract 5.16.0 (number provisional until landing).; Milestone 6 (a Claude session drafting the pilot's slides 1 to 5) moved to DG-456 (pilot acceptance): it needs a live Claude client only the owner can run. The 2026-11-23 log entry names it DG-123, the older name of that step.

**Known gaps:** The recorded Claude session drafting the pilot slides is not part of this item; DG-456 holds it.

**Where the code lives:**

- `server/managed/mcp/story-tools.mjs`
- `mcp/skills/atlas-stories/`

### DG-24 — Catalog service + metadata

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-24](../../Roadmap/completed/DG-24-catalog-service/item.md).

**Shipped:** Catalog service + metadata: catalog/<vendor>.yaml (MCP-filled, hand-curated), parts, merge with icon index, read-only pages

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-24-aws-fill.md (in the source repository), DG-24-azure-fill.md (in the source repository), DG-24-org-fill.md (in the source repository)

### DG-240 — Deployment catalog defaults and completion test

Completed 2026-11-05. Roadmap item: [DG-240](/Roadmap/completed/DG-240-deployment-catalog-defaults/item.md).

**Shipped:** A catalog part may supply default artifacts (1-8 {name, version}) and replicas (1-999) that an architecture node referencing it inherits; the node's own key wins and artifacts: [] draws none; invalid part values are reported and ignored; migration 068 accepts both keys in hosted catalog metadata (b580d64b8; gate --full green at 40c2545d and --db all green at 241404a0 on 2026-11-05, walk deploymentWalk passed).

**Planned vs delivered:** The editor completion test is coverage, not a fix proof: both keys were already offered before this item.

**Known gaps:** Migration 068 on live Azure data belongs to DG-123 (pilot acceptance).

**Where the code lives:**

- `src/spec/`
- `src/catalog/`
- `server/managed/`

### DG-299 — Catalog as its own top-level area

Completed 2026-11-02. Roadmap item: [DG-299](/Roadmap/completed/DG-299-catalog-top-level-area/item.md).

**Shipped:** The Catalog is its own top-level area beside Public (migration 064): the sidebar and Home open the Catalog page, the Explorer lists its vendors with entry counts, MCP workspace_tree places the Catalog root, only an own owner grant curates it, a Public catalog entry is not editable, a Catalog item stays in the Catalog when moved, and every entry keeps its id and still resolves (compatibility corpus 22/22).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Live check on real data after the next release (migration 064 moves the Catalog into its own area; existing diagrams with catalog parts still open): moved to DG-123 pilot acceptance.

**Where the code lives:**

- `server/managed/area-slots.mjs, server/managed/catalog-services.mjs, server/managed/catalog-publisher.mjs, server/managed/catalog-documents.mjs, server/managed/migrations/064-catalog-area.sql`
- `src/catalog/catalog-access.ts, src/catalog/use-catalog-editable.ts, src/explorer/explorer-catalog.ts, src/explorer/catalog-new-items.tsx`

### DG-302 — Atlas authoring package and canonical skill distribution

Completed 2026-12-06. Roadmap item: [DG-302](/Roadmap/completed/DG-302-atlas-authoring-package/item.md).

**Shipped:** A versioned authoring package with canonical skills, thin generated client adapters, immutable releases, install, upgrade and rollback.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-303 — Discover authoring capabilities and version compatibility

Completed 2026-12-06. Roadmap item: [DG-303](/Roadmap/completed/DG-303-atlas-authoring-capabilities/item.md).

**Shipped:** A versioned capability contract served by authoring capabilities, with a conservative fallback for older servers and drift snapshots.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-304 — Focused Atlas authoring skills with shared workflow rules

Completed 2026-12-06. Roadmap item: [DG-304](/Roadmap/completed/DG-304-atlas-focused-authoring-skills/item.md).

**Shipped:** Focused Atlas authoring skills with shared workflow rules, parsed examples and validated links.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** The frozen routing evaluation with a real client is in DG-456 (G-AZURE and G-DEPLOYMENT)

**Where the code lives:**

- Not recorded.

### DG-305 — Versioned standalone illustration authoring toolkit

Completed 2026-12-19. Roadmap item: [DG-305](/Roadmap/completed/DG-305-atlas-illustration-toolkit/item.md).

**Shipped:** A coding-capable client installs the authoring package and builds detailed native illustrations with the versioned standalone toolkit (atlas-illustration-build/1, toolkit 1.1.0): deterministic bytes, stable semantic parts, pinned recipes and profiles, unsupported versions refused; the three samples are reviewed in light and dark, at phone width and at 4x on their joints, and a saved toolkit illustration is keyboard-reachable on the hosted canvas with every declared part a stop and Escape resetting (docs/findings/2026-12-19-illustration-toolkit-acceptance.md).

**Planned vs delivered:** The visual receipts were reviewed by a separate reviewer agent from screenshots, not by a person; a person's look moved to DG-456 (lead 2026-12-19).; The 2026-11-01 integrated gate was red; the acceptance rests on the focused suites, the walk step illustrationAuthoringWalk (green 50/50, red when the runtime skips a part) and the nightly proofs on main since then, not on that run.; The 2026-11-01 engine receipt was superseded: toolkit 1.1.0 (DG-358) changed the samples' SVG, so all three samples were recaptured and re-receipted.

**Known gaps:** Hosted concurrent peak memory and latency of the builder are not measured here; they belong to the hosted builder (DG-306).; Only the three samples carry visual receipts; another input needs its own.

**Where the code lives:**

- `src/illustration/authoring/`
- `scripts/illustration-author.mjs`
- `scripts/tests/managed-e2e-browser.mjs`

### DG-306 — Build and preview illustrations through hosted MCP

Completed 2026-12-06. Roadmap item: [DG-306](/Roadmap/completed/DG-306-atlas-hosted-illustration-builder/item.md).

**Shipped:** A hosted illustration builder: bounded build, validate and inline preview with governed save and edit.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-307 — Cross-client authoring evaluation and release evidence

Completed 2026-12-06. Roadmap item: [DG-307](/Roadmap/completed/DG-307-atlas-authoring-evaluation/item.md).

**Shipped:** The cross-client evaluation harness: frozen benchmark, adapters, validators and review assembler.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** The 192-cell comparison, the hosted 24-task guidance benchmark and the routing evaluation are in DG-456 (G-AZURE and G-DEPLOYMENT)

**Where the code lives:**

- Not recorded.

### DG-313 — MCP picture upload

Completed 2026-11-24. Roadmap item: [DG-313](/Roadmap/completed/DG-313-mcp-picture-upload/item.md).

**Shipped:** An MCP client uploads a picture with image_create and is told how it reaches a story, a document and a document's Media; bytes-route refusals proven, download security-reviewed (5431a2bf; combined proof on 0363770c green 2026-11-24 (gate --full 1120 s, gate --db, image:render, smoke:render))

**Planned vs delivered:** Delivered with the document case covered by a walk step instead of a separate browser harness

**Known gaps:** None beyond the items it names

**Where the code lives:**

- `server/managed/`

### DG-326 — Drafts, review and impact report for themes and designs

Completed 2026-12-19. Roadmap item: [DG-326](/Roadmap/completed/DG-326-design-review-impact/item.md).

**Shipped:** Themes, story designs, document designs and theme packages go through draft, proposal, review and publication with one impact report per proposal (followers per kind, light and dark samples, contrast drops, what stays on an old major); Approve waits for the report and owners may approve their own; a package proposal and its report name each design by its document's title (API 1.102.0, MCP 5.4.0). Evidence: designReviewWalk 114/114 and managed-design-packages 21/21 on dff84aad1.

**Planned vs delivered:** Reworded for the theme package by the owner on 2026-12-06; the package proposal entry counts as covered by the owner's look approval of 2026-11-09 (lead, 2026-12-19).; Design critic gave FIX twice; both rounds' findings were fixed in this item (design titles on rows and in the report, Changed shown once) and the lead waived a third round once the walk passed (2026-12-19).; No pnpm gate before READY (lead rule); the focused unit, contract, DB and walk checks ran, and the full proof runs nightly on merged main.

**Known gaps:** No walk step draws a document after a package major; the unit test document-package-design covers the browser's choice of the approved major (lead, 2026-12-19).; Critic polish not taken: the count repeated in the package heading, no words on a row without Open, mixed version formats, and the app-wide ghost Open button.

**Where the code lives:**

- `server/managed/package-plan.mjs`
- `server/managed/design-impact.mjs`
- `src/reviews/`

### DG-330 — MCP parity workflow

Completed 2026-11-12. Roadmap item: [DG-330](/Roadmap/completed/DG-330-mcp-parity-workflow/item.md).

**Shipped:** Every roadmap item declares its MCP disposition (mcp: field, enforced at intake, review and retirement); the contract's x-managed-mcp.exclusions accounts for every implemented operation with no tool (excluded with owner reason and date, or planned under a named item); managed-contract.test.mjs fails on a forgotten, doubled or tool-referenced operation. Contract 3.1.0 records exports, catalog curation and profile as excluded (owner 2026-11-12).

**Planned vs delivered:** Guidance-test leftovers (description contract, served guide names every tool, skill version) moved to DG-333 on 2026-11-12.

**Known gaps:** Proof runs (gate --full, --db all, full walk) not yet run on merged main; supervisor.

**Where the code lives:**

- Not recorded.

### DG-331 — MCP finding and reference resolution

Completed 2026-11-12. Roadmap item: [DG-331](/Roadmap/completed/DG-331-mcp-find-and-references/item.md).

**Shipped:** Hosted MCP find facade (verbs search, parts, catalog) replaces reference_search and catalog_search, tool contract 2.0.0: Markdown body, headings and heading ids indexed as their own fields; the kind filter in the SQL candidate query with no empty page carrying a cursor; a title-only pass before the full search (find 25 statements, cap 34; body-only 27); server instructions start with find. Missing and invalid reference refusals carry the literal ref, the directive index and point to find. Proven by unit and DB tests and the hosted walk's MCP steps (keysWalk, catalogScopeWalk) on main 0de2f0870.

**Planned vs delivered:** Old three-part find cursors answer invalid-cursor; the tool renames break clients that cached the old names (release note). No aliases, by owner decision 2026-11-11 (beta).

**Known gaps:** 14-day live telemetry check (find p50 under 1 s, no empty page with a cursor) moved to DG-123; needs a release.; Non-blocking follow-ups: find's errors lists still name capacity-exceeded instead of read-budget and limit-reached; a second title pass could reuse about 13 statements.

**Where the code lives:**

- Not recorded.

### DG-332 — MCP call cost and refusal codes

Completed 2026-11-12. Roadmap item: [DG-332](/Roadmap/completed/DG-332-mcp-call-cost-and-refusals/item.md).

**Shipped:** MCP calls check the API key and subject once per call and share one read transaction; read-budget, capacity-exceeded and image refusal codes with advice; folderMembers charged once per folder; read calls abort at their deadline; component_list selects by kind; statement caps in managed-mcp-call-cost.test.mjs. Folder role map cache delivered by DG-337.

**Planned vs delivered:** Timed-out DB proof and one-batch component summaries moved to DG-343 (Timeouts proven).

**Known gaps:** 14-day live p50 and image_create error share moved to DG-123. Proof runs on merged main: supervisor.

**Where the code lives:**

- Not recorded.

### DG-333 — MCP served guidance and skill

Completed 2026-12-06. Roadmap item: [DG-333](/Roadmap/completed/DG-333-mcp-served-guidance/item.md).

**Shipped:** The hosted server serves its own guidance: a guide facade per kind with worked examples, a generated tool table, and a downloadable skill package whose version equals the tool contract.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** The hosted 24-task guidance benchmark is in DG-456 (G-AZURE and G-DEPLOYMENT)

**Where the code lives:**

- Not recorded.

### DG-334 — MCP surface shape: tool groups and facades

Completed 2026-11-12. Roadmap item: [DG-334](/Roadmap/completed/DG-334-mcp-surface-groups-facades/item.md).

**Shipped:** Tool groups on every registry entry, tools_enable saving the key's groups (migration 086) and the Atlas-Tool-Groups header; budgets and a cold-start test; local $defs schemas; facades with an output schema and the written facade rule checked by the contract test; find and guide offered (contract 3.0.0).

**Planned vs delivered:** No deprecation calendar (owner 2026-11-11): each facade removes its family with a major bump. The story facade is built under DG-227.

**Known gaps:** Live check against Claude Code and Claude Desktop moved to DG-123. Proof runs on merged main: supervisor.

**Where the code lives:**

- Not recorded.

### DG-335 — MCP coverage for collaboration, history, media and the Design area

Completed 2026-11-24. Roadmap item: [DG-335](/Roadmap/completed/DG-335-mcp-collaboration-history-media/item.md).

**Shipped:** Hosted MCP reaches every implemented operation that was planned for it: collaboration (lock, thread and inbox facades, 3.17.0), history (history facade, 3.19.0), Media and people (media and people facades, 3.20.0), the Design area (design facade, 3.21.0), comment authoring, proposal merge, publications, sharing preview, document owner, activity, watch and notification choices and the folder Trash (4.1.0), and asset staging, image promotion, story readiness and template import, project membership and product from catalog (project and product facades, 4.2.0, 152 tools). Each verb calls its route's service as the key's person with the route's permissions, refusal codes and mapper; Public writes follow the editLive guard.

**Planned vs delivered:** Link preview (getLinkInfo) is excluded from MCP by owner decision 2026-11-23 instead of reaching it; MCP story readiness reports demo framing under notChecked. Picture bytes of theme artwork (getThemeArtwork) are in the raw-bytes exclusion. Over MCP the data uploads are capped at 3 MiB decoded (the browser takes more). media upload on a Public document now needs editLive (unguarded before 4.2.0).

**Known gaps:** The older Media verbs update-item, delete-item, create-folder, update-folder and delete-folder still change a Public document's Media without editLive, and five E3 test carry-overs remain: DG-452. The folder restore answer reports parentId null: DG-451.

**Where the code lives:**

- `server/managed/mcp/collaboration-tools.mjs`
- `server/managed/mcp/history-tools.mjs`
- `server/managed/mcp/media-tools.mjs`
- `server/managed/mcp/people-tools.mjs`
- `server/managed/mcp/design-area-tools.mjs`
- `server/managed/mcp/comment-proposal-access-tools.mjs`
- `server/managed/mcp/activity-trash-tools.mjs`
- `server/managed/mcp/project-product-tools.mjs`
- `server/managed/mcp/story-tools.mjs`

### DG-343 — MCP first-class client experience

Completed 2026-12-19. Roadmap item: [DG-343](/Roadmap/completed/DG-343-mcp-first-class-client/item.md).

**Shipped:** An MCP client that follows Atlas's guidance finishes diagram, document and story tasks on the default tools (61,220-byte list, every guide section under 20 KB, the story write operations served as their own part); diagram_render answers a picture drawn by the render service as a sealed, short-lived link that opens only in the asking person's signed-in browser; answers carry the offending value, cursors or totals, etags and retryAfterSeconds; creates and writes replay one answer per idempotencyKey; the top of Public/Projects takes only projects; the coverage test has no blind spots; timed-out reads stop their database work (landed 53036a1e5d, 05059bbe43, 25440b3086, 5e5f40d110; MCP contract 5.22.0, API contract 1.119.0).

**Planned vs delivered:** Visible results: a picture comes as a link, not as an image inside the reply (lead ruling 2026-12-19), as for slides and charts, to keep the reply's context small.; Opening the diagram picture link with a personal API key is built and switched off (DIAGRAM_PICTURE_KEYS false), with both states pinned in tests; the owner's yes is a DG-456 step.; Slice 2c's guide part argument pushed the default tools/list 25 bytes over its 60 KiB budget on main; the 2a+2b squash shortened four guide texts and brought it back under.

**Known gaps:** Moved to DG-456 (pilot acceptance): keys created before contract 1.36.0 that list every group (production count, owner decision); whether text content may shrink when structuredContent is present (live Claude Code and Claude Desktop measurement); the owner's decision on opening the diagram picture link with a personal API key.

**Where the code lives:**

- `server/managed/mcp/`
- `server/managed/diagram-render-images.mjs`
- `server/managed/render-image-links.mjs`
- `src/managed/figures/diagram-picture-route.tsx`

### DG-35 — Atlas MCP server

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-35](../../Roadmap/completed/DG-35-mcp-server/item.md).

**Shipped:** Atlas MCP server: /mcp on the dev server — workspace, spec, compose, catalog, render tools; resources; prompts; skill

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-35-mcp-server.md (in the source repository), DG-35-proof.png (in the source repository)

### DG-383 — MCP: the story flow without a reconnect, approval prompts a person can read

Completed 2026-11-24. Roadmap item: [DG-383](/Roadmap/completed/DG-383-mcp-story-in-core-readable-approvals/item.md).

**Shipped:** Hosted MCP: the story flow works without a reconnect, a call on one document can name its title (checked before any effect), approval prompts read in plain language, and the new-key step offers tool groups with connection snippets (dac8e995, audit c89a2a92)

**Planned vs delivered:** Evidence: combined proof on main fa58d739 (2026-11-24): every DB suite but the DG-388 managed-mcp pin green; the unit check red only on DG-388's gate (fix 5fbeac36) and a render-service load flake that passes alone 2/2; neither touches this item; The fresh Claude Desktop connection check moved to DG-123 (pilot acceptance, in the source repository) under the owner's 2026-10-11 rule; its milestone stays unticked, the five others were ticked by the audit

**Known gaps:** Live Claude Desktop check with a fresh key (DG-123)

**Where the code lives:**

- `server/managed/mcp/`

### DG-384 — Import recipe for AI clients

Completed 2026-11-24. Roadmap item: [DG-384](/Roadmap/completed/DG-384-import-recipe-for-ai-clients/item.md).

**Shipped:** The hosted document guide and the documents skill serve an import recipe for PDF and Office files: converter by file type, heading tree repair, pictures through upload, source noted (f0d03f83). Evidence: combined proof on main 1ef8573f (task b9o5kc2ew): ATLAS_PROOF=1 gate --full green 880s (check 673s), 17-step walk green 838s, --db all 1 suite red (managed-mcp-tool-groups, DG-335 E3 tools without a group, unrelated to this item).

**Planned vs delivered:** The live evaluation through document_validate on the deployment was not run here; it is a DG-123 pilot step.

**Known gaps:** No live run of the recipe by an external client against the deployed server.

**Where the code lives:**

- `server/managed/mcp/`
- `mcp/skills/atlas/references/`

### DG-388 — File import in the app through a convert service

Completed 2026-12-02. Roadmap item: [DG-388](/Roadmap/completed/DG-388-file-import-convert-service/item.md).

**Shipped:** One Import file entry takes YAML, PDF, Word, PowerPoint and Excel files and routes each by its type: YAML through the YAML import, PDF and Office files through a private Docling convert service into a Personal draft with its pictures, an import report and the source file kept beside it. MCP file_import covers the same path, and without the service the app says converting is not set up (main 08efd462, convert service 62d81d17).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Measuring the convert service size on Azure and watching its traffic during a live import moved to DG-456 (pilot acceptance)

**Where the code lives:**

- `src/managed/`
- `server/managed/`

### DG-420 — Admin MCP access to story designs and themes

Completed 2026-11-23. Roadmap item: [DG-420](/Roadmap/completed/DG-420-admin-mcp-designs-themes/item.md).

**Shipped:** Administrators' MCP clients read and write story designs and themes (story_template_read, story_template_write, theme_read, theme_write) as drafts through the Design area's validation, revision and audit path; other people get the not-found refusal (ef931c0b; supervisor proof on main a717fb40: pnpm gate --full PASS, --db all PASS).

**Planned vs delivered:** Writes land as drafts for review, as the Design area does; the item text said read and write without naming the draft step.

**Known gaps:** None beyond the Design area's own review flow: publishing a design draft stays with a person.

**Where the code lives:**

- `server/managed/mcp/design-tools.mjs`
- `server/managed/mcp/tools.mjs`

### DG-452 — MCP Media changes on Public documents need editLive

Completed 2026-11-24. Roadmap item: [DG-452](/Roadmap/completed/DG-452-mcp-media-changes-on/item.md).

**Shipped:** MCP media update-item, delete-item, create-folder, update-folder and delete-folder follow the Public guard by documentId as upload and stage do: 409 public-live-edit-required without editLive, 403 public-live-edit-refused for a non-author, live with live: true for an author (contract 4.3.0, still 152 tools). The DG-335 E3 test carry-overs are closed: readiness reports demo framing notChecked through composition, import-template's 3 MiB boundary, and the remaining-operations DB suite drives composition's own MCP adapter, compares a from-catalog success with the route's 201 and checks the set-contributors and set-owner etags.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** No DB test sends the five newly guarded media verbs to a real Public document; registry unit tests cover them.

**Where the code lives:**

- `server/managed/mcp/public-edit.mjs`
- `server/managed/mcp/media-tools.mjs`

### DG-453 — MCP file import into a Personal draft

Completed 2026-11-24. Roadmap item: [DG-453](/Roadmap/completed/DG-453-mcp-file-import-into/item.md).

**Shipped:** Hosted MCP file import: file_import starts a job that imports one PDF, Word or PowerPoint file into a new private Personal draft and answers its jobId; file_import_status answers running, done or failed, and a restart reads as interrupted (d331eba8, contract 4.7.0, 154 tools); the job's lease renewal and outcome pass the revocation gate as the person who started it (cf1f7c57)

**Planned vs delivered:** Built as DG-388 milestone 5. Evidence: combined proof on fa58d739 (2026-11-24) found the ungated job writes and the stale tool-count pin; fixed in cf1f7c57 with a fail-without-fix proof, managed-revocation-window plus managed-file-import-jobs 44/44 on main, managed-mcp DB suite 29/29 on 5fbeac36; Downloading the original imported file from MCP excluded by the owner (2026-11-24: browser only)

**Known gaps:** No MCP download of the original imported file (owner exclusion)

**Where the code lives:**

- `server/managed/file-import-jobs.mjs`
- `server/managed/mcp/file-import-tools.mjs`

### DG-466 — MCP schema read for story designs

Completed 2026-11-29. Roadmap item: [DG-466](/Roadmap/completed/DG-466-mcp-schema-read-for/item.md).

**Shipped:** A read-only MCP tool story_template_schema returns the story-design JSON Schema generated from the validator's own rules, every key described; documented in docs/managed-mcp.md, skill reference regenerated, contract 4.12.0 (155 tools). Landed on main as e6d31182 (squash of wp/deck-fixes); pnpm gate exit 0 (1121 s) on the rebased branch

**Planned vs delivered:** A plain tool rather than a facade verb; the story guide text was shortened to stay under its 32 KiB limit.

**Known gaps:** None beyond the plan.

**Where the code lives:**

- `server/managed/mcp/design-tools.mjs`
- `schema/story-template.v1.json`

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

### DG-481 — Search: MCP find with evidence

Completed 2026-12-06. Roadmap item: [DG-481](/Roadmap/completed/DG-481-search-mcp-find-evidence/item.md).

**Shipped:** The MCP find tool answers with ranked items, evidence parts, stage, corrected word and a hint, and takes mode, partTypes, tags, dates and area (tool contract 4.20.0).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- Not recorded.

### DG-493 — Pins: a person's own shortcuts on Home

Completed 2026-12-02. Roadmap item: [DG-493](/Roadmap/completed/DG-493-home-pins/item.md).

**Shipped:** A person pins up to eight folders and documents to Home from any item or folder menu; Home shows them as a Pinned row under Continue with an Edit pins dialog to reorder and remove, pins are stored per person on the server and drop silently when access ends, and MCP reads and sets them on the inbox facade (MCP 4.27.0, API 1.59.0, migration 123; main a493f785).

**Planned vs delivered:** The Pinned heading uses Home's shared section heading, the same size as Continue, rather than the smaller label in the state image; the owner may change it

**Known gaps:** The Pinned row was not checked in shipped themes other than the default pack theme

**Where the code lives:**

- `src/managed/home/`
- `server/managed/`

### DG-504 — Optional Idempotency-Key on repeated HTTP writes, emails first

Completed 2026-12-02. Roadmap item: [DG-504](/Roadmap/completed/DG-504-idempotency-key-repeated-writes/item.md).

**Shipped:** The sharing and invitation emails and the creation of comment threads, replies, documents, stories and folders accept an optional Idempotency-Key, so a repeated request with the same key answers the first result and sends no second email or record; the matching MCP tools pass the same key through (contract 4.21.0; main 0898889c, 6a33cf1d, d0a8d931).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- `server/managed/`

### DG-515 — Search: reference lookup knows its target, answers whole documents, and writes the part's line

Completed 2026-12-02. Roadmap item: [DG-515](/Roadmap/completed/DG-515-search-reference-target/item.md).

**Shipped:** A reference search takes target (route, schema and MCP find with partTypes): it never answers the target, its parts or any document that already includes it, directly or through others; partTypes asset answers whole documents of the pickable kinds (diagram, component, doc, project, product, story) and images; each item's directive carries the part in the picker's bytes. Contract 3 amended, API 1.60.0, MCP 4.28.0. Landed as 5b26aa48; night proof green: whole walk on bf5ad382 plus reruns, --db all, full gate on 92c01983.

**Planned vs delivered:** The MCP tools/list grew past its 60 KB budget with find's target; the cap stayed and find text the schema already states was trimmed (61596 to at most 61440 bytes). Versions were placeholders renumbered at the rebase after DG-493.

**Known gaps:** partTypes ["asset"] alone also answers every other part type (the statement's base type list), so a whole-document search returns matching parts too; DG-485 settles with the supervisor whether asset alone means whole documents only (a server change) or the picker filters.; The legacy search (part index not built) ignores target.

**Where the code lives:**

- `server/managed/search-query.mjs`
- `server/managed/read-services.mjs`
- `server/managed/routes/proposals.mjs`
- `server/managed/mcp/document-tools.mjs`

### DG-546 — Design MCP works on every draft

Completed 2026-12-07. Roadmap item: [DG-546](/Roadmap/completed/DG-546-design-mcp-every-draft/item.md).

**Shipped:** A design owner's AI client creates, reads, writes, adds artwork to and proposes a theme, a story design or a document design over MCP, a brand-new draft included, with one design write verb and a dry run; find lists the design kinds (MCP 4.43.0). Approving a design proposal over MCP is refused, for new designs too: people approve in the browser.

**Planned vs delivered:** New drafts stay shared in Personal; the MCP accepts any draft its caller owns instead, because a private new draft could not be proposed into a section.; The design tool is listed only after tools_enable names documents (owner decision 2026-12-06); a call by name works without it.

**Known gaps:** Folder publishing over MCP has no rule per kind, so a story design in a folder can be published that way (read in the code, not tried). DG-547 looks at it again.

**Where the code lives:**

- `server/managed/mcp/design-tools.mjs`
- `server/managed/mcp/design-area-tools.mjs`
- `server/managed/mcp/documents.mjs`

### DG-547 — Theme package: one version for a theme and its templates

Completed 2026-12-17. Roadmap item: [DG-547](/Roadmap/completed/DG-547-theme-package/item.md).

**Shipped:** A theme and its story designs and document designs are one package: one version, one draft, one proposal, one impact report, one approval, in the browser and over MCP; content follows or pins the package version (2e3336cd57, schema 138, API 1.82.0, MCP 4.58.0)

**Planned vs delivered:** Designs of a package keep their own version numbers, which the server raises at submit; a person sets only the package's number; A theme major reaches content only through a package major, and then every design in the package

**Known gaps:** After a server start, Design shows no packages until an administrator first reads Public; a tenant with more than 10,000 stories or documents gets no packages from the migration and resolves as before; Releasing a package without a limit is DG-573; the empty and copy starts are DG-548

**Where the code lives:**

- `server/managed/package-plan.mjs`
- `server/managed/design-resolution.mjs`
- `server/managed/migrations/138-design-packages.sql`

### DG-548 — Start a design empty or as a copy of the published one

Completed 2026-12-17. Roadmap item: [DG-548](/Roadmap/completed/DG-548-design-start-empty-or-copy/item.md).

**Shipped:** A theme, story design, document design or theme package starts empty, as the next version of a published one, or as a separate copy under a new name that leaves the original as it is, in the browser and over MCP; a new package is approved with all its designs at once (API 1.83.0, MCP 4.62.0, no migration)

**Planned vs delivered:** The MCP arguments mirror the API (newStoryDesign, newPackage, asNew) instead of the planned start and as arguments; An empty story design carries the neutral starter's own fonts and colours, because slides are drawn from the story design alone

**Known gaps:** A theme's colours and fonts do not reach the slides of the story designs that name it; a follow-up item is to be created; A design draft that names a theme which is itself a draft is drawn with the base theme, and an approver does not see the contents of a new design before approval, until DG-552; Adding a further new design to an open package draft has no screen or tool yet; it is part of DG-551

**Where the code lives:**

- `server/managed/design-start.mjs`
- `server/managed/package-plan.mjs`
- `src/design/new-design-dialog.tsx`
- `src/design/new-story-design-dialog.tsx`

### DG-549 — Fonts as files in the theme

Completed 2026-12-18. Roadmap item: [DG-549](/Roadmap/completed/DG-549-theme-fonts/item.md).

**Shipped:** A theme carries its own font files (WOFF2, TrueType, OpenType, stored once per organization by hash, with an optional source and licence for information); stories, document pages, print, the server story PDF and the offline published viewer draw with them through a private face name, the application keeps its own fonts, a missing or damaged file falls back to the base font with a font-unknown or font-broken save warning, design bundles and backups carry the files, and MCP's design tool lists, adds and retires typefaces. Evidence: cd86d30b6 (parts 1 and 2), 6fb36cc49 (part 3, walk themedDiagramWalk 55 of 55 with fail-without-fix), image proof build:managed, image:managed and smoke:managed green at cd86d30b6.

**Planned vs delivered:** F3 (licence record) became a deviation by owner decision 2026-12-18: no licence rule, policy N6 unchanged, a font without a licence is neither refused nor flagged.; F4's diagnostic is the save answer's font-unknown and font-broken warnings (also over MCP); the walk reads it from the save answer, not from the Design area's screen.; Part 3's walk found and fixed a real miss: the server story PDF drew no theme font because the print sheet's slide never received its scene's content theme.

**Known gaps:** The design impact sample pictures still draw the base font.; The presenter's slide is not walked.; Documents and standalone diagrams in the browser rely on the typeface property's fallback for a missing file, not the server's stored-file filter.; A story design that names its own font family (every starter names Inter) wins over its theme's typeface; follow-up DG-600.; Seen, not investigated: in a document's print the lead paragraph of a dark band draws the application's sans font while the body draws the theme face.

**Where the code lives:**

- `server/managed/theme-font-services.mjs`
- `src/spec/theme-typefaces.mjs`
- `src/spec/theme-resolution.mjs`
- `src/story-player/`
- `src/managed/document-export/`

### DG-550 — The diagram look in the theme

Completed 2026-12-19. Roadmap item: [DG-550](/Roadmap/completed/DG-550-theme-diagram-look/item.md).

**Shipped:** A theme's diagram group holds the technical and visual look (cards, lines, spacing, labels) as overrides of the shipped style profiles, validated with a field path and plain sentence; canvas, story stage, documents, PDF and the published viewer draw it. Under the application's colours a visual diagram draws every non-colour field its theme's look sets (lane radius and accent, title weight and alignment, item icon and bullet, pills, flow width, dash and marker). A hosted diagram naming a theme waits for it (at most 3 s) and never draws the default look first. An edition's own profile values reach every theme as its base package's look. MCP design write takes the group (contract 5.1.0); API contract 1.100.0. Evidence: b566edb17, 36e751651, 352a91672; walk visualRoundTripWalk (D1) and themedDiagramWalk (D2) green; DB suite managed-mcp-design-area 18/18 (D4); unit theme-diagram-look 11/11 (D1, D3, D5) and standalone-diagram-theme 6/6, 17/17 on main after landing.

**Planned vs delivered:** The pack's profile files stay for fields a look cannot hold (title, owners, vocabulary, typography family); removing them needs the partner pack changed outside this repository. Look fields reach drawing through the base theme as M2 asks.; No MCP schema read gained a field: MCP has no theme-schema read, so the design write description and its diagnostics tell a client the fields.; publishedStyle.resolved in the published file is still checked against the shipped profiles; the viewer draws under the snapshot's content theme, which carries the look (lead checked 2026-12-19).; Lead decision 2026-12-19, in-item: under followTheme colours keep following the application while non-colour fields draw from the theme's look; only fields the theme writes draw, so the base theme stays pixel-identical (D1). D2 extended with lane radius and flow width checks and a first-draw check, each failing without its fix.

**Known gaps:** The technical lens draws no non-colour look field under the application's theme: its zone radius carries the zone kind and its dash the flow style, so one look value would erase that meaning (lead accepted 2026-12-19).

**Where the code lives:**

- `src/spec/`
- `src/style/`
- `src/visual/`
- `src/managed/`
- `server/managed/`

### DG-551 — Theme image library, bulk upload and bundle import and export

Completed 2026-12-17. Roadmap item: [DG-551](/Roadmap/completed/DG-551-design-bulk-upload-bundle/item.md).

**Shipped:** A theme holds up to 400 pictures of its own in SVG, PNG, JPEG or WebP, each with a kind and backgrounds up to 8 MB, named alike by story and document designs; a whole theme package, its designs and its pictures, is imported and exported as one bundle over short-lived links, in one transaction and without a picture passing through the model; an open package draft takes a further new design in the browser and over MCP (API 1.85.0, MCP 4.65.0, migrations 140 and 141)

**Planned vs delivered:** One link takes a whole upload pass instead of one link per file, and lasts one to five minutes; what was sent stays available to the same key for 15 minutes; The bundle's description is itself a file sent over the link, so the model writes no design text again; Adding a further new design to an open package draft was not planned and came in here; a restore takes the new formats and sizes back, joined with DG-572

**Known gaps:** Font files in a bundle follow with DG-549, which holds the font half of check B1 as its own check F6; Pictures of a story design that live outside its theme are listed in the export as not carried; The new first sentence of a refused export has no test of its own

**Where the code lives:**

- `server/managed/design-bundle-services.mjs`
- `server/managed/design-transfer-services.mjs`
- `server/managed/theme-artwork-services.mjs`
- `src/design/artwork-editor.tsx`

### DG-552 — Preview real content against a draft design

Completed 2026-12-18. Roadmap item: [DG-552](/Roadmap/completed/DG-552-design-draft-preview/item.md).

**Shipped:** Before a design is published, its author and a design owner try a draft on real stories, documents, diagrams and illustrations, light and dark, as page pictures and PDF, from a sample set the section keeps; approvers of a proposal see the same before deciding; the dry run names the version the change needs; over MCP the design tool's preview verb gives the same, and a personal API key opens the pictures (API contract 1.90.0, MCP contract 4.69.0; commits a2c7a9468, 179be04cc and the V4 commit on ecafd4e6c).

**Planned vs delivered:** V2: the 2027 update's 422 render-failed was not reproduced as such; documents had no server PDF at all, so part 2 added one for drafts (getDesignDraftPdf), proven by unit tests with a stand-in render service; no database suite draws a real PDF.; V4 was the owner's call: answered yes on 2026-12-18 (rights checked on every request, nothing kept past the five-minute picture cache); the switch is on.; The backup leaves the sample set out; after a restore a design owner chooses the samples again.

**Known gaps:** The design area's own browser test (scripts/tests/design-area-browser.mjs) has 25 failing checks of 78, older than this item; a follow-up item, opened by the lead, fixes them.

**Where the code lives:**

- `server/managed/design-preview.mjs`
- `server/managed/design-samples.mjs`
- `server/managed/story-exports.mjs`
- `server/managed/routes/story-exports.mjs`
- `server/managed/design-picture-keys.mjs`
- `server/managed/mcp/design-area-tools.mjs`
- `src/reviews/`
- `src/managed/profile/design-draft-page.tsx`

### DG-554 — Chart asset kind

Completed 2026-12-07. Roadmap item: [DG-554](/Roadmap/completed/DG-554-chart-asset-kind/item.md).

**Shipped:** A chart is an asset of its own: it is created, saved, restored, searched and shared in a folder like other assets, placed in documents and on story slides with a pinned version, listed where it is used, read as a drawing or as a table of its numbers, and created, read and changed over MCP. Hosted proof 2026-12-07: walk step chartEditWalk, 104 of 104 checks, together with the whiteboard editor (DG-534); database suite managed-chart, 11 of 11, at e16509163.

**Planned vs delivered:** A chart owned by a document, story or whiteboard, with Move to library and Make a local copy, moved to DG-574, because it reaches the parents' move, trash, copy, publication and backup rules (product call 2026-12-06).; A chart on a whiteboard is built by DG-537 as the board's own placement of assets.

**Known gaps:** A story's PDF prints only the caption of a chart placed on a slide, as for diagrams (DG-575).; The table groups no thousands; a column's own number format comes with DG-559.

**Where the code lives:**

- `src/chart/`
- `src/managed/charts/`
- `server/managed/`

### DG-556 — Editing on the chart

Completed 2026-12-08. Roadmap item: [DG-556](/Roadmap/completed/DG-556-chart-on-chart-editing/item.md).

**Shipped:** The assistant's chart tool adds, changes and removes marks, sets the emphasis and sets the period (MCP contract 4.56.0).

**Planned vs delivered:** The Add menu offers only the marks a form draws. It no longer offers a note on stream, area and bar charts, where a stored note was never visible.; Stacked bars now show their full height, and a line chart draws a stored grid or axis title setting it ignored before; both change how existing charts look.

**Known gaps:** Notes are drawn on line charts only; marks on more forms are DG-563. On scatter and radar a series is selected in the legend or by its button, not on the drawing. Not tried: a touch device and a real screen reader.

**Where the code lives:**

- `src/chart/`

### DG-558 — Chart walkthrough and Story scene

Completed 2026-12-07. Roadmap item: [DG-558](/Roadmap/completed/DG-558-chart-walkthrough/item.md).

**Shipped:** A chart carries one ordered walkthrough. Each step chooses the series and the period it shows, what is in focus and which notes appear, with a title and narration. Readers click through the steps on the chart's page and where the chart is placed in a document; a story can have a chart as a scene, with one press per step, and its PDF shows every step. The MCP chart tool writes steps, and the story tool adds chart scenes (MCP 4.49.0, API 1.76.0). Hosted proof 2026-12-07 at bdcfe6b970: walk steps chartCreateWalk, chartPlaceWalk, chartEditWalk and chartStoryWalk, 187 of 187 checks, with a PDF made by the export service; database suites managed-chart, managed-story-references and managed-story-manifest, 20 of 20; 1,682 unit tests.

**Planned vs delivered:** The reader sets the pace; there is no timed play in the chart reader (product call 2026-12-07).; A story's PDF shows all steps of a chart side by side on one page, because every scene has one page (product call 2026-12-07).; On a story's stage a chart does not animate between steps (product call 2026-12-07).

**Known gaps:** A step that changes the series or the period plays the drawing's entrance again instead of moving from one state to the next.; With many steps the drawings on the one PDF page get small.; Touch and a real screen reader were not checked.

**Where the code lives:**

- `src/chart/`
- `src/managed/figures/`
- `src/story-player/adapters/chart.tsx`

### DG-559 — Chart data: file upload and column roles

Completed 2026-12-07. Roadmap item: [DG-559](/Roadmap/completed/DG-559-chart-data-upload/item.md).

**Shipped:** Authors bring a chart's data by uploading a CSV or Excel file or by pasting, with a report of what was read and skipped. The Data view shows each column's type and use and sets both, sets number and date formats, the unit and the chart's language (seven languages), and works out a column from a small safe formula. Large tables are shown in pages. The MCP chart tool changes data, columns, roles and language without sending the whole text (MCP 4.50.0). Hosted proof 2026-12-07 at 40451f530e: walk steps chartCreateWalk, chartPlaceWalk and chartEditWalk, 168 of 168 checks; database suites managed-chart, managed-story-references and managed-story-manifest, 20 of 20.

**Planned vs delivered:** Files are read in the browser, without the convert service; old .xls files, OpenDocument sheets and password-protected workbooks are refused (product call 2026-12-06).; Only a computed column's formula is stored, never its results; conditions, text and dates are not in the formula set (product call 2026-12-07).

**Known gaps:** Card charts do not take a language or a column format.; Excel workbooks are proven by unit tests; the hosted walk uploads CSV files only.; The browser's own search finds only the rows on the page shown.; On a column chart the label of a reference line can lie over a bar.; Touch and a real screen reader were not checked.

**Where the code lives:**

- `src/chart/`
- `src/spec/`
- `server/managed/chart-operations.mjs`

### DG-560 — Chart page and downloads

Completed 2026-12-07. Roadmap item: [DG-560](/Roadmap/completed/DG-560-chart-page-export/item.md).

**Shipped:** A chart being read has an Export menu: a width, a theme, PNG, SVG, PDF, Data (CSV), Copy as PNG and Interactive HTML. The interactive page is one offline file with the chart, its walkthrough, its numbers as a table and its source line. PNG, SVG, PDF and HTML are recorded with the revision or publication on screen. The MCP `chart` tool reads the data as CSV (`read` with `as: "csv"`) and draws a picture (`render`) behind a private link of about 5 minutes (MCP 4.52.0, API 1.77.0).

**Planned vs delivered:** The page is made from the Export menu, as a diagram's page is, and not from the publish flow. MCP returns a picture and the CSV text, no exported files (owner decision 2026-11-12). The CSV download is not recorded.

**Added after the item (owner decision 2026-12-07):** the link to an assistant's picture opens with the person's API key as well as in their signed-in browser, as a slide's picture does.

**Known gaps:** A browser that ignores a page size given by the page prints the PDF on its own paper. Not run: an image build, a touch device, a real screen reader.

**Where the code lives:**

- `src/managed/charts/chart-export-menu.tsx`
- `src/managed/charts/chart-export.tsx`
- `src/managed/charts/chart-picture-route.tsx`
- `src/viewer/chart.tsx`
- `server/managed/chart-render-images.mjs`
- `server/managed/mcp/chart-tools.mjs`

### DG-561 — Chart checks

Completed 2026-12-19. Roadmap item: [DG-561](/Roadmap/completed/DG-561-chart-checks/item.md).

**Shipped:** Charts are checked as they are authored: each check has a severity and a one-click route to its fix, all are listed in one workbench panel with a count, publishing refuses a chart with a blocking check (422 naming the chart and the fix, each problem carrying its route; drafts still save, earlier publications stand), and MCP create, write, validate and dry runs answer the same check results (landed 8b6f21ab5, contract renumbered to MCP 5.3.0 in cd814d336; DB suites managed-chart 12/12 and managed-owned-charts 44/44, chart-publish-checks 8/8, managed-mcp-chart 34/34)

**Planned vs delivered:** Milestone 3 changed by decision: no folder setting; a blocking check refuses publishing everywhere, UI and MCP alike (chart-track product call, RS-42 Product calls and the item log, 2026-12-19); Bars from zero became a warning instead of blocking, so an authored waterfall zoom stays publishable

**Known gaps:** The refusal on the review page shows the chart's fix sentence but has no link that jumps to the check's route; the route is carried in the answer for a later UI step; No browser walk step approves a chart, so the refusal is proven by DB and unit tests only (owner 2026-12-18: server-side items close on DB proof); Restoring history re-inserts earlier publications without re-running the checks, by design

**Where the code lives:**

- `src/chart/`
- `server/managed/`
- `src/managed/`

### DG-562 — Combined charts: key figures and charts in one frame

Completed 2026-12-07. Roadmap item: [DG-562](/Roadmap/completed/DG-562-chart-figure-cards/item.md).

**Shipped:** One chart can hold up to six parts in up to three rows (key figures, charts, small charts, short text) under one headline and footer. Parts are arranged on the chart by dragging or by keyboard, share one colour per series, and rearrange themselves in narrow places, adjustable per size. A walkthrough step can put one part in focus, and the MCP chart tool changes texts, parts, rows and steps by operations (MCP 4.42.0). Hosted proof 2026-12-07: walk steps chartCreateWalk, chartPlaceWalk, chartEditWalk and chartStoryWalk, 165 of 165 checks, at 378f5375a; database suite managed-chart, 11 of 11, and 1,100 unit tests at db56717fe.

**Planned vs delivered:** Rows follow from the part widths instead of being written, and a frame text is switched in its settings entry only, not by a button on the chart (product calls 2026-12-06).; The title, data, encoding, marks, emphasis and measures are still changed over MCP by sending the whole text (product call 2026-12-07).

**Known gaps:** Readers do not play the walkthrough steps yet, so a part in focus is seen in the editor only (DG-558).; At a phone's width the last two date labels of a line chart can nearly touch; the fix follows as a change of its own.; Touch, a real screen reader and print from the editor were not checked.

**Where the code lives:**

- `src/chart/`
- `src/spec/`
- `server/managed/chart-operations.mjs`

### DG-563 — Chart devices: panels, reference marks, emphasis and computed text

Completed 2026-12-19. Roadmap item: [DG-563](/Roadmap/completed/DG-563-chart-devices/item.md).

**Shipped:** Charts carry devices on every form: panels by a column or by series with shared or own scales, column counts, a baseline and computed panel titles; reference lines, bands, a target per row and two-colour thresholds, all draggable; computed values in headline, subheader, notes, panel titles and key figures; rule-based headline suggestions; and emphasis that sets whole series or single values apart (rows, bars, slices, cells, points, panels, waterfall steps) by click on the chart, per walkthrough step too. MCP reads and sets every device (contract 4.74.0, 4.78.0 at the 12-18 landing). Evidence: walk steps chartEditWalk and chartOnChartWalk (36/36 on 2026-12-19), chart-emphasis-drawing 11/11, chart-checks 29/29, fail-without-fix proofs in the item log.

**Planned vs delivered:** Single-value emphasis on a waterfall needed a two-line addition to the existing chart library patch (docs/brand-ui-updates.md) so the automatic chart hands it the selection states; it is removed once a library release does this.; The heat grid needed no new drawing: the 12-17 verdict that it could not set a cell apart came from a test page without an in-view observer. A drawing with no plot area of its own is now read as a whole, so a cell's selection toolbar has a place.; Delivered in five parts (computed text, single-mark emphasis, panels, reference marks, suggestions and MCP) landed 12-18; emphasis on cells and waterfall steps and the walkthrough-step proof followed on 12-19 with no MCP or API version change.

**Known gaps:** Areas, streams, rank lines and funnels colour whole series only; the check emphasis-whole-series says so instead of drawing something wrong.; Clicking a waterfall step to select it is not walked in the browser; the walk proves the waterfall's read view, the unit tests prove the drawing.

**Where the code lives:**

- `src/chart/`
- `src/spec/chart-schema.mjs`
- `patches/@elabs-ai__components-charts@6.0.0.patch`

### DG-564 — Table charts: rows with small charts in cells

Completed 2026-12-18. Roadmap item: [DG-564](/Roadmap/completed/DG-564-chart-table-form/item.md).

**Shipped:** A chart can be drawn as a table (form table-with-small-charts): one row per name with text, number, change, bar, small line, target and status columns, an author's sort, a row, column or cell set apart, and fewer columns or a card per row on a phone; a chart part of that form draws it inside a combined chart, and walkthrough steps set apart a row or a column. The inspector edits it, and MCP sets it with the chart operation setTable and the form's starter (MCP 4.80.0, API unchanged). Landed 79634d6c6; walk step chartFormsWalk green (table on desktop and phone); reached unit tests green, among them chart-table 12, chart-source 47, chart-sheet-model 50, managed-mcp 115, managed-mcp-chart 31; managed-packaging 55/55 with the lead's run at 79634d6c6.

**Planned vs delivered:** The table form also accepts a series column: one number column per series, with only the phone setting, so switching a chart to the table keeps its data and encoding (product call 2026-12-18).; A small line takes at most 24 values instead of 60, which the 50-column data limit made unreachable (product call 2026-12-18).; The chart JSON Schema describes a table column in one shape, so the schema MCP hands out stays within its 20 KB answer (19,027 bytes).

**Known gaps:** Readers cannot sort a table; the sort is the author's, as charts are authored explanations, not BI.; No DB suite ran: no migration, store or route changed. The full walk and unit proof run nightly on merged main.

**Where the code lives:**

- `src/spec/chart-table.mjs`
- `src/chart/`
- `server/managed/chart-operations.mjs`

### DG-565 — Driver trees and hierarchy charts

Completed 2026-12-19. Roadmap item: [DG-565](/Roadmap/completed/DG-565-chart-driver-tree/item.md).

**Shipped:** Driver trees are a chart form: one row per item with its parent, operator and values per period; parents are worked out from their children and a tree that does not add up is a blocking check; each item is a card with its value, a small line and its change, the operator on each connector, down or to the right; the largest driver is set apart and can be named in headline and notes; walkthrough steps open chosen branches and readers open and close them, and on a phone the tree is an indented list. The same group also draws a plain tree (no operator), a flow (sankey) and a network (force layout), each with a starter, with a list of links on a phone and the warning check links-drawn for rows left out. MCP covers every form (5.6.0 to 5.12.0, API 1.104.0 to 1.109.0). Commits ba659c403 (A), 9ed896c7b (B), 593eaab8a (C), d5932b4b4 (D); walk step chartTreeWalk 32/32 on part D; lead unit runs on each landing.

**Planned vs delivered:** The connectors end a little short of the child cards; that is the chart library's drawing and is left as it is.; Readers may open and close branches at any time, not only after the authored order; at a step their choice lasts until the step changes (product call, RS-42 Driver tree round).; The funnel was already drawn before this item; part D added flow, plain tree and network.

**Known gaps:** Emphasis is not drawn on a flow or a network: the library's sankey and network take no per-node colour that keeps one accent.; A flow or a network shows at most 60 names; rows past that are left out and named by the check links-drawn.

**Where the code lives:**

- `src/spec/chart-tree.mjs`
- `src/spec/chart-links.mjs`
- `src/chart/`

### DG-566 — Map charts

Completed 2026-12-19. Roadmap item: [DG-566](/Roadmap/completed/DG-566-chart-map-form/item.md).

**Shipped:** A chart can be a filled map: the world or one of 125 countries' first-level regions from Natural Earth's de facto borders served by Atlas, coloured in steps or continuously, with circles, names, a locator inset, emphasis, notes, walkthrough zoom and a source line under every map; rows match regions by code or name and unmatched rows get a Rename fix; the Create window and MCP (contract 5.2.0) build it from a starter. Evidence: walk step chartMapWalk green (14/14), chart-page 7/7, chart-map 10/10, map-data-frame 4/4, chart-export 8/8, managed-mcp-chart 31/31, typecheck clean.

**Planned vs delivered:** A regions map exists for the 125 countries whose first-level codes were verified, not every country; the others say their borders are not available (repository lead decision 2026-12-07).; Only the de facto viewpoint ships, with a source line, disputed entities as regions of their own and the viewpoint in every file (owner decision 2026-12-18).; The frame fits the main body of each region with data; far parts are drawn as separate same-value shapes so names land on the main body (repository lead product call 2026-12-18).

**Known gaps:** No ISO viewpoint and no per-chart choice of viewpoint.; MCP validate lists map-rows-unmatched as not run: the server does not load border layers; the editor runs the check.; Countries without verified first-level codes (Estonia and Kenya first) need later border files.

**Where the code lives:**

- `src/chart/`
- `src/geography/`
- `public/assets/map-boundaries/`

### DG-569 — Design pictures resolve through their own theme

Completed 2026-12-17. Roadmap item: [DG-569](/Roadmap/completed/DG-569-design-pictures-resolve-through/item.md).

**Shipped:** A design's picture resolves through the theme of the design that names it, then the default theme, then the release: on screen, in the PDF, in the hosted published view, in the Web reader's hero and in an assistant's document check (0efa882f31)

**Planned vs delivered:** Frozen design pictures from before themes held artwork are served too, by their hash and only when the bytes match it

**Known gaps:** The exported HTML file holds no design pictures and draws a tile's icon, which is its contract; a figure already drawn follows a later change of the default theme's picture only after a reload

**Where the code lives:**

- `server/managed/design-resolution.mjs`
- `src/catalog/design-overrides.ts`

### DG-574 — Charts owned by a document, story or whiteboard

Completed 2026-12-07. Roadmap item: [DG-574](/Roadmap/completed/DG-574-chart-owned-by-parent/item.md).

**Shipped:** A chart can belong to one document, story or whiteboard instead of a folder. It is made inside its parent, is read, moved, trashed, restored, published, backed up and exported with it, and stays out of lists, search, Home and the Trash. A reader gets only the chart revisions published with the parent. Make a local copy puts a library chart's text into a parent; Move to library keeps the chart's ID, text and history (migration 136, API 1.79.0, MCP 4.54.0). Proof: managed-owned-charts 42 of 42, managed-mcp 33 of 33 and managed-document-resolution 12 of 12 on PostgreSQL, ownedChartWalk and seven neighbouring walk steps (558 checks).

**Planned vs delivered:** Readers get no permission through a pin: an owned chart is published only together with its parent, so another document that shows it opens it for nobody.; A chart saved in Public publishes its parent again in the same transaction, or the whole save is refused.; The interface milestone was reworded: Make a local copy sits in the menu of a chart placed in a document, not on the chart's page.

**Known gaps:** The whiteboard's picker has no New chart entry and a chart on a story slide has no copy or move menu; the API and MCP do both.; Restore and import of charts with their parent link is DG-572; backup and operator export hold the link.; Bringing a private copy up to date merges the text only and does not point out a chart changed on both sides. An owned chart goes to the Trash alone only after Move to library.

**Where the code lives:**

- `server/managed/owned-charts.mjs`
- `server/managed/owned-chart-cascade.mjs`
- `server/managed/migrations/136-chart-parents.sql`
- `src/managed/charts/`

### DG-575 — Story PDF draws what is placed on a slide

Completed 2026-12-07. Roadmap item: [DG-575](/Roadmap/completed/DG-575-story-pdf-slide-embeds/item.md).

**Shipped:** A story's PDF and its slide images draw the charts and diagrams placed on its slides, in the version the player shows the person who asked. A placed chart or diagram that person may not read prints as a neutral card that says it is restricted, with nothing of its title or data; on screen a restricted placed diagram now shows the same card. The PDF is ready only after every placed part is drawn. The MCP story tool's render verb uses the same page.

**Planned vs delivered:** The PDF follows the placed asset's current version, as the player does, instead of the revision the story saved. If a placed part changes or its read fails while the PDF is drawn, the export is refused and has to be started again; it never delivers a partial file.

**Known gaps:** A job reads at most 96 parts; a story above that is refused with a sentence that says what to do. The new database cases have no run against a server with the change undone; the unit tests of the same protections have.

**Where the code lives:**

- `server/managed/story-placed-assets.mjs`
- `server/managed/render-grant.mjs`
- `src/story-player/print/`
- `src/managed/hosted-slide-embeds.ts`

### DG-603 — Design system: routes, read model and overview page

Completed 2026-12-19. Roadmap item: [DG-603](/Roadmap/completed/DG-603-design-system-overview/item.md).

**Shipped:** Design shows each design system as one system: Design home has one card per system (brand board, owner avatars, usage, last publisher) with reviews and owners panels; each system has an overview page with local navigation, Colours and Health blocks under #m/design/<system>[/<page>], old theme, story-design and document-design addresses redirect; one read endpoint GET /api/v1/design-systems[/{id}] returns home, members, colours for both modes, contrast pairs, health items and usage; the MCP design read verb gains part=overview (MCP 5.26.0, API 1.122.0). Landed as main 91ea13e5be; lead units 312/0, tsc, ESLint, Prettier, audit-ui, words, okf clean; DB hosted-design-systems 7/7; walk designReviewWalk and designAreaWalk green; hosted screenshots against RS-50 after-home and after-overview prototypes.

**Planned vs delivered:** Overview Type block, brand hero in the system's colours and navigation icons moved to DG-604; Logos block to DG-605; Slides, Documents and Diagrams blocks to DG-606 (lead decision 2026-12-19, overview blocks follow their page items).; Five fix rounds; round 5 after the hosted prototype check limited overview swatches to #rrggbb values in both modes and gave built-in systems' list pages their page bar, each with fail-without-fix proof.

**Known gaps:** Base theme ships ink-strong, surface-dark and accent-2 values that fail 28 of 52 Health pairs: DG-618.; Mocked design-area and theme-editor browser scripts fail at base (25 and 10 checks) and lack a home cards line-up check: DG-619.; Hosted screenshots covered the built-in Base system only; no filled-in organization system was shot.

**Where the code lives:**

- `src/design/`
- `server/managed/design-systems.mjs`

### DG-604 — Design system: Colours and Type pages

Completed 2026-12-20. Roadmap item: [DG-604](/Roadmap/completed/DG-604-design-system-colours-type/item.md).

**Shipped:** Each design system has a Colours page (roles by family, light and dark values with HEX and OKLCH, a contrast chip per row, a light-mode contrast pairs matrix, per-kind used-by counts, and for a package system a note of what differs from the base) and a Type page (families, weights, licence, download, type scale for slides, documents and diagrams), both computed by the server read model and served in GET /api/v1/design-systems/{system}. The overview gains a hero in the system's own colours and a Type block; the local navigation has icons. MCP design read takes part colours and type (contract 5.28.0, API 1.123.0). Landed as 6e9289059, polished in the following commit.

**Planned vs delivered:** The package Colours page shows no theme cards: Edit opens the package's theme, New theme and New draft sit in its More menu

**Known gaps:** 'Used by' counts per kind, not per role; The contrast pairs matrix is light mode only; No per-row menu on the colour table (lead decision 2026-12-19); The walk check that type samples are at least 200 px wide is proven by the before screenshot only, since the reverted walk stops at the colour table check

**Where the code lives:**

- `src/design/system-colours-page.tsx`
- `src/design/system-type-page.tsx`
- `server/managed/design-system-colours-type.mjs`

### DG-605 — Design system: Artwork and Logos pages

Completed 2026-12-20. Roadmap item: [DG-605](/Roadmap/completed/DG-605-design-system-artwork-logos/item.md).

**Shipped:** Each design system has an Artwork page (pieces grouped by kind with search, a light or dark ground, usage on each card, and a detail drawer with both grounds, anchoring, colours, usage, Added by, Download and Copy reference; Escape closes it) and a Logos page (variants per ground, clear space, sizes, downloads, and a per-ground upload into the person's theme draft), with Health naming a missing logo slot and an overview Logos block. Usage, author and colours are measured on the server and served in GET /api/v1/design-systems/{system}; MCP design read takes part artwork and logos (tool contract 5.31.0, API contract 1.125.0). Landed as 3f21234e5; hosted browser walk green (designAreaWalk and whitepaper step), lead units and static checks green.

**Planned vs delivered:** Logo upload reuses the theme artwork upload into the person's theme draft (no new server route), so an upload shows on the page only after the draft is approved (lead decision 2026-12-19, option A); The catalog's design pieces show as one more kind group, Catalog, on every system's Artwork page, minus slugs the theme already lists (lead decisions 2026-12-19, option C); Escape closing the docked detail drawer was added at landing after the walk found the wide-screen drawer ignored it

**Known gaps:** Added by names the picture's uploader, not the theme revision that added the slug; pictures frozen before uploads were recorded show no Added by row; Usage of the default system omits fallback uses, and usage omits stories that place artwork by slug; The hosted-theme-artwork DB integration file was not run before retirement; the nightly proof covers it

**Where the code lives:**

- `src/design/system-artwork-page.tsx`
- `src/design/system-logos-page.tsx`
- `src/design/system-overview-logos.tsx`
- `src/design/system-artwork-upload.ts`
- `server/managed/design-system-artwork-logos.mjs`

### DG-606 — Design system: Slides, Documents and Diagrams pages

Completed 2026-12-20. Roadmap item: [DG-606](/Roadmap/completed/DG-606-design-system-slides-documents-diagrams/item.md).

**Shipped:** Each design system has Slides, Documents and Diagrams pages in place of the former story-design and document-design list pages; the design overview shows Slides, Documents and Diagrams blocks with thumbnails, counts and links to their pages; the Artwork page draws each piece as the DG-325 tiles did, on grounds from the viewed system's own theme; MCP design read answers parts slides, documents and diagrams (tool contract 5.33.0, API contract 1.127.0). Landed on main as 82819f357; lead units, tsc, ESLint, Prettier, audit-ui, words, planning and mcp:reference --check green; designAreaWalk green (606 walk at 571474db7, reviewer 0c9004 PASS).

**Planned vs delivered:** The former list pages' actions moved: New story design, New draft and Set as default (administrators) to each page's More menu, the Default badge beside the design; a former list address without an id opens the default system's page, member addresses still open the editors.; The Slides page's design switcher, not in the prototype, stays and shows only when a system holds more than one story design (owner decision 2026-12-20).; The Artwork page (DG-605) now draws pieces through ArtworkPicture with panel share, anchor pin and mirror tag, and its grounds follow the viewed system's theme instead of a centred plate on corporate grounds (lead decisions 2026-12-20).; The Slides page's underlined list link after Used on (after-slides.jpg) was removed, since the UI controls rules allow no text links and it was unwired.

**Known gaps:** Layout and document usage read null; listing the slides that use a layout and the former cards' version and theme moved to DG-623 (owner decision 2026-12-20).; The new pages show no restricted notice; layout cards have no copy icon; Diagrams Edit opens the theme (lead decisions 2026-12-19).; A system theme's own artwork pieces carry only an anchor, so they draw without panel share or mirror; carrying both is a candidate additive schema follow-up, no number allocated.; The hosted design-systems DB suite did not run on the landed tree before retirement; the nightly proof covers it.

**Where the code lives:**

- `src/design/system-slides-page.tsx`
- `src/design/system-documents-page.tsx`
- `src/design/system-diagrams-page.tsx`
- `src/design/system-overview-slides.tsx`
- `src/design/system-overview-documents-diagrams.tsx`
- `server/managed/design-system-slides.mjs`
- `server/managed/design-system-documents-diagrams.mjs`

### DG-607 — Design system: usage, health and DESIGN.md export

Completed 2026-12-31. Roadmap item: [DG-607](/Roadmap/completed/DG-607-design-system-usage-design-md/item.md).

**Shipped:** A design system's Usage and export page shows usage by kind and health items with their fixes, and exports DESIGN.md by Download and Copy; GET /api/v1/design-systems/{system}/export?format=design-md; MCP design read part=usage and part=design-md (API contract 1.134.0, tool contract 5.41.0; commit 8a79e683c)

**Planned vs delivered:** The round trip is tested with Atlas's own DESIGN.md parser, written in this item before the importer; the DG-609 import reuses it; The export row held DESIGN.md only; CSS variables, token JSON and brand pack went to follow-up DG-628, since built (lead decision 2026-12-20)

**Known gaps:** No All N assets link, no pinned share in the version legend, no MCP card draft line (prototype items)

**Where the code lives:**

- `src/design/`
- `server/managed/`

### DG-608 — Design system editor with live preview

Completed 2026-12-31. Roadmap item: [DG-608](/Roadmap/completed/DG-608-design-system-editor/item.md).

**Shipped:** A design system's Edit opens one editor on its package's theme draft with Colours, Type, Artwork and Layouts tabs, a contrast-aware colour picker, marks on changed values and Only changed, a live preview of real content in light, dark and side by side, and the impact line before proposing; one New design system dialog; GET /api/v1/design-drafts/{id}/impact; MCP design draft with colours by role name, MCP impact with documentId (API contract 1.135.0, tool contract 5.42.0; commits b8c656cc2, 60a816e2a)

**Planned vs delivered:** The Layouts tab opens the Design area's story designs, not the system's own story design draft; the header does not show the save time; A theme on its own starts from New theme on the Themes list, not from the New design system dialog; Changed marks on a copy came with DG-629

**Known gaps:** A colours conflict covers only a draft whose head its design publishes now; a theme outside a package gets no expectedRevision conflict; Search replaces the tabs, so an open artwork dialog or a font list's scroll is lost while searching; Colours Edit, before the system's read arrives, opens the old theme page

**Where the code lives:**

- `src/design/`
- `server/managed/`

### DG-609 — Start a design system from DESIGN.md, PowerPoint or PDF

Completed 2026-12-31. Roadmap item: [DG-609](/Roadmap/completed/DG-609-design-system-import/item.md).

**Shipped:** New design system offers Import a file: a DESIGN.md maps straight to roles and round-trips with the export; a PowerPoint gives colours, fonts, text sizes, logos and artwork from its master; a PDF brand guide, read through the convert service, gives colours, typefaces and logos; every PowerPoint or PDF value carries a Check this mark, and the system cannot be proposed or published until a person confirms them; POST /api/v1/design-systems/imports and /design-drafts/{id}/checks/confirm; MCP design import and open checks on the read (API contract 1.137.0, tool contract 5.43.0; last import fix 26a787f3c)

**Planned vs delivered:** Slide layouts from the PowerPoint moved to DG-652 (supervisor 2026-12-31); this item lists their names only; Marks live as a list in the package text, not a table; an ordinary save may neither add nor drop them (lead decision 2026-12-20); Confirming a mark is a person's act; MCP and personal API keys cannot confirm (owner decision 2026-12-05)

**Known gaps:** An import file is at most 5 MiB (DG-651); Marks on scale steps, layouts and the brand name show only on the package page; No real customer PowerPoint or PDF brand guide was tried (DG-456); no walk covers a PDF import; a refused row Confirm reading again has no test

**Where the code lives:**

- `server/managed/design-import.mjs`
- `server/managed/design-import-pptx.mjs`
- `server/managed/design-import-pdf.mjs`
- `src/design/`

### DG-623 — Measure layout and document usage on design system pages

Completed 2026-12-20. Roadmap item: [DG-623](/Roadmap/completed/DG-623-design-system-layout-document-usage/item.md).

**Shipped:** The design system Slides and Documents pages count real usage instead of null: each slide layout shows Used on with the number of readable slides drawn with it and a List uses control naming up to five readable stories, most slides first; each document design shows its readable documents the same way; each story design carries a muted Version · theme caption; the design tool's read parts slides and documents return the same counts and each story design's theme (tool contract 5.34.0, API contract 1.128.0). Landed as 9e1000b43; unit files, DB suite hosted-design-systems 9 of 9 and walk step designAreaWalk green on 84e11d605, with fail-without-fix proofs (log).

**Planned vs delivered:** A slide counts under the layout set on it, else its story kind's default layout, else title-content; a story or document without a design of its own counts under the tenant default design (lead criteria C1). A read that stops at its bound, or a story over 1,000 slides, makes every layout's usage null rather than undercount it (C4).; The walk check reloads the design system page after creating its story and document, because a move to another view of the open page reads nothing (test-only fix in the slot 8c proof).

**Known gaps:** Usage is keyed by design name, not version: a story pinned to an older version of a design counts under the version the page shows.; A layout= value longer than 128 characters counts as no layout and goes to the default layout, while the compiler reports L-002; left as is because it is rare.; No unit test covers the contentSubjects wiring line in read-services; only the hosted-design-systems DB suite does (lead note at landing).

**Where the code lives:**

- `server/managed/design-systems.mjs`
- `server/managed/design-system-slides.mjs`
- `server/managed/design-system-documents-diagrams.mjs`
- `src/design/uses-list.tsx`
- `src/design/system-slides-page.tsx`
- `src/design/system-documents-page.tsx`

### DG-628 — Design system export formats

Completed 2026-12-31. Roadmap item: [DG-628](/Roadmap/completed/DG-628-design-system-export-formats/item.md).

**Shipped:** A design system downloads as DESIGN.md, CSS variables, design tokens JSON and a brand pack, under the read permission, over HTTP and the MCP design tool (API contract 1.140.0, tool contract 5.46.0; commit 712888c67)

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- `server/managed/`
- `src/design/`

### DG-629 — Design system copy source

Completed 2026-12-31. Roadmap item: [DG-629](/Roadmap/completed/DG-629-design-system-copy-source/item.md).

**Shipped:** A design system or theme copied as a new design records the publication it came from, and its draft and reads answer it as copiedFromPublicationId over HTTP and MCP; the editor marks changed colours on a copy against that source (API contract 1.141.0, tool contract 5.47.0, migration 169; commit c72aece40)

**Planned vs delivered:** A copy of a copy keeps the first source

**Known gaps:** A source the person can no longer read marks nothing

**Where the code lives:**

- `server/managed/repositories/design-records.mjs`
- `src/design/`

### DG-673 — Move a folder that has a file in the Trash

Completed 2027-01-01. Roadmap item: [DG-673](/Roadmap/completed/DG-673-move-folder-with-trashed-file/item.md).

**Shipped:** A folder can be moved while files in it are in the Trash; shared files travel along and are restored in the new place, and preview, move and assistant answer the same.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** A living document that uses someone's private file in the Trash, or a part in a subfolder that is itself in the Trash, still stops the move with not-found.

**Where the code lives:**

- `server/managed/policy.mjs`
- `server/managed/facts.mjs`
- `server/managed/repositories/read-models.mjs`

### DG-69 — catalog_update creates entries that have no icon (and new vendors) — the MCP can extend the catalog, not only fill it

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-69](../../Roadmap/completed/DG-69-catalog-update-new-entries/item.md).

**Shipped:** catalog_update creates entries that have no icon (and new vendors) — the MCP can extend the catalog, not only fill it

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-69.md (in the source repository)

### DG-70 — Live view URL

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-70](../../Roadmap/completed/DG-70-live-view-url/item.md).

**Shipped:** Live view URL: a chrome-less, read-only `#v/<path>` that redraws as the MCP session writes — returned by every writing tool

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** No separate findings file; see the roadmap item and the R1 engineering handoff.

### DG-90 — Catalog entry editing and blank components

Completed 2026-10-05. Roadmap item: [DG-90](/Roadmap/completed/DG-90-catalog-entry-editing/item.md).

**Shipped:** A catalog entry can be edited (name, capability, description, docs, tags, aliases, checked) and deleted from its entry page and the preview drawer through PUT/DELETE /api/catalog/entry, which rewrite the vendor file with the YAML Document API so comments and order survive; the New menu starts a blank component. Merged in ccf7c0e (commit a4262eb); round-trip evidence in docs/findings/2026-10-03-ui-concept-drafting-table.md (owner round 3, points 5 and 6); pnpm check green on 5b815e9 (2121/2121 Node tests).

**Planned vs delivered:** The New menu's one-step 'New component' was later folded into the shared create dialog with Component preselected (DG-91 D4), so it no longer opens untitled-component.yaml directly.

**Known gaps:** Editing an entry's image, kind or layoutRole and renaming a slug stayed out of scope; the image option is tracked as a separate roadmap item.; The managed runtime has no handler of its own for the two routes; they are inventory targets only.

**Where the code lives:**

- `server/catalog-fs.mjs`
- `server/workspace-plugin.mjs`
- `src/catalog/entry-editor.tsx`
- `src/catalog/catalog-service.ts`
- `server/components-fs.mjs`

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

### DG-99 — MCP guidance for diagram kinds

Completed 2026-10-05. Roadmap item: [DG-99](/Roadmap/completed/DG-99-mcp-kind-guidance/item.md).

**Shipped:** The local MCP server knows the six diagram kinds: a read-only diagram_kinds tool lists each kind with its label, whether Atlas draws it today, its 'best for' line (shared with the Create dialog) and its starters; the initialize instructions and the author-diagram prompt (new optional kind argument) make a client ask first (subject, component or diagram, one or two suggested kinds with a not-drawn warning, starter, path); compose_* refuse non-architecture kinds before writing except top-level compose_set, and compose_add_flows accepts direction back; the shipped skill mcp/skills/atlas is rewritten around intake and kind choice with references/kinds.md, and mcp/README.md lists all 24 tools. Merge 58f86bf; trial merge 7f8df9b pnpm check 2223/2223, format:check and planning:check clean; mcp-guidance.test.mjs 12/12; live JSON-RPC and browser checks and two headless behaviour runs recorded in the item log.

**Planned vs delivered:** The 'best for' lines moved into src/chrome/kind-chrome.ts (KIND_BEST_FOR, beside KIND_LABELS) instead of a new module under src/workspace/; the Create dialog reads them from there.; Also fixed in passing: compose_add_flows could not write direction back (flowItem now writes a <- b); schema/managed-api.v1.json inventories diagram_kinds as not offered by the hosted endpoint, with docs/managed-mcp.md and the tool count in docs/managed-platform-contract.md.

**Known gaps:** Kind-specific edit tools for sequence, marketecture, process and tree (owner decision: whole-file diagram_write for now).; ERD guidance is a placeholder until DG-95 E1 lands the ERD vocabulary; the tree and erd 'not drawn yet' wording must change at their switch-on (mcp-guidance.test.mjs enforces it).; The hosted MCP server (server/managed/mcp) is unchanged and stays architecture-only.

**Where the code lives:**

- `server/mcp/`
- `mcp/`
- `src/chrome/kind-chrome.ts`
