---
type: "Research Note"
title: "What Atlas already has: reusable components for Lineage and the three moments"
description: "An inventory of the components, patterns and library parts that exist in Atlas today and can carry the Lineage modal and the three moments. For 63 needs of the design it names what exists, where, how widely it is used, and whether it fits as is, needs extending, or is new. Also lists fitting library parts Atlas does not use yet, the house rules for controls that the prototypes break, and where a study page belongs. Read from the code on main and the installed component libraries on 1 January 2027; nothing was run."
tags: ["research", "note", "RS-53"]
timestamp: "2027-01-01T19:40:00Z"
status: "review"
---

# What Atlas already has: reusable components for Lineage and the three moments

1 January 2027. The last part of this research, asked for by the owner: "check Atlas for already existing reusable components." The prototypes of this topic are hand-drawn; this note says what they should be built from.

## 1. The result

| | Needs | Share |
| --- | --- | --- |
| Exists and fits as is | 33 | 52% |
| Exists and needs extending | 24 | 38% |
| New | 6 | 10% |
| All | 63 | |

Three things follow.

1. **The design effort is mostly composition.** The modal, the canvas, zoom and overview, the card frame, faces, covers, loaders, toasts, menus, compare views, the readiness list, the Home slots and the inbox exist and are used widely.
2. **Four limits of the prototypes disappear by using what exists:** zoom and an overview, arrow-key walking, a real before and after, and loading and failure states.
3. **What is new is small and specific:** the mark, the two ends of a card, stable places in columns, three actions (Confirm, Hold, Let go), "Hold all for today", and three more filter chips.

## 2. How it was read

- The interface code on main under `src/`, by file headers and imports. "n files" is the number of non-test files that import it.
- The installed libraries: `@elabs-ai/components-ui`, `-flow`, `-charts`, `-data`, `-editor`, `-icons`, `-tokens`, all at 6.1.0, and the bridge in `src/compat/flow`.
- Atlas imports 273 names from the ui package. The most used: `Button` (319 files), `Text` (236), `Input` (112), `Dialog` (103), `Badge` (101), `StatePanel` (89).
- Nothing was run. A file header says what a component is for; whether it takes the new content without change is a judgment until someone builds with it.

## 3. The inventory

### A. The shell of the modal

| Need | What exists | Where | Fit | Note |
| --- | --- | --- | --- | --- |
| A very large modal | The design system's `Dialog` at its `full` size, as the Explorer uses it | `src/explorer/explorer.tsx`; `@elabs-ai/components-ui` `Dialog` (103 files) | **As is** | The Explorer has no header row; Lineage needs one line for the asset it is about |
| Ordinary dialogs inside it (Ask, Use in) | One dialog shell with fixed sizes | `src/shell/dialog-shell.tsx` (86 files), `dialog-sizes.ts` | **As is** |  |
| Escape and stacking | One layer stack: Escape closes the topmost layer only | `src/shell/layer-stack.ts` (36 files), `src/explorer/explorer-modal.ts` | **As is** | The prototype's "first Escape clears the selection" must be fitted to this contract or dropped |
| Focus back to where the person was | Named focus targets after a layer closes | `src/shell/focus.ts` (35 files) | **As is** |  |
| Its own address | Hash routes, and `&name=value` parts | `src/routes/use-hash.ts` (149 files), `find-param.ts`; the story route map has its own link | **Extend** | One new part of the address |
| One modal taking another's place | The reference picker hands its question to the search window and gets the choice back | `src/shell/search-modal/reference-insert.ts` | **Extend** | The only precedent for "no two large modals"; the return path exists |
| The key L, and "Lineage" as a command | One keyboard map and the command list of search | `src/shell/keymap.ts` (17 files), `search-modal/use-search-actions.ts` | **Extend** | Must be added to `docs/keyboard.md` and the Settings list in the same change |
| Map or List switch | `ToggleGroup`, `SegmentedField` | `@elabs-ai/components-ui` (48 and 10 files) | **As is** |  |

