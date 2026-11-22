---
type: "Roadmap Item"
title: "Story slide rendering fixes: tables, product cards, kicker, grid type scale"
description: "Markdown tables render on story slides, product cards resolve in document-excerpt scenes, the section kicker flows below a long title, and a type-scale class on a grid wrapper behaves as documented (RS-36 contract B8 to B11)."
tags: ["roadmap", "DG-421"]
timestamp: "2026-11-22T17:22:32Z"
status: "planned"
mcp: "n/a: fixes existing rendering of stories; no new capability"
---

# Story slide rendering fixes: tables, product cards, kicker, grid type scale

## Goal

Markdown tables render on story slides, product cards resolve in document-excerpt scenes, the section kicker flows below a long title, and a type-scale class on a grid wrapper behaves as documented (RS-36 contract B8 to B11).

## Why it matters

Authors rebuilding a slide deck see raw pipes instead of tables, stuck placeholders that push content off the slide, and a kicker printed over the title, so the slides cannot be presented.

## Milestones

- [x] Markdown table on a content-region slide renders as a table, with a test that fails without the fix
- [x] product card in a document-excerpt scene resolves, with a test that fails without the fix
- [x] section kicker flows below a three-line title, with a test that fails without the fix
- [x] grid wrapper type-scale behaviour decided, implemented or documented, with a test

## Linked research

- [RS-36](/Research/RS-36-deck-fidelity-base-features/topic.md)

## Log

- 2026-11-22 B8 (tables). Cause: the slide renderer's Markdown reader (`renderMarkdown` in `server/managed/story-render.mjs`) knew paragraphs, lists and headings only, so a GFM table became one paragraph of pipes. Fix: a header row followed by a delimiter row of as many cells renders as `<table data-table="markdown">` with `data-align` from the delimiter, cells as inline Markdown; the layouts layer rules it in the design's roles (`muted` hairlines, `accent` under the header, header in the surface's title colour). Authored HTML tables are untouched. Test: `scripts/tests/story-slide-rendering-fixes.test.mjs` (B8).
- 2026-11-22 B9 (product cards in excerpts). Cause: the excerpt scene drew its section with no references (`bodyExtensionsOf(markdown, null, …)`, inherited from the DG-147 dialog), so every embed stayed "unresolved"; the cut section's directive numbers also differ from the whole document's. Fix: the excerpt reads the revision's (or publication's) live references with its text, re-indexes their embeds to the cut section (`cutDocumentSectionPart`, through `includedPart`'s `embeds`) and hands them to the body; images stay as before. A failed references read leaves placeholders and the excerpt still draws; an unresolved placeholder in an excerpt hides its pending status line so it stays compact. This supersedes DG-290's "the excerpt resolves nothing". Test: `scripts/tests/story-media-adapter.test.mjs` (B9). The frame overflow was reasoned from code, not reproduced in a browser.
- 2026-11-22 B10 (kicker under a long title). Cause: regions are absolute boxes of fixed height; a title wrapping past its 230px box ran into the kicker below it. Fix: a layout whose `kicker` sits below its `title` in the same column flows the two (title in the slide's flow at its corner with its box height as minimum, kicker after it at the authored gap); a title that fits leaves both where they were. Only the section layout of the shipped designs matches. Test: `scripts/tests/story-slide-rendering-fixes.test.mjs` (B10).
- 2026-11-22 B11 (type scale on a grid wrapper). Decision: inherit. CSS already inherits a `t-*` size to plain children and the contrast check already reads size from the nearest ancestor, so inheriting keeps the validation model. Cause of the bug: blank lines inside the wrapper split the HTML into chunks sanitized alone, so the wrapper was closed empty and the cells drew beside it at base size. Fix: the compiler joins an HTML chunk that leaves an element open with the HTML chunks after it until it closes (a Markdown chunk or directive ends the join; line numbers kept). Documented in `docs/story-design-classes.md` ("Type scale on a wrapper"). Test: `scripts/tests/story-slide-rendering-fixes.test.mjs` (B11).
