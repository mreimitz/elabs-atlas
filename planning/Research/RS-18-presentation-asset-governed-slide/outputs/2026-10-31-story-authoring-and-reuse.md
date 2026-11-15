---
type: "Research Output"
title: "Atlas stories — authoring, live sequence reuse and interactive openings"
description: "Second concept iteration: actual brand-ui flow canvas, focused scene editing, dynamically referenced sequences and authored audience entry points, with complete user journeys and failure behaviour."
tags: ["research", "RS-18", "concept"]
timestamp: "2026-10-31T10:53:24Z"
status: "draft"
---

# Atlas stories — authoring, live reuse and interactive openings

This is the authoring and reuse refinement of the [first story concept](2026-10-31-interactive-storytelling-concept.md).
It adds the workflows that the first interaction sketch did not settle. Product implementation
has not begun. The [actual-component interaction study](2026-10-31-story-authoring-study.md) is a
review aid, not implementation readiness evidence. It demonstrates focused slide editing, live
sequence insertion and an audience Home; the detailed requirements below extend beyond it.

**Confirmed in this iteration:** the creator canvas uses the brand-ui flow components already
used by Atlas. Reused sequences remain dynamic references. New published source content flows
through automatically, with notification only; there is no consumer acceptance or adoption gate.
Both visual editing and external AI assistance, and both Present and Explore, remain in scope.

**Detailed UI follow-up:** [Story Studio](2026-10-31-story-studio-interaction-design.md) specifies
the card anatomy, canvas states, expanded sections, insertion and connected-flow gestures.

**Complete lifecycle follow-up:** [Premium storytelling experience](2026-10-31-premium-story-experience.md)
adds named audience routes, presenter/rehearsal workflows, beats, independent exploration,
readiness and reviewed follow-up sharing. Dynamic reference updates retain the owner-confirmed
notification-only behavior; session consistency and persistence details remain proposals.

## 1. The organising idea: three working distances

A creator needs to move comfortably between three views of the same story:

1. **Story canvas:** arrange the narrative and connect scenes or reused sequences.
2. **Scene editor:** concentrate on one slide, diagram view, illustration, demo or video.
3. **Audience preview:** experience the opening and the route as a presenter or independent reader.

These are contexts within one workspace, not unrelated editors. A persistent breadcrumb names
the story, sequence and scene. Returning to the canvas restores its pan, zoom, selection and
expanded sequence. Preview returns to the exact authoring context that launched it.

```text
Story / Customer conversation                      Draft saved

Canvas / Outline          [scene selected]          Preview / Present
  narrative connections  ── Open scene ──▶  focused scene workspace
           ▲                                    │
           └──────── Back to story ──────────────┘

Audience opening is authored content. The editing canvas is not the landing page.
```

The benefit is practical: a user can spend twenty minutes composing a slide without fighting
graph selection, then return to arranging the story without losing their position.

## 2. The creator canvas uses Atlas's existing flow system

Use the installed brand-ui flow surface through Atlas's stable flow import: `CanvasShell`,
`ReactFlowProvider`, branded node/card/port/edge primitives, selection, minimap and `ZoomControls`.
Use the app's existing shell, theme, context panel, menu and keyboard conventions. The reference
composition is Atlas's canvas panes and edge gallery, not a separately drawn lookalike.

| Element | What the creator sees | What interacting with it does |
| --- | --- | --- |
| Scene node | Thumbnail, title, type and readiness indicator. | Click selects; Enter or Open scene opens focused editing; double-click is a shortcut. |
| Home node | Opening preview and a Start marker. | Edit the audience's entry page and its bound choices. |
| Sequence node | Source title, owner/source link, scene count, live-reference badge, exposed exits. | Select to inspect; expand read-only to understand its contents; open source to edit with permission. |
| Continue connection | Labelled main-route connector. | Edit the continuation destination; one default successor per exit. |
| Explore connection | Labelled branch connector. | Set the branch entry and return behaviour. |
| Go to connection | Explicit named jump. | Change direction without an implied return. |
| Validation marker | Text and icon identifying a concrete issue. | Open the relevant scene, port or reference with its repair action. |

