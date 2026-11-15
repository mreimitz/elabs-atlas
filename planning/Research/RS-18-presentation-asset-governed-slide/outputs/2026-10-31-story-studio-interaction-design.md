---
type: "Research Output"
title: "Story Studio — detailed UI and interaction design"
description: "Third concept iteration specifying canvas card anatomy, nested stories, insertion, asset discovery, route rearrangement, connection editing, scene workspaces and recovery states."
tags: ["research", "RS-18", "concept"]
timestamp: "2026-10-31T10:53:24Z"
status: "draft"
---

# Story Studio — detailed UI and interaction design

This is a proposed experience specification, extending the [authoring and reuse model](2026-10-31-story-authoring-and-reuse.md).
It responds to the owner's request for substantially deeper UI/UX work. It does not authorize
product implementation. The [interactive studio study](2026-10-31-story-studio.md) demonstrates
selected workflows; its provenance lists the exact implemented and unverified boundaries.

**Complete lifecycle extension:** [Premium storytelling experience](2026-10-31-premium-story-experience.md)
defines prepared audience routes, presenter/rehearsal controls, scene beats, Explore, reuse
management, readiness and follow-up. This specification remains authoritative for the proposed
canvas/card gestures. The route overlay described in the extension does not replace story-graph
editing or change the meaning of Arrange versus Reorder story. New lifecycle flows are specified
in writing and are not yet demonstrated by the studio browser study.

## 1. What was wrong with the preceding study

| Finding | Effect on the creator | Design response |
| --- | --- | --- |
| Tiny generic title boxes | Authors cannot recognize slides or understand mixed content at a glance. | Preview-led cards, fixed anatomy, type labels, semantic zoom and clear source status. |
| Add/reuse flows only covered one prepared example | The canvas did not explain how a real story gets made. | One contextual insertion system across edge, card, toolbar, outline and asset library. |
| Expanding a sequence only showed a text list | The user could not inspect its branching structure or understand its boundaries. | Expand inside a visible section frame; expose real children and internal connections. |
| Dragging only changed coordinates | It did not answer how a creator rearranges the narrative. | Separate free placement from route reorder, with explicit insertion targets and undo. |
| Connections were pre-wired | Continue, Explore and Go to remained abstractions. | Labelled connections, selectable inspector, destination picker and connection preview. |
| A generic inspector carried explanations rather than useful controls | Important actions required knowing the proposed system. | Context-specific primary action plus compact content, navigation and source controls. |
| The editor gave almost no composition feedback | A full-size slide alone is not an authoring experience. | Structured content regions, template selection, asset-in-page insertion, local preview and draft recovery. |

Success means the creator can discover the next action on screen, predict its effect, perform
it without losing context, and undo it. A polished screenshot alone does not establish that.

## 2. Workspace composition and hierarchy

Desktop baseline: one workspace, occupying the available viewport. Reuse the real Atlas shell,
icons, tokens, menus and focus conventions. Do not add a second application navigation system.

- **Document bar:** story title, draft/save state, Undo/Redo, Preview, Present, Done. In the study,
  show “Concept · changes stay in this tab”; never simulate a successful server save.
- **Story toolbar:** breadcrumb, Canvas/Outline, Add scene, layout actions and zoom scope. A single
  primary Add scene action remains available even when nothing is selected.
- **Left rail:** compact story outline by default; switch to Atlas assets for browsing/dragging.
  Its content persists when selection changes. It can collapse to give the canvas more room.
- **Canvas:** maximum available area; route labels and insertion points are part of the graph.
- **Right context panel:** opens for a selection and can close independently. Scene, sub-story,
  connection and multi-selection each have a different relevant panel. It is not always a
  permanent 320-pixel explanation column.
- **Bottom canvas controls:** branded zoom/fit controls, current scope and concise mode hint.
  Validation lives in the existing Done/review flow; immediate errors appear at the operation.

Suggested dimensions for the design review: scene card 280–300 px wide; preview approximately
16:9 within the card; left rail 224–280 px; context panel 300–340 px. These are study dimensions,
not a replacement design system. All typography and colours use existing semantic roles/tokens.

Below tablet width, use Outline as the primary authoring surface with one panel at a time.
Canvas is available for inspection; tiny drag handles are not the only way to author. Audience
Explore remains fully usable on a phone. Do not promise desktop-equivalent free canvas editing
on a phone without a separate touch study.

## 3. Scene card anatomy

