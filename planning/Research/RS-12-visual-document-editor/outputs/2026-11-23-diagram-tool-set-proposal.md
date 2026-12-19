---
type: "Research Output"
title: "Diagram tool set — proposal for owner approval"
description: "Research output of RS-12 for DG-164: every control on a diagram page today, in view and edit mode, and a proposed tool set that follows the controls rule of 2026-11-22 and the story page's document bar: what stays, what merges, what moves into a menu and what goes, with the control each change replaces and the questions the owner must answer before DG-164 is built."
tags: ["research", "RS-12"]
timestamp: "2026-12-19T15:26:18Z"
status: "final"
---

# Diagram tool set — proposal for owner approval

Status: proposal written 2026-11-23 at the supervisor's request (DG-164 option b). **Approved by
the owner on 2026-12-19**, every question answered as recommended, with an empty-canvas hint added
to 6.3: see [the owner answers](../notes/2026-12-19-diagram-tool-set-owner-answers.md), which also
refreshes section 3 against main after DG-454.

## 1. Why this exists

DG-164 asks for the diagram page's tool set "defined with the owner". The owner said on
2026-10-19 that no second toolbar is built until that set is agreed, and that it must replace the
top bar's controls rather than repeat them. Since then the controls rule of 2026-11-22
(`.claude/rules/ui-controls.md`) fixed how every screen looks: one accent, bare icons by default,
three button kinds, one border per thing, a state shown once, one entry per action. The diagram
page has not been brought under that rule; this proposal does that and keeps the tool set the
2026-10-17 concept named as minimal (lens switch, layout, add node and edge, story).

The "on-canvas editing decision of 2026-10-10" that DG-164 depends on could not be found as a
written record in the bundle (searched `planning/` and `docs/` for it). The closest written
decisions are RS-25 (2026-10-31: elements are edited through a right-click Edit modal, the docked
inspector stays until the modal is proven, a node is added from right-click on empty canvas) and
this concept's D3. The proposal follows those. Question 6.1 asks the owner to confirm nothing else
was meant.

## 2. Inputs

- Inventory of today's controls, read from the code (not from a running app) on main `ac79a950`:
  `src/shell/top-bar.tsx`, `src/shell/document-chrome.tsx`, `src/interaction/`,
  `src/story/story-bar.tsx`, `src/chrome/`, `src/io/export-menu.tsx`.
- The design target `scripts/spikes/rs32/design/v2/` (story pages). Its document bar is the
  model: place and draft state on the left; the document's view switch in the centre; undo, redo,
  the accent Done and ⋮ on the right. In reading, Edit is a bare pencil and the only accent is
  Play on the main route. The target has no diagram page, so every diagram control below is a
  proposal against that pattern.
- RS-16's diagram findings that belong to DG-164 ([35] two Present buttons and unlabelled view
  toggles, [38] Legend popover, [39] Export menu grouping, [40] presentation legend, [41] story bar
  layout, [42]/[51] Save versus Done and the Problems pill, [45] Visual layout dialog with no
  changes, [47]/[52] Documentation toolbar, [48] Inspector help text). The screenshots behind them
  live in the owner's untracked review folder and were not available; the one-line summaries in
  `RS-16/topic.md` were used.

## 3. Today, in short

An architecture diagram (the kind with most controls) shows in **view mode** 11 top-bar controls
and in **edit mode** 17, plus the canvas overlays (title block, legend, zoom, story bar). Against
the controls rule:

| Breach | Where |
|---|---|
| Outline buttons | Edit, View only, Export, Re-layout, Source, Inspector, Done, Use this template, Back to figure |
| Key chips beside labels | Edit and Done carry an `E` chip |
| No accent where one belongs | Done is not accent-filled on diagrams (only on story pages) |
| Two entries to one action | Present (top bar) and Present story (story bar); Use this template and Make a copy; Copy link and Copy link to here (different targets, see 4.4) |
| A state shown twice | "Has problems" badge on the left and the problem sign on Done, both in edit mode |
| Labelled ghost buttons (not one of the three kinds) | View options, Details, Legend, Walk through N steps |
| Two segmented groups side by side in the centre | Lens and Detail level (the unlabelled toggles of finding [35]) |