Map placement does not imply navigation. Moving a card changes only editorial position. Dragging
a connection proposes a semantic link; a small connection panel states Continue, Explore or Go
to before committing it. An equivalent keyboard form provides the same operation. Do not infer
“detail” merely because a node was moved lower on the screen.

Nested reusable content is collapsed by default. Expanded contents show their source boundary;
the target story cannot drag or edit those internal nodes. Read-only content still permits
inspection, selection and opening its original. Hide editing ports in audience maps.

Delete repairs incoming links and exits as one undoable operation; it does not silently connect
the previous and next cards. Auto-arrange is explicit and preserves narrative semantics. Ordinary
edits preserve viewport position; automatic fit on every content change would disrupt work.

Outline is an equal editing surface for keyboard use and narrower screens. It names branches
and reused sections rather than pretending the graph is one flat slide list.

## 3. Journey A: work on a specific slide

### Enter and orient

The creator selects “Why change now?” on the story canvas and chooses **Edit slide**. The focused
workspace contains:

- Breadcrumb: Customer conversation → Opening → Why change now?
- A contextual scene strip at the left. It shows neighbours on the selected route, with branch
  labels; a scene with several incoming routes identifies the context used to open it.
- A central slide stage sized to the governed template, with fit/zoom controls separate from
  narrative navigation.
- A contextual inspector: Content, Layout, Builds, Explanation, Presenter notes and Validation.
- Visual, Split and Source views of the same authored content. An invalid source edit keeps the
  last valid preview clearly marked; it is not silently repaired or thrown away.
- Draft state: Saving, Saved, Unsaved/Retry or Conflict. Publishing is a separate operation.

The scene strip helps the author work through a section without constantly returning to the
graph. Clicking a neighbour saves the current draft when valid, then opens that scene. Failed
saving preserves the current work and explains how to retry or leave with an explicit discard.

### Edit the content, with the correct scope

On an owned slide, click a text region to edit it in place. Select a content block to use the
contextual toolbar or inspector. Insert text, cards, charts, tables and asset references through
the existing governed vocabulary. Drag/resize is available only where the layout permits it;
master artwork and fixed zones remain locked. The author sees content bounds and alignment
guides while editing, not in the audience view.

Changing layout maps regions by name, previews the result and puts unmapped content in a visible
“Needs placement” tray. It must not delete text to make the slide fit. Validation identifies the
overflowing region and lets the user jump to it. Undo restores the entire layout/content change.

Editing a diagram embedded in a slide has two distinct scopes:

- **Adjust this view:** lens, focus, starting walkthrough step, crop and caption. Only the scene
  reference changes; the source diagram does not.
- **Open source:** opens the original diagram with its own edit rights and publication process.
  The UI names the source and its reuse before the user edits it.

**Give this asset its own scene** converts an embed into a full-stage scene through a preview:
the reference and entry state are preserved, the insertion point is shown, and slide content
removal is explicit. This must not silently split or reorder the story.

### Slide-local builds and story-level transitions

Builds reveal content within the slide. Their editor provides a small ordered build list and
Play/Reset controls. Story connections belong to the enclosing scene. “Next build” and “Next
scene” remain distinguishable in the editor and presentation controls. A creator can preview
the final build used by thumbnails and the handout, as well as the initial state.

### Save and return

Visual edits and source edits update one canonical draft and one undo history. Text entry and
drag gestures are coalesced into meaningful undo steps. Returning to the canvas refreshes the
thumbnail and readiness status while preserving the scene id and connections. Opening a scene
again restores the authoring context; it does not reset all panels or fit the whole story.

If the slide is part of a linked sequence, the same workspace opens in **Inspect source scene**
mode. It offers Open source and the sequence's supported local parameters. It does not present
editable text that would accidentally change another person's story.

## 4. Journey B: expose part of a story for reuse

A **sequence** is a named, addressable part of a story containing a connected set of scenes,
including its optional branches. It is more than a range of slide numbers. It has a stable id,
one public entry, and declared exits. Its source story owns and publishes it. A new independent
asset kind is not required merely to make the part reusable; start with the platform's
addressable-parts model.

