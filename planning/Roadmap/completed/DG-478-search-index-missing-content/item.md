---
type: "Roadmap Item"
title: "Search: index story slides, diagram narration and flow labels"
description: "Text that today's search index leaves out (story slides and speaker notes, a diagram's story steps and flow labels, image descriptions) is found by the existing search."
tags: ["roadmap", "DG-478"]
timestamp: "2026-11-30T17:37:06Z"
status: "done"
depends_on: []
mcp: "n/a: find gains no argument or field; it finds text the index did not hold before"
release: "unscheduled"
---

# Search: index story slides, diagram narration and flow labels

## Goal

Text that today's search index leaves out (story slides and speaker notes, a diagram's story steps and flow labels, image descriptions) is found by the existing search.

## Why it matters

The owner's finding that search only knows names comes from exactly this text being absent from the index (RS-38 findings F1 to F3). This fixes it on the current table before any new design lands.

## Milestones

- [x] Story, diagram narration, flow label and image description text is in document_search_text for head and publication rows
- [x] Existing rows are rebuilt through the extracted mark without downtime
- [x] Fixture cases that need only this text pass against the current search

## Linked research

- [RS-38](/Research/RS-38-search-part-index-ranking-objectives/topic.md)

## Steps and checks

Checks stay light while building (owner preference, and step 4 of the `next-wp` skill): an implementer runs only the test files it wrote or changed, with `node --test`, and names every DB suite and walk step it wrote or changed. The lead runs `pnpm gate`, those suites and those walk steps once, on the item's branch before it lands (the "End checks" step). `pnpm gate --full`, `pnpm check`, `pnpm test`, `--db all` and the whole walk are the test supervisor's: send READY with the SHA, what ran, and what changed but did not run.

1. **Read first.** `src/spec/search-fields.ts` (`IndexedBox`, `searchFieldsOfRoot`, `searchFieldsOfText`, `searchIndexText`, `matchDocumentText`), `src/spec/markdown-search-fields.ts` (the pattern to copy: one function per kind that returns `IndexedBox[]`), `server/managed/search-text.mjs` (`searchTextOf`, `backfillSearchText`), `server/managed/story-source.mjs` (`parsePresentation`, `walkSlide`), and findings F1 to F3 of the [search concept](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-search-concept.md). The rule that must keep holding (DG-245): a folded query word occurs in the index text exactly when `matchDocumentText` finds it in a field. Every field added to one side is added to the other in the same commit.
2. **Write the failing tests first** in `scripts/tests/hosted-full-text-search.test.mjs` (same style as the existing cases there): a word that occurs only (a) in a story slide's body, (b) in a story slide's speaker notes, (c) in a diagram story step's text, (d) in a flow label (use `label: Schedule and run` from `.managed/dev-starter-content-neutral/examples/lakehouse-aws.yaml`), (e) in an image document's description, is found by `matchDocumentText` with the document's kind and is contained in `searchIndexText(text, kind)`. Run the file with `node --test`; note which of the five fail. Only the failing ones need code; say in the READY note which already passed.
3. **Stories.** New file `src/spec/story-search-fields.ts`: `export function storySearchFields(text: string): IndexedBox[]`. Import `parsePresentation` and `walkSlide` from `../../server/managed/story-source.mjs` (the import the browser's story code already uses, for example `src/managed/story-page-edit.tsx`). One box per slide: `id` the slide's id, `title` its heading, `description` its text lines and its speaker notes joined by a newline. A story that does not parse returns `[]` (never throws). In `searchFieldsOfText`, add the branch for `kind === "story"` beside the `MARKDOWN_KIND` branch.
4. **Diagram narration and flow labels.** In `searchFieldsOfRoot`: one box per story step (`id` the step id, `title` its title, `description` its text) and one per labelled flow (`id` `from->to`, `title` the label). Read the two shapes from `docs/dialect-v1.md` before writing; keep the tolerant style of the file (a key of the wrong shape adds nothing).
5. **Image descriptions.** Find where an image document keeps its description (`grep -n "description" server/managed/image*.mjs src/managed/image*`). If it is in the source bytes, add the kind branch as in step 3. If it is only in a table column, leave images out and record that in the item (stop condition 3).
6. **Rebuild existing rows.** Next free migration number (106 is the last one today): `UPDATE document_search_text SET extracted = false WHERE document_id IN (SELECT id FROM documents WHERE kind IN (...the kinds changed above...))`. The startup backfill (`backfillSearchText`, lock `BACKFILL_LOCK`) re-extracts rows with `extracted = false`; read it first and confirm that is still how it selects rows. No new table, so no grant changes.
7. **Engine export.** If the server reads the new function through the engine bundle, export it in `server/managed/content-engine-entry.ts` beside `searchIndexText`.
8. **End checks.** `pnpm gate`; `node scripts/test-managed-db.mjs --list | grep -i search` and run the suites it names with `--suite`; in `pnpm dev`, create a story with a unique word in a slide body, press Cmd/Ctrl+K, type the word: the story is listed. Each new test has fail-without-fix proof.

## Inputs

- [Search concept](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-search-concept.md), findings F1 to F3 and work package WP1.
- [Contract 1: part index](../../../Research/RS-38-search-part-index-ranking-objectives/outputs/2026-11-30-contract-part-index.md), section 2 (which text of each kind counts). Only the text, not the part rows: those are DG-479.
- Fixtures `tests/fixtures/search/corpus.json` (documents d-story and diagram cases show the shapes).

## Decisions already taken

- This item changes only what text is indexed and matched. Ranking, the answer's shape and the palette stay as they are.
- Rows are rebuilt by the existing `extracted` mark, not by a new job.

## Boundaries

- No new table, no change to `GET /api/v1/search`, no palette change, no MCP change.
- `src/spec/` stays free of React.
- The retiring local mode gets no feature of its own; the shared matcher may serve it as a side effect.

## Stop conditions

1. A story or diagram of ordinary size makes the index text exceed what `storable` keeps: stop and report sizes instead of raising the cap.
2. The DG-245 rule cannot hold for a field (the matcher cannot see what the index has, or the reverse).
3. Image descriptions are not in the source bytes.

## Delivery track

[Search: order and how one orchestrator runs it](../../plans/2026-11-30-search-plan.md).