### B. The map

| Need | What exists | Where | Fit | Note |
| --- | --- | --- | --- | --- |
| A canvas with pan, zoom and selection | The flow canvas (`CanvasShell`) | `src/compat/flow` over `@elabs-ai/components-flow`; used by the diagram canvas, the story map and the visual canvas | **As is** |  |
| Zoom buttons and a small overview | `ZoomControls`, `FlowMiniMap` in one place | `src/chrome/canvas-navigation.tsx` (4 files) | **As is** | Settles "no zoom, no overview" of the prototypes |
| A read-only map with its own link | The reader's story map | `src/story-player/explore/route-map.tsx` | **Extend** | The closest existing thing to the Lineage map |
| Walking the map by arrow keys | Roving focus: left, right, up, down, Home, End | `src/story-player/explore/line-map.tsx` | **Extend** | The prototypes have no arrow-key walking; the model exists |
| The card as a node | `FlowNodeCard` | `src/compat/flow/flow-node-card`; every diagram node kind uses it | **Extend** | Needs the asset content of section C |
| "Show 8 more" and an empty slot | `FlowPlaceholderCard` | `src/compat/flow/flow-placeholder-card`; the story map uses it | **As is** |  |
| A hub folded into one card with a count | A story section collapses to a stacked card with a count | `src/story-studio/studio-groups.tsx`; `FlowGroupNode` | **Extend** |  |
| Line styles | One neutral gray, one width; kinds differ by arrowhead and dash only | `src/edges/edge-style.ts` (16 files) | **Extend** | Follows, fixed copy and "via" fit as dashes. The prototype's blue hold mark breaks the rule: it must be a shape, not a colour |
| A number on a line | `FlowWeightedEdge` | In the flow package; not used in Atlas yet | **As is** | For "14" on a line to a folded hub |
| A marker travelling along a line | `FlowEdgeTokens` | In the flow package; not used in Atlas yet | **As is** | For replaying where a version went |
| Motion that respects "reduce motion" | Durations and easing read from the tokens | `src/motion.ts` (40 files) | **As is** |  |
| The dotted ground | The dot ground | `src/ground/dot-ground.tsx` | **As is** |  |
| A legend | The diagram legend; the flow `Legend` | `src/chrome/diagram-legend.tsx` | **Extend** |  |
| Columns by steps, with places that never move | Layout by `elkjs`; `layoutFlow` in the flow package | `src/layout/use-diagram-layout.ts` | **New** | Automatic layout moves cards. The stable slot rule is a small module of its own |

### C. A card and what is on it

| Need | What exists | Where | Fit | Note |
| --- | --- | --- | --- | --- |
| Kind icon and kind name | One registry of asset kinds | `src/managed/asset-kinds.ts` (49 files) | **As is** |  |
| The owner's face | One face for every person, a stack of faces, a hover card | `src/managed/person-face.tsx` (47 files), `person-face-stack.tsx`, `person-card.tsx` | **As is** |  |
| A thumbnail of the asset | One cover for Home, the Explorer, a tab preview and search | `src/home/asset-cover.tsx` (5 files) | **As is** |  |
| The standing (Draft, Published, Confirmed, Needs review) | `StatusBadge`, `Badge`; the state marks of the asset bar; the state word of a search row | `@elabs-ai/components-ui` (10 and 101 files); `src/managed/document-chrome.tsx`; `search-modal/result-row.tsx` | **Extend** | Two new standings. House rule: a state is shown once, and on an asset page it belongs in the bar |
| "Used in 9" on many cards at once | The "eye N" view count, one request per screen | `src/stats/view-count.tsx` (5 files) | **Extend** | Same batching for the use count |
| Tags | Tag chips with "+N" | `src/managed/item-tags.tsx` (7 files) | **As is** |  |
| The mark in the bar (parts, a line, uses) | A `DraftingMarks` component exists in the library (2 files); nothing draws a dimension line with two numbers | `@elabs-ai/components-ui` | **New** | Not opened beyond its name |
| The two ends of a card | Nothing | None | **New** | A count that is also the control to go further |