Example: the Architecture team owns “How the platform works.” Its reusable sequence **Platform
essentials** contains an overview slide, an interactive architecture, a security detour and a
closing summary. A seller can place that sequence inside a customer-specific story.

### Define the boundary

1. In the source story, select scenes or a chapter and choose **Make reusable sequence**.
2. The boundary view shows what is included, the entry scene and outgoing links. Selected
   disconnected islands are invalid; the creator adds the necessary connector scenes or narrows
   the selection. A single scene is a valid one-scene sequence.
3. Internal detail branches are included by default. A link leaving the boundary must be resolved:
   include the destination, expose a named exit, or remove that connection from the sequence's
   published interface. Never silently pull in unrelated downstream chapters.
4. Name the sequence and describe when to use it. Declare the entry and exits, required context,
   optional estimated duration, audience, thumbnail, brand constraints and permitted parameters.
5. Preview the sequence with a temporary completion page that stands in for its consumer.
6. Publish through the source story's normal review process. Other stories can reuse only a
   published, authorized version in their own publications; authors can test permitted drafts.

**Public exits have stable meaning.** A normal exit might be `complete`, with “Discuss a demo” as
an optional exit. The target story connects those exits to its own destinations. A source
sequence never hard-codes the next scene id of a customer story.

The source may add or reorder internal scenes without changing its public boundary. Each scene
retains a stable id so comments, deep links and change reports survive reordering.

## 5. Journey C: reuse that sequence in another story

1. In the receiving story, choose **Insert → Reuse sequence** at a connection or from the canvas.
2. Search published sequences visible to the current user. Results show source, owner, purpose,
   scene/branch count, latest publication and any required inputs; they can be previewed before
   insertion. Do not show inaccessible titles, thumbnails or usage counts.
3. Choose **Use live sequence**. This creates a reference instance, not duplicated slide bodies.
4. Set the local display label and declared inputs, such as a customer name or an allowed diagram
   reference. The initial version should use typed text and asset-reference inputs, not arbitrary
   expressions, scripting or unrestricted per-slide overrides.
5. Wire the sequence's exits. When inserted between two connected scenes, preview the change:
   the original successor becomes the `complete` destination. Cancel leaves the graph unchanged.
   Optional exits must be mapped, explicitly returned, or disabled only if the source permits it.
6. The sequence appears as one live-reference node. Expand to inspect its route and scene previews.
   “Open source” leads to the original; “Preview here” runs it with this story's parameters and exits.

```text
My introduction → [Platform essentials · live] → My proposal
                         │ optional demo exit
                         ▼
                    My customer demo
                         └── Return to the active sequence visit
```

The source content stays owned by its author. The receiving story owns the instance, parameters,
local framing and connections at its boundary. This keeps the distinction visible in UI,
source, history and MCP operations.

### Personalisation without duplication

Creators can add local introductions/conclusions, connect their own demo to a declared exit,
set allowed parameters, or ask the source owner to expose another reusable part. They cannot
silently hide, reorder or rewrite internal source scenes in the target story. Those are source
changes, and their effects should be governed there.

Copying is not the normal reuse path and is not offered as a primary action. If the platform
permits an exceptional independent copy, it must say that future updates will no longer flow
through, record provenance, allocate fresh local ids, rewrite all internal edges, and keep
embedded asset references live. It must not bypass access or audience restrictions. The existing
“copy story for a customer” workflow should copy local framing while preserving linked sequence
instances; it must not flatten them into owned content.

If a user can read a story but cannot edit it, they can insert an already published reusable
sequence. They cannot publish a new reusable boundary on someone else's source. “Request a
reusable section” is a future collaboration affordance; it must not imply an automatic message
send. Until a source owner exposes that boundary, arbitrary private extraction is not disguised
as a live reusable sequence.

## 6. Dynamic updates mean notify, not adopt

Owner decision: latest published source content flows through automatically. The notification is
informational and provides **What changed / Open source / Preview my story**, without an Apply
update button or an implied consumer approval queue.

