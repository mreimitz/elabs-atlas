---
type: "Roadmap Item"
title: "Reference picker dialog with hierarchy, search and preview"
description: "References are picked in a dialog: a tree of what the person has (mine by folder, library, catalog by vendor and pack), full-text search with a kind filter, a preview of the selected item (diagram figure, document head, catalog card) and the embed form (figure with lens, story step or whole story, element card, catalog card, include whole or section), inserting the directive at the caret from the toolbar, the slash menu and the typed trigger."
tags: ["roadmap", "DG-160", "v2", "V2", "documents", "editor"]
timestamp: "2026-10-26T17:10:08Z"
status: "done"
depends_on: ["DG-158"]
milestone: "V2"
release: "v2"
---

# Reference picker dialog with hierarchy, search and preview

## Goal

References are picked in a dialog: a tree of what the person has (mine by folder, library, catalog by vendor and pack), full-text search with a kind filter, a preview of the selected item (diagram figure, document head, catalog card) and the embed form (figure with lens, story step or whole story, element card, catalog card, include whole or section), inserting the directive at the caret from the toolbar, the slash menu and the typed trigger.

## Why it matters

Today's reference picking is a flat suggest list with no preview and no hierarchy (DG-139); the owner asked for a proper dialog (RS-12).

## Order and dependencies

Delivery order 4 of 8 in the visual editor track (RS-12 concept §5). Depends on DG-158.

## Milestones

- [x] Dialog built from the reads the app already has (listDocuments, listLibrary, the catalog read, GET /api/v1/search); nothing is filtered or added client-side for permission
- [x] Preview pane and embed form for every embed form the grammar knows; insert writes a complete directive and needs no autosave hold
- [x] Opened from the toolbar, the slash menu and the typed trigger in Visual and Source modes; keyboard and screen-reader operable (owner 2026-10-26: typed trigger = @ quick menu in both modes; dialog from toolbar and slash)
- [x] Production loading fault: on production (2026-10-24, UI/UX review [70], [103]) the picker stays on "Loading what you have…" for more than five seconds, three times. Diagnose and fix; recent items show at once while the full lists load; after 8 seconds a load that has not answered shows "Could not load" with Retry; hosted-proof step for both. See [RS-16](/Research/RS-16-ui-ux-consistency-review/topic.md).
- [x] Gates: pnpm check, model tests with a fake client, hosted browser walk steps for search, tree, preview and insert in both themes and on the phone

## Linked research

- [RS-12](/Research/RS-12-visual-document-editor/topic.md)

## Log

- 2026-10-17: Hosted walk on the Mac (screenshots under `/tmp/dg158-walk/`). The picker opens from the toolbar's insert menu (18) with the tree of Personal, Library and Catalog (19-21), search narrows the list (22), the preview pane shows the selected diagram (23), and Insert writes a complete directive, `::diagram{ref="ws/…"}` (24). Stays active: no hosted-proof steps yet for search, tree, preview and insert, and the slash menu and typed trigger were not walked. Observed, not fixed: the left pane shifts about 6 px when the selection changes; the caption and lens defaults chosen in the form are not written when left at their defaults.
- 2026-10-17: Hosted proof (`managed-e2e-browser.mjs`) on the Mac: run 1 stopped at 342/343 on an explorer check left over from before the owner's layout correction (fixed in the proof); run 2 stopped at 507/508 on the known policy-lock flake (a sign-in callback answered 503, `55P03`), before the document steps, so no document or paged-view step of the proof has run here yet. `pnpm check`, `format:check`, `planning:check`, `lint:claude` green; print probe 78/78.
- 2026-10-17: Hosted proof run 3 (the owner asked for one more full run): 715 of 718 checks passed, then it stopped. Two failures are starter-content timing checks (a first batch answered after 14.7 s) while another session's tests loaded the machine. It stopped at the DG-139 authoring-aids check "typing part of the title offers the diagram": in the source editor, after `::diagram{ref=""}`, typing "Zephyrgate" showed "No suggestions." and the server log has no search request for it. Not yet explained: the inline list is filled once, from the person's documents and the library capped at 50 items together, and Monaco only filters it, so a diagram outside those 50 is never offered; whether this branch or the walk's growing document count causes it is not established. The paged-view proof steps (21o) and the later document steps have still not run on this branch.
- 2026-10-18: The run 3 stop is explained and fixed. Monaco ignores `editor.action.triggerSuggest` while the suggest widget is visible, so typing after a slash-inserted reference only filtered the first list (at most 50 items) and never searched; by step 21k Bea has more than 50 private copies. The bug dates from DG-139. `src/managed/authoring/open-completion.ts` now asks the suggest controller for a new list (a retrigger, so the widget stays open). Proof: the new unit test `document-authoring-retrigger.test.mjs` fails without the fix (2 of 3) and passes with it (3 of 3); on a scratch hosted server with 60 private copies the authoring walk failed without the fix (4 of 5, no search request) and passed with it (26 of 26, a search for the typed title sent).
- 2026-10-18: Main (DG-153, DG-157) merged into the branch; `pnpm check` (5301 tests, 0 failed, 2 skipped), `pnpm format:check`, `pnpm planning:check` and `pnpm lint:claude` exit 0. Hosted proof run 4: 221 of 222 checks passed, then it stopped at a setup step with a 503 (a 55P03 policy-lock timeout, the known load flake tracked as DG-152), before the document steps. The owner chose to merge without another full run, so the paged-view steps (21o) and the later document steps have not run against the merged code.
- 2026-10-24: The UI/UX review ([RS-16](/Research/RS-16-ui-ux-consistency-review/topic.md)) saw the picker stuck loading on production, from the Insert menu and from Edit figure › Change…. Added the production loading milestone. The `@` quick path (DG-191) and the figure editor's Replace step (DG-195) depend on it.
