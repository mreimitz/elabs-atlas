---
type: "Roadmap Item"
title: "One avatar colour from identity everywhere"
description: "Every person's avatar initials take one colour, from a hash of the person's id, identical on every surface (comment cards and marks, admin, explorer, access and share dialogs, project cards, page and people, Home, document hero, editing banner, history, mentions, pickers, Settings and the sidebar account row), and a person's comment marks draw in that same colour."
tags: ["roadmap", "DG-274"]
timestamp: "2026-10-29T01:33:30Z"
status: "done"
---

# One avatar colour from identity everywhere

## Goal

Every person's avatar initials take one colour, from a hash of the person's id, identical on every surface (comment cards and marks, admin, explorer, access and share dialogs, project cards, page and people, Home, document hero, editing banner, history, mentions, pickers, Settings and the sidebar account row), and a person's comment marks draw in that same colour.

## Why it matters

Owner decision 2026-10-29 (option B, one avatar colour everywhere): a person should be recognisable by one colour wherever they appear. Until now only comment authors were coloured, from a server-stored ink, and every other avatar showed grey initials.

## Owner decision 2026-10-29

"One avatar colour everywhere", option B. Every person's avatar (the initials, or the tint behind a picture that has not loaded) gets its colour from a hash of the person's id, identical on every surface. This reverses the rule of [DG-207](../DG-207-diagram-comments/item.md) (design update 2026-10-24, DG-207-b) that a comment author's ink is the one the server stored (`subjects.marker_color`, assigned in rotation at a person's first comment by [DG-203](../DG-203-comments-core/item.md)) and that this "stored ink wins" over the hash. The owner accepted both consequences: every commenter's colour changes once, and two people may share an ink. No server migration and no new server field: the server keeps storing and sending `markerColor`, and no colour reads it any more. The six-ink palette (`src/comments/marks/ink.ts`) stays, unless it fails contrast in light or dark.

## Design

- `inkIndex(subjectId)` is the FNV-1a hash of the id modulo six; `personInk(subjectId)` is its `--comment-ink-N` token. `threadInk` uses it for an open thread and pencil grey for a resolved one, as before.
- The shared avatar (`PersonAvatar`) washes a person's initials in their ink by default; `tint` only replaces it for a state (a resolved thread's pencil grey). It carries the colour as `data-ink`. A person not known by id (a handed-over folder's former owners, groups) keeps grey initials.
- Two avatars the design system draws itself take the same wash: Settings → Profile's picture (inline), and the sidebar's account row (`NavUser`) through a `data-person-ink` wrapper and one rule in `src/index.css`.
- Contrast: at DG-273's wash (letters 50% ink) the light coral initials read 4.4:1, under 4.5:1. The letters now take 45% ink, so every ink clears 4.5:1 in both themes (light 4.7–6.2:1, dark 5.6–6.0:1). The palette itself is unchanged.

## Acceptance criteria

- The same person's avatar shows the same ink on the editing banner, the compare header, the admin user list and a comment card, and their open comment marks and chips draw in it (unit test, `scripts/tests/person-surfaces-avatars.test.mjs`).
- A stored marker index changes no colour (`scripts/tests/comment-marks-shapes.test.mjs`).
- Every ink's initials clear 4.5:1 on their wash in light and dark, computed from the theme tokens.
- Screenshots of one person on a comment card, the admin user list, a share or access dialog, project people and Home, light and dark.
- Nothing visible changes beyond the colour.

## Out of scope

- Any server change: `markerColor` stays in the API and the database.
- A new palette or more than six inks.

## Milestones

- [x] PersonAvatar colours initials from the person's id by default; the comment card, chip and marks use the same id-based ink (DG-207-b's stored ink no longer read)
- [x] Avatars the design system draws itself (Settings profile picture, sidebar account row) take the same colour
- [x] Unit tests prove one person has the same colour on several surfaces and that the initials clear 4.5:1 in light and dark; screenshots of comment card, admin list, share dialog, project people and Home in both themes

## Linked research

No linked research yet.
