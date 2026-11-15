---
type: "Research Note"
title: "Spikes: release-notes view, board drag, actionable inbox entries"
description: "Three reuse spikes for RS-23 on main at 15d4acd8: whether the About-Atlas release-notes view can render a document, whether the sidebar/Explorer drag rules carry a board column drop, and whether inbox entries can carry an approve/decline request."
tags: ["research", "RS-23", "spike"]
timestamp: "2026-10-26T15:03:31Z"
status: "final"
---

# Spikes: release-notes view, board drag, actionable inbox entries

## 1. Release-notes view → a document's headings: yes, through one adapter

`src/settings/about-tab.tsx` renders the brand-ui changelog block (`changelog-01`) over `RELEASE_NOTES: ReleaseNote[]` from `src/settings/release-notes.ts`: `{date, version?, changes: [{type: "new"|"improved"|"fixed", text}]}`. The Releases tab therefore needs only an adapter `releasesFromDocument(markdown): ReleaseNote[]` that reads `## <version> — <date>` headings and their bullets (a leading `**New**`, `**Improved**` or `**Fixed**` maps to `type`, else `improved`), and the same block renders it. The About tab keeps its static array; the block is shared, the data source differs. Pure, unit-testable, no new component.

## 2. Board drag → column drop: reuse the drag, new drop rules

Rows are dragged with `MANAGED_DRAG_TYPE` and `encodeDrag` (`src/managed/drop-move.ts`, `src/explorer/item-context-menu.tsx`); drops run React-free rules (`decideDrop`) that ask the server for a move preview and either commit, open the Move dialog or refuse. A board drop is not a move (the folder stays) but a stage write, so the board reuses the drag encoding and the DnD wiring and adds its own React-free rules module `stage-drop.ts` (`decideStageDrop`: is the dragged item a project file, may the person set its stage, which column) in the style of `drop-move.ts`, with the same testing approach. Column-to-column DnD itself is the ordinary HTML5 drag the Explorer already uses; no library.

## 3. Actionable inbox entries: the pattern exists

`notification_entries` (migration 027) has an event CHECK that each feature widens (DG-143 `part-republished`, DG-210 the comment kinds, **lock take-over requests** and review decisions). A lock take-over request is already an entry a person answers from the inbox, so an application is one more event kind, `project-application`, whose entry carries the application id and whose Approve / Decline buttons call the application's own route (the decision lives in the `project_applications` table, never in the entry). Decision entries (`project-application-approved|declined`), `project-release` and `project-stage` are plain entries. Email and digest follow DG-210's opt-in. No new inbox mechanism.

# Citations

- `src/settings/about-tab.tsx`, `src/settings/release-notes.ts`
- `src/managed/drop-move.ts`, `src/managed/folder-drop.ts`, `src/explorer/item-context-menu.tsx`
- `docs/managed-platform-contract.md` (inbox DG-143, comments DG-203), [DG-210](../../../Roadmap/completed/DG-210-comment-notifications/item.md)
