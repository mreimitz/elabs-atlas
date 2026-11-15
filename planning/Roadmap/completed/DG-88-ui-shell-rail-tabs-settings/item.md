---
type: "Roadmap Item"
title: "Shell: labeled rail, pinned Home tab, theme switch, settings sheet"
description: "The sidebar rail is a labeled navigation with the green active bar, Home is a pinned tab that cannot be closed, the top bar carries the workspace name and a Bright / Dark / System theme switch, Settings is a left-tabbed sheet with theme preview tiles and the shared shortcuts list, the empty workspace route shows a first-run state, and the footer item count appears only in library browsers."
tags: ["roadmap", "DG-88", "ui", "P1"]
timestamp: "2026-10-10T11:42:50Z"
status: "done"
depends_on: ["DG-84", "DG-85", "DG-86", "DG-87"]
effort: "S (half a day)"
priority: "P1"
source: "docs/findings/2026-10-03-ui-concept-drafting-table.md"
track: "experience"
---

# Shell: labeled rail, pinned Home tab, theme switch, settings sheet

## Goal

The sidebar rail is a labeled navigation with the green active bar, Home is a pinned tab that cannot be closed, the top bar carries the workspace name and a Bright / Dark / System theme switch, Settings is a left-tabbed sheet with theme preview tiles and the shared shortcuts list, the empty workspace route shows a first-run state, and the footer item count appears only in library browsers.

## Why it matters

The collapsed rail shows seven unlabeled icons that are tree sections rather than a navigation, Home is a closable tab, the top bar is an empty strip with one toggle, and Settings offers Bright and Dark but not the System option PRODUCT.md promises. Fifth and last slice of the drafting-table UI concept in the finding (in the source repository).

## Boundary

- `src/shell/theme-preference.ts`: the app's one theme preference (Bright, Dark, System) in `localStorage`, resolved against the OS scheme and applied through the provider by `ThemePreferenceSync` (`src/main.tsx`); the earlier brand-ui "system" flag migrates. The tab strip's and the top bar's `ThemeSwitcher` are controlled by it; the Settings tiles read and write it, so no control can disagree.
- `src/shell/settings-dialog.tsx`: a left-tabbed sheet (Appearance · MCP · Access · Shortcuts, stacked on phones); Appearance offers three theme tiles drawn from each theme's own tokens (`data-theme` scoping), as a radio group with the check and ring marking the choice; Shortcuts is the shared `KeyboardShortcuts` list in three groups.
- `src/shell/doc-tabs.tsx`: Home is pinned for the mouse (no close button, no middle-click close) and announced as such; Delete and ⌥W still close it, so the empty-workspace route and its tests hold (owner to confirm whether the keyboard close should go too).
- `src/index.css`: the current rail item carries a short primary bar at its leading edge, in the icon rail and the expanded panel.
- `src/app.tsx`: the empty workspace route is a `StatePanel` with `FirstRunIllustration`, the same heading and "Open Home" action.
- `src/home/home-view.tsx`: the footer count shows in library browsers only, never on the landing.
- Out of scope, deliberately: a workspace name in the top bar (local mode has no workspace name in the session; the footer's "Local workspace" stays), labels on hover-expand of the collapsed rail (the library sidebar already provides tooltips).

## Acceptance

- The current rail item shows a primary-coloured bar; the Home tab renders no close button; the landing footer shows no count while `#catalog` does.
- Settings: three theme tiles; choosing System applies the OS scheme, follows a scheme change live, survives a reload, and shows as the current choice in the strip's switcher; a pick in the strip updates the stored preference.
- Shortcuts tab lists every binding of `SHORTCUTS` (alternates included) in the shared component.
- `#workspace` shows the illustration, the "Your workspace is ready" heading and "Open Home"; `tests/home-tabs.mjs` passes unchanged.
- Both themes at 1440 and 1024; `pnpm check`, `pnpm format:check`, `pnpm planning:check`, `pnpm lint:claude` green.

## Milestones

- [x] Define the implementation boundary.
- [x] Complete the planned work (branch `claude/practical-galileo-9knw8q`).
- [x] Verify the acceptance criteria (evidence appended to the finding). Retire with `/complete-roadmap` after merge.

## Linked research

No linked research yet.
