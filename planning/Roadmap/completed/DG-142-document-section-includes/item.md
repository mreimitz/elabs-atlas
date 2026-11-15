---
type: "Roadmap Item"
title: "Seamless document and section includes"
description: "A document pulls in another document or one of its sections seamlessly: headings re-levelled under the current heading, the target's references resolved in place, provenance (source, owner, publication, open) on hover, depth and cycle limits."
tags: ["roadmap", "DG-142", "v2", "V2", "documents"]
timestamp: "2026-10-16T11:18:49Z"
status: "done"
deferred_by: "V2 parallel authoring track (owner decision 2026-10-14, like RS-08); allocated 2026-10-14 from RS-10 in delivery order 7 of 13"
depends_on: ["DG-137"]
milestone: "V2"
release: "v2"
---

# Seamless document and section includes

## Goal

A document pulls in another document or one of its sections seamlessly: headings re-levelled under the current heading, the target's references resolved in place, provenance (source, owner, publication, open) on hover, depth and cycle limits.

## Why it matters

Owner decisions D18 and D19: PM reference documents become reusable chapters of presales documents (RS-10 §5).

## Order and dependencies

Delivery order 7 of 13 in the document track (RS-10 §15). Depends on DG-137. DG-144 (`document_read_flattened`) and DG-141 (flattened Markdown export) reuse this item's expansion module; DG-147 (node docs linking to a document section) reuses its section rule. Step 6 waits for DG-139 (attached images), which lands before the build starts.

## Assumptions (from RS-10 and decisions D18, D19, not asked)

- **Atlas expands includes itself.** No third-party include plugin and not the preview's `![[…]]` transclusion (RS-10 §5). The expansion is one pure module, `server/managed/document-includes.mjs` with its `.d.mts` (React and store free, imported by the browser as `document-references.mjs` is), with one small exported function: the resolved document (its text and its resolved embeds) plus a part reader that reads only as the reader may, in; the expanded text with its placeholders and the source of every included stretch, out. The document preview uses it now, DG-144 and DG-141 later.
- **What is included.** `::include{ref}` of a document includes its whole body without front matter; the included document's title is not added as a heading. `::include{ref section=<id>}` includes the section whose heading has that id: the heading line and everything after it up to the next heading of the same or a higher level, or the end (a heading inside fenced code does not count). `part=documentation` of a diagram or component stays as DG-138 draws it. `part=<path>` (multi-part research bundles, RS-10 §13) stays a placeholder.
- **Re-levelling.** The included text sits one level below the heading the include stands under (`under`, 0 when none). A whole document shifts every heading by `under`, as DG-138's documentation include does. A section's own heading becomes level `under + 1` and the headings below it keep their distance. Levels are capped at 6.
- **References in place, for the reader.** The included text's own directives show exactly what the resolver returns for them as nested embeds (DG-137), for the reader and in the host's view (live or as approved), matched by directive index against the exact revision or publication the resolver named. A part the reader may not read is DG-137's fixed restricted line; a cycle, a part past depth 3 and a part past the budget are DG-137's placeholders. Nothing is read for a part that is not `published`, `draft` or `withdrawn` for that reader, and every read goes through the existing authorized revision and publication reads. Attached images (`asset:<id>`, DG-139) in the included text load from the included document's revision or publication, not the host's.
- **Budgets.** A section include counts only its section's embeds and bytes toward the 60 embeds and 2,000,000 bytes (RS-10 §4.4), at save and at read.
- **A missing section** (the heading was removed after the include was saved) draws a placeholder with a note and fails nothing; saving keeps DG-137's warning.
- **Boundary: line on hover (owner decision 2026-10-16).** The included passage reads seamlessly as the document's own text. On hover or keyboard focus a thin margin line and the provenance card appear; neither is printed.
- **Provenance.** The card shows the source's title, its owner, its publication number ("Draft" for an author's unpublished head) and "Open", which opens the source. It is keyboard reachable.
- **"Owner" is the included document's owner (D18, read literally).** The server returns the owner's display name and the publication number only for an include the reader may read, and never for a restricted part, which keeps only its status.
- **Anchors.** Heading ids stay exactly as saved, and the preview still draws no anchor for them (DG-137). The section rule above is the documented contract DG-147 reuses for `ws/<doc>#section:<id>`.
- **No migration.** The reserved number 029 stays unused.

