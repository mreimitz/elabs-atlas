---
type: "Roadmap Item"
title: "Search modal: Open and Open tab, landing on the first finding"
description: "A result opens two ways: Open shows the asset in a tab, closes the search and lands on the first finding with the findings marked; Open tab adds the asset as a tab behind the search, which stays open so several assets can be opened, as contract 4 section 6a of RS-38 defines."
tags: ["roadmap", "DG-484"]
timestamp: "2026-12-02T08:01:50Z"
status: "done"
depends_on: ["DG-482"]
mcp: "n/a: browser navigation; a hit's link and part id already reach agents through find"
release: "unscheduled"
---

# Search modal: Open and Open tab, landing on the first finding

## Goal

A result opens two ways: Open shows the asset in a tab, closes the search and lands on the first finding with the findings marked; Open tab adds the asset as a tab behind the search, which stays open so several assets can be opened, as contract 4 section 6a of RS-38 defines.

## Why it matters

Owner request of 2026-11-30. Finding the passage is only useful when opening the result lands on it, and collecting several results from one search must not need the search to be repeated.

## Milestones

- [x] Open lands on the first finding with marks and the find bar; the saved source is unchanged
- [x] Open tab keeps question, selection and scroll; tab mark and status text
- [x] Links carry find= and land the same way

## Linked research

- [RS-38](/Research/RS-38-search-part-index-ranking-objectives/topic.md)

## Steps and checks

Checks stay light while building (owner preference, and step 4 of the `next-wp` skill): an implementer runs only the test files it wrote or changed, with `node --test`, and names every DB suite and walk step it wrote or changed. The lead runs `pnpm gate`, those suites and those walk steps once, on the item's branch before it lands (the "End checks" step). `pnpm gate --full`, `pnpm check`, `pnpm test`, `--db all` and the whole walk are the test supervisor's: send READY with the SHA, what ran, and what changed but did not run. Browser checks are named walk steps at the end.

