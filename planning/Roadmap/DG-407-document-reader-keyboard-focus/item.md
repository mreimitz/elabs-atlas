---
type: "Roadmap Item"
title: "Document reader: keyboard focus follows section links"
description: "In the Web view, following any in-page section link (a heading's section link, an outline rail or Contents entry, the masthead's first-change link, a footnote back link) moves keyboard focus to the target heading, so the next Tab and a screen reader continue from where the reader landed."
tags: ["roadmap", "DG-407"]
timestamp: "2026-11-22T03:55:00Z"
status: "active"
mcp: "n/a: keyboard focus in the Web view only, no hosted capability"
---

# Document reader: keyboard focus follows section links

## Goal

In the Web view, following any in-page section link (a heading's section link, an outline rail or Contents entry, the masthead's first-change link, a footnote back link) moves keyboard focus to the target heading, so the next Tab and a screen reader continue from where the reader landed.

## Why it matters

Found in the DG-379 review (2026-11-22): every section link scrolls the heading into view but leaves focus on the page body, so a keyboard or screen-reader user who follows a link starts again from the top of the page. The behaviour is shared navigation across DG-375, DG-378 and DG-379, so no single delivered item owned it.

## Milestones

- [ ] One shared helper moves focus to the target heading (tabindex -1, focus without a second scroll, no visible focus ring on pointer use) for every in-page section link in the Web view; Pages, PDF, the visual editor and product and project pages keep today's behaviour.
- [ ] A unit or browser test per entry point (heading section link, outline rail, Contents sheet below 1040 px, first-change link, footnote back link) asserts document.activeElement is the target heading and fails on today's code.
- [ ] The reader walk steps assert focus after a section link at 1280 px and 390 px.

## Linked research

- [RS-33](/Research/RS-33-document-reader/topic.md)