In the draft and at the next viewing-session resolution, a live instance resolves the current
published sequence. The receiving story's authored source need not be rewritten just because a
reference resolves differently. Its own history distinguishes authored changes from reference
update events. Notifications aggregate source publications instead of creating one alert per
scene or per open browser. Source drafts do not propagate to published consumers.

**Active-session stability remains a proposed runtime rule:** the session uses a resolved version
set so a speaker does not lose their current scene mid-sentence. An update can be announced in
the presenter workspace with a safe reload action; the next new session uses the new publication
automatically. This is temporary session consistency, not a persistent consumer pin. The current
study does not implement a backend notification service.

### What if an update breaks the connection?

The public entry, exits and parameter schema form a compatibility boundary. Publishing a source
update runs impact validation against known live consumers. Removing a referenced exit or
changing a parameter incompatibly requires retaining a compatible alias/interface or introducing
a new sequence identity; it cannot silently strand consumers. This is source-publication
validation, not a per-consumer adoption workflow. Content and internal route edits that preserve
the boundary flow through normally, including added or removed internal scenes.

Remote deletion, revoked access or an unexpected missing sequence produces an explicit unavailable
state and notification. Never silently keep an old cached publication and call it “live.” The
story offers only an authored permitted fallback or a safe continuation; required material can
block Start until repaired. Revocation overrides a session manifest or historical snapshot.

Historical as-approved views may resolve their recorded dependencies for audit while rechecking
current authorization. They must be visibly historical, not the ordinary live story experience.

## 7. Sequence navigation: the details that must hold

| Situation | Required behaviour |
| --- | --- |
| Same sequence used twice | Instances have distinct ids. Runtime identity includes instance path and source scene id; notes/choices are not confused between visits. |
| Sequence reached from different origins | Explore remembers the actual entry context. Return restores that origin; it is not stored on the shared source scene. |
| Normal completion | Follow the consumer's mapping for the declared completion exit. |
| Optional exit to the consumer's demo | Push a detour and return to the calling sequence scene/state, then continue within the sequence. |
| Jump to another chapter | Explicitly leave the current route context. Back still restores actual visit history. |
| Nested reused sequence | Preserve a bounded stack of instance contexts. Reject direct/indirect reference cycles; limit depth and total resolved scenes with measured budgets. |
| Internal source scene deleted | Existing published deep links show an unavailable-scene message with the sequence entry; never guess the replacement by position. |
| New source scene added | It participates automatically in the resolved source route; consumer wiring remains attached to stable exits. |
| Reader lacks a transitive asset | Do not expose its title/thumbnail through the map, preview or notification. Reading the container does not grant the asset. |
| Draft content differs from publication | Editor labels which version is being previewed; a published consumer cannot accidentally depend on another person's private draft. |
| Mixed brand templates | Preserve the source's approved template. Validate compatibility with the receiving story's brand policy; do not silently restyle or rasterize the source. |

Collapsed sequences should not mislead progress or duration. Count main-route completion at the
appropriate section level; duration estimates use the selected route and declared estimates,
not every optional branch. The same source scene can be visited without being treated as a new
authored slide each time.

## 8. Journey D: the interactive starting point for the audience

The opening is a deliberate **Home scene**, authored with a governed opening layout. It belongs
to the story and is visible on the editing canvas. Its job is to answer three questions:
What is this about? Where should I start? Can I choose the topic relevant to me?

```text
DATA TO DECISIONS
A practical conversation about your platform

[ Start the guided story → ]     About 8 minutes · authored estimate

Or choose what matters to you:

  Understand the value       Explore the architecture       See it working
  What changes for you       How the pieces fit together    A short demo
  [Explore →]                [Explore →]                   [Explore →]

[Resume where I left off]    [Contents]
```

Start follows the declared main entry. Topic cards open deliberate exploration routes and return
to Home when complete. Resume appears only with a valid prior local session and authorized scene;
it never bypasses access checks. A direct link to a scene opens that scene with “Story home” and
its explanation, not an unwanted cover-page detour or fabricated Back history.

### An opening can be an interactive visual

