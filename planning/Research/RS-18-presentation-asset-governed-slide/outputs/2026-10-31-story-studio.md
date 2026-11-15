---
type: "Source Reference"
title: "Story Studio — detailed authoring interaction study"
description: "Third UI concept with preview-led cards, expandable sections, contextual scene creation, asset browsing and dragging, route rearrangement, connection editing and focused scene work."
resource: "2026-10-31-story-studio.html"
tags: ["research", "RS-18", "source"]
timestamp: "2026-10-31T10:43:01Z"
status: "captured"
---

# Story Studio — interaction study

Open [the studio](2026-10-31-story-studio.html), with the
[detailed UI and interaction specification](2026-10-31-story-studio-interaction-design.md).
This replaces the second study as the primary authoring review surface. Earlier artifacts remain
available for the audience Home, nested navigation and publication-notification examples.

## What to review

1. **Recognize the story.** Preview-led cards distinguish a slide from a live sub-story. The
   outline gives another way to find scenes. Card source badges distinguish local and shared work.
2. **Expand a sub-story.** Expand Platform essentials, then Focus section. Its four scenes and
   optional security branch appear inside a source boundary. Collapse preserves the route.
   The outline has its own expansion control. Shared children are inspect-only.
3. **Insert a slide.** Use the plus between Why this matters and Platform essentials. Choose
   Slide, a layout and a name. Create opens focused editing; Back returns to the connected route.
4. **Use an Atlas asset.** Select a scene and Add Atlas asset after, or switch to the asset rail.
   Search, filter, inspect the preview and choose Add as scene. Documents offer sample part
   selection. The new scene is labelled as a live reference.
5. **Embed in a slide.** Open a local slide and use Add Atlas asset. The picker names the slide
   as its target. Adding a visual updates that slide instead of adding a narrative step.
6. **Rearrange.** Arrange moves cards spatially. Reorder route reveals named insertion slots;
   drag a card header onto a slot to change the route. Undo restores the previous order. Outline
   Move earlier/later provides the same route operation without dragging.
7. **Drag an asset.** Drag a library result onto a named route slot. The source remains a sample
   live reference. Empty-space drops ask for a location; unconnected staging is not implemented.
8. **Connect a path.** Select a scene and Connect to existing scene. Choose Explore, destination
   and audience label. Preview offers the resulting branch and its return action. Edge labels
   select a connection; the nearby plus inserts a scene.
9. **Create a local section.** Add scene → Section creates an expanded empty boundary. Add first
   scene places a new slide inside it. Existing shared sections remain source-owned.
10. **Start empty.** Try empty story is an undoable study action. Its invitation offers a new
    slide or Atlas asset. Undo restores the sample story.

## Construction and provenance

The actual installed brand-ui flow surface and primitives are used through Atlas's stable import:
CanvasShell, FlowNodeCard, FlowPort, FlowEdgePath, FlowEdgeLabel, ReactFlowProvider and ZoomControls.
Scene cards and expanded section frames compose those primitives. Buttons, Tabs and Dialogs use
the installed UI package. The installed organization light/dark themes and Source Sans 3 fonts are bundled;
the font license is retained in the HTML. No new dependencies were installed.

All content and library results are invented examples. Thumbnail artwork is illustrative, not a
render of a real Atlas asset. The build source and local checks are retained in the ignored
`.evidence/story-studio/` folder. The standalone HTML is the review artifact in this research topic.
No product source, database, workspace asset, compiler fixture or delivery commitment was changed.

## Working locally versus specified only

| Working in this artifact | Defined in the design, not implemented here |
| --- | --- |
| Branded canvas pan/zoom/select and card-header drag | Complete production shell integration and semantic zoom |
| Preview-led sample scene cards and source badges | Actual compiled/native thumbnails, authorization-aware caches |
| One-level section expansion, focus, collapse and separate outline expansion | Arbitrarily nested sections, multi-select Create section and cross-boundary move previews |
| Local empty section and child creation | Publishing a reusable section boundary |
| Multiple shared sample instances with distinct child identities | Source resolver, publication updates, real notifications and transitive permissions |
| Contextual slide/section/placeholder creation, connected insertion and Undo/Redo | Full schema validation, transactional persistence and conflict recovery |
| Sample library search/filter/preview, document-part choice and asset drag to route slot | Live Explorer search, native view/part configuration, unavailable-source recovery |
| Asset as full scene versus visual binding inside local slide | Actual native interactive asset in the slide and governed region remapping |
| Free placement, root-route drag reorder, outline reorder and Undo/Redo | Ambiguous multi-edge reorder, dragging across section boundaries and unconnected staging |
| Explore/Go to connection composer and label selection | Full graph topology editing, removal and validation; Continue editing here rewires a simple sample route |
| Local scene title/heading/message/notes editing and sample layout changes | Existing slide compiler/templates, text selection, builds, collaboration and real saves |
| Small audience preview with continuation and contextual branch return | Complete Present/Explore runtime, notes authorization, iframe/video playback and export |
| Light/dark, keyboard chooser/cancel and outline reorder, phone outline layout | Full accessibility certification, touch-canvas authoring and observed usability studies |

The Reading page creation option is explicitly provisional while the owner's page-scope question
is unanswered. It illustrates a scrolling page choice without asserting a new backend asset kind.

All edits are in memory and reset on reload. Undo covers sample story changes; it is not a proven
implementation of the eventual shared-source draft/history contract. Generated media/demo scenes
are configuration placeholders. Shared child content cannot be modified through this study.

## Evidence

See [review and verification](../notes/2026-10-31-story-studio-review.md). Scripted interaction
checks establish the artifact's mechanics, not real-creator usability or production readiness.
