---
type: "Documentation"
title: "App shell and home"
description: "The application frame: skeleton, shell, home browser, details card and title polish."
tags: ["documentation", "DC-04"]
timestamp: "2027-01-01T18:34:49Z"
status: "current"
---

# App shell and home

## Subject

The application frame: skeleton, shell, home browser, details card and title polish.

## Scope

**In:** The application frame: skeleton, shell, home browser, details card and title polish.

**Out:** The managed Internal V1 platform, which is recorded in DC-08.

## Where the code lives

- `src/shell/`
- `src/home/`
- `src/app.tsx`

## Delivered increments

### DG-01 — Vite app skeleton @elabs-ai/diagram, off-CI scripts, tokens + brand-theme wiring

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-01](../../Roadmap/completed/DG-01-app-skeleton/item.md).

**Shipped:** Vite app skeleton @elabs-ai/diagram, off-CI scripts, tokens + brand-theme wiring

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-01-ui-process-env.md (in the source repository)

### DG-02 — Dashboard app shell frame with editor/canvas split

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-02](../../Roadmap/completed/DG-02-dashboard-shell-and-split/item.md).

**Shipped:** Dashboard app shell frame with editor/canvas split

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-02-shell-a11y.md (in the source repository)

### DG-107 — Hosted UI parity with local mode

Completed 2026-10-10. Roadmap item: [DG-107](/Roadmap/completed/DG-107-hosted-ui-parity-with/item.md).

**Shipped:** Hosted documents open in the shared document workspace with Edit/Done and the shared Create dialog (f265fe26, merge f47e44c7, 115367ac); the hosted e2e proof passed 117/117 at the time; pnpm check green 2026-10-10 on hosted-parity (3029 pass, 0 fail)

**Planned vs delivered:** Owner review moved from the Docker Desktop stack to the hosted debug run; the code was merged before that review; Local-only actions it listed as 'not offered' (Import YAML, share link, Promote lens, open component, documentation reader) were later ported by DG-111 and DG-110

**Known gaps:** The remaining parity goal continues in DG-111 and DG-113

**Where the code lives:**

- `src/shell/document-workspace.tsx`
- `src/state/managed-path.ts`

### DG-113 — Retire local file mode and guard hosted parity

Completed 2026-12-06. Roadmap item: [DG-113](/Roadmap/completed/DG-113-retire-local-file-mode/item.md).

**Shipped:** Atlas has one runtime, the hosted server: the local file mode, its server, session, workspace APIs, file client and UI branches are removed, and CI builds and drives the hosted UI on every push.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** The MCP client config and diagram skill check on the hosted endpoint is in DG-456 (Other)

**Where the code lives:**

- Not recorded.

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

### DG-150 — Change notification email, daily digest and inbox fan-out limit

Completed 2026-12-19. Roadmap item: [DG-150](/Roadmap/completed/DG-150-change-notification-email/item.md).

**Shipped:** A person chooses in Settings › Personal › Notifications (or over MCP) whether changes to parts their documents use also come by email: never (the default), one email per change, or one daily summary; emails carry counts and a link only, from the system sender; inbox and email entries are written after the change commits, capped at 200 recipients per event (S1 d814a194cb, S2 45b356e871, S3 this commit).

**Planned vs delivered:** One three-way choice replaces the two separate per-person settings of RS-10 D23 to D25 (plan decision): per change and daily summary are mutually exclusive.; Without a configured mail sender the choice stays visible but disabled, with the reason; the hosted walk proves that state (its server runs without mail), while the database suite proves sending through a recording transport.

**Known gaps:** Real delivery from a live mail tenant is checked in DG-456 (pilot acceptance), never faked.; Emails name no documents or parts, by design: counts and a link only.

**Where the code lives:**

- `server/managed/notification-services.mjs`
- `server/managed/atlas-email.mjs`
- `src/settings/notifications-section.tsx`

### DG-154 — Explorer grouping, Home times, multi-select and phone menus

Completed 2026-11-24. Roadmap item: [DG-154](/Roadmap/completed/DG-154-explorer-sort-group-dates-multiselect/item.md).

**Shipped:** The explorer groups by kind, owner and status, sorts the loaded folder, supports multi-select with batch move and trash, breadcrumb drops, per-folder scroll memory and phone menus; Home shows created and last-edited times (75ccccf9). Evidence: combined proof on main 1ef8573f (task b9o5kc2ew): ATLAS_PROOF=1 gate --full green 880s (check 673s), 17-step walk green 838s, --db all 1 suite red (managed-mcp-tool-groups, DG-335 E3 tools without a group, unrelated to this item), including explorerWalk.

**Planned vs delivered:** None.

**Known gaps:** None.

**Where the code lives:**

- `src/explorer/`
- `src/home/`

### DG-186 — Overlay layer manager and Escape contract

Completed 2026-10-25. Roadmap item: [DG-186](/Roadmap/completed/DG-186-overlay-layers-escape-contract/item.md).

