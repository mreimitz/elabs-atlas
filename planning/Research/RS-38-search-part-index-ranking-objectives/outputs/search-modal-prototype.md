---
type: "Source Reference"
title: "Interactive search modal prototype"
description: "Self-contained HTML companion to contract 4: the search modal with kind tabs, ranked sections, evidence rows with the owner's avatar, the preview with figure and outline, the time range as a bar chart with a range selector and an Updated or Created switch, tags as a filter and on the preview, the ladder's notices, the no-result state and the insert-reference mode, in light and dark; sample content only."
resource: "./search-modal-prototype.html"
tags: ["research", "source", "RS-38"]
timestamp: "2026-11-30T12:45:00Z"
status: "captured"
---

# Interactive search modal prototype

## Provenance

Written for RS-38 on 2026-11-30 as the visual target (fourth version, after the owner's reviews:
the timeline, the date switch, the owner avatars, the tags, and Open with Open tab were added) for
[contract 4](./2026-11-30-contract-search-modal.md). One file, no build step. It loads Source Sans
3 and Source Code Pro from Google Fonts and falls back to the system faces offline. All content
is sample text written for the prototype; a small script in the page stands in for the server's
ranked search. It connects to nothing and saves nothing. The bar at the bottom ("Prototype") is
not part of the design.

## Local artifact

Open [the interactive HTML](./search-modal-prototype.html).

Review paths:

1. "hybrid architecture" (the page opens with it): three title hits first, the published one
   ahead of "Your copy", then three text hits each with its part and snippet. Move with the arrow
   keys and watch the preview.
2. "disaster recovery": the heading match, the section as the figure, the outline with the dot on
   the matching part. Enter names the section it would open. Alt+Down walks the matches inside.
3. "typo: soverign": the notice and "Search for … instead", which leads to the no-result state.
4. "a question": the most-words stage with its notice and the missing words per row.
5. "warehouse": the diagram with the matched element outlined, catalog entries after the assets,
   the comment last. The tabs carry the counts.
6. "> action" and "recent": actions and the first-open state.
7. "Insert reference": the same surface opened from an editor: part types as tabs, parts as
   rows, "Writes this line" in the preview.
8. The time range: open "Updated any time". Drag across the bars, drag a handle, or focus a
   handle and use the arrow keys; switch to "Created"; try the quick ranges and "Reset". The list
   and the tab counts follow while you drag.
9. Other filters: the scope chip, "Titles only", "Newest first"; type `kind:story` or `in:public`
   into the field.
10. Every asset row ends with its owner's avatar; hover it for the name.
11. Tags: open "Tags" beside "In". Choose one or two (the counts are of the results), find one by
    typing, clear them. The preview shows the selected asset's tags; a click on one filters by
    it. Typing `tag:security ` in the field does the same.
12. Theme: light and dark.
13. Open and Open tab: press Shift+Enter (or "Open tab", or Cmd/Ctrl+click a row) on two or three
    rows: the search stays, each row gets the tab mark, the tabs appear in the strip behind, and
    the status text at the bottom right counts them. Then press Enter: the search closes and the
    asset shows at its first finding with the findings marked and the find bar at the top right.
14. Every state has an address (the query string): the parameters and the full list of states
    are in the [build specification](./2026-11-30-search-modal-build-spec.md), section 1. The
    state images in `scripts/spikes/rs38/states/` are made from those addresses by
    `scripts/spikes/rs38/capture-states.mjs`.

Deliberate limits:

- The figures and the timeline chart are drawn by the prototype; the product uses its own
  renderers and the charts package.
- The "Fragments" section, the `capped` and `partial` notices and the progress line of contract
  4 are specified and not drawn.
- An owner filter is not drawn.
- The app shell, the tab strip and the page shown after Open stand for the real shell, tabs and
  asset views; the find bar's previous and next buttons are drawn and do not step.
- Counts, dates, versions and "Used in" are sample values.
- Checked in a headless Chrome at 1440 by 900 in light and dark, and at 1100, 860 and 390 px wide:
  no console errors, no horizontal scroll, the dialog at 1040 by 664; keyboard paths (arrows,
  Enter, Cmd+Enter, Alt+arrows, Escape order, Cmd+K) and every control exercised by script, the
  timeline's drag, handle drag, handle keys, date switch, quick ranges and reset, and the tag menu,
  its find field, the preview's tag badges and the typed `tag:` term among them.
