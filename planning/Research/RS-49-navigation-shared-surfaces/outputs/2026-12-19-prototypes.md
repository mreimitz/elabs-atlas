---
type: "Research Output"
title: "Navigation and shared surfaces: prototypes and specs"
description: "Before and after of a folder, Settings and Compare, plus specs for version history, text compare, comments, the asset picker, Settings Users, Reviews and the menu model."
tags: ["research", "output", "RS-49"]
timestamp: "2026-12-19T12:30:00Z"
status: "review"
---

# Navigation and shared surfaces: prototypes and specs

**Status: a proposal.** Pictures, not code. Nothing here changes a current contract until a roadmap item does. The editable source of every picture is the Design canvas `https://claude.ai/artifact/UqTrtGcwHgrK5eS8ah5WRC` (private Design canvas, owner only); the JPEGs in `prototypes/` are its exports at 1008 px width, taken 2026-12-19. Finding numbers (`U-`, `R`) refer to `docs/findings/2026-12-19-ui-audit-live.md`.

The surfaces every asset kind shares: where people find things, see who did what, compare, comment and pick.

## House rules every picture follows

- Menu and toolbar actions are icons; the label and shortcut appear in a tooltip and are the button's accessible name. A text button is used only for the one primary next step, in lime.
- Every user card, byline, owner line, lock, history entry, comment, review card and people row shows the person's avatar (photo, or initials on a colour from the name).
- One lime primary per surface; no status shown twice; brand-ui components and theme tokens only; generic names; everything a user can do stays doable over MCP.

## Before and after

Left: production on 2026-12-19. Right: the proposal with every finding applied.

| Screen | Before | After | Findings it answers |
| --- | --- | --- | --- |
| Folder page | ![before](prototypes/before-folder.jpg) | ![after](prototypes/after-folder.jpg) | R7, U-29 to U-37 |
| Settings | ![before](prototypes/before-settings.jpg) | ![after](prototypes/after-settings.jpg) | U-73 to U-80 |
| Compare versions, visual | ![before](prototypes/before-compare.jpg) | ![after](prototypes/after-compare.jpg) | U-117 to U-119 |

## Specs for builders

### Version history panel

![Version history panel](prototypes/spec-history-panel.jpg)

Entries grouped by day; a named version shows its name above the time; runs of autosaves fold into one line; every entry has the author's avatar and a summary built from the diff; one *Only named* switch; selecting an entry shows a read-only preview with a yellow banner, *Back* and one lime *Restore this version*; added shapes are outlined green, removed ones dashed red.

### Compare versions, text view

![Compare versions, text view](prototypes/spec-compare-text.jpg)

A change list on the left with counts, unified diff with word-level marks and folded unchanged lines, *Visual / Structured / Text* and *Unified / Split*; Split is offered only when both sides exist; J and K move between changes; both sides name time and author avatar.

### Comments panel

![Comments panel](prototypes/spec-comments.jpg)

Open and Resolved as one switch with counts; each thread names its anchor and offers *See in context*; avatar, name and time on one line that never wraps; replies indent under the first comment; resolve is an icon with a tooltip; the composer omits your own avatar; anchored text in the page carries a small avatar marker.

### Asset picker

![Asset picker](prototypes/spec-picker.jpg)

One picker for parts and references: a search field focused on open, scope chips on one line, results title first with path under it, a preview with name, path, description, use count and owner avatar, a keyboard legend, and insert with defaults (no second dialog).

### Settings, Users

![Settings, Users](prototypes/spec-users.jpg)

A routed Settings page with a You and an Administration group; a people table with 32 px avatars, name over email, role select, status chip, last active and a row menu; filters as one segmented control with counts; *Invite people* is the one primary.

### Reviews

![Reviews](prototypes/spec-reviews.jpg)

Its own page, separate from Trash: proposer avatar on every card, reviewers as an avatar stack, the proposer's note, a change summary, a single column for a new asset, and one decision pair (*Request changes*, *Approve and publish*) at the bottom with what approval does.

### Menus and toolbars

![Menus and toolbars](prototypes/spec-menus.jpg)

One action model per asset kind feeds the toolbar, the card menu, More and right-click. The toolbar shows frequent actions as icons with tooltips; menus show icon, label and shortcut in groups; checkbox items show their state; destructive items come last in red after a separator.

## Rules the builder checks against

- An action appears in the toolbar or in a menu, never both.
- Every icon button has an accessible name equal to its tooltip; tooltips are used on all icon buttons or none.
- Every person shown anywhere on these surfaces has an avatar.
- Lists of versions, comments and reviews have the same row anatomy: avatar 24 to 32, name 13 to 14/600, time 12 muted, one-line summary.

## References

Product patterns that informed these pictures are summarised in [the reference note](../sources/2026-12-19-reference-patterns.md).

# Citations

- `docs/findings/2026-12-19-ui-audit-live.md` (this repository)
- Design canvas: https://claude.ai/artifact/UqTrtGcwHgrK5eS8ah5WRC (export of 2026-12-19)