```text
┌──────────────────────────────────┐
│ ⋮⋮  Slide               Local  ⋯ │  drag area + type + ownership + menu
│ ┌──────────────────────────────┐ │
│ │                              │ │
│ │      recognizable preview    │ │  passive thumbnail, never a live iframe
│ │                              │ │
│ └──────────────────────────────┘ │
│ Why this matters                 │  authored scene title, max two lines
│ Key message · 1 build             │  useful type-specific summary
│ [Open]                 [+ After] │  selected/focused/hovered actions
└──────────────┬───────────────────┘
               ↓ Explore            optional branch port, never hidden on keyboard focus
```

The thumbnail answers “which scene is this?” The title answers “why is it here?” A diagram's
scene title can differ from its asset's title. Show the asset source in the context panel and in
a concise source line; do not repeat a long folder path on every card.

| Scene kind | Preview | Metadata worth showing | Primary action |
| --- | --- | --- | --- |
| Slide | Actual compiled slide thumbnail with its template | Layout, build count, readiness | Edit slide |
| Reading page, if approved | Cropped first screen with a subtle continuation cue | Reading estimate, section count | Edit page |
| Diagram / illustration | Thumbnail of the scene's chosen view | Asset name, live reference, focus/view summary | Adjust scene view |
| Document excerpt | First section/part preview | Document title and chosen part | Adjust excerpt |
| External demo | Prepared poster and domain, never auto-loaded | Interaction/fallback readiness | Configure demo |
| Video | Poster plus play glyph | Duration and start/end cue | Configure video |
| Home | Preview of invitation and topic choices | Featured paths, guided route | Edit opening |

Use source badges **Local**, **Live asset**, **Shared section** with an icon/text, not only colour.
A selected node uses the shared brand-ui selection treatment. Error styling is reserved for an
actual issue; scene types should not look like success/warning states.

### Card states

- Default: preview, title and type are legible; no row of eight actions.
- Hover/focus: reveal Open and Add after without changing card dimensions or connection anchors.
- Selected: stable selection outline; matching context panel and outline selection.
- Keyboard-focused: independent focus indicator; Enter opens, context menu offers all pointer actions.
- Dragging: original place remains recognizable; drop target carries the meaning of the operation.
- Loading: skeleton keeps exact card geometry; title and known type remain available.
- Preview failed: readable title/type plus Retry preview; do not erase a valid scene or call it broken.
- Missing source: no unauthorized metadata; clear unavailable state and Choose replacement action.
- Draft incomplete: “Needs content” on the card, with the concrete issue in the panel.
- Compact zoom: type, title, source status and branch count; suppress text too small to read.
  At very low zoom, show section topology. Use hysteresis around zoom thresholds to avoid flicker.

Only selection/focus exposes connection handles strongly. Hit areas are larger than visible dots.
Body click selects. Double-click and Open enter editing. Thumbnail content does not swallow
canvas navigation: interactive diagrams, video and frames activate only in a focused workspace
or audience mode.

## 4. Sub-stories: owned sections and linked sections

Use **Section** as the concise creator-facing label; explain it once as a sub-story that can have
its own route and branches. It is a narrative boundary, not merely a coloured grouping rectangle.

**Collapsed:** larger preview card with section title, three miniature previews, scene/branch
count, source status, Expand and Open section. Incoming/outgoing connections terminate at the
section boundary. Moving the collapsed card moves the whole section as one narrative unit.

**Expanded in the canvas:** a lightly filled frame contains the actual scene cards and edges.
Its header stays easy to find and shows title, ownership, Collapse and Focus section. Source
and completion ports remain on the boundary; internal scenes do not gain surprise external links.
The expanded frame grows to fit contents; surrounding cards get enough room. Expansion changes
only this author's view, never the published route or another collaborator's layout preference.

**Focused section:** an explicit action frames that section at a useful scale and adds its name
to the breadcrumb. “All story” restores the parent camera. An expanded section is not a separate
story file. For deep nesting, focus the child section rather than continually shrinking every card.

Preserve collapsed/expanded state per section. Collapsing an ancestor must not forget which
nested descendants were already collapsed. Collapse must not discard a draft in the scene editor.
If the selected child becomes hidden, select the parent and explain that scope change.