The default Home is generated from explicitly featured chapters/sequences. A creator can switch
to an **interactive overview**: choose an existing diagram or illustration and bind stable
elements/hotspots to story destinations. The visual remains a source reference; hotspot bindings
belong to the story. Clicking an overview element opens its named story path. Hover/focus provides
a short “What you will explore” description.

Every hotspot has a parallel text/list choice. The phone view shows the fitted visual followed
by those choices; nobody has to hit a tiny connector or zoom around a desktop graph. Missing
hotspot targets are validation errors, never invisible broken navigation. Default labels and
thumbnails can follow the linked source; an intentionally local label is clearly marked in the
editor. No executable script is attached to a hotspot.

An authored visual overview and the creator's full structural graph are different projections.
The audience does not see disconnected draft scenes, internal ids, validation badges, ports or
editing controls. An optional audience Contents map can use the same flow components read-only,
with authorized labels and selectable destinations.

### Author the opening

Select Home → Edit opening. Set purpose, headline and brief explanation; select the guided entry;
choose featured destinations and their labels; choose cards or an asset-backed visual overview;
preview desktop, phone, Present and Explore. The creator can hide the cover ornament, but a
reachable Story home/Contents control remains throughout the experience.

Home is not mandatory narration. Presenters can start from any scene or sequence. In Present,
notes and route choices stay in the presenter workspace; the audience opening remains clean.
The reuse of a sequence does not carry its source story's Home into the middle of a customer
story unless that Home was explicitly included in the reusable boundary.

## 9. Journey E: starting to create a story

New Story offers three clear starts: **Blank story**, **Use a starter**, and **Prepare with an
assistant**. It asks for a title, audience and purpose, with a sensible default brand template.
Creating a blank story yields Home plus a visible Add first scene affordance, not a blank graph
with unexplained handles. The user can immediately insert a slide, asset or reusable sequence.

For an existing body of knowledge, the creator can select documents/diagrams/sequences and ask
an external assistant to propose an outline. Atlas does not gain an internal model or store a
model key. “Prepare with an assistant” creates a structured brief/contract for the configured
external client; an actual client-launch integration is a separate capability, not assumed.

The assistant first searches for reusable sequences and assets, then proposes the main route,
optional detail, opening choices and missing material. It should not recreate existing source
slides to make an outline look complete. Its writes use the same scene/instance identities and
validation as the visual editor. The creator can inspect what was linked versus newly authored.

The end-to-end loop is brief → outline → attach live sources → fill genuinely missing scenes →
rehearse both modes → resolve issues → publish. After AI edits, the creator's canvas selection and
open scene should remain stable when their ids still exist; destructive replacements require a
reviewable change, not a silent graph reset.

## 10. Ownership and state are visible everywhere

| Item | Who owns authored content? | What the receiving creator can change |
| --- | --- | --- |
| Local slide | Receiving story owner | Content, layout, builds, notes, explanation and connections. |
| Referenced diagram/illustration | Source asset owner | This scene's view/focus, explanation and connections; source via explicit Open source if permitted. |
| Linked sequence | Source story owner | Instance label, supported inputs, entry/exit wiring and local before/after framing. |
| Home hotspot binding | Receiving story owner | Destination and local label; underlying visual asset remains separately owned. |
| Presenter journey | Current viewer/session | Temporary navigation and supported view state; no source mutation. |

Use clear labels such as “In this story,” “Live from Platform essentials,” and “Editing source.”
Changing source content is governed by the source's normal draft/proposal/publication flow.
Viewing or rearranging a receiving story must not write to any source or create a source draft.

Comments follow stable identities. A comment about source content belongs to the source scene;
a comment about its placement in this story belongs to the instance. The composer makes this
scope visible. Copies do not clone source discussion threads into misleading new conversations.
Changes to live source content produce reference-update records; they do not impersonate edits
by the receiving story owner.

## 11. Unhappy paths and recovery

