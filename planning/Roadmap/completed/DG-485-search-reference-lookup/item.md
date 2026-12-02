---
type: "Roadmap Item"
title: "Search modal: reference lookup (insert mode)"
description: "The reference picker and the editors' insert commands open the search modal in insert mode: part types as tabs, parts as rows, the directive shown before it is written, as contract 4 section 7 of RS-38 defines."
tags: ["roadmap", "DG-485"]
timestamp: "2026-12-02T10:33:43Z"
status: "done"
depends_on: ["DG-482", "DG-515"]
mcp: "n/a: browser surface; the reference objective reaches agents through find partTypes in the MCP item, and find's partTypes asset alone now answers whole documents only, as contract 3 already states"
release: "unscheduled"
---

# Search modal: reference lookup (insert mode)

## Goal

The reference picker and the editors' insert commands open the search modal in insert mode: part types as tabs, parts as rows, the directive shown before it is written, as contract 4 section 7 of RS-38 defines.

## Why it matters

Looking for something to reference is a different job than reading results: the person needs the part and the exact line, not the document. Today the picker has its own weaker search.

## Milestones

- [x] Insert mode lists only what the target may reference
- [x] The written directive equals the one the preview showed
- [x] The picker's old search path is removed

## Linked research

- [RS-38](/Research/RS-38-search-part-index-ranking-objectives/topic.md)

## Steps and checks

Checks stay light while building (owner preference, and step 4 of the `next-wp` skill): an implementer runs only the test files it wrote or changed, with `node --test`, and names every DB suite and walk step it wrote or changed. The lead runs `pnpm gate`, those suites and those walk steps once, on the item's branch before it lands (the "End checks" step). `pnpm gate --full`, `pnpm check`, `pnpm test`, `--db all` and the whole walk are the test supervisor's: send READY with the SHA, what ran, and what changed but did not run. Browser checks are named walk steps at the end.

1. **Read first.** Section 7 of [contract 4](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-search-modal.md); the `reference` objective in sections 1 to 3 of [contract 3](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-search-api-and-mcp.md) (`partTypes`, the part as the unit, `directive`); build spec "Question row" (context chip) and "Preview" in the [build specification](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-search-modal-build-spec.md); state images `22`, `23`, `34`; prototype review path 7. Then today's picker: `src/managed/reference-picker/` (`reference-picker-dialog.tsx`, `model.ts`, `reads.ts`, `picker-tree.ts`, `insert-directive.ts`, `pick-preview.tsx`, `choose-preview.tsx`) and who opens it: `src/managed/profile/use-pick-document.tsx`, `src/managed/authoring/authoring-aids.tsx`, `src/managed/authoring/source-mention-menu.tsx`, `src/managed/block-form.tsx`, `src/managed/product/product-edit.tsx`, `src/managed/action-host.tsx`.
2. **Write down the picker's rules as tests before touching it**: what a target may reference (no self-reference, no cycle, the kinds a target kind takes), and the exact directive each choice writes (`insert-directive.ts`). These tests must pass before and after.
3. **Insert mode.** The modal of DG-482 takes `{ mode: "reference", target }`: the context chip "Insert into <title>", tabs All, Whole assets, Elements, Sections, Slides, Story steps, sections "Used recently in your documents", "Whole assets", "Parts", part rows (label, type word, the asset at the end), the preview with "Writes this line", the primary button "Insert", "Open tab" as an icon button, "Used in N places". The request is objective `reference` with `partTypes` from the tab and the target's rules sent as the contract names them; nothing the target may not reference is listed.
4. **Insert.** Enter and "Insert" hand the chosen asset or part to the picker's existing completion (`insert-directive.ts`), so the written line is the one the preview showed. The picker's step that asks how a diagram appears stays as it is and follows the choice.
5. **Callers.** Each caller of step 1 opens the modal in insert mode where it opened the picker's search. The picker's tree (browsing by folder) stays; only its own search field and result list go. Delete the code nothing calls after that (grep), with its tests moved or removed.
6. **End checks.** `pnpm gate`. Walk steps: from a document editor, insert a section of another document found by a word in its text; the written directive equals the preview's line; a self-reference is not offered. Compare with images `22`, `23`, `34`.

## Inputs

- [Contract 4](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-search-modal.md) section 7, [contract 3](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-search-api-and-mcp.md) sections 1 to 3.
- [Build specification](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-search-modal-build-spec.md); images `22`, `23`, `34`; the [prototype](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/search-modal-prototype.md) (address `?mode=reference`).

## Decisions already taken

- Reference lookup is its own objective: the unit is the part, published before draft, the exact line shown before it is written.
- One surface: the picker does not keep a second search.

## Boundaries

- The directive grammar and the reference rules do not change.
- No server change beyond what DG-480 gives; the reference objective for agents is `find` with `partTypes` (DG-481).

## Stop conditions

1. A caller needs a choice the modal's rows cannot express (for example several references at once).
2. The reference rules cannot be sent to the server as the contract names them and would have to be filtered in the browser.

## Delivery track

[Search: order and how one orchestrator runs it](../../plans/2026-11-30-search-plan.md).