| Operation | Owned section | Linked section |
| --- | --- | --- |
| Expand, inspect, preview | Yes | Yes |
| Rearrange internal route | Yes | Source editor only |
| Add a child scene | Yes | Source editor only |
| Edit content | Yes | Source editor only |
| Configure entry/exit mapping | Yes | Yes, within published interface |
| Personalize declared inputs | Yes | Yes |
| Move the whole section in this story | Yes | Yes |
| Convert to copies | Exceptional explicit action | Never the normal reuse flow |

### Creating a section

Select a connected set of local scenes → Create section. Preview the boundary, inferred entry,
main continuation and branch exits. Crossing links need explicit include/map/leave-out decisions;
never erase them. Confirm name and purpose. The scene identities and referenced assets stay the
same. Undo restores the exact previous grouping and connections.

A quicker Add section creates an empty local section with an **Add first scene** affordance and
a named completion placeholder. It is not a ready-to-present blank slide. Publishing a reusable
boundary remains an explicit source-owner operation described in the previous concept.

## 5. One insertion model, several discoverable entry points

| Entry point | Insertion context | Result |
| --- | --- | --- |
| Toolbar Add scene | After selection if it has an unambiguous main successor; otherwise ask location | Opens type chooser with a visible destination summary |
| Plus on a Continue connection | Between exactly these two scenes | Split A → B into A → new → B |
| Card Add after | After that scene on its main route | Same insertion operation |
| Card Add detail | Optional path from this scene | Create Explore connection and contextual return |
| Empty canvas Add first scene | Story's empty entry | Create first scene and mark main entry |
| Empty owned section Add first scene | Inside that section | Set section entry and completion |
| Outline insertion line | Before/after a named row in its scope | Same underlying operation, keyboard accessible |
| Drag asset onto an insertion target | The hovered connection/section | Preview destination, then add a live asset scene |
| Drag asset onto empty space | Unconnected scene | Place in a staging area with “Connect to story”; never silently append |

The chooser uses ordinary language: **Slide**, **Atlas asset**, **Section**, **Web demo**, **Video**,
and **Reading page** if approved. Page scope is an open owner question; the working design can
show both choices without asserting a new product content kind or backend commitment.

The insertion summary stays visible through subsequent steps: “After Why this matters, before
Platform essentials” or “Optional detail from Architecture; return to Architecture.” Cancel
preserves selection, viewport and all original edges. Final insertion is one undoable operation.

### Add a new slide

1. Choose Slide. Show four curated layout previews: Title, Statement, Text + visual, Comparison.
2. Choose a layout; its preview explains editable regions and fixed brand elements.
3. Enter an optional title. “Create slide” inserts a draft and opens focused editing. A nonempty
   starter message is clearly sample content, not silently asserted customer material.
4. Breadcrumb and local filmstrip keep the insertion context visible. Back returns to the new
   selected card; the user's previous route is still connected.

A blank slide is a deliberate layout, not a broken preview. Editing the title on the card is a
quick rename of the scene; editing the slide's authored heading is a separate content operation
unless the creator explicitly keeps them synchronized.

### Add a reading page, if selected by the owner

Offer a scrolling narrative page through the existing Atlas document editing/rendering system.
Choose Blank, Brief, or Illustrated explanation. It becomes a scene with a scrollable stage,
not an oversized slide or a second document editor. Clarify ownership on creation: a story-owned
page or a new reusable Atlas document; do not create a hidden folder asset as a side effect.
The final source representation and ownership choice need contract design before implementation.

## 6. Add an existing Atlas asset

The browser should feel like Atlas Explorer: same search, folders, asset type vocabulary,
preview and permissions. Reuse its mechanisms rather than inventing another library backend.

**Browse:** stay in the story with a left library panel. Search and filter by diagram, illustration,
document, sequence or media. Results show a thumbnail, title, type, permitted location and live
source status. A selection produces a larger preview and a clear Add as scene action.

**Choose how to use it:**

- From the story canvas, default to **Full scene**: the asset receives the whole stage.
- From a slide content region, default to **Inside this slide**: bind an asset to that region.
- A document offers Whole document or a named section. A diagram offers current/saved view and
  starting focus. An illustration offers view/hotspot state. A sequence offers its published
  boundary and declared inputs. Do not pretend every asset supports identical options.
- A slide-sized preview and native stage preview are visibly different. Do not silently rasterize
  an interactive diagram to make it fit.

**Insert:** show the final route change, source reference and any required inputs. Add preserves
the source as a dynamic reference. The receiving author can change scene framing, title, focus
and explanatory text. Open source is clearly labelled and rechecks source edit rights.