**Shipped:** Escape closes exactly the topmost open layer (menu, list, popover, dialog, the Explorer's Details panel, selection, Explorer, picture editing, inspector, edit mode) and nothing beneath it; dropdowns close on Escape and return focus; leaving edit mode with a change that could not be saved asks Keep editing or Leave, and Leave keeps it as the draft. Evidence: main gate --full green on 0ef28aa8; escapeLayersWalk and explorerWalk passed in the step-isolated full walk of 2026-10-25 20:59 UTC.

**Planned vs delivered:** The Explorer's Details panel (DG-190) became a layer above the selection; the keyboard contract names it (commit 1ac92eec).

**Known gaps:** None beyond the plan.

**Where the code lives:**

- `src/shell/`
- `src/explorer/`

### DG-187 — Shared item and folder action menus

Completed 2026-10-26. Roadmap item: [DG-187](/Roadmap/completed/DG-187-shared-item-folder-menus/item.md).

**Shipped:** Every item surface (Home card, Explorer row and tile, sidebar tree row, title menus) and every folder menu builds from one item-actions and one folder-actions builder with fixed groups; Import YAML on a diagram is Replace content… after Export with a confirmation (92564e88; walk step surfaceMenusWalk 8fe49898). Proof: wp/ui-walk-gaps on 46d07b4e, two fresh-database walk runs of eight steps (adminWalk, handoverWalk, folderPublishWalk, surfaceMenusWalk, detailsPanelWalk, adminTabStatesWalk, dialogShellWalk, inviteWalk), 355/355 each.

**Planned vs delivered:** The browser proof landed as a separate walk-gaps commit after the menus themselves; Replace from Markdown… on documents stays hidden until DG-201.

**Known gaps:** None beyond DG-201's Replace from Markdown….

**Where the code lives:**

- `src/shell/`

### DG-188 — Dialog shell and workspace dialog migration

Completed 2026-10-26. Roadmap item: [DG-188](/Roadmap/completed/DG-188-dialog-shell-workspace-dialogs/item.md).

**Shipped:** One dialog shell (sizes sm to xl, footer slot, destructive variant, first-input focus, no ring on scrolling bodies) serves the Home, create, folder, item, publishing, Settings, API key, invite and admin dialogs; a body that overflowed only while sliding in drops its tab stop (2aecd2a7); walk step dialogShellWalk. Proof: wp/ui-walk-gaps on 46d07b4e, two fresh-database walk runs of eight steps (adminWalk, handoverWalk, folderPublishWalk, surfaceMenusWalk, detailsPanelWalk, adminTabStatesWalk, dialogShellWalk, inviteWalk), 355/355 each.

**Planned vs delivered:** The browser proof needed a shell fix (useBodyTabStop re-measures after the entry animation) and made handoverWalk independent of earlier steps.

**Known gaps:** None.

**Where the code lives:**

- `src/shell/dialog-shell.tsx`

### DG-190 — Details panel, loader timeouts and admin tab states

Completed 2026-10-26. Roadmap item: [DG-190](/Roadmap/completed/DG-190-details-panel-loader-timeouts/item.md).

**Shipped:** One docked Details panel (Details, Versions, Published, Used in, Access) replaces the History, Used in and Published overlays and the catalog preview; loaders give up at 8 s with Retry; admin tabs the deployment cannot serve are hidden. Closing Access and choosing File > History keep focus in the panel (80cfa098); walk steps detailsPanelWalk and adminTabStatesWalk. Proof: wp/ui-walk-gaps on 46d07b4e, two fresh-database walk runs of eight steps (adminWalk, handoverWalk, folderPublishWalk, surfaceMenusWalk, detailsPanelWalk, adminTabStatesWalk, dialogShellWalk, inviteWalk), 355/355 each.

**Planned vs delivered:** Found on the way: the File menu's close focus took focus back from the Versions tab about 150 ms later, an intermittent walk failure under load; fixed with keepMovedFocus and a jsdom test that fails without it.

**Known gaps:** None.

**Where the code lives:**

- `src/managed/`
- `src/io/document-controls.tsx`

### DG-192 — Workspace command palette

Completed 2026-10-26. Roadmap item: [DG-192](/Roadmap/completed/DG-192-workspace-command-palette/item.md).

**Shipped:** Cmd/Ctrl+K or / opens one command palette: Actions, Diagrams, Documents, Components, Folders and Catalog, five rows per group then Show all, de-duplicated rows, highlighted matches, a preview pane and a key hint footer; the sidebar search field opens it. Proven by paletteWalk and escapeLayersWalk on main fec093f2 and a green pnpm gate --full.

**Planned vs delivered:** The preview shows the kind icon instead of a thumbnail; New document opens the shared Create dialog without preselecting Document (owner confirmed 2026-10-26).

**Known gaps:** Cmd/Ctrl+Enter, Settings and Switch theme are unit-tested but not walk-checked; phone width not checked.

**Where the code lives:**

- `src/shell/command-palette.tsx`
- `src/shell/palette-model.ts`

### DG-199 — Copy table and label fixes

Completed 2026-10-26. Roadmap item: [DG-199](/Roadmap/completed/DG-199-copy-table/item.md).

**Shipped:** One copy table (src/shell/copy.ts) supplies the shared labels: Light theme, Move to Trash for restorable deletions, the publishing verbs, and Properties only when a document has template fields; proven by copyTableWalk on main f13df40f and a green pnpm gate --full.

**Planned vs delivered:** Properties is gated on the saved head, not the live editor text.

**Known gaps:** Copies always say Propose changes…; per-surface wording beyond the listed labels is not in the table.

**Where the code lives:**

- `src/shell/copy.ts`

### DG-200 — Page grid, Catalog columns and Create dialog sizing

Completed 2026-10-26. Roadmap item: [DG-200](/Roadmap/completed/DG-200-page-grid-consistency/item.md).

**Shipped:** One page grid and empty state frame Home, Reviews and Trash; Reviews groups proposals per target and folder publications per folder; the Catalog list shows Name, Entries, Vendor and Kind; the shell header no longer scrolls away; Create fits all seven kinds at 1456x821, folds its YAML preview and offers Start from as Blank, Template or Example in the same dialog; on hosted Atlas, Template lists the readable diagrams of Public › Templates and a create from one writes its YAML with its component pins. Evidence: walk steps pageGridWalk, createDialogWalk, createTemplateWalk, documentWalk, handoverEmptyWalk, explorerWalk, documentExportWalk seen passing; full walk on main fec093f2 80 of 81 (detailsPanelWalk flake, passed alone); gate --full green on the merged stack.

**Planned vs delivered:** The separate Choose a starter dialog was deleted rather than restyled; Start from moved inside Create (owner 2026-10-24). Hosted templates were added after the item's first merge by owner decision 2026-10-26, reusing the Document step's Public › Templates read instead of a new server route.

**Known gaps:** A template whose linked component the person cannot read is still refused at create with the existing error. The retiring local-mode browser tests in tests/*.mjs still drive the removed starter dialog (not in CI).

**Where the code lives:**

- `src/home/`
- `src/managed/page-grid.tsx`
- `src/managed/create-target.ts`
- `src/managed/document-create-templates.ts`

### DG-202 — Icon browser in the reference picker and the Catalog

Completed 2026-10-27. Roadmap item: [DG-202](/Roadmap/completed/DG-202-icon-browser/item.md).

**Shipped:** The reference picker has a fifth switch, Icons: the dialog body becomes a picture grid of catalog icons with a vendor filter beside the search box, Recent (icons this person inserted, per account) as the first row and the chosen icon's name beside Insert; a tile inserts the same ::catalog directive as the list row. The explorer's Catalog grid shows a vendor's entries as icon tiles under a search box and a vendor filter. Search ranks name-start and alias matches first; Amazon Simple Storage Service has the alias S3. Evidence: 3c3bb484, pnpm gate --full green (tree stamped), walk slice 346/346 incl. iconBrowserWalk.

**Planned vs delivered:** Readings accepted by the supervisor for the owner 2026-10-27: the explorer's icon search covers all of the current vendor's folders; its vendor filter goes to that vendor and offers no All vendors; folders inside a vendor still show as cards; the picker's Recent is narrowed by vendor and search too; the @ menu does not count as used.; The explorer's catalog entry card checks (unit test and walk) now assert the icon tile, per owner decision Q2; the card's description line is not shown in the grid (list and details keep it).

**Known gaps:** Recent is kept per account in this browser only, not on the server.

**Where the code lives:**

- `src/catalog/`
- `src/managed/reference-picker/`
- `src/explorer/`

### DG-22 — App shell v2

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-22](../../Roadmap/completed/DG-22-shell-v2/item.md).

**Shipped:** App shell v2: Atlas rail (Home / Workspace / Catalog / Settings), diagram tabs, view ⇄ edit, keyboard map

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-22-shell-v2.md (in the source repository)

### DG-23 — Home

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-23](../../Roadmap/completed/DG-23-home/item.md).

**Shipped:** Home: recents with thumbnails, folder tree + components, health tiles, start-from, search

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-23-home.md (in the source repository)

### DG-25 — Details card v2

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-25](../../Roadmap/completed/DG-25-details-card-v2/item.md).

**Shipped:** Details card v2: name, description, docs ↗, status/metrics, composite peek; catalog pages wired

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-25-details-card-v2.md (in the source repository)

### DG-256 — Products area foundation: slot, product kind, hierarchy rules, MCP read

Completed 2026-11-01. Roadmap item: [DG-256](/Roadmap/completed/DG-256-products-foundation/item.md).

**Shipped:** Products area foundation: the fixed Public slot Products (migration 056), the product kind and its bounded descriptor (migration 057), the server rules for one product file per folder, nested sub-products at any depth, defaults, people and slugs, the products API (GET and POST /api/v1/products, GET /api/v1/products/{id}), Products in the sidebar and Home, New product… in the New menus, product search hits, outward reference pins with Used in on pinned assets, the MCP tools product_list and product_get with the diagram-tool refusals, and products in the MCP skill's reuse order. Evidence: everything landed on main; the last landing is 94d23ce3. gate --full on 47633d0f found 10 unit failures. Eight were stale menu pins, fixed by 94d23ce3. Two MCP pins were already fixed by later main commits. gate --full on 94d23ce3 was still running at retirement time. gate --db all on 47633d0f failed 4 suites: managed-document-kind, managed-template-import, managed-mcp-document-write and managed-free-personal. All four are in the folder-rules area (Components/Catalog refusals, free-form Personal) owned by the free-folders work DG-297 to DG-301. They are not in these items' files. The full browser walk on 47633d0f was still running. Product walk steps (productPageWalk, productEditWalk, productUsedInWalk) passed 90/0 on 6ab33a16.

**Planned vs delivered:** The cards-and-tabs product page planned here was rejected by the owner on 2026-10-31 and removed before landing; the one-page reading page is DG-257's (8188b416), and a product folder now opens it.

**Known gaps:** The sidebar draws the Package glyph for a product folder rather than the product's default icon. The trail falls back to the parent product alone while the folder index has not loaded. The results of gate --full on 94d23ce3 and of the full browser walk on 47633d0f (which includes productTreeWalk) are not claimed here.

**Where the code lives:**

- `server/managed/`
- `src/managed/product/`
- `mcp/skills/atlas/`

### DG-257 — Product page: one reading page, then editing in place

Completed 2026-11-01. Roadmap item: [DG-257](/Roadmap/completed/DG-257-product-page/item.md).

**Shipped:** Product page: a product file opens on one reading page built from the owner's editorial concept of 2026-10-31: its own trail, a header with the icon once, name, summary, Edit product, Copy reference (the ::product directive) and the update date; the illustration, the documentation as page content, the presentation header with Present, and the gallery (three tiles, View all, the ordered lightbox); a facts column with people by category with avatars, attributes, the catalog link, sub-products with Show all and Used in; container-query geometry down to a phone layout with 44 px targets; a bare product shows its header alone; loading, failed (with Retry) and restricted states. Editing in place on the same page: name and summary in the header, defaults through the scope-locked picker, gallery order, add and remove, people and attributes (comments and key order kept), sub-product reorder, Move out… and Move here…, with the draft lock, presence and Save/Discard; MCP product_set_default, product_people_set, product_children_set and product_gallery_set. Evidence: everything landed on main; the last landing is 94d23ce3. gate --full on 47633d0f found 10 unit failures. Eight were stale menu pins, fixed by 94d23ce3. Two MCP pins were already fixed by later main commits. gate --full on 94d23ce3 was still running at retirement time. gate --db all on 47633d0f failed 4 suites: managed-document-kind, managed-template-import, managed-mcp-document-write and managed-free-personal. All four are in the folder-rules area (Components/Catalog refusals, free-form Personal) owned by the free-folders work DG-297 to DG-301. They are not in these items' files. The full browser walk on 47633d0f was still running. Product walk steps (productPageWalk, productEditWalk, productUsedInWalk) passed 90/0 on 6ab33a16.

**Planned vs delivered:** The tabbed page with default-asset cards was superseded by the owner's one-page editorial concept (2026-10-31). The editing behaviours not yet decided by the owner were built as supervisor defaults; the owner's answers moved to DG-123 (pilot acceptance). Fixes after landing: the page's top bar shows no folder beside the tab's name (c2ba86ed), and an open document shows the children a move rewrote before the next edit (89b6e144).

**Known gaps:** The inline slide with Previous/Next waits for DG-223 (presentations on reveal.js), which is still planned; the page shows the presentation's header and Present. The owner's answers on the supervisor-default editing behaviours are in DG-123. The results of gate --full on 94d23ce3 and of the full browser walk on 47633d0f are not claimed here.

**Where the code lives:**

- `src/managed/product/`
- `server/managed/mcp/product-tools.mjs`

### DG-258 — Product catalog binding, the ::product directive and Used in

Completed 2026-11-01. Roadmap item: [DG-258](/Roadmap/completed/DG-258-product-catalog-binding/item.md).

**Shipped:** Product catalog binding, the ::product directive and Used in: a product file's catalog key binds one Public catalog entry (unique both ways, refused at save with the owning product's name); publishing the product, or republishing its default icon, projects the icon into the bound entry through the DG-129 administrator-write path; the catalog page and catalog_get name and link the product; ::product{ref show=card|icon|name} and the documentation include render in the editor, preview, published viewer and PDF; the usage read GET /api/v1/products/{documentId}/uses and the MCP tool product_uses (migration 058); and the Used in block on the Product page with counts, representative links and View all. Evidence: everything landed on main; the last landing is 94d23ce3. gate --full on 47633d0f found 10 unit failures. Eight were stale menu pins, fixed by 94d23ce3. Two MCP pins were already fixed by later main commits. gate --full on 94d23ce3 was still running at retirement time. gate --db all on 47633d0f failed 4 suites: managed-document-kind, managed-template-import, managed-mcp-document-write and managed-free-personal. All four are in the folder-rules area (Components/Catalog refusals, free-form Personal) owned by the free-folders work DG-297 to DG-301. They are not in these items' files. The full browser walk on 47633d0f was still running. Product walk steps (productPageWalk, productEditWalk, productUsedInWalk) passed 90/0 on 6ab33a16.

**Planned vs delivered:** The Used in tab of the earlier tabbed product page became a block in DG-257's facts column, following the owner's one-page design of 2026-10-31. The Used in walk binds a catalog entry nothing uses yet (6ab33a16).

**Known gaps:** The results of gate --full on 94d23ce3 and of the full browser walk on 47633d0f (which includes productBindingWalk) are not claimed here.

**Where the code lives:**

- `server/managed/`
- `src/managed/product/`
- `src/managed/figures/product-embed.tsx`

### DG-259 — Create product from catalog entry and organization starter products

Completed 2026-11-01. Roadmap item: [DG-259](/Roadmap/completed/DG-259-product-seeding/item.md).

**Shipped:** Create product from catalog entry and organization starter products: "Create product from this entry" on a catalog entry and "From catalog entry…" wherever New product… is offered make the folder, the bound product file and an Image asset from the entry's icon in three checked steps, refusing an entry already bound (POST /api/v1/products/from-catalog, createProductFromCatalog, contract 1.20.0); a product whose icon the Image check refuses shows its entry's built-in icon; the Public starter content seeds Analytics › Analytics Cloud (Answers Assistant, Analytics, Automation Service) and Data Integration › Data Integration Cloud, bound and iconed, once per tenant (starter group products, migration 061); the release catalog gains the analytics-cloud entry, delivered by a receipted startup correction or, for a converted catalog, by the starter seed. Evidence: everything landed on main; the last landing is 94d23ce3. gate --full on 47633d0f found 10 unit failures. Eight were stale menu pins, fixed by 94d23ce3. Two MCP pins were already fixed by later main commits. gate --full on 94d23ce3 was still running at retirement time. gate --db all on 47633d0f failed 4 suites: managed-document-kind, managed-template-import, managed-mcp-document-write and managed-free-personal. All four are in the folder-rules area (Components/Catalog refusals, free-form Personal) owned by the free-folders work DG-297 to DG-301. They are not in these items' files. The full browser walk on 47633d0f was still running. Product walk steps (productPageWalk, productEditWalk, productUsedInWalk) passed 90/0 on 6ab33a16.

**Planned vs delivered:** Create from a catalog entry runs as three steps, each its own transaction, instead of one transaction (owner 2026-10-31). The earlier separate fixture icon for Automation Service was superseded by showing the entry's catalog icon (owner 2026-10-31). The eight stale menu pins that gate --full on 47633d0f found were updated for "From catalog entry…" after "New product…" (94d23ce3).

**Known gaps:** The results of gate --full on 94d23ce3 and of the full browser walk on 47633d0f (which includes productFromCatalogWalk) are not claimed here.

**Where the code lives:**

- `server/managed/product-from-catalog.mjs`
- `server/managed/starter-product.mjs`
- `server/managed/starter-seed.mjs`
- `src/managed/product/`
- `src/managed/product-from-catalog.ts`

### DG-260 — Profile-kind foundation and the Projects slot

Completed 2026-10-26. Roadmap item: [DG-260](/Roadmap/completed/DG-260-profile-kind-foundation-projects/item.md).

**Shipped:** Projects exist as a profile kind: a folder plus a project file (one per folder, its name renaming the folder, the folder's own rename refused), created from the New menu in Personal › Documents or by an administrator in the fixed Public › Projects slot (migrations 047 and 048), with a project page (header, tabs, Form/Source, organizer, People with Make co-owner, the folder-scoped picker and upload), search fields, pins that follow its references, a Used in route, MCP project_list/get/create/set and spec_guide kind project; publishing the folder rewrites its references to the Public copies. Evidence: squash d1e654e4 on fd4d0ef7, pnpm gate --full green (344 s, stamped), managed-projects DB suite 10/10 with fail-without-fix proof for the rename and one-file refusals, earlier branch DB run (85 suites plus managed-store 22/22, 7/7) accepted by the supervisor, walk step 21p2 projectsWalk 184/184 (create, publish, Public page in organization Dark, organization Light and phone width).

**Planned vs delivered:** The reference picker gained a choose mode on DG-195's split ReferencePickerPanel rather than on the old dialog; the Home section page reads Folder.profile rather than the listProjects route (the DG-261 board replaces it); a reader of the publication alone gets a PublishedDocumentItem document and no ETag, and ProjectCard carries etag and permissions.setStage.

**Known gaps:** The products picker stays empty until the Products kind exists (DG-256).; The Releases picker offers every readable document, not only release-notes documents.; The Gallery adds images by upload only, not by picking existing images.; On phone width the page tabs wrap to two rows.; The pins assertion has no isolated fail-without-fix proof: the same references block validates and pins.; Public projects cannot hold contributors (folders in Public take co-owner grants only); raised before DG-262.

**Where the code lives:**

- `server/managed/`
- `src/managed/project/`
- `src/managed/profile/`
- `src/managed/reference-picker/`

### DG-261 — Projects board: Kanban, cards, filters, stage moves

Completed 2026-10-27. Roadmap item: [DG-261](/Roadmap/completed/DG-261-projects-board/item.md).

**Shipped:** Public › Projects opens the Kanban board (Planning, Building, Testing, Released, Archived behind Show archived) with the designed cards, Follow and Open on hover, server-side filters persisted per person, a Board/List switch, Mine overlaying the person's drafts, drag-to-stage for owner and co-owners published in one request with an optional Archive reason, project cards in the Explorer grid, the ::project directive and reference_search want: "project" (5e5d3a7b; Follow on the card and the page stepper made usable outside the form by DG-262, 623d3bc8). Evidence: pnpm gate --full green on 623d3bc8; walk steps projectsWalk, projectsBoardWalk and projectsPeopleWalk green (tag and product filter, drag, Mine, organization Dark and Light, phone stage tabs, Explorer grid card).

**Planned vs delivered:** Follow on the card arrived with DG-262's follows, so the item was retired with DG-262's landing instead of its own.; The page's stage stepper rendered read-only outside the profile form until DG-262 (623d3bc8) passed the editor's rights through; the board's drag was the only working move before that.

**Known gaps:** The page's stage stepper has no walk check of its own; only the board drag is walked (supervisor 2026-10-27).; Earlier logged gaps stand: server type declarations lack project among reference kinds, no settings window for ::project in the visual editor, no Home Projects tile in hosted mode, the Explorer grid matches only the first 100 projects per read and shows an old stage until reload, PDF print and Markdown zip of ::project not checked by hand.

**Where the code lives:**

- `src/managed/project/`
- `src/managed/stage-drop.ts`
- `server/managed/project-services.mjs`

### DG-262 — Project page flows: apply to contribute, owner transfer, follow, releases

Completed 2026-10-27. Roadmap item: [DG-262](/Roadmap/completed/DG-262-project-page-people-follow-releases/item.md).

**Shipped:** Project pages: apply to contribute with owner approve or decline in the inbox (one transaction with the co-owner grant), owner hand-over by the owner or an administrator, a suspended owner's Public project in the administrators' orphaned list, Follow and Unfollow on the page and the board card with inbox entries per release and stage move, the Releases tab from a release-notes document with Add release, and the MCP tools project_stage_set, project_apply, project_application_decide, project_follow and project_release_add (623d3bc8, 7af55674; gate --full green on both; DB managed-projects 22/22; walk projectsWalk, projectsBoardWalk, projectsPeopleWalk 76/76)

**Planned vs delivered:** ProjectCard gains following (nullable, required), which RS-23 contract section 4 does not list; Email for follows waits on DG-150 (owner decision 2026-10-26); Follow ships with inbox entries only

**Known gaps:** The first copy of a releases document into Public by folder publication sends no project-release inbox entry; project_release_add creates and attaches the releases document in two transactions; Follow and unfollow are not written to the audit log; The release parser does not skip fenced code blocks; Whether an administrator may approve applications to an orphaned project is undecided; Approving an application and changing contributors or owner save the project head unpublished; Removing a contributor has no confirmation; Add release appears only when a releases document is named; a board card infers membership from owner and session

**Where the code lives:**

- `server/managed/project-services.mjs`
- `server/managed/folder-services.mjs`
- `server/managed/mcp/project-tools.mjs`
- `src/settings/releases-from-document.ts`

### DG-263 — Projects seeding and pilot: Atlas as the first project

Completed 2026-10-27. Roadmap item: [DG-263](/Roadmap/completed/DG-263-projects-seeding-pilot/item.md).

**Shipped:** A new server's starter content puts Atlas on the Projects board as the first project: project file (software, released, tags platform and presales, links to the repository and the hosted instance), about document, a releases document written at build time from the About Atlas release notes in the contract §6 grammar, and the logo as an Image document, all published by the seeding administrator; a server seeded earlier receives it once (ecdce97e, migration 052). Evidence: pnpm gate --full green on ecdce97e; gate --db green on the 42 suites it touches directly; walk starterWalk, projectsWalk, projectsBoardWalk, projectsPeopleWalk 126/126 with the new Atlas-on-board checks.

**Planned vs delivered:** Releases come from RELEASE_NOTES (src/settings/release-notes.ts), not CHANGELOG.md: the only one is the R0/R1 engineering log without versions (supervisor decision 2026-10-27, overnight rule; owner confirms in DG-123).; The about text is PRODUCT.md §1's outcome paragraph, because the first paragraph says the platform is not yet deployed; one migration (052) widens the starter_deliveries key check by projects/.; The owner's fidelity review and the gallery screenshots moved to DG-123 (pilot acceptance); no gallery is seeded yet.

**Known gaps:** No gallery screenshots ship; pictures placed in src/settings/atlas-project/gallery/ seed with no code change.; pnpm image:managed and pnpm smoke:managed were not run on the branch (the release gate runs them).; The seeded logo also lists under the About Atlas document's Media, as every upload through the real service does.

**Where the code lives:**

- `server/managed/starter-project.mjs`
- `server/managed/starter-seed.mjs`
- `src/settings/release-notes-document.ts`
- `src/settings/atlas-project/`

### DG-284 — Premium workspace composition, navigation and identity

Completed 2026-11-01. Roadmap item: [DG-284](/Roadmap/completed/DG-284-premium-workspace-composition/item.md).

**Shipped:** Premium workspace composition, navigation and identity: the pure pane solver with requested and effective layout apart, named document modes, measured tabs and the phone tab switcher, one heading index shared by the Web section menu and the Pages Contents, reading anchors across Web and Pages, the Pages fit and page controls, scrolling document tables, title-only search with merged title hits, identity rows and search states, and the modal-underlay invariant. Evidence on wp/batch-fixes-2026-11-01 at a26f5d4d: walk steps workspaceCompositionWalk, workspaceSearchWalk and workspaceUnderlayWalk passed alone on c6303734 (190 of 191 checks, the one failure being workspaceReadingWalk); workspaceReadingWalk passed alone on a26f5d4d (25 of 25 checks, 2026-11-01T14:42Z); the DB suites managed-search and managed-comment-search passed in the gate --db run of 2026-11-01T11:41Z; gate --full pending, runs once at the end of the batch.

**Planned vs delivered:** The last reading gap needed one product fix: when Pages split an include over a page break into one piece per page, the Pages Contents listed the include's title without its chapters; it now reads every piece (d6fa93f5, unit test scripts/tests/indexed-contents.test.mjs fails without it). Three walk measurement fixes: the Pages heading check reads h1 to h6, as the pages draw a heading two levels below its marks (e43df09b); the Contents level check reads where an entry's words start, since the design system indents with padding (d6fa93f5); the phone section tree is measured after the menu's 95 percent zoom-in ends (a26f5d4d, which also reverts the unneeded 4e79414c).

**Known gaps:** Visual and craft finish of these surfaces stays with DG-285. scripts/check-view-mode.mjs and the legacy tests/*.mjs scripts still click the old direction and node-style radios (no gate runs them; listed, not changed). The full batch walk, gate --full and the full DB run happen once on the merged batch.

**Where the code lives:**

- `src/shell/`
- `src/managed/`
- `src/documentation/`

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

### DG-310 — Instant tab switch for hosted documents

Completed 2026-11-02. Roadmap item: [DG-310](/Roadmap/completed/DG-310-instant-tab-switch/item.md).

**Shipped:** Switching between open hosted document tabs keeps the shell (sidebar, tab strip, top bar) mounted, shows each tab's last document at once from memory with no loading cover and no revision or snapshot re-read (the follower checks the head in the background), and restores each tab's lens, place, canvas camera per lens and drill-down, and selection (2484cddc, fixes 707eb9ef, 2edc027b, d3eaaaa8; walk step instantTabSwitchWalk green in the central walk on 465b2ac8, 2026-11-02, after 73b77cdf gave it a window of its own).

**Planned vs delivered:** Embed views on a tab shown again reuse their resolved references instead of reading them again (707eb9ef); presenting keeps the workspace camera through the per-tab camera store (d3eaaaa8).

**Known gaps:** Per-tab undo history and keeping every tab's page alive in the background stay out of scope (owner's instant-switch choice, 2026-11-01).

**Where the code lives:**

- `src/managed/remembered-documents.ts`
- `src/interaction/tab-camera.ts`
- `src/shell/mode-store.ts`
- `src/managed/document-view.tsx`

### DG-311 — Product page fits the shared layout; icon and asset pickers fixed

Completed 2026-11-02. Roadmap item: [DG-311](/Roadmap/completed/DG-311-product-page-fits-the/item.md).

**Shipped:** Product page fits the shared layout: its folder trail is the top bar's (the same as a document's in that folder, compact with the whole path on hover when nested), the Form/Source switch sits in the toolbar centre, Edit product and Copy reference are gone, and the name is a document's title. In edit mode the header icon opens a menu: Choose from catalog… (defaults.icon takes catalog/<vendor>/<entry>, read back as iconCatalog; contract, server checks, PUT …/defaults and MCP accept it), Upload image… (SVG only, as a product icon is an SVG Image asset) and Remove icon. Documentation and illustration have New… beside Choose… (makes the file in the product folder, sets it as the default, opens it in its own tab). Product and project rows in the tree, tabs, lists and search draw their icon in a 16 px box; links on product and project pages go through the shared link layer; Details › Products names each product with its logo. Uploads on product and project pages work: the image-asset promote takes a product or project file as its source when the picture is the caller's own unexpired upload staged there (checked in the read and again in the writing transaction; reader, other person's, expired or elsewhere staging one 404, copy 409, other kinds 400, Markdown checks unchanged), and a saved product or project file re-reads its folder so the sidebar row shows the new name and icon. A fact's name field shows the label and writes the key (design review M8). Page view keeps its laid-out pages across a tab switch. Evidence: main 553068b2 (supervisor LAND, independent review PASS), with 0d143752 (row icons, link layer, Details › Products) and 0d6f12ff (Page view tab fix) before it; pnpm gate green; DB suites managed-products 17/17, managed-image-promote 12/12, managed-image-asset 19/19, managed-mcp 28/28, managed-projects 23/23; the new promote subtest goes red with 400 when the old kind check is restored and the managed-folder-reload unit test red without the put-in-place; walk steps productTreeWalk, productPageWalk, productEditWalk, productUsedInWalk and projectsWalk pass in light, dark and at phone width (projectsWalk on a rerun alone after a start-up fetch failure).

**Planned vs delivered:** The owner's review of 2026-11-02 added the shared link layer on product and project pages and tree-sized row icons; the walk found that product and project uploads had failed since DG-260 (the promote took only Markdown sources), fixed here under supervisor decision A, that a product icon must be SVG, and that the sidebar row kept a stale icon after a save.

**Known gaps:** Presentation New… waits on DG-227: no presentation can be made from a product yet.; The top bar's crumbs are plain text, as on every page (the shared trail).; Follow-up N1: no test covers the promote's re-check inside the writing transaction; it needs a clock seam.

**Where the code lives:**

- `src/managed/product/`
- `src/managed/project/`
- `src/managed/profile/`
- `server/managed/image-asset-services.mjs`

### DG-319 — Tags on every asset

Completed 2026-11-07. Roadmap item: [DG-319](/Roadmap/completed/DG-319-tags-on-every-asset/item.md).

**Shipped:** Free-text tags on every document and folder (projects and products through their folder): editor with suggestions in the details panel, tags on Explorer cards and rows, an Explorer tag filter, a tag: search term, tags carried into Public publications, MCP tools tags_get/tags_set/tags_suggest, and tags in the nightly backup (d770476c5, 8f13bca7b, 6d869cf1c; pnpm gate green, managed-tags 9/9, managed-mcp, managed-projects, managed-folder-publications, managed-backup, managed-db-roles, managed-facts-reads, managed-listing-cost DB suites green, walk step itemTagsWalk passed)

**Planned vs delivered:** Existing project tags became folder tags; the phone Explorer shows the first tag plus a +N count instead of every chip; Backup export gained an optional tags section (tags/tags.json) and atlas_backup column grants on document_tags and folder_tags; the live check after release moved to DG-123

**Known gaps:** No tag filter in the Explorer columns view; A single shared document shown outside its folder may show no tags; Proposals from a private copy do not carry tags; The project-search prefilter does not fold diacritics; No MCP tool dedicated to tag search; A tagged folder with no live documents is exported by ID only in the backup; No row in the data-handling document for tags; No image build or smoke run; full walk and full DB run left to the supervisor proof on merged main

**Where the code lives:**

- `server/managed/repositories/tags.mjs`
- `server/managed/routes/tags.mjs`
- `server/managed/mcp/tag-tools.mjs`
- `server/managed/backup-export-services.mjs`
- `src/managed/`

### DG-322 — Design area high-fidelity prototype

Completed 2026-11-11. Roadmap item: [DG-322](/Roadmap/completed/DG-322-design-area-prototype/item.md).

**Shipped:** An interactive prototype of the Design area overview, theme editor, story design editor and design picker, built from real brand-ui components on fixture data, approved by the owner and the design critic; it is the reference the built Design screens were checked against (findings docs/findings/DG-322-design-area-prototype.md; landed on main in ae9cd25e8).

**Planned vs delivered:** The built editors draw drafts on the draft page in Personal, not inside Design as the prototype does (owner decision 2026-11-10, recorded on DG-327).

**Known gaps:** None.

**Where the code lives:**

- `src/design/`

### DG-422 — Phone header for document pages (RS-32 v2)

Completed 2026-11-23. Roadmap item: [DG-422](/Roadmap/completed/DG-422-phone-header-v2/item.md).

**Shipped:** On a phone a document page shows one bar: Menu (opens the sidebar sheet), the document's name in bold with no crumb, the bare Edit pencil and More (Export inside); the sheet lists the open tabs (Home excluded, the shown one current, each closable) and holds feedback, notifications and theme; choosing a tab or opening a document puts focus on the workspace; wider windows are unchanged (73ff30a1, 35495a72, 8e31544d; pnpm gate green on each; walks explorerWalk, workspaceCompositionWalk, storyPageReaderWalk green; non-builder reviewer PASS on all three milestones, milestone 1 on the re-shot after 8e31544d)

**Planned vs delivered:** The phone has no tab strip at all: the workspace is no tab's panel there, so opening a document focuses the workspace instead of a tab; The lightbulb inside the open sheet draws no floating copy of itself (it looked plated); modalCovers in src/feedback/modal-watch.ts

**Known gaps:** Left as is on a phone: the bar's hairline stripes, the missing hairline under it, its 56 px height (target 48), a diagram's flow-animation pause icon and a document's view switch beside the pencil; the reader keeps its back arrow and presenter button, so its title truncates sooner; The sheet's top-right control collapses the sidebar rather than closing the sheet; no target draws the sheet

**Where the code lives:**

- `src/shell/`
- `src/feedback/`

### DG-454 — One asset bar for every asset view

Completed 2026-12-02. Roadmap item: [DG-454](/Roadmap/completed/DG-454-one-asset-bar-for/item.md).

**Shipped:** Document, diagram and story views share one asset bar with breadcrumb, state, view switch and action slots; Edit, comments and Export are bare icon buttons with the name and shortcut in the tooltip, and the story bar shows the same folder breadcrumb as the other kinds (main feb93200).

**Planned vs delivered:** The folder breadcrumb is plain text, not clickable, and does not end with the asset's name (owner decision 2026-11-24)

**Known gaps:** None.

**Where the code lives:**

- `src/shell/`

### DG-482 — Search modal: frame, results and preview

Completed 2026-12-01. Roadmap item: [DG-482](/Roadmap/completed/DG-482-search-modal-frame/item.md).

**Shipped:** Cmd/Ctrl+K opens one search window: question row, kind tabs with counts, ranked rows with part and snippet evidence and owner avatar, a preview with cover, part sheet or slide, outline and actions; the old command palette is gone (f02c1d19). The Home library filter and the explorer tree filter narrow in place with the window's matches and order (f562140b; full gate green, searchModalWalk, fullTextSearchWalk and commentSearchWalk green on f562140b; 2 px comparison against measurements.json at 1440x900, light and dark, all measures at 0 px)

**Planned vs delivered:** Four fix rounds; the fourth was granted by the supervisor for a walk timing race and an unreproduced toolbar Escape failure (toolbarsWalk red once in two lead runs, green in four other runs including base; not root-caused); The preview outline shows the answer's parts (up to 3) plus '+n more'; no route lists a document's full parts; Evidence row 58 px; contract 4 line 108 says 54; the build spec governs, contract 4 amended; Owner decision 2026-12-01 (Filter in place): the Home library filter and the explorer tree filter keep narrowing their list in place instead of opening the window; the old hosted search and its 30 s shared cache are gone

**Known gaps:** Folder rows and catalog-entry search are no longer reachable through Cmd+K; 'Used in N' and the full outline need contract-3 server fields; Overlay blur comes from the ui package and is not the build spec's; 'Element outlined' is not drawn for drawing-figure hits; Snippet marks are fill-only per the build spec (WCAG 1.4.1 note for the owner); No walk step types into the Home library filter; the story thumbnail route answered 503 in the walk (the preview falls back to the card sketch), not compared with base

**Where the code lives:**

- `src/shell/search-modal/`
- `src/managed/full-text-search.ts`
- `src/home/browser-model.ts`

### DG-483 — Search modal: tags, time range and scope filters

Completed 2026-12-02. Roadmap item: [DG-483](/Roadmap/completed/DG-483-search-modal-filters/item.md).

**Shipped:** The search window narrows results by area (In), by tags (a chip with counts, tags shown on the preview) and by time, chosen on a bar-chart timeline with range handles, quick ranges and an Updated or Created switch (main d47831cb).

**Planned vs delivered:** The timeline's range handles sit below the bars, not over them (owner decision Handles below bars)

**Known gaps:** The server's timeline and tag facet counts are corrected in DG-514; until then a client stopgap in src/shell/search-modal/kept-timeline.ts keeps the timeline steady

**Where the code lives:**

- `src/shell/search-modal/`

### DG-484 — Search modal: Open and Open tab, landing on the first finding

Completed 2026-12-02. Roadmap item: [DG-484](/Roadmap/completed/DG-484-search-open-and-open-tab/item.md).

**Shipped:** A search result opens two ways: Open shows the asset in a tab, closes the search and lands on the first finding with the found words marked and a find bar (n of m, previous, next, clear); Open tab adds the asset as a background tab while the search keeps its question, selection and scroll, marks the row and announces the count; links carry find= and land the same way. Landed a27b7001 (main 7825cd91); walk steps searchOpenFindingWalk, searchOpenTabWalk and searchFindLinkWalk green light and dark (2026-12-01 22:07); 2026-12-02 night proof green on main (6bec6c14).

**Planned vs delivered:** Stories land on the slide without marks: the scene text sits in a shadow root and the story player drops find= from the address; the Escape order on a story is proven by unit tests only. Both gaps and the story board's tooltip closing on the marks' Escape moved to DG-520.; The preview's Open tab button stays an outline button against the ui-controls rule's no-outline-buttons line; owner decision 2026-12-02 (Keep the outline), recorded as an exception in .claude/rules/ui-controls.md.

**Known gaps:** Search marks and the hover-tooltip Escape order on stories (DG-520).

**Where the code lives:**

- `src/shell/search-modal/`
- `src/shell/find-marks/`
- `src/shell/pending-finding.ts`
- `src/routes/use-hash.ts`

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

### DG-486 — Search: comments in the ranked list

Completed 2026-12-02. Roadmap item: [DG-486](/Roadmap/completed/DG-486-search-comments-ranked/item.md).

**Shipped:** Search finds comment threads with the same words, spelling correction and fallback ladder as documents (contract 2), on its own index (migration 129, partial GIN expression indexes) and its unchanged comment policy; the answer's comments carry the anchored part, marked snippet ranges, thread link, stage, corrected/missing words and the document's folder (null when the caller cannot read it); the search window lists them in a Comments section after assets and catalog, with folder path, the whole thread in the preview (matched entry marked), Open and Open tab landing on the thread; MCP find takes comments: true (contract 1.65.0 / 4.31.0). Landed as 06aea88b (phase A: gate green 1346 s, DB managed-comment-search 1/1, managed-mcp-comments 9/9) and a05c3298 (phase B: gate green 519 s, walk searchCommentsWalk, catalogChooserWalk, iconBrowserWalk passed).

**Planned vs delivered:** MCP asks for comments only with comments: true; no kind comment value, which would have pushed tools/list past its 61,440-byte budget (61,435 modern / 61,265 classic as shipped).; Contract 4 section 5 'a comment shows the thread' read as: the preview loads the whole thread through the comments panel's existing route after the 120 ms settle and marks the matched entry; the matched entry alone is the fallback while loading, on refusal or when the entry is gone (supervisor decision, option 2).; Added after planning: folderId on each comment hit (folder.read over the facts the thread's access already loaded, no extra read) so comment rows draw the folder path like asset rows; no Copy link and no Show in folder for comment rows.; The walk step is searchCommentsWalk, step 24g (DG-520 took 24f).

**Known gaps:** Search highlights are faint in the dark theme (pre-existing, all search highlights, not only comments); follow-up to be allocated by the supervisor.; At phone width the preview is hidden but the thread read still runs, as the cover read does for asset rows.; tools/list has 5 bytes of headroom under its budget after this item.

**Where the code lives:**

- `server/managed/comment-search.mjs`
- `server/managed/read-services.mjs`
- `server/managed/mcp/`
- `server/managed/migrations/129-comment-search-vector.sql`
- `src/shell/search-modal/`

### DG-487 — Home reads: recent work kept on the server

Completed 2026-11-30. Roadmap item: [DG-487](/Roadmap/completed/DG-487-home-recent-on-server/item.md).

**Shipped:** Home's recently opened list comes from the server (GET /api/v1/me/recent, listMyRecent, migration 114), the same on every device: asset views and revisions filtered to what the person may still read, assistant edits marked with whether the person has seen them, images and brand templates never listed (owner decision 2026-11-30); MCP activity verb recent with kind and by (tool contract 4.18.0); Home, the command palette and the reference picker read it, and the browser-stored list and its storage name are gone.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** The four Home walk steps ran on the pre-rebase head e513cd75 (35/35), not again after the rebase onto stack12, which changed only version comments and generated MCP references.

**Where the code lives:**

- Not recorded.

### DG-488 — Home reads: what needs you and what changed since your last visit

Completed 2026-12-01. Roadmap item: [DG-488](/Roadmap/completed/DG-488-home-needs-and-since/item.md).

**Shipped:** Two server reads for Home, each reachable through the MCP inbox verbs needs and since. The first lists what waits on the person, one row per cause, and a row leaves only when its cause is done. The second lists what changed around the person since their last visit to Home, and the last-visit mark is stored on the server (migration 118, contract 1.44.0).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Struck by the findings: the design-major kind, dismissing a row, folder shares in Since (no grant time), product follow. Row facts the reads lack (template version step, folder sharer, move to Released, product update second line) move to DG-502. Only Home in the browser moves the last-visit mark (owner exclusion home-mark).

**Where the code lives:**

- Not recorded.

### DG-489 — Home page: hero, slots and hairline seams

Completed 2026-12-01. Roadmap item: [DG-489](/Roadmap/completed/DG-489-home-page-frame/item.md).

**Shipped:** Home is one page of slots under a shorter hero: the search field, Continue cards with the Earlier list, New in Public, and a side column with Needs you and Since your last visit, joined by the hairline elements, with their own loading, failed, quiet and narrow states. The Library and Folders bands, the folder tiles and their menu, and the fingerprint covers are gone; cards draw the real cover. On a phone, Home's inbox links open the sidebar sheet and its bell. Landed as 709c379d (stack29, main d0a8d931).

**Planned vs delivered:** Against the state images: the hero drawing still bleeds below the hero (today's HeroWelcome kept); the shell's Home header row stays; at 820 wide Continue shows two cards per row, not three. Rows with no state image use a plain who-did-what line; the row details the reads lack moved to DG-502.

**Known gaps:** The whole browser walk on merged main is the supervisor's proof run; on the landing tree the supervisor ran the home walk steps (five home*Walk plus beaWalk, keysWalk, parityWalk, readerOpenWalk), the fast gate and eight DB suites, all green. The pnpm dev check at 1440x900 was against a fresh database, so most slots showed their empty state. Loading the story cover lazily from Home is not possible while asset-cover.tsx is imported statically elsewhere.

**Where the code lives:**

- Not recorded.

### DG-490 — Covers for documents and stories

Completed 2026-11-30. Roadmap item: [DG-490](/Roadmap/completed/DG-490-home-covers/item.md).

**Shipped:** Documents and stories show their own cover on Home, in the Explorer grid and in tab previews, through one AssetCover component: a document cover drawn from its title, kind and document design colours with no render-service call, a story cover from its first slide (the real scene picture when visible, a sketch otherwise), colours from the design and the theme only. Landed as e7c74e73.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** The search-preview cover moved to DG-482 (search modal), which reuses AssetCover; the search modal did not exist yet.; The scene-picture path of a story cover was not exercised: the render service is off in the throwaway walk server.

**Where the code lives:**

- `src/home/asset-cover.tsx`
- `src/home/asset-cover-model.ts`

### DG-491 — Home for a new user: start here, examples and setup

Completed 2026-12-19. Roadmap item: [DG-491](/Roadmap/completed/DG-491-home-new-user/item.md).

**Shipped:** Home for a new user: Start here (three ways in: Connect an assistant opens Settings on the MCP tab, Browse templates, Import a file, as gray plates), See what good looks like (one example per kind from Public's Examples), Get set up (four steps from server facts, GET /api/v1/me/setup, hidden per person with POST /api/v1/me/setup/hide, migration home-setup), Shared with you and Active projects; New in Public as a three-row list for a new user; the orphaned-folders row opens the Users tab. MCP: inbox verb setup (getMySetup, contract 5.15.0, API 1.113.0); hiding the list excluded as family home-setup-hide (owner 2026-12-01).

**Planned vs delivered:** Delivered as planned.

**Known gaps:** None.

**Where the code lives:**

- `src/managed/home`
- `server/managed/home-setup-services.mjs`
- `server/managed/routes/home-setup.mjs`

### DG-492 — Home for a reader: featured lead, continue reading, products

Completed 2026-12-01. Roadmap item: [DG-492](/Roadmap/completed/DG-492-home-reader/item.md).

**Shipped:** A person who owns no document but has read something gets the reader's Home: New in Public first, Continue reading (at most four rows of kind, title and owner, ending in "Updated since you read it" when the publication changed since their last read, else the date of that read, with All recent), and Products (the first five products in sidebar order as hairline-corner tiles, icon inline with the name, with All products opening Public, Products; absent on a server with no product). The change mark comes from the one recent read. Landed as 784d558f (land/stack33 over DG-508, DG-503 and DG-507).

**Planned vs delivered:** Against state image 03: no announcement row and no wide featured lead card yet; the readers' wide featured card moved into DG-494, which owns the featured data (lead ruling 2026-12-01). The "All ..." links are text-foreground (shared slot link). Long names truncate in product tiles.

**Known gaps:** The "Updated since you read it" mark is proven by the walk step homeReaderUpdatedSinceWalk, not shown in the dev-check screenshots (the seeded reader had re-read it). The whole browser walk on merged main is the supervisor's proof run; the supervisor ran DG-492's gate, DB suite and both reader walk steps on the landing tree 784d558f.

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

### DG-494 — Featured publications and the announcement line on Home

Completed 2026-12-02. Roadmap item: [DG-494](/Roadmap/completed/DG-494-home-featured-and-announcement/item.md).

**Shipped:** An administrator features up to two Public publications (Feature on Home and Stop featuring in the item menu, refused beyond two; PUT /api/v1/admin/home/featured, read by everyone through GET /api/v1/home/featured, a withdrawn publication or one that left Public dropped). New in Public shows them first with Featured in the primary text colour before the kind. An announcement can be marked to show on Home until a date, without email; it is one dismissible line above Continue, dismissed per person (GET /api/v1/home/announcement). MCP tool admin_home_featured for administrators (contract 4.30.0, API 1.64.0); announcements keep no MCP tools. Migrations 127 and 128. DB suites managed-home-featured and managed-home-announcement; walk steps homeFeaturedShownFirstWalk, homeFeaturedWithdrawnWalk, homeAnnouncementDismissWalk. Landed as 18f5e08a.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** The dismissal is sent in the background, so a reload within moments of Dismiss can cancel it and the line comes back (a keepalive request would close it). Only the default pack's theme was checked in light and dark; other organization packs' themes were not.

**Where the code lives:**

- `server/managed/home-featured-services.mjs`
- `server/managed/routes/home-featured.mjs`
- `server/managed/announcement-services.mjs`
- `src/managed/home-featured-menu.ts`

### DG-495 — Your published work on Home

Completed 2026-12-02. Roadmap item: [DG-495](/Roadmap/completed/DG-495-home-published-work/item.md).

**Shipped:** Home's side column shows Your published work: the person's three most-viewed publications in the last 30 days, each with views by people, MCP reads, open comments and where it is used (a zero figure left out), read from GET /api/v1/me/published in one bounded query per figure; Statistics opens Settings on Activity; absent for a person with nothing published. The read stays off MCP (exclusion home-published, owner 2026-12-01); images and brand templates are listed beside every other kind (owner 2026-12-02). DB suite managed-home-published, walk step homePublishedWorkCountsWalk.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** Only the neutral pack's theme was checked in light and dark; other organization packs' themes were not.

**Where the code lives:**

- `src/managed/home/published-slot.tsx`
- `server/managed/routes/home-published.mjs`

### DG-502 — Home row details the reads do not carry yet

Completed 2026-12-01. Roadmap item: [DG-502](/Roadmap/completed/DG-502-home-row-details/item.md).

**Shipped:** Home rows carry the facts the reads lacked: a template update names its version step (major, minor or patch) against the template's previous publication; a folder shared with the person appears in Since your last visit with its sharer and time (migration 122 adds folder_grants.created_at and granted_by; earlier grants keep no time, a role change keeps the first time); a project update names the stage it moved to; a product update shows the release note's title as its second line. The inbox needs and since MCP verbs carry the same fields (MCP 4.26.0, API 1.58.0).

**Planned vs delivered:** A folder share shows only when its sharer is known: grants written by provisioning, starter content, profile saves and recovery carry no sharer and never appear, so a person's own automatically created folders do not read as shared with them.

**Known gaps:** None.

**Where the code lives:**

- `server/managed/home-since-services.mjs`
- `server/managed/home-needs-services.mjs`
- `server/managed/migrations/122-folder-grant-time.sql`
- `src/managed/home/page-model.ts`

### DG-508 — Shared mark in Personal

Completed 2026-12-01. Roadmap item: [DG-508](/Roadmap/completed/DG-508-personal-shared-mark/item.md).

**Shipped:** Personal marks what others can open: one shared mark on a folder or item shared on itself, +N for an item with people of its own inside a shared folder, and the explorer header says Shared with N; folder and document listings (HTTP and the five MCP listing tools) carry an optional sharing summary for whoever may change the item's sharing (contract 1.51.0, MCP 4.22.0). Landed as 8cc30aad on main (stack34, supervisor's landing gate and walk).

**Planned vs delivered:** Group names are never shown (no local store, one directory call per group); groups count only in the people total.; Names are the item's own grants first, then inherited ones, in stored grant order, not the order people were added.

**Known gaps:** displayNames throws above 200 ids and nameSharing swallows that, so names silently disappear on a page of more than 100 shared items; counts stay.

**Where the code lives:**

- `server/managed/`
- `server/managed/mcp/`
- `src/managed/`

### DG-514 — Search: timeline and tag facets counted before the date range and per kind

Completed 2026-12-02. Roadmap item: [DG-514](/Roadmap/completed/DG-514-search-timeline-and-tag/item.md).

**Shipped:** The search answer's timeline and tag counts are counted before the date range, whichever ladder stage answers, and per kind (timeline.byKind, at most 64 kinds), so the search window's bars stay put while the range moves and sum to the open kind tab's count; find returns the same values to agents (API 1.63.0, MCP 4.29.0). Landed as ad792ef2 (36dca105); supervisor gate on 36dca105: 1289 unit tests, typecheck, UI audit green; DB managed-search-ranked 4/4; walk searchTimelineWalk and searchTagsWalk green.

**Planned vs delivered:** The DG-483 client stopgap src/shell/search-modal/kept-timeline.ts is deleted; the window now picks the open tab's series with timelineOfTab, and a test fails if a client timeline cache returns. The DC-04 known-gap line naming that stopgap is superseded by this increment.; find's tool text kept main's wording to stay inside the default tools/list budget; the per-kind explanation lives in the guide and docs/managed-mcp.md.

**Known gaps:** With more than 64 kinds in one answer the per-kind series no longer add up to the totals (accepted by the review as an edge case beyond today's kinds).

**Where the code lives:**

- `server/managed/`
- `src/shell/search-modal/`
- `schema/`

### DG-516 — Search modal: catalog and icon pickers search through the modal

Completed 2026-12-02. Roadmap item: [DG-516](/Roadmap/completed/DG-516-search-catalog-icon-pickers/item.md).

**Shipped:** The catalog entry and icon choosers open the search window (landed f3f957ca; gate green 502 s; walk catalogChooserWalk + iconBrowserWalk 35/35 on c67d0a5b). They cover a new product from a catalog entry, a product's icon, an element's icon, and an element identity that names catalog entries only. Catalog entries are ranked as the palette ranks them and grouped by vendor while nothing is typed; icons appear as a named glyph grid with a vendor select and Recent first, navigated with the arrow keys. The client reads /api/catalog/all; MCP n/a.

**Planned vs delivered:** Milestone 1: the contract names a browser read (/api/catalog/all) instead of a server reference search answering catalog entries and icons (decision Q1).; The modal takes its own catalog source, not insert mode, and shows no tab row; Escape clears the query first; a click chooses at once.; Milestone 2 reworded: the insert pickers keep their own Catalog and Icons views (decision Q3).; The reference picker's catalog-only identity mode and its workspace switch were removed as dead code once their callers moved.

**Known gaps:** The insert pickers (authoring aids, visual-editor panel) keep their own Catalog and Icons views and search (decision Q3, no item allocated).; Below 901 px the catalog chooser hides its preview, as the search window's other previews do.

**Where the code lives:**

- `src/shell/search-modal/`
- `src/managed/reference-picker/`
- `src/catalog/icon-grid.tsx`

### DG-517 — Search: arrow keys keep the selected row in view

Completed 2026-12-02. Roadmap item: [DG-517](/Roadmap/completed/DG-517-search-arrow-keys-keep/item.md).

**Shipped:** In the search window, ArrowUp and ArrowDown scroll the result list by the least that keeps the selected row fully visible (nearest edge, no smooth scroll); the first row of a group also shows its heading and the first group returns the list to its top; pointer hover never scrolls, and Open tab's kept scroll position is unchanged. Landed 6075cadb; unit test search-modal-scroll.test.mjs with fail-without-fix proof; walk step searchKeyboardScrollWalk green light and dark (255 s, base fdab9801); supervisor gate on the landing green.

**Planned vs delivered:** Home and End are not routed to the list: they stay caret keys in the question field per RS-38 contract 4 section 9 (supervisor ruling 2026-12-02); the goal's Home/End is read that way, and the scroll effect follows any keyboard selection if a later contract row routes them.

**Known gaps:** Home and End moving the selection to the first and last row (not in the contract's key table).

**Where the code lives:**

- `src/shell/search-modal/search-modal.tsx`

### DG-520 — Search marks on a story, and one Escape closes the board's hover tip and clears them

Completed 2026-12-02. Roadmap item: [DG-520](/Roadmap/completed/DG-520-search-marks-on-story/item.md).

**Shipped:** Search marks reach a story: a hit opened on a story marks the found words inside the slide (open shadow roots, the slide's own highlight sheet), the story player keeps the address's find words as it moves between scenes, a find-only address change no longer remounts the story, and on the story board one Escape closes the hover tip and clears the marks (owner pass-through ruling 2026-10-25); landed as 097e4d92, landing gate green on 87532353, walk storyKeyboardWalk plus searchStoryFindWalk 25 of 25 green light and dark

**Planned vs delivered:** Milestones 3 and 4, then the title, description and Goal, were reworded from 'the tooltip outlives the Escape' to the owner's pass-through ruling (supervisor decisions 2026-12-02, old wording in log.md); A selected scene beneath the board's hover tip still takes the tip's Escape first (takeKey in the layer stack); storyKeyboardWalk's route-map title locator now names the map's own heading, since the map's live slide previews carry headings in open shadow roots

**Known gaps:** Every marks recount scans the whole asset for open shadow roots (querySelectorAll of every element), a known performance gap on very large diagrams; no item allocated (supervisor decision 2026-12-02)

**Where the code lives:**

- `src/shell/find-marks/`
- `src/story-player/`
- `src/shell/layer-stack.ts`
- `src/routes/find-param.ts`

### DG-524 — Search modal: locked and identity reference pickers

Completed 2026-12-02. Roadmap item: [DG-524](/Roadmap/completed/DG-524-search-locked-identity-pickers/item.md).

**Shipped:** The element edit modal's identity picker (Change…) finds diagrams, components and products through the server's reference search with the edited diagram as target, so the diagram itself and every document that includes it are never offered; catalog entries stay local; the search is debounced, newest wins, gives up at the picker's deadline and says loading and failure once in its result area; the picker's old search (searchPicks) is gone, an empty kind view lists the person's lists and the Catalog view searches the catalog locally (landed as 8b11b367; gate green 534 s, 329 unit files; DB suite managed-subject-key-migration green; walk elementEditIdentityWalk and elementEditProductIdentityWalk 36/36, earlier six picker steps green)

**Planned vs delivered:** Pickers locked to a folder (product draft, project pick) keep their own complete title search of their loaded folder by recorded decision (supervisor 2026-12-02, log decision Q2) instead of the server's reference search; milestone 2 was reworded to that decision; Behaviour change: the identity picker used to leave out nothing (it opened with no document); it now leaves out the edited diagram and every document that includes it (lead fix after the walk caught it, test element-edit-identity-target)

**Known gaps:** No search by words inside a product or project picker; a lock argument on the reference search would add it (contract and MCP); The element edit modal's add-node chooser still opens with no document, so the search window it hands over to sends no target and can offer an includer of the open diagram (new follow-up item)

**Where the code lives:**

- `src/managed/reference-picker/`
- `src/interaction/element-edit-modal.tsx`

### DG-527 — Search highlights readable in the dark theme

Completed 2026-12-18. Roadmap item: [DG-527](/Roadmap/completed/DG-527-search-highlights-readable-in/item.md).

**Shipped:** Every highlighted word in the search window (row titles, document evidence, comment snippets, the thread preview) draws its text in the highlight foreground token on the highlight fill, so it reads at 4.5:1 or better in light and dark. Evidence: 72a983a781 on wp/packages-2026-12; walk searchModalWalk and searchCommentsWalk 92/92 (2026-12-18, load 10.8); unit search-evidence-mark-ink 3/3 with fail-without-fix proof; lead's checks on landing: words, tsc, eslint, prettier, planning, audit-ui 0.

**Planned vs delivered:** One class changed on the search-window mark (text-inherit to text-highlight-foreground); the find bar, editor find highlights and sidebar and popover bold matches were left as they were, as planned. The whole unit suite and full walk were not run for this item; the proof is the two walk steps, the unit test and the lead's static checks on the landed head.

**Known gaps:** None.

**Where the code lives:**

- `src/shell/search-evidence.tsx`

### DG-579 — How to build with Atlas

Completed 2026-12-07. Roadmap item: [DG-579](/Roadmap/completed/DG-579-how-to-build-with/item.md).

**Shipped:** Every Atlas install carries the How to build guide: a newcomer sees it once on the first workspace visit, anyone reopens it from the sidebar above Reviews, and each asset kind and diagram format has an example with a copyable prompt for a connected agent. Evidence: walk steps howToBuildWalk, craftProofWalk, inviteWalk and honestLoadingWalk green on 2026-12-08, and the database suites managed-how-to-build-upgrade, managed-home-needs-since and managed-better-auth green.

**Planned vs delivered:** The last milestone asked for the release itself. It now names what this item proves (the guide is in the application build, and the database upgrade from the previous release keeps Home for returning people); publishing belongs to the release run.

**Known gaps:** The upgrade of the packaged image from 0.1.0-rc.4 runs with the release, not here. The chart examples are a first version, accepted by the owner as good enough for now.

**Where the code lives:**

- `src/how-to-build/`
- `server/managed/home-since-services.mjs`

### DG-580 — Create window: the live sheet

Completed 2026-12-08. Roadmap item: [DG-580](/Roadmap/completed/DG-580-create-window-the-live/item.md).

**Shipped:** One Create window for diagram, document, story, whiteboard and chart: a person picks a picture, sees the real result drawn beside it, names it there and creates it. 18 steps of the hosted browser check passed on the branch; createDialogWalk and createTemplateWalk passed again on the final product code (33/33, 2026-12-08).

**Planned vs delivered:** The gallery offers 38 chart forms, not the 41 marked buildable: the sheet does not draw a donut, a key figure or a filled map.; Create pressed while the window still loads is kept and creates when loading ends, if nothing was changed and nothing else is missing.; A chart made from sample numbers is headed by its name instead of the sample's computed headline.; The note 'PDF prints Plain for now.' (owner decision in DG-329, round 3) is gone, because the PDF is printed in the document's published design.; The pack test kit is 2.0.0: five names of the removed pickers are gone.

**Known gaps:** Not checked on a real phone: the on-screen keyboard was simulated in the browser.; Several chart forms say little with the one shared example table (candlestick, pie, treemap, funnel, unit chart).

**Where the code lives:**

- `src/home/create-dialog.tsx`
- `src/home/create/`
- `src/shell/dialog-shell.tsx`
- `src/chart/chart-create-model.mjs`

### DG-614 — Dialog footer buttons follow the controls rule

Completed 2026-12-19. Roadmap item: [DG-614](/Roadmap/completed/DG-614-dialog-footer-buttons-follow/item.md).

**Shipped:** Every shared-shell dialog draws Cancel, Close and its extra footer actions as gray plates, never outline buttons; the held folder-publish confirm is a plate too; the focused accent button's indicator was measured in Light and Dark and kept (walk dialogShellWalk 149/149, craft review PASS)

**Planned vs delivered:** The held-primary option was renamed to secondary instead of removed: one caller existed (folder publish held by an unfinished story), lead ruling 2026-12-19; Focus ring kept unchanged: the olive contour meets 3:1 in Light (8.70 page, 9.08 card), the lime ring in Dark (12.46); recolouring the ring would hide it in Dark

**Known gaps:** About 360 outline-variant uses outside dialog footers (badges, toggle groups, body buttons such as publish Open and Check again) are untouched; Light-theme lime ring is 1.36:1 against its gap; a ring that reads on its own in Light is a pack or brand-ui theme decision, handed off in the item log

**Where the code lives:**

- `src/shell/`
- `src/interaction/`
- `src/managed/`

### DG-616 — Phone hit areas of at least 44 px in the shared top bar, story reader and document chrome

Completed 2026-12-20. Roadmap item: [DG-616](/Roadmap/completed/DG-616-phone-hit-areas-of/item.md).

**Shipped:** On a touch phone (pointer: coarse) every control of the shared top bar (Menu, View only, More), the story opening (view tabs, Play), the story reader (Back, Presenter view, More, Flow, pad Back/Up/Down/Next) and a document heading's Copy link to section has a hit area of at least 44 x 44 px, in Light and Dark; below 720 px the current stop's dot gets a 44 px ring; the Menu button sits wholly on screen (no x = -4). One unlayered stylesheet, src/shell/touch-targets.css, carries the sizes. Proven by walk check G10 in whiteboardAccessWalk (406/406, 177 G10 checks at 390 x 844, both themes) and unit tests touch-targets and phone-shell-bar; landed on main 748a02516.

**Planned vs delivered:** The browser check is G10 inside the existing whiteboardAccessWalk step, not a new walk step; it measures every listed control in every state it shows in, in both themes.; Stop dots keep their drawn size; below 720 px, where only the current stop's dot shows, a transparent ring (inset -12 px) gives it the 44 px hit area. The pad's buttons sit in a flex stack with a 2 px gap so their 44 px areas do not overlap.

**Known gaps:** G10 skips its hit test for a control already measuring 44 px or more, so a ring overlapping a neighbouring control would not be caught by the walk; today's layout keeps them apart (ring only below 720 px, one dot shown).

**Where the code lives:**

- `src/shell/touch-targets.css`
- `src/shell/doc-tabs.tsx`
- `src/story-player/chrome/story-pad.tsx`
- `scripts/tests/helpers/whiteboard-access-walk.mjs`

### DG-664 — One face for every person

Completed 2027-01-01. Roadmap item: [DG-664](/Roadmap/completed/DG-664-one-face-for-every-person/item.md).

**Shipped:** Every place that shows a person, an assistant or a team draws one face in six named sizes. A person has one of eight colours, which a pack can set in its theme, and one of four ring shapes, the same on every screen; a state is a shape or a badge, never a colour alone. A person's colour may change once with this release.

**Planned vs delivered:** Delivered as planned.

**Known gaps:** The states that need live presence, the assistant states and the guest mark are drawn and tested but no screen shows them yet; they were looked at on a page that draws the real component, not in a walk. Not seen in a browser: the invite dialog, the publish steps after the first, the single project person dialog and the story studio chooser. The sidebar's owner card was seen in the light theme only.

**Where the code lives:**

- `src/managed/person-face.tsx`
- `src/managed/person-face-stack.tsx`
- `src/comments/marks/ink.ts`
- `src/presence/presence-avatars.tsx`
- `src/shell/access-section.tsx`
- `docs/organization-pack.md`
- `scripts/tests/person-surfaces-avatars.test.mjs`

### DG-665 — Name, card and people list

Completed 2027-01-01. Roadmap item: [DG-665](/Roadmap/completed/DG-665-person-name-card-people-list/item.md).

**Shipped:** A person's face is a button wherever it stands alone: hovering or focusing it unrolls the name with one line, staying, a click, a tap or Enter opens a card that knows where it is shown (Reply on a comment, Compare in history, Change role in the access list). The faces in the tab strip open one list of who has the asset open, the person editing first. On a phone an open Comments or Details panel covers the page it belongs to.

**Planned vs delivered:** A face inside a row, link or menu entry stays decoration, and so do the projects list and a table's person cells, because a card there adds a Tab stop to every row (supervisor product call 2026-12-31). Crossing from one open face to the next takes 200 ms, not the prototype's 240

**Known gaps:** No screen opens a card on a mention yet. Not tested on real touch, Safari, Firefox, screen readers or forced colours; the phone fixes were not seen on document, chart, table and story pages

**Where the code lives:**

- `src/managed/person-card.tsx`, `src/managed/person-card-store.ts` — the face as a button, the name, the one card of the page and its places
- `src/presence/people-list.tsx` — the list of who has the asset open, behind the faces in the tab strip (`src/shell/doc-tabs.tsx`)
- `scripts/tests/person-card*.test.mjs`, `scripts/tests/people-list.test.mjs`, `scripts/tests/person-surfaces-avatars.test.mjs` — unit cases
- `scripts/tests/person-card-browser.mjs` — the component in a browser, both themes and edges


### DG-68 — Shell polish

Recorded complete in the 2026-10-02 completion archive. Roadmap item: [DG-68](../../Roadmap/completed/DG-68-shell-polish-title/item.md).

**Shipped:** Shell polish: one title on screen, title block at reading size with description, examples carry descriptions

**Planned vs delivered:** Completion applies to the accepted or slimmed scope recorded in the archive, not every broad historical idea in the item.

**Evidence:** DG-68.md (in the source repository)

### DG-84 — Card family and catalog shelves

Completed 2026-10-10. Roadmap item: [DG-84](/Roadmap/completed/DG-84-ui-card-family-catalog-shelves/item.md).

**Shipped:** Home shows the card family and catalog shelves (081b1bfe, 7dbe9683, merge 5f2fdc67; src/home/catalog-shelves.tsx); pnpm check green 2026-10-10 on hosted-parity (3029 pass, 0 fail)

**Planned vs delivered:** Owner round 2 set tiles to 195 px instead of at most 175 px; owner round 3 removed the vendor tints (a4262ebd, ccf7c0e8)

**Known gaps:** The unused --vendor-*-tint tokens remain in the organization theme stylesheets

**Where the code lives:**

- `src/home/`

### DG-85 — Live home hero and fingerprint covers

Completed 2026-10-10. Roadmap item: [DG-85](/Roadmap/completed/DG-85-ui-live-hero-fingerprints/item.md).

**Shipped:** Home has a live hero canvas and fingerprint covers (ebbe1373; src/home/home-hero.tsx, fingerprint-cover.tsx); the parts are shared with hosted Home (73ef12ce); pnpm check green 2026-10-10 on hosted-parity (3029 pass, 0 fail)

**Planned vs delivered:** Owner round 4 (2026-10-05) turned the hero from a card into a drawing sheet

**Known gaps:** None.

**Where the code lives:**

- `src/home/`

### DG-88 — Shell: labeled rail, pinned Home tab, theme switch, settings sheet

Completed 2026-10-10. Roadmap item: [DG-88](/Roadmap/completed/DG-88-ui-shell-rail-tabs-settings/item.md).

**Shipped:** The shell has one Bright/Dark/System theme preference, a settings sheet, a pinned Home tab and the rail bar (c84c19c5, merge 4c927ba9); pnpm check green 2026-10-10 on hosted-parity (3029 pass, 0 fail)

**Planned vs delivered:** The settings sheet later grew Personal and Administration sections (386202df)

**Known gaps:** The owner question whether Delete/Option-W should still close Home was never answered; The local tree rail and the #workspace route are folded or removed by DG-113

**Where the code lives:**

- `src/shell/`
- `src/settings/`

### DG-89 — Drafting texture layer

Completed 2026-10-10. Roadmap item: [DG-89](/Roadmap/completed/DG-89-ui-drafting-texture-layer/item.md).

**Shipped:** Home and the canvas carry the drafting texture: hairline rails, drafting marks, canvas sheet marks and a Project/Sheet/Scale title block (95932cb8, 835ab137); pnpm check green 2026-10-10 on hosted-parity (3029 pass, 0 fail)

**Planned vs delivered:** Owner round 2 removed the 80 px paper lines and the Home dot field, so the acceptance wording about canvas paper and the dot field no longer applies

**Known gaps:** None.

**Where the code lives:**

- `src/home/landing-parts.tsx`
- `src/chrome/title-block.tsx`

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