## 4. Proposed tool set

### 4.1 View mode, top bar

| Place | Control | Kind | Replaces / why |
|---|---|---|---|
| Left | Location (folders, file name) | text links | unchanged |
| Left | One state badge: Private draft, Template or Has problems | filled badge, no border | unchanged, but "Template" loses its outline |
| Centre | Lens: Technical, Visual (the kind's own pair for other kinds) | segmented | unchanged; the one centre control, like Story/Slides/Source on the story page |
| Right | View (sliders icon) | bare icon, menu | replaces **View options** (labelled ghost), **Detail level** (second segmented group) and **Flow animation** (separate icon); all three move into this menu |
| Right | Comments | bare icon, pressed state | unchanged; tooltip gains its key C |
| Right | Present | bare icon | unchanged; also takes over the story bar's Present story (4.3) |
| Right | Export | bare icon | replaces the outline Export button; same menu |
| Right | Edit | bare pencil icon, E in tooltip | replaces the labelled outline Edit with its key chip; matches the target's reading bar |
| Right | ⋮ More | bare icon | unchanged; gains "Use this template" (4.4) |

No accent in the view-mode top bar, as in the target's reading view. When the diagram has story
steps, the story bar's Play is the screen's one accent (4.3).

**View menu** (new place, existing entries): Detail level (Faithful, Balanced, Simplified, as a
radio group); Direction and Node style ("For your view"); Flow animation on/off (technical lens);
Collapse all, Expand all; and "Reset to the diagram's own setting" when a personal override is
set. While an override is set, the View icon carries a small filled dot; the "Your view" text
and the separate reset icon leave the bar (the state shows once, on the icon).

View mode goes from 11 top-bar controls to 8.

### 4.2 Edit mode, top bar

| Place | Control | Kind | Replaces / why |
|---|---|---|---|
| Left | Location, state badge, save state ("Saved" / "Not saved") | text, filled badge | the "Has problems" badge leaves in edit mode; Done shows problems (state shown once) |
| Centre | Lens: Technical, Visual, Source | segmented | replaces the labelled outline **Source** toggle: Source becomes the third view, as on the story page; on desktop it opens the canvas and source side by side, on phones source alone |
| Right | Layout (layout icon) | bare icon, menu | replaces **Auto/Manual** (segmented), **Re-layout** (outline icon), **Visual layout** (bare icon) and the edit-mode **View options** ("Changes this diagram") |
| Right | View | bare icon, menu | same menu as view mode, minus the entries that moved into Layout |
| Right | Inspector | bare icon, pressed state | replaces the outline toggle; stays only until RS-25's Edit modal is proven, then goes |
| Right | Comments, Present, Export | bare icons | unchanged from view mode |
| Right | Undo, Redo | bare icons | moved from the left to sit before Done, as in the target |
| Right | **Done** | **accent**, labelled | replaces the outline Done with its key chip; E in the tooltip; a problem sign and its hover list stay on it |
| Right | ⋮ More | bare icon | unchanged |

**Layout menu** (new place, existing entries): Automatic or Manual layout (radio); Lay out again
now; Direction and Node style ("Changes this diagram"); Visual layout preview…, which opens the
existing dialog and is disabled with a reason when it would change nothing (finding [45]).

Edit mode goes from 17 top-bar controls to 12, with Done as the one accent.

### 4.3 Story bar (diagrams with story steps)

Keeps Walk through N steps (as the gray plate), Previous, Next and Play. Play is the accent while
no other accent is on screen (view mode); in edit mode Done holds the accent and Play is the gray
plate. **Present story** and the "Story actions" menu leave: the top bar's Present starts from
the current step whenever a story is open (finding [35], one entry per action). Restart and End
stay as bare icons.

### 4.4 Menus and other overlays

- **More (⋮)** gains "Use this template" on templates, replacing the labelled outline button
  next to the badge (it duplicated Make a copy, which it replaces on templates).
- **Copy link** (More, the document) and **Copy link to here** (right-click, an element) stay: they
  copy different links. Question 6.4 checks the owner agrees.
- **Export** keeps its entries; grouped into Picture (PNG 1×/2×/3×, SVG, Copy as PNG, transparent
  background) and Page (Interactive HTML, its privacy note) per finding [39].
- **Title block Details**, **Legend** and **Back to figure** become the gray plate (labelled, not
  accent) instead of ghost or outline; the legend's presentation copy follows the same change
  ([38], [40]).
- **Zoom, minimap, right-click menu**: unchanged.

### 4.5 Fixed and floating presentations

DG-164's milestone asks for both, from one registry. Proposal: the **fixed** presentation is the
edit-mode top bar above; the **floating** presentation is the existing right-click menu, which
already opens at the selection by keyboard (Menu key, Shift+F10) and carries Edit…, Delete… and
Add node here… in edit mode. Both read their entries from one registry, so the same action has
one icon, name and shortcut everywhere. A separate floating toolbar beside a selected node would
repeat the right-click entries on the same screen, which the rule forbids, so none is proposed.

### 4.6 Adding nodes and connections

The 2026-10-17 minimal set names "add node and edge". RS-25 put adding a node on right-click
(chooser first), and connections are drawn from a node's handle in edit mode. A toolbar button
would be a second entry to each, so none is proposed; the tool set covers them through the
floating presentation in 4.5. Question 6.3 asks the owner whether discoverability needs more,
for example an empty-canvas hint in edit mode instead of a button.

## 5. Acceptance criteria if approved

1. View mode shows at most 8 top-bar controls and edit mode at most 12 on an architecture
   diagram at desktop width; other kinds no more than that.
2. No outline, dashed or labelled ghost button remains on a diagram page; no key chip beside a
   label; every tooltip names the shortcut where one exists.
3. Edit mode has exactly one accent (Done); view mode has none in the top bar and Play is the
   accent only on a diagram with story steps.
4. No action has two entries on one screen: Present, make-a-copy and problems each show once.
5. The fixed bar and the right-click menu read one registry (one icon, name and shortcut per
   action), keyboard-operable; the narrow-width "Diagram options" fold keeps working.
6. Hosted walk checks cover the bar in both modes, both themes, desktop and phone widths.

## 6. Questions for the owner

1. **The 2026-10-10 decision.** No written record of an "on-canvas editing decision" on that day
   was found. Is RS-25 (right-click Edit modal, add node from empty canvas) what it meant, or was
   there more?
2. **View and Layout menus.** Folding Detail level, Flow animation and the layout controls into
   two icon menus cuts the bar by a third but hides them one click deeper. Accept?
3. **No add button.** Adding a node stays on right-click and connections on drag; no toolbar
   button. Accept, or is an add button the one exception?
4. **Copy link twice.** The document's link in ⋮ and an element's link on right-click stay as two
   entries. Accept as different actions?
5. **Source as a view.** Source becomes the third choice of the centre switch (Technical, Visual,
   Source) instead of a separate toggle. Accept?

# Citations

- [DG-164 item](../../../Roadmap/DG-164-diagram-tool-set-for/item.md)
- [Visual editor concept](2026-10-17-visual-editor-concept.md) §2.9 and D3
- [Owner decisions 2026-10-17](../notes/2026-10-17-owner-decisions.md)
- [RS-25 element edit modal concept](../../RS-25-diagram-element-edit-modal/outputs/2026-10-31-element-edit-modal-concept.md)
- [RS-16 UI and UX consistency review](../../RS-16-ui-ux-consistency-review/topic.md)
- Controls rule `.claude/rules/ui-controls.md` and design target `scripts/spikes/rs32/design/v2/`