**Drag shortcut:** result cards can be dragged onto a connection, owned section Add area or
unconnected staging space. The target is named and highlighted before drop. A document requiring
a part choice opens configuration before insertion; Escape cancels without creating a half-scene.
Dragging onto a linked section says “Shared section — add before/after or open its source.”
Dragging onto a scene card does not silently replace it; replacement is an explicit context action.

**Empty and failed states:** no results preserves search/filter; unavailable preview retains an
allowed textual result; revoked access removes restricted metadata and cancels insertion;
transient loading gives Cancel/Retry. Missing thumbnails never block a valid asset insertion.

## 7. Dragging: placement and narrative reorder are different operations

The default **Arrange** mode moves cards spatially without changing navigation. Header/grip is
the drag surface; buttons, title fields and previews are not accidental drag starts. Dragging a
section carries its children. Auto-pan at viewport edges is bounded and stops on cancel.

**Reorder route** makes eligible insertion slots explicit. Drag a whole scene/section onto a
slot; show “Move X between A and B” and a temporary route preview. Release commits the move and
shows Undo. Dragging into empty space in this mode cancels the reorder and restores placement.
An equivalent Move before/after action in the panel and outline supports keyboard and touch.

For the common unbranched case A → X → B and C → D, moving X between C and D means A → B and
C → X → D. X keeps its optional detail branches. Move a linked section as one unit; do not
rewrite its internal source graph. If X has additional incoming main/jump links, multiple exits,
or cross-scope dependencies, open a compact change preview instead of guessing which connections
to rewrite. A drag onto its descendant or onto a slot inside a linked section is not permitted.

**Moving into/out of an owned section** requires an explicit section drop zone and boundary
preview. Merely overlapping its rectangle does not change ownership. Local position, route order
and section membership are three independent things. The implementation must represent them
separately to make Undo and collaboration predictable.

**Auto-arrange** is an explicit, undoable layout action. It preserves edges and ownership.
It must not run every time a title changes or a selection moves. View-only Fit is never a save.

## 8. Connected flows: authored meaning stays visible

| Connection | Visual | Audience meaning | Creator configuration |
| --- | --- | --- | --- |
| Continue | Solid directed line with a continuation label | Normal next step | One default continuation per scene/exit |
| Explore | Dashed directed line with a named topic | Enter optional detail, then return to actual origin | Label, target, contextual-return behavior |
| Go to | Distinct labelled jump; never rely solely on colour | Switch to a different section/path | Label, destination, no implicit return |
| Section completion | Named exit on the boundary | Continue in the receiving story | Destination mapping owned by consumer |

No literal return edge is needed from every reusable detail scene to every possible caller.
The Explore label explains “returns here” and the audience gets an explicit Return action.
The same destination can be entered from different origins without changing its source graph.

**Create:** drag from an available outgoing port to a target, or use Connect in the context panel.
A connection composer names From, Relationship, Destination, audience label and resulting behavior.
Its preview is visible before Apply. Continuing to a new target replaces the existing main
successor only after the change is made explicit; Explore adds a separate branch.

**Edit:** click the edge or its label to select it and open a connection panel. Click the nearby
plus to insert a scene, not to edit the edge. Pointer targets cannot overlap. Enter activates the
focused edge; an Outline Connections list provides the same operation without precise clicking.

**Validate:** disallow accidental self-links and main-route cycles; allow an explicit Go to an
already visited topic with clear navigation semantics. Sequence-reference cycles are always
invalid. Check permissions and section boundaries; explain the failing constraint at the gesture.
A node with multiple topic choices needs audience labels. A missing continuation must be visibly
intentional (“End this route”) or flagged before publishing.

## 9. Focused scene workspaces

Opening a scene changes the workspace, not a tiny inspector. Keep a breadcrumb back to its story
and section, save state, Undo and Preview from here. A collapsible local strip lists scenes on the
current route; switching routes is explicit rather than inventing a single order for a graph.

For slides: central stage, selectable named content regions, context controls for the selected
region, and Content / Layout / Builds / Explanation / Notes views. Asset insertion into a region
uses the same library with a different target summary. Template-fixed elements remain visibly
locked. Switching layouts previews region remapping and keeps unmatched content in a recovery
tray rather than deleting it. A source editor is an alternative representation of the same draft.

