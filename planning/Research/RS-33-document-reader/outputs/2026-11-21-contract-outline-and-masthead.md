---
type: "Research Output"
title: "Contract 3: outline rail and masthead"
description: "The binding rules for the document's opening and its navigation in the Web view: heading elements, the masthead and its trust strip, when a hero picture is drawn, the outline rail's model, states and narrow fallback, reading time and progress, and the changed-since-your-last-visit marks."
tags: ["research", "output", "RS-33"]
timestamp: "2026-11-21T12:10:00Z"
status: "review"
---

# Contract 3: outline rail and masthead

Binding for the masthead item, the outline item and the last-visit item. Decisions D3, D6 and D9.
Fixtures: `tests/fixtures/document-reader/outline/` and `masthead/`. Reference rules:
`scripts/spikes/rs33/fixtures/gen.mjs` (`readingMinutes`, `minutesLeft`, `heroPicture`,
`referencesChip`).

## 1. Heading elements

In the Web presentation the document's title is the one `h1`, a chapter (`#`) is `h2`, a section
`h3`, a subsection `h4`. Today the title is a `p` and `#` is drawn as `h3`
(`documentation-markdown.tsx`: `depth + 2`). The Pages view and the PDF keep their elements. Ids,
anchors and the `{#id}` grammar do not change.

## 2. Masthead

The default opening of every document, drawn on the wide track from the synthesised main hero
(`readWebBody`, `SYNTHESISED_HERO`). In order:

1. Eyebrow: the kind's label and the front matter's `category`, when present.
2. Title (`h1`) and, when present, the subtitle as the dek. Both keep the text measure.
3. Trust strip, one line that wraps: owner (avatar and name), publication state with its number,
   the date of the latest revision, reading time, the references chip, then Copy link and Copy
   Markdown. Copy Markdown copies the flattened Markdown the export already produces.
4. The lead, when the opening band or hero carries one (`heroDek`), as the document's lead paragraph
   under the masthead, not inside it.

At 1440 by 900 the masthead is at most 400 px tall and the first paragraph is visible without
scrolling.

**Hero picture.** `heroPicture` decides; cases in `hero-picture.cases.json`. A picture is drawn when
its width to height ratio is at most 4 and it is vector artwork or at least 1392 by 609 px (the
wide track at 16:7, times 1.5). Otherwise the masthead stays typographic. The reviewed 1182 by 90
streak is not drawn. A design's brand artwork may still decorate the masthead's corner as a
`decoration`; it is never stretched to fill a picture box. An author who writes `hero` with
`variant` gets that variant as today (RS-20); this rule governs the default only.

**References chip.** `referencesChip`; cases in `references-chip.cases.json`. Counts resolved
embeds in the states published, draft and withdrawn. "N live references" then "all current", or
the counts of withdrawn, draft and changed-since-approval parts. No embeds: no chip.

## 3. Outline rail

Replaces the section bar (`web-section-menu.tsx`) on containers of at least 1040 px. It reads the
menu model that exists (`deriveWebMenu` in `web-menu.ts`: groups, sections, includes, `::menu`
titles and `hide`). Model and states: `outline/outline.md` and `outline.expected.json`.

| Part | Rule |
| --- | --- |
| Entries | chapters, numbered `01`, `02` in order; an included document is a chapter as in the menu today |
| Title | not an entry. The title's own menu entry and `menu-title` are used by the narrow control only |
| Sections | shown for the open chapter only; the open chapter is the one that holds the reader's position |
| Current | the last listed heading above the reading line (140 px under the app header). A heading the outline does not list marks the listed heading before it |
| Progress | a 2 px line beside the entries, filled to scroll position over scrollable height |
| Foot | "N% read", a middle dot, "M min left" (`minutesLeft`), or "done" |
| Figures tab | a second tab lists the numbered figures (contract 2) with their captions; choosing one scrolls to it |
| Size | 248 px wide, sticky under the app header, own scroll; type 14/20, sections 13/20 |
| Keyboard | Up and Down move between entries, Enter goes, `[` and `]` go to the previous and next listed heading from anywhere in the document |
| Edit | an entry's menu keeps "Edit this section" (RS-20, section editing) |

**Narrow.** Below 1040 px the rail is a Contents control in a 40 px sticky bar: the control, the
current heading, the percent read. It opens the whole tree as a sheet. This is today's narrow
form; the `chaptersThatFit` overflow logic is no longer used at any width.

**Reading time.** `readingMinutes`: words over 230 per minute, rounded, at least 1; cases in
`reading-time.cases.json`. Words are the Web body's own count (`facts.words` of `readWebBody`),
without code blocks and hidden blocks, including included documents.

## 4. Changed since your last visit

Data exists: `asset_views` (migration 041) holds each viewer's views of a document with the
revision and the times; `history.compareRevisions` compares two revisions.

- The reader's previous view is their latest `user` channel view of this document that ended more
  than 30 minutes before the current one began (the view service's own re-open window).
- If that view's revision differs from the one shown, the sections whose text differs are listed:
  "N sections changed since you read this on (date)", with a link to the first. The outline shows
  one dot per chapter that holds a change (`outline.expected.json`, `changed`).
- No previous view, the same revision, or the owner's own draft views: nothing is shown.
- The server answers with heading ids only. It never returns another reader's views.

This is a new hosted read. It reaches MCP in the same item or the item records why not.

## 5. Acceptance

The outline fixture's model and four states; one `h1`, chapters `h2`; masthead at most 400 px at
1440 by 900 on the whitepaper fixture; the streak artwork not drawn as a picture; 20 chapters with
8 sections each stay usable in the rail (one open chapter, own scroll); keyboard path as specified;
below 1040 px the Contents control. Light and dark.

# Citations

- [Concept paper](./2026-11-21-document-reader-concept.md), sections 5.3, 5.4 and 5.10.
- Code: `src/managed/document-web/web-menu.ts`, `web-section-menu.tsx`, `web-blocks.ts`,
  `document-hero.tsx`; `src/documentation/documentation-markdown.tsx`;
  `server/managed/migrations/041-asset-views.sql`, `server/managed/view-services.mjs`.
- [RS-24 design specification](../../RS-24-premium-workspace-design/outputs/design-specification.md),
  section 4 (the canonical heading index).
- [Contract 2](./2026-11-21-contract-figures.md) for figure numbers.
