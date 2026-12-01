---
type: "Roadmap Item"
title: "Search modal: frame, results and preview"
description: "Cmd/Ctrl+K opens the one search surface of RS-38 contract 4: question row, kind tabs with counts, ranked result rows with part and snippet evidence and owner avatar, the preview with figure and outline, all states, built to the prototype and its build specification."
tags: ["roadmap", "DG-482"]
timestamp: "2026-12-01T18:53:55Z"
status: "done"
depends_on: ["DG-480", "DG-500"]
mcp: "n/a: browser surface; the same answer reaches agents through find"
release: "unscheduled"
---

# Search modal: frame, results and preview

## Goal

Cmd/Ctrl+K opens the one search surface of RS-38 contract 4: question row, kind tabs with counts, ranked result rows with part and snippet evidence and owner avatar, the preview with figure and outline, all states, built to the prototype and its build specification.

## Why it matters

The current palette shows unranked groups of five without telling where a match is. This is the surface people judge Atlas search by.

## Milestones

- [x] Frame, rows and preview match the state images within 2 px, light and dark
- [x] All stages and states of contract 4 section 8 render from the real answer
- [x] Keyboard, focus and screen reader rules of contract 4 sections 9 and 10 hold
- [x] Sidebar and Home search callers use the same surface. 2026-12-01 (owner decision, Filter in place): the Home library filter and the explorer tree filter keep narrowing in place, with matches and order from the search window's find answer.
- [x] The preview shows the result's cover through the shared cover component of DG-490 (`AssetCover` in `src/home/asset-cover.tsx`, model `src/home/asset-cover-model.ts`), not a new one; moved here from DG-490

## Linked research

- [RS-38](/Research/RS-38-search-part-index-ranking-objectives/topic.md)

## Steps and checks

Checks stay light while building (owner preference, and step 4 of the `next-wp` skill): an implementer runs only the test files it wrote or changed, with `node --test`, and names every DB suite and walk step it wrote or changed. The lead runs `pnpm gate`, those suites and those walk steps once, on the item's branch before it lands (the "End checks" step). `pnpm gate --full`, `pnpm check`, `pnpm test`, `--db all` and the whole walk are the test supervisor's: send READY with the SHA, what ran, and what changed but did not run. Browser checks are named walk steps at the end, not after every step.