For native assets: the workspace shows the actual asset interaction surface and scene-level
view/focus controls. Editing the source is separate. For demo/video: show source, poster,
start behavior, captions/transcript and fallback. For Home: compose invitation, guided start and
featured topic cards or bind destinations to an existing overview asset's stable elements.

Save/validation failures leave the draft and editor intact. Leaving a dirty invalid editor must
never silently discard text. Shared source content opens as inspect-only, with editable local
framing/inputs and an explicit Open source action for authorized users.

## 10. Empty story, connected story and large story

**Empty:** an invitation inside the canvas: Add a slide, Use an Atlas asset, Reuse a section.
Show a small example of a main route plus optional detail, not dozens of unexplained handles.
Home can be added/changed later; do not force completion of a landing-page wizard before drafting.

**Connected:** main path readable left-to-right, optional detail below by convention. The outline
shows ordered continuation plus named branches. The story does not require geometric alignment
for navigation to work. Counts distinguish unique scenes, sequence instances and optional depth.

**Large:** collapse sections by default, search scenes by title/type, focus a section, breadcrumb
out, thumbnail virtualization and bounded graph resolution. Render no live frames/video in
canvas cards. Cache source thumbnails under authorization scope; revoke them with access.
Benchmark the eventual implementation with an agreed representative story rather than inventing
an unsupported maximum scene count or latency promise now.

## 11. Recovery and accessibility contract

| Event | User feedback | Recovery |
| --- | --- | --- |
| Cancel chooser/picker/drag | No new scene or changed connection | Restore exact prior selection and camera |
| Invalid drop | Named reason at target + announced message | Restore card; choose another slot or Move action |
| Remove a referenced section | Preview removed local wiring; never delete source | Undo restores instance and exit mapping |
| Reorder with ambiguous edges | Show affected connections | Confirm mapping or cancel; no guessing |
| Source updates during authoring | Informational notice; mark refreshed reference | Existing unsaved local framing remains intact |
| Source updates during Present | Active session remains consistent, proposed | Next session resolves latest; no adoption gate |
| Failed save/conflict | Retain draft and show retry/compare | Recover without duplicating shared assets |
| Reduced motion | Immediate state change; no zoom flight | Same navigation and focus destination |

All icon buttons have names. Actions have approximately 44 px interaction targets where density
allows; visible handles can be smaller with expanded hit areas. Keyboard operation reaches every
card, connection and insertion via the outline/context controls; drag is never the only route.
Escape closes the current operation first, then returns context. Returning from an editor restores
focus to its card. Modal focus/dismissal comes from shared primitives. Status messages announce
completed moves without repeatedly reading the entire canvas. Published notes access remains
separate from merely hiding notes in Explore.

## 12. Review gates before implementation planning

Run these as task-based reviews, not as a tour explaining each button:

1. Start empty, add a slide, insert a diagram after it, then insert a slide between them.
2. Recognize each scene from the map; edit the intended slide and return to the same context.
3. Expand a section, find its optional branch, focus it, collapse it and retain the route.
4. Reorder two scenes by dragging; confirm actual continuation changed, then Undo.
5. Move a card spatially and confirm the actual continuation did not change.
6. Add a full-scene Atlas asset and an asset inside a slide without accidentally copying either.
7. Add an optional detail with a labelled connection and verify return in audience preview.
8. Reuse a live section, inspect its ownership, personalize supported inputs and move it intact.
9. Complete insertion and reorder using keyboard/outline alone.
10. Encounter an invalid drop, unavailable asset and failed save; recover without lost work.

For the product, record completion, misclicks, mistaken ownership edits, unexpected navigation,
and recovery success. Set usability targets after the first observed sessions. The study's
scripted checks can prove its mechanics; they cannot substitute for creator usability evidence.

Open business question: slide-only pages versus slide and scrolling reading-page creation.
External guest sharing remains unresolved from the earlier iteration. Scene/source APIs,
publication compatibility and route operations still require an agreed contract before building.

# Citations

- [Owner direction](../notes/2026-10-31-storytelling-owner-direction.md).
- [Authoring, live reuse and interactive openings](2026-10-31-story-authoring-and-reuse.md).
- [Previous study and its limits](2026-10-31-story-authoring-study.md).
- [Atlas stable flow boundary](../../../../src/compat/flow/index.ts).
- [Existing flow composition](../../../../src/galleries/edge-gallery-view.tsx).
- [Existing asset preview](../../../../src/home/browser-preview.tsx).
- [Existing scene/asset and route concept](2026-10-31-interactive-storytelling-concept.md).