### D. The list and the Details panel

| Need | What exists | Where | Fit | Note |
| --- | --- | --- | --- | --- |
| The docked panel and its tabs | The Details panel | `src/managed/details-panel.tsx`; `InspectorPanel` | **As is** |  |
| Uses, page by page, with a failure state | Used in | `src/managed/used-in-panel.tsx`, `used-in-card.tsx` | **Extend** | Becomes the Lineage list: parts are added above uses |
| A row: name, one line about it, Open | The row of an asset a design reaches | `src/reviews/design-follower-row.tsx` | **As is** | Also the row of the receipt |
| "What changed", newest first, with Show more | Newest changes | `src/managed/newest-changes.tsx` | **As is** |  |
| The sentence for a list that was cut | One rule and one sentence | `src/managed/list-cut.ts` (6 files) | **As is** | For "at least 200" |

### E. Actions

| Need | What exists | Where | Fit | Note |
| --- | --- | --- | --- | --- |
| Open, Lineage and the rest in every menu | One list of menu entries for every surface | `src/managed/menu-entries.tsx` (17 files), `src/explorer/item-actions-menu.tsx` | **Extend** | "Lineage" replaces "Used in" in this one list |
| A control's name and tooltip | One helper for both | `src/shell/with-tooltip.tsx` (58 files) | **As is** |  |
| Ask the owner | Comments with mentions, threads and assigning | `src/comments/comment-composer.tsx` (5 files) | **Extend** | A request is a comment with a kind |
| Use in: choose one of my assets | The reference picker and its insert path | `src/managed/reference-picker/reference-picker-dialog.tsx` (9 files) | **Extend** | Opened the other way round: the part is known, the target is chosen |
| Confirm, Hold, Let go | Nothing | None | **New** | Three small actions with a way back |

### F. States and feedback

| Need | What exists | Where | Fit | Note |
| --- | --- | --- | --- | --- |
| Loading, then "Could not load" with Retry | One loader rule (8 seconds) and one failure state | `src/managed/timed-loader.ts` (30 files), `load-failure.tsx` (16 files); `StatePanel` (89 files), `Skeleton`, `EmptyState` | **As is** |  |
| A message with Undo | Toasts; the studio's rule that Undo lasts only while the change is the last one | The toasts used across the app; `src/story-studio/studio-toast.ts` (7 files) | **As is** |  |
| "I understand" before something that reaches others | The lock-out warning and its acknowledgement | `src/managed/lockout-warning.tsx` | **As is** | The pattern for the assistant's acknowledgement on the server side |

### G. Moment 1: before you build

| Need | What exists | Where | Fit | Note |
| --- | --- | --- | --- | --- |
| The Create window with a live sheet beside the gallery | The Create window | `src/home/create-dialog.tsx` (7 files) and `src/home/create/` | **Extend** | "Already in Atlas" goes on the sheet |
| "Start from" | The field exists | Seen on the hosted build | **As is** |  |
| Search rows, preview, kind tabs with counts | The one search surface | `src/shell/search-modal/` (`result-row.tsx`, `result-preview.tsx`) | **Extend** | Standing and use on a row; a copy under its origin |
| "Found by: pricing, overview" | Matched words highlighted with a snippet | `src/shell/search-evidence.tsx`; `MatchHighlight` | **As is** |  |
| A copy that knows its origin, with Compare | "The original was updated" | `src/managed/source-update.tsx` | **Extend** | Gets "Use the original" |

### H. Moment 2: before you present