| Trigger | Response and recovery |
| --- | --- |
| Slide cannot save | Keep edits, show Retry; prevent silent navigation loss and offer explicit discard. |
| Concurrent source change | Preserve local draft and offer comparison; never overwrite silently. |
| Linked sequence edited locally by accident | Prevent the edit; show scope and Open source, without granting new permissions. |
| Selection crosses a reusable boundary | Explain which scenes/links are outside. Require a valid entry/exits before publishing the part. |
| Required input missing | Mark the instance incomplete; preview may use labelled sample data, publication cannot. |
| Source publication adds content | Refresh live views between sessions, notify once with source and impact, update previews. |
| Source publication breaks an interface | Reject incompatible source publication or require a new compatible boundary; no consumer adoption queue. |
| Source is deleted or access revoked | Neutral unavailable state and authorized recovery choices; no stale content escape. |
| Demo rejects framing or needs login | Keep the surrounding story usable; show prepared fallback or explicit external launch. |
| Home's asset or hotspot disappears | Keep the text choices only when their targets remain valid, with clear repair feedback to the author. |
| Deep reuse graph cycles | Show the cycle path to authorized authors and reject it; do not recurse until the browser freezes. |

## 12. What must be demonstrated before implementation starts

The next review is about product behaviour. Required outcomes are deliberately observable:

1. From the flow canvas, open one slide, edit text/layout/builds, preview it and return without
   losing draft content, selection or viewport.
2. Identify the difference between owned content and a source reference without reading technical
   documentation; opening a linked slide never edits the consumer as though it owned the text.
3. Expose a connected sequence with an internal branch and two exits. Insertion into a second
   story preserves the branch and maps the exits without duplicating source bodies.
4. Publish a compatible source update. The next consumer session uses it automatically and the
   creator receives an informational notification; there is no adoption step.
5. Use the same sequence twice and enter it from multiple routes. Completion and detour return
   always follow the correct instance and actual visit.
6. Show an interactive opening with a main entry, three featured topics and an asset-backed
   overview; navigate it by mouse, keyboard and phone layout.
7. Demonstrate a missing source, incompatible exit, rejected save and blocked demo with clear
   recovery that preserves the surrounding narrative.
8. Explain the same result through a visual edit and an external-AI operation on one source model.

The concept study can demonstrate the interaction shape; it cannot satisfy the future DB,
authorization, publication, actual asset renderer, notification or concurrency proofs above.
Before feature implementation, resolve the source envelope and sequence-instance representation,
agree the reusable boundary/compatibility contract and validate the two complete author journeys.
Guest sharing remains the earlier unanswered scope question and is not silently included.

## 13. Architectural consequences to carry into the eventual contract

- Add sequence as an addressable story part, with entry, exits, input schema and declared
  dependencies. An instance references that part and owns its local wiring; it never embeds a
  copied source body as the normal reuse representation.
- Resolve nested references as a bounded, permission-checked graph with explicit cycle detection.
  Cache by resolved content versions and authorization scope, not by title or canvas coordinates.
- Keep display positions separate from source graph topology and transient viewer navigation.
- Model source publication impacts and informational notifications independently from receiving
  story edits; preserve as-approved resolution for audit without changing live defaults.
- The flow package owns canvas mechanics and shared visuals; Atlas owns scene meaning,
  sequence boundaries, validation, permissions, drafts and publication.
- Reuse current slide grammar and templates. The new outer structure must not force imported
  native assets into a fixed slide canvas or bypass their permission/renderer contracts.
- Use explicit publish-time interface compatibility, not per-consumer update approval. Breaking
  changes must preserve source boundary aliases or create a new reusable identity.

# Citations

- [Owner direction and decision register](../notes/2026-10-31-storytelling-owner-direction.md).
- [First cross-asset story concept](2026-10-31-interactive-storytelling-concept.md).
- [Earlier owner decisions](../notes/2026-10-24-owner-interview.md), especially P3, P4, P13–P14, P19, P21 and P29.
- [Template and slide contract](2026-10-24-template-contract.md).
- [Atlas stable flow import](../../../../src/compat/flow/index.ts).
- [Atlas flow gallery composition](../../../../src/galleries/edge-gallery-view.tsx).
- [Atlas canvas pane](../../../../src/panes/canvas-pane.tsx).
- [Prior-art references](../sources/2026-10-31-interactive-storytelling-references.md).
