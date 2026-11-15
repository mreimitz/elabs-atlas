---
type: "Research Note"
title: "Story Studio — design critique, local checks and remaining proof"
description: "Records the third interaction study's visual review, fixes discovered during review, local browser journeys and the remaining product and usability boundaries."
tags: ["research", "RS-18", "evidence"]
timestamp: "2026-10-31T10:43:01Z"
status: "draft"
---

# Design review

The third study was reviewed against recognition, task completion, visual hierarchy, source
ownership, accessible alternatives and consistent use of Atlas components. This is the author's
critique plus scripted checks, not an independent usability test with creators.

## Changes made following visual/interaction review

| Observation | Consequence | Revision |
| --- | --- | --- |
| Generic title-only cards concealed content differences | Authors had to open each scene to recognize it | Preview-led cards with content type, local/live/shared status and stable title/action rows |
| The shared section could only be inspected as text | No spatial account of branches | Real child nodes inside an expandable source boundary; collapsed and focused views |
| Selected section elevation covered internal connection labels | Branch meaning became invisible and label hit targets could be blocked | Disable selected-node elevation in this study and layer connection labels above the frame; test a real label click |
| Internal scene gaps were too narrow for labels | Continue labels conflicted with neighbouring cards | More space between child cards, a dedicated optional-depth row and direct top/bottom branch routing |
| Focus screenshot could capture the frame before viewport fitting finished | False impression that Focus left the section clipped | Verify section bounds against the canvas before capturing the focused view |
| Shared children offered a local Add after action | Ownership restriction was discovered only after an attempted action | Disable the child action and connection creation; keep whole-section insertion and source inspection |
| Local asset insertion could be confused with a new route step | Creators could accidentally change the story instead of a slide | Distinct Full scene versus Inside this slide context, with separate checked outcomes |
| Compact section thumbnail labels overlapped in phone outline rows | Preview became visual noise | Hide miniature text at that compact size; retain the row's readable section title/type |
| Outline expansion had no independent affordance | The apparent chevron did not explain its own action | Named keyboard-focusable expand/collapse control, separate from selecting the section |

The current desktop layout makes the content previews the dominant visual objects. The left
outline is secondary navigation; the context panel opens only for selection. Phone authoring
uses an outline and explicit move actions. The prototype's controls and thumbnails remain a
study composition, not an approved final pixel specification.

## Local browser verification

Twenty local checks cover:

1. Branded preview cards, source badges and connected main route.
2. Expanded section with four child scenes, optional branch and a clickable connection label.
3. Shared child inspection without editable source fields.
4. Collapse hides children while preserving the outer route.
5. Inserted slide appears between the intended existing scenes.
6. Focused content edits survive returning to the canvas and reopening.
7. An embedded asset binds to a slide without adding a route step.
8. A library document part creates a live full-scene reference.
9. Empty library search recovers through Clear search.
10. A labelled Explore connection appears in preview and returns to its calling scene.
11. Outline route reorder works through keyboard activation, with Undo and Redo.
12. Ordinary card dragging changes placement without changing continuation order.
13. Canvas drag to a named slot changes route order, and Undo restores it.
14. Dragging a library asset onto a route slot inserts a live sample scene.
15. Keyboard opens the chooser; Escape cancels without route changes.
16. An empty owned section accepts a first child scene.
17. A second shared section instance has distinct child identities.
18. The empty-story entry creates its first scene.
19. Phone outline in both themes avoids horizontal document overflow.
20. No page runtime errors or HTTP asset dependencies; fonts are embedded in the HTML.

The brand-ui static audit of the study source reports zero style issues and no blocking/advisory
content findings. Both desktop themes, expanded-section themes, creation/layout chooser, focused
editor, asset preview, connection composer, empty story and phone outline were captured. Visual
review includes desktop light/dark and phone states. Evidence and reproducible study source are
retained locally in `.evidence/story-studio/`.

## What this does not establish

- No observed usability sessions, time-on-task benchmark or novice comprehension result.
- No live Atlas search, real assets, database persistence, draft conflicts, publication updates,
  permissions, exports or native diagram/media runtime proof.
- No complete graph editor: arbitrary nesting, multi-select grouping, cross-boundary dragging,
  unconnected staging and complex multi-incoming-link reorder remain specified only.
- No production slide template/compiler/editor integration or actual layout remapping.
- No full accessibility or measured contrast certification. Keyboard alternatives and theme
  rendering were checked, but this is not a WCAG conformance claim.
- Reading-page creation is a provisional design option while the page-scope question is open.

The complete before-build review tasks and recovery requirements are in the design specification.
The studio is a concrete basis for that review, not authorization to ship the feature.

# Citations

- [Detailed UI and interaction design](../outputs/2026-10-31-story-studio-interaction-design.md).
- [Studio provenance and feature boundary](../outputs/2026-10-31-story-studio.md).
- [Prior authoring study evidence](2026-10-31-story-authoring-study-evidence.md).
- [Owner direction](2026-10-31-storytelling-owner-direction.md).
