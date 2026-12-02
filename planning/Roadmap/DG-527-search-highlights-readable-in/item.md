---
type: "Roadmap Item"
title: "Search highlights readable in the dark theme"
description: "Every search-window highlight (document evidence, comment snippets, titles and the thread preview, all drawn by HighlightedText with ink mark) draws its text in the highlight foreground token on the highlight fill, as the RS-38 build spec token map row --mark already says, so a marked word reads clearly in light and dark."
tags: ["roadmap", "DG-527"]
timestamp: "2026-12-02T14:33:25Z"
status: "planned"
mcp: "n/a: visual change to the search window only, no hosted capability added or changed"
---

# Search highlights readable in the dark theme

## Goal

Every search-window highlight (document evidence, comment snippets, titles and the thread preview, all drawn by HighlightedText with ink mark) draws its text in the highlight foreground token on the highlight fill, as the RS-38 build spec token map row --mark already says, so a marked word reads clearly in light and dark.

## Why it matters

In the dark theme the mark inherits the surrounding light text (muted-foreground oklch 0.72 or popover-foreground 0.95) on the bright highlight fill (oklch 0.82), so highlighted words, the very evidence search exists to show, are the faintest text on screen. Observed in DG-486 browser inspection and recorded there as a known gap.

## Milestones

- [ ] Mark text uses the highlight foreground token in both themes: every <mark data-search-mark> in the search window has a WCAG 2.x contrast ratio of at least 4.5:1 between its computed text colour and computed background, in light and dark, measured in the browser on document evidence, a comment snippet, a title mark and the thread preview.
- [ ] A unit test pins the mark's colour classes and fails without the fix (fail-without-fix proof recorded in the log).
- [ ] A walk step (searchCommentsWalk or the search modal step that draws evidence marks) asserts the 4.5:1 ratio from computed styles in light and dark, and passes; no other mark (find bar, editor find highlights, sidebar and popover bold matches) changes appearance.

## Linked research

- [RS-38](/Research/RS-38-search-part-index-ranking-objectives/topic.md)