| Need | What exists | Where | Fit | Note |
| --- | --- | --- | --- | --- |
| The note in the story bar | The pins notice and Update pins | `src/managed/stale-pins.ts` | **Extend** | Reworded, with a preview |
| Before and after of a part | Compare views for text, parts and story scenes | `src/history/compare/`, `src/managed/revision-preview.tsx`, `exact-diff.ts`, `part-diff.ts`, `src/history/story-scene-tiles.tsx` | **As is** |  |
| The check at Play | One readiness list for every surface, with a "Source changed" class | `src/managed/story-readiness-list.tsx`, `src/story-studio/readiness-panel.tsx` | **Extend** | One more class |
| Hold all for today | Nothing | None | **New** |  |

### I. Moment 3: after you publish

| Need | What exists | Where | Fit | Note |
| --- | --- | --- | --- | --- |
| The Publish dialog | The publish steps | `src/managed/publish-steps.tsx` (3 files), `publish-step.ts` | **Extend** | One line above "What changed" |
| "What this version reaches" and the notice afterwards | The impact report of a design, its follower rows and its published notice | `src/reviews/design-impact-report.tsx`, `design-follower-row.tsx`, `design-published-notice.tsx` | **Extend** | Built for designs only; the same idea for every asset |
| Home: Needs you, Since your last visit, Your published work | The Home slots and their shared parts | `src/managed/home/needs-slot.tsx`, `since-slot.tsx`, `published-slot.tsx`, `slot-parts.tsx` (14 files), `slot-loader.ts` (16 files) | **Extend** | "Your published work" already prints "used in 3 assets" |
| Inbox entries | The bell and its popover | `src/managed/inbox-button.tsx` (6 files) | **Extend** | Three new kinds of entry |
| The reuse rate and its guards | The statistics page, its shared parts and a small bar chart | `src/stats/statistics-page.tsx`, `stats-parts.tsx`, `activity-chart.tsx`; `MetricCard` | **As is** |  |

### J. The filter (second release)

| Need | What exists | Where | Fit | Note |
| --- | --- | --- | --- | --- |
| Place, as a tree | The `Tree` and the folder picker; the Explorer's tree column | `@elabs-ai/components-ui` `Tree` (9 files); `src/home/folder-picker.tsx`; `src/explorer/` | **As is** |  |
| A filter with a count per choice, counted by the server | The Tags chip of search | `src/shell/search-modal/tags-chip.tsx` | **As is** | Exactly the count rule of the explorer note |
| Where to look | The In chip of search | `src/shell/search-modal/scope-chip.tsx` | **As is** |  |
| Last changed | The Time chip with its small chart and two handles | `src/shell/search-modal/time-range-popover.tsx` | **As is** |  |
| Kind, with counts | The kind tabs of search | `src/shell/search-modal/search-modal.tsx` | **As is** |  |
| Standing, owner and reuse as filters | Nothing yet | None | **New** | Three more chips of the same make |

## 4. In the libraries, not used in Atlas yet

By name and folder only; none was opened.

| Part | Package | Could serve |
| --- | --- | --- |
| `FlowEdgeTokens` | flow | The replay of where a version went |
| `FlowWeightedEdge` | flow | A count on a line |
| `layoutFlow`, `HelperLines`, `FlowSmartEdge` | flow | Layout and routing of lines around cards |
| `ChangeReview`, `RevisionTimeline` | ui | "See the change" and the record of a version |
| `Meter` | ui | A guard figure |
| `SplitPanel`, `ContextRail` | ui | Map beside a detail column |
| `Pagination`, `VirtualSelect` | ui | Long lists of uses |
| Blocks `provenance-record-01`, `kpi-provenance-strip-01`, `decision-record-01`, `audit-log-01`, `infographic-dependency-web-01`, `document-review-01`, `empty-states-01` | registry of the CLI | Worth a look before anything is drawn by hand |

The library's own rule is to ask its tool for a component's properties instead of guessing (`brand-ui search`, `info`, `docs`). That was not done here.