## Steps and checks

1. The pure include module (`server/managed/document-includes.mjs` and `.d.mts`): the section rule, re-levelling (ATX and setext headings, cap at 6, heading ids kept), front matter removal, and `expandIncludes`, which walks the resolved embeds recursively, reads each `published`, `draft` or `withdrawn` include through the given part reader by the resolver's exact ids, expands it in place, and returns the expanded Markdown, one fixed one-line placeholder per part it does not expand (restricted, cycle, too deep, over budget, missing section, unreadable) and the source of each included stretch. Other directives stay as written unless the caller passes a hook for them (DG-144, DG-141). Check: unit tests for a whole document, a first, middle and last section, nested subsections, a `#` inside fenced code, setext headings, the level cap, front matter, a nested include through a fake reader, every placeholder, the restricted placeholder identical for an unknown and an unreadable part, and the reader never called for a part that is restricted, a cycle, too deep or over budget.
2. The resolver's section hook (`server/managed/document-resolution.mjs`): a `section=` include walks and counts only its section's directives and bytes; nested embeds keep their directive index in the included document's full text; a missing section walks nothing. Save-time budgets follow the same rule. Check: database tests (`--document-resolution-only`) for a section that leaves out a nested part, a section with a nested include, a missing section, a document whose whole text is over the budget while the included section is not, and a nested part the reader may not read inside an included document the reader may read, which returns only `{status: "restricted"}`.
3. Shared seam, solo: provenance data. The resolved target of a readable `doc` include gains optional `owner` (display name of the included document's owner) and `publicationNumber`; the contract models, the client's strict guard (`src/managed/document-embeds.ts`) and `docs/managed-platform-contract.md` are extended additively. Check: database tests that the fields are present for a readable include, absent for every other directive, and that a restricted part and a withdrawn part shown as restricted carry no title, owner or number; the contract test and `pnpm check` pass.
4. The include in the document preview (`src/managed/figures/document-include.tsx`, one line in `document-embed.tsx`, the raw text exposed by `part-content-load.ts`): an include of a document reads the included text through the existing snapshot reads, expands it with step 1, and draws it as the document's own Markdown under `under`, with nested figures, cards, documentation includes and placeholders drawn from the nested resolved embeds. Check: unit tests with a fake part reader for a whole document, a section, re-levelled headings, a nested figure, a nested restricted part showing the restricted line and no title, cycle, too deep and missing section placeholders, and a read failure falling back to the placeholder.
5. Provenance on hover (`src/managed/figures/include-provenance.tsx`): on hover and on keyboard focus of the included text, a thin margin line and a card with the source title, owner, publication number or "Draft", and "Open"; neither is printed, and without hover or focus the passage shows no boundary. Components come from the shared library unchanged; a gap is bridged in `src/compat/` and flagged. Check: unit tests for the card's content, the line and card shown only on hover or focus, its keyboard trigger and accessible name, and its print hiding; an accessibility review of the component.
6. After DG-139 lands: attached images in an included document load from that document's revision or publication. Check: a unit test that an included image's address names the included part, not the host; an image of a part the reader may not read never loads.
7. Contract text: a "Document includes (DG-142)" section in `docs/managed-server.md` (section rule, re-levelling, placeholders, budgets, provenance, the expansion module's function for DG-144 and DG-141, the section rule for DG-147). Check: `pnpm format:check` passes and every link resolves.
8. Shared seam, solo, last: hosted browser walk, step 21m (letter confirmed after merging main). An administrator publishes a document with two sections, one holding a figure of a published diagram; a second document includes it whole and includes one section; the preview shows the included text with re-levelled headings, the nested figure, and the provenance card on hover and on keyboard focus; a third include closes a cycle and shows the cycle placeholder; a reader without access to the included document sees only the restricted line and no title of it anywhere on the page. Check: a slice run of this walk with `documentWalk`, `documentTemplateWalk` and `documentReferencesWalk`, with no page errors.

## Milestones

- [x] Atlas-owned include expansion with provenance
- [x] Heading re-levelling and section cutting by stable id
- [x] Cycle and depth handling with placeholders

## Linked research

- [RS-10](/Research/RS-10-document-asset/topic.md)
