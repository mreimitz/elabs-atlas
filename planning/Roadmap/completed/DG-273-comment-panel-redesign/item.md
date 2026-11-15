---
type: "Roadmap Item"
title: "Comment panel redesign: one shared panel of cards with inline replies"
description: "Diagrams and documents share one redesigned comment panel: every comment is a card with its replies inline under it, Open / Resolved / All pills with a search box, the other filters in a small menu, an empty-state picture, and suggestion cards that show the change with Accept and Reject."
tags: ["roadmap", "DG-273"]
timestamp: "2026-10-27T17:12:23Z"
status: "done"
---

# Comment panel redesign: one shared panel of cards with inline replies

## Goal

Diagrams and documents share one redesigned comment panel: every comment is a card with its replies inline under it, Open / Resolved / All pills with a search box, the other filters in a small menu, an empty-state picture, and suggestion cards that show the change with Accept and Reject.

## Why it matters

The owner asked on 2026-10-27, after document comments shipped, for the comment panel to be redesigned for diagrams and documents alike; the redesign holds the release.

## Owner decisions

Owner decisions, 2026-10-27 (through the batch supervisor):

1. Holds the release; built right after DG-272, by the session that built DG-272.
2. Threads: replies inline in the list. Every comment is a card; replies sit under it with a thin thread line and a small Reply link. No separate page per thread.
3. Filters: Open / Resolved / All as pills in one row, with a search box under it that filters this panel's comments. Everyone / Mine / Mentions and Position / Recent move into a small filter menu.
4. Extras: empty-state picture YES ("No comments yet", select text or a shape and choose Add comment). Emoji reactions NO.

Also asked for: card actions, where a check mark resolves and the more menu holds Edit, Copy link and Mute; deep links, keyboard, focus, Ctrl+Enter, pictures and mentions kept; brand-ui tokens and components in light, dark and phone width. DG-209's suggestion cards fit the new card: struck old text, inserted new text, and Accept / Reject in place of Resolve; the walk slots `comment-suggestion-change` (with `del` / `ins`), `comment-accept` and `comment-reject` stay. Anything not covered here goes to the supervisor as a proposal with a sketch before it is built.

Decision 2026-10-27 (batch supervisor, owner away), on how inline replies show: a card expands in place, one card open at a time; the other cards show their first comment and "N replies". Showing every card's replies at once is a gap for later.

## Milestones

- [x] Owner decisions recorded (2026-10-27).
- [x] One shared panel on diagrams and documents: every comment a card, replies inline under it with a thin thread line and a small Reply link; no separate page per thread.
- [x] Open / Resolved / All pills in one row with a search box under it; Everyone / Mine / Mentions and Position / Recent in a small filter menu.
- [x] Card actions: a check mark resolves; the more menu holds Edit, Copy link and Mute; suggestion cards show struck old text, inserted new text, and Accept and Reject in place of Resolve.
- [x] Empty state with a picture: No comments yet, select text or a shape and choose Add comment.
- [x] Deep links, keyboard, focus, Ctrl+Enter, pictures and mentions still work; brand-ui tokens and components in light, dark and phone width.
- [x] Comment walks green, changed behaviour tests explained, pnpm gate --full stamped, screenshots in light, dark and phone width.

## Linked research

- [RS-17](/Research/RS-17-collaboration-comments-history-reviews-views/topic.md)