## 5. House rules the build must follow, and where the prototypes break them

From `.claude/rules/ui-controls.md` (owner decision of 22 November 2026) and the headers read.

| Rule | The prototypes |
| --- | --- |
| One accent-filled control per screen | Kept in the moments prototype after a fix, and in the modal |
| The default control is a bare icon button; its name goes in the tooltip. A label needs a reason, two words at most | Broken: the actions above a card are words (Open, Lineage, Ask Joe, Hold at 9). They must be icons, as the experience design already said |
| Three button kinds only: accent, gray plate, bare icon. No dark buttons | Broken in the modal: the first action above a card is a dark filled button |
| One border per thing | To check: gray plates inside a bordered card are allowed, bordered ones are not |
| A state is shown once; on an asset page it belongs in the bar | Broken in the placement note: it puts the standing in the document's header line as well. It belongs in the bar's state slot only |
| A new control needs a place in the design target (`scripts/spikes/rs32/design/v2/`); if the target does not show it, ask the owner | Open: the mark, the source line and "Already in Atlas" are new controls. The owner asked for them here, but the target does not show them yet |
| Adding a control names the control it replaces | Done in the placement note: the mark for "Used in", the note for the pins notice |
| Every asset view draws its bar through `AssetBar`; a test fails otherwise | The mark goes into a slot of that bar |
| Lines: one neutral gray; kinds differ by arrowhead and dash only | Broken: the hold mark is blue |
| Escape closes the topmost layer only | To fit: the prototype's three-step Escape |
| A read that has not answered after 8 seconds shows "Could not load" with Retry | Not drawn in the prototypes |
| The keyboard map, `docs/keyboard.md` and the Settings list stay in step | The key L |

## 6. Where a study page belongs

Atlas has a pattern for this: the whiteboard study (`src/whiteboard-study/`, 18 files) runs in development builds only, behind a flag in the page address, inside the real shell, and saves nothing. The galleries (`src/galleries/`) are the second pattern, under `#dev/<name>`. A Lineage study built the same way would show the real components with sample data, in both schemes and with any pack, without touching a user path.

## 7. Candidates for the component library

The owner's rule for the library is that a missing piece is built there in a generic form, not in the product. Four of the new things are generic enough to qualify:

| Piece | Generic form |
| --- | --- |
| The mark | A dimension line with a value at each end and optional marks on the line |
| The ends of a card | A node card whose ends carry a count and open in that direction |
| Stable columns | A layout that places new nodes in free slots and never moves placed ones |
| A shape on a line | An end or mid marker for an edge, beside arrowhead and dash |

## 8. Limits

- Read, not built. "As is" means the header and the uses say it fits.
- "n files" counts imports by file name and can miss a lazy import; the design impact report shows 0 for that reason or because it is not wired yet.
- The library's registry blocks were matched by name only.
- The running app was not used for this note; the local server was not started.

# Citations

- This topic: [first-release contract draft](../outputs/2027-01-01-first-release-contract-draft.md), [reuse in the current UI](2027-01-01-reuse-in-the-current-ui.md), [explorer note](2027-01-01-lineage-explorer-design.md), [experience design](2027-01-01-lineage-experience-design.md).
- Rules: `.claude/rules/ui-controls.md`.
- Code on main: the files named in the tables, under `src/shell/`, `src/managed/`, `src/explorer/`, `src/home/`, `src/story-studio/`, `src/story-player/explore/`, `src/reviews/`, `src/stats/`, `src/comments/`, `src/history/`, `src/chrome/`, `src/edges/`, `src/compat/flow/`, `src/whiteboard-study/`, `src/galleries/`.
- Libraries: `node_modules/@elabs-ai/components-ui/src/components/`, `node_modules/@elabs-ai/components-flow/src/`, `node_modules/@elabs-ai/components-cli/brand-ui.manifest.json` (245 registry entries); `package.json` for the versions.