1. **Read first.** Section 6a, the key table (section 9) and the two Open lines of section 13 in [contract 4](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-search-modal.md); section 4 of [contract 3](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-search-api-and-mcp.md) (`&find=`); build spec sections "Preview" (action row), "Key row" and "After Open" in the [build specification](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-search-modal-build-spec.md); state images `20-open-tab`, `21-open`, `35-dark-open`; prototype review path 13. Then the code this builds on: `src/shell/mode-store.ts` (`modeActions.addTab`, `openPaths`), `src/shell/doc-tabs.tsx` (the strip), `src/managed/tabs-persistence.ts` (how a tab is added without showing it and learns its title: `addTab(managedPath(id))` then `updateExternalDocument(path, { title, kind, folderId })`), `src/state/managed-path.ts`, `src/state/external-documents.ts`, `src/routes/use-hash.ts` (`focus`, `section`, `navigate`, `toHash`), `src/interaction/use-focus-on-open.ts` (a diagram lands on an element), `src/managed/markdown-document-workspace.tsx` and `src/managed/document-section-link.tsx` (a document lands on a section), `src/document-editor/engine/highlight.ts` (the authored highlight this must not be confused with).
2. **Route.** `find` in `use-hash.ts` beside `focus` and `section`: the question's folded words joined by `+`, URL-encoded, at most 200 characters and 16 words; malformed or over-long is dropped and the link still opens. `toHash` writes it, the parser reads it. Unit tests in the file's existing test: round trip, the limits, a link without it unchanged.
3. **Open tab** (the smaller half, do it first). In `src/shell/search-modal/`: `openInTab(hit)` adds the tab as `tabs-persistence.ts` does, without navigating; the modal keeps question, filters, tab, scroll position and selection, and focus returns to the field. Triggers: Shift+Enter, the "Open tab" outline button, Cmd/Ctrl+click and middle click on a row. Feedback: the tab mark on every row whose asset has a tab (read `openPaths`), and the status text "Opened in a tab · n open" or "Already open in a tab · n open" (n counts tabs opened from this modal session), announced politely. Insert mode shows "Open tab" as an icon button. Model test: `afterOpenTab(state, hit)` leaves every field of the state but the opened list unchanged.
4. **Pending finding.** New `src/shell/pending-finding.ts`: a map from tab path to `{ link, words }`, written by `openInTab`, read and removed the first time that tab is shown (subscribe where the shown tab changes), then applied as step 5 applies it. In memory only; closing the tab forgets it. Unit test with a fake store.
5. **Open.** Enter, the "Open" button and a double click: `navigate` to the hit's link with `find` set, close the modal. The link is `parts[0].link` for tiers 2 to 5, the picked part's link when the person chose one in the outline, the document for tiers 0 and 1 (then no `find` landing: the title matched). The existing landing does the first half: `&focus=` frames a diagram element, `&section=` scrolls a document, the story link shows the slide.
6. **Marks.** New `src/shell/find-marks/`: `ranges.ts` (pure: for a root element and words, the text ranges whose folded text holds a word, using `normalizeText` of `src/spec/search-fields.ts`, in document order; unit tested on a detached DOM) and `use-find-marks.ts` (registers them with the CSS Custom Highlight API: `CSS.highlights.set("atlas-find", new Highlight(...ranges))` and `"atlas-find-current"` for the current one; styles `::highlight(atlas-find)` and `::highlight(atlas-find-current)` in `src/index.css` from the `highlight` and `highlight-active` tokens). Nothing is written into the DOM or the source, so editors, undo and saving are untouched. Where `CSS.highlights` is missing the asset still opens at the finding, without marks. Marks are recomputed when the shown content changes (a `MutationObserver` on the asset's pane, at most once per frame).
7. **Find bar.** `find-bar.tsx` at the top right of the asset's pane while marks show: the words, "n of m", previous, next, clear (build spec "After Open"); F3 and Shift+F3 step and scroll the current finding into view; Escape, clear or the first edit removes the marks and the `find` part of the route; leaving the tab keeps them.
8. **Copy link to this match** writes the same link Open uses, with `find`.
9. **End checks.** `pnpm gate`. Walk steps (run with `pnpm gate --walk -- --only <steps>`): (a) Enter on a content hit closes the modal, the asset shows in a tab, the first finding is in view and marked, the bar reads "1 of m", and `GET` of the document's source before and after is byte-equal; (b) Shift+Enter on three rows leaves the modal open with the same question, selection and scroll position, adds three tabs without showing them, marks the three rows, status "Opened in a tab · 3 open"; showing one of those tabs lands on its finding; (c) a copied link opened in a fresh session lands and marks the same way. Compare with images `20`, `21`, `35`.

## Inputs

- [Contract 4](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-search-modal.md) section 6a (binding), [contract 3](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-search-api-and-mcp.md) section 4.
- [Build specification](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-search-modal-build-spec.md); state images `20`, `21`, `35` under `scripts/spikes/rs38/states/`; the [prototype](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/search-modal-prototype.md) (addresses `?go=tab` and `?go=open`).
- [Owner review notes](../../../Research/RS-38-search-part-index-ranking-objectives/notes/2026-11-30-owner-review-of-the-modal.md).

## Decisions already taken

- Owner, 2026-11-30: "Open" opens the found asset in a tab, the search closes, Atlas goes to the document and to the first finding and highlights it. "Open tab" opens the asset in a new Atlas tab and the search stays open, so several assets can be opened from one search.
- Tabs are the app's own document tabs, not browser tabs.
- Marks are drawn over the text and never written into it.
- Proposed here and still to be confirmed by the owner (drop steps 4 and 7 if he declines; Open and Open tab stand without them): a tab opened in the background lands on its finding when first shown, and the find bar with previous and next.

## Boundaries

- No server change. No change to how tabs persist across a reload (a restored tab has no finding).
- No change to the authored highlight (`:mark[...]`, DG-194) or to any editor's content model.
- Diagram labels are marked only where the drawing's text is reachable as text ranges; framing the element (`&focus=`) is the required part.

## Stop conditions

1. Showing marks changes a document's saved bytes or its undo history in any editor.
2. A kind has no landing for a part (no `focus`, `section` or story link that reaches it): open at the top and report the kind.
3. The strip cannot add a tab without showing it for some kind.

## Delivery track

[Search: order and how one orchestrator runs it](../../plans/2026-11-30-search-plan.md).