1. **Read first, in this order.** The [build specification](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-search-modal-build-spec.md) (sizes, type, tokens, components, strings, icons, state list); [contract 4](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-search-modal.md) sections 1 to 6 and 8 to 13 (behaviour); the prototype (open `planning/Research/RS-38-search-part-index-ranking-objectives/outputs/search-modal-prototype.html` in a browser and walk review paths 1 to 6 of its [source reference](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/search-modal-prototype.md)); the state images `scripts/spikes/rs38/states/01` to `09`, `17` to `19`, `24`, `30`, `31`, `40` to `42`; then today's code: `src/shell/command-palette.tsx`, `src/shell/palette-model.ts`, `src/shell/search-store.ts`, `src/shell/search-evidence.tsx`, `src/managed/full-text-search.ts`, `src/shell/dialog-shell.tsx`, `src/shell/dialog-sizes.ts`, `DESIGN.md`, `.claude/rules/` for the shell and UI.
2. **Baseline.** `node scripts/spikes/rs38/capture-states.mjs` re-makes the state images without a diff (`git status` clean under `scripts/spikes/rs38/states/`). If it cannot run on this machine, say so and continue; the committed images are the target.
3. **Model first, pure and tested.** New folder `src/shell/search-modal/`. `model.ts` with no React: `sectionsOf(answer, tab)` (the sections and rows of contract 4 section 5 from the answer of contract 3), `tabsOf(answer)` (tabs with counts, a count of 0 disabled), `nextSelection(rows, index, key)` (wrapping), `nextPart(hit, part, direction)` (Alt+Up and Alt+Down), `enterHint(state)`, `keyHints(state)`. Unit test `scripts/tests/search-modal-model.test.mjs` with answers built from `tests/fixtures/search/cases.json` shapes: every stage (`all`, `infix`, `corrected`, `any`, `none`), Recent, Actions.
4. **Data.** In `src/managed/full-text-search.ts`: one request per question to the new answer, objective `find` (never a separate `jump` request: the named hits are the head of the same answer, contract 3 section 1); wait 60 ms after the last key (contract 4 section 12, in place of today's 150 ms); a newer question cancels the older request; tab switches and "Titles only" and "Newest first" follow the contract on whether they ask again. No matching, ranking or snippet cutting in the browser: marks come from the answer's ranges, drawn by `HighlightedText`.
5. **Frame.** `search-modal.tsx`: the dialog through `DialogShell` (frame variant) with a new size in `dialog-sizes.ts` (1040 by 664, the formulas of build spec section 2); four rows; name "Search Atlas". The question row has the field and Close only (the chips are DG-483); the kind row has the tabs, "Titles only" and "Newest first".
6. **Rows.** `result-row.tsx` per build spec section 3: kind icon (`kindListIcon`), title with marks, state word, path, date, owner avatar (`PersonAvatar`), evidence line, missing words; section headings with counts; the two notices; the no-result state at full width; Recent with the hint line; Actions after `>` (today's actions, unchanged in what they do).
7. **Preview.** `result-preview.tsx`: path, title, meta line, tags as plain badges (`TagList`; pressing them is DG-483), the figure by kind through the existing renderers, the "Contents" outline, the action row with "Open" and the four icon buttons ("Open tab" is DG-484). Loads 120 ms after a row is selected; a newer selection cancels the older load; reads only what the answer and the existing part and figure routes give.
8. **Enter.** Enter and "Open" navigate to the hit's link (`parts[0].link` for tiers 2 to 5, the document for tiers 0 and 1) with `navigate` from `src/routes/use-hash.ts` and close the modal; Cmd/Ctrl+Enter opens for editing. Marks at the destination and "Open tab" are DG-484.
9. **One surface.** The sidebar search (`src/shell/workspace-search.tsx`) and the Home search (`src/home/browser-results.tsx`) open this modal with their text, or keep a field that opens it; no second result list with its own ranking remains. Remove `palette-model.ts` code that nothing calls after this (grep), and the labels that went with it. 2026-12-01 (owner decision, Filter in place): the Home library filter and the explorer tree filter keep narrowing in place, with matches and order from the search window's find answer.
10. **Keys and accessibility.** Contract 4 sections 9 and 10: combobox with listbox semantics, `aria-activedescendant`, the status text announced politely, Escape order (menu, field, modal; DG-186), focus returns to what had it. Key caps follow the platform (`docs/keyboard.md`).
11. **Tests that name the old dialog.** `scripts/tests/command-palette-model.test.mjs`, `scripts/tests/palette-title-search.test.mjs`, `scripts/tests/hosted-palette-documents.test.mjs` and the walk steps that look for `getByRole("dialog", { name: "Command palette" })` in `scripts/tests/managed-e2e-browser.mjs`: move each assertion to the new surface or delete it with the code it tested; never weaken one to pass.
12. **End checks.** `pnpm gate`. In `pnpm dev` at 1440 by 900, light and dark, compare with the state images named in step 1 and with `scripts/spikes/rs38/states/measurements.json` (dialog, the four rows, list and preview widths, row heights: within 2 px). Add walk steps for the contract 4 section 13 lines that belong to this item (content hit shows its section and Enter lands on it; typo notice and its link; a slide's sentence opens the slide; "warehouse" order; tabs switch without a request; owner avatars; no horizontal scroll at 1440, 1100, 860, 390; Escape order) and run them with `pnpm gate --walk -- --only <steps>`.

## Inputs

- [Build specification](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-search-modal-build-spec.md): the exact sizes, type, token map, component map, strings, icons and the list of states with their images.
- [Prototype](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/search-modal-prototype.md) (the HTML beside it) with an address for every state; state images and `measurements.json` under `scripts/spikes/rs38/states/`; `scripts/spikes/rs38/capture-states.mjs`.
- [Contract 4](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-search-modal.md) (binding for behaviour), [contract 3](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-search-api-and-mcp.md) (the answer).
- [Owner review notes](../../../Research/RS-38-search-part-index-ranking-objectives/notes/2026-11-30-owner-review-of-the-modal.md).

## Decisions already taken

- PostgreSQL stays the search engine. Atlas calls no model and stores no model key, so there is no embedding or vector leg (concept D9; open point O2, default taken, not yet confirmed by the owner).
- Word forms: `simple` tokens plus `english` stems; a pack may add `german` (O1, default taken, not yet confirmed).
- A stage ranks the newest 1,000 matches (O6), fragments are a fallback only (O7), and the kinds `catalog-entry`, `theme`, `document-design` and `story-template` stay out of content results unless asked for by kind (O8). Defaults taken, not yet confirmed.
- Owner, 2026-11-30: kind tabs with counts, catalog entries after assets, the "Your copy" label, the timeline with the Updated/Created switch, owner avatars on rows, the tags chip and tags on the preview, Open and Open tab.
- One search surface for the app; kind tabs replace the twelve groups of five.
- Colours, radii and shadows come from Atlas tokens, never from the prototype's values (build spec section 5). Reuse existing components (build spec section 6); every icon button has a tooltip; one primary button.

## Boundaries

- Not in this item: the Tags, In and time chips (DG-483), "Open tab" and marks at the destination (DG-484), insert mode (DG-485), ranked comments (DG-486; comment rows show as the answer gives them today).
- No search logic in the browser. No new font size, colour or shadow in the theme.
- Hosted mode only; nothing may work only in the retiring local mode.

## Stop conditions

1. A colour role of build spec section 5 has no token, or a part has no component in section 6 that can carry it: stop and ask; do not add a token or a second component.
2. ui `Command` cannot hold two-line rows with sections and the fallback (combobox and listbox by hand) would need more than the model and one component.
3. A figure renderer cannot draw at the preview's width without a second implementation.

## Delivery track

[Search: order and how one orchestrator runs it](../../plans/2026-11-30-search-plan.md).
