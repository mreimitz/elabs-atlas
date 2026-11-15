---
type: "Research Output"
title: "Atlas stories — premium experience and research agenda"
description: "Fourth concept iteration defining route preparation, presenter control, scene beats, independent exploration, live section reuse, readiness, follow-up sharing and the evidence required before implementation."
tags: ["research", "RS-18", "concept"]
timestamp: "2026-10-31T10:53:24Z"
status: "draft"
---

# Atlas stories — the complete experience

## 1. Purpose and authority

**One living story, adapted to the conversation, with depth available whenever it is needed.**

The owner requested a first-class premium storytelling feature and authorized enhancing the
concept with the proposed experience priorities. This document makes those priorities reviewable;
it does not approve a source schema, delivery scope, performance promise or production feature.
Detailed defaults below remain design recommendations unless recorded as confirmed in the
[owner decision register](../notes/2026-10-31-storytelling-owner-direction.md).

Read this alongside the [Story Studio interaction design](2026-10-31-story-studio-interaction-design.md),
which remains the detailed specification for cards, sections, insertion, drag/reorder and focused
editing. This iteration adds the complete lifecycle around that authoring surface. The three
earlier interaction studies retain their recorded limits; they do not demonstrate these new flows.

**Success:** authors make coherent stories from shared material, presenters respond confidently
to questions, and recipients understand and navigate the same material independently. Premium
quality means predictable behavior, excellent content treatment and recovery at every transition.

## 2. Experience model: structure, route and session

| Concept | What the user understands | Ownership and persistence |
| --- | --- | --- |
| Story | The full narrative, including optional depth and linked sections. | Authored source; content and navigation are explicit. |
| Scene | One meaningful moment using a slide, native asset, document part, demo or video. | Owned locally or resolved through a source reference. |
| Section | A coherent reusable part with an entry, named exits and purpose. | A local group or a live instance of a published source section. |
| Route | A prepared journey for a particular audience and purpose. | References scenes and section instances; never duplicates their content. |
| Beat | A deliberate attention step within one scene. | Scene-owned view/reveal state; underlying shared asset remains unchanged. |
| Session | The route and interactions actually taken during one presentation or exploration. | Transient by default; saving history requires an explicit feature and retention rule. |
| Follow-up journey | A reviewed selection of what was covered, plus suggested depth. | A new route-like selection of live references, not a frozen copy of the source. |

A route is an overlay on the story graph, not another graph of duplicated scenes. Positions on
the canvas do not determine traversal. Continue, Explore, Go to and contextual Return keep the
meanings established in the authoring specification. A route cannot grant permission, change a
shared section's source, or turn hidden content into confidential content.

Three important distinctions appear in the UI: scene title versus slide heading; presenter
notes versus reader explanation; and content revision versus the version used by a current
session. Avoid exposing internal identifiers to users, while keeping stable identities underneath.

## 3. One reference scenario for design and validation

Use an invented platform story with an opening slide, overview diagram, shared architecture
section, optional security detail, live demo, recorded fallback and closing slide. Prepare an
8-minute executive route and a 25-minute architecture route. These durations are sample content,
not timing promises or product limits.

During the executive presentation, a participant asks about security. The presenter opens that
detail, highlights a diagram element, returns to the overview, skips the demo and closes. Later,
the presenter reviews the path taken and shares it with additional reading. A recipient opens
the journey on a phone, reads the explanation, explores architecture and returns to the closing
recommendation. A source author then updates the reused architecture section; subsequent sessions
resolve the new published content and consumers receive an informational notification.

This scenario spans the whole concept. Design reviews must also exercise a failed demo, revoked
source access, unsaved edits, unavailable source elements and interrupted playback.

## 4. Prepare routes without maintaining multiple decks

### Screen and flow

Add a route selector to the existing story toolbar. Its menu lists the default journey and named
routes, each with audience, estimated duration and last readiness result. Choosing a route changes
the overlay and outline; it does not rearrange the shared canvas or hide the rest of the story
irreversibly. Non-route scenes are subdued, remain inspectable and are omitted from route duration.

The **Routes** panel contains route title, audience, intended takeaway, start scene and ordered
stops. Each stop can be a scene or a section instance using its source-defined default traversal
and mapped exit. A section may offer published alternative traversals; do not allow a consumer to
silently rewrite its private internal graph. The details panel states what the selected stop uses.

```text
Platform story                 Route: Executive overview          Preview

ROUTE                                STORY CANVAS
Audience: business leaders           Full story with selected route emphasized
Outcome: agree on next step          Optional depth remains discoverable
Estimated: about 8 minutes

Opening          Essential           [Opening] → [Overview] → [Closing]
Overview         Essential                          ↓ Security
Demo             Optional                           ↓ Architecture
Closing          Essential

Add stop · Preview route · Rehearse
```

Create a route by naming its audience and purpose, selecting existing stops, choosing a start and
checking its ending. Offer an initial suggested route from the story's default continuation.
External AI may propose alternatives, but the author reviews the exact route before saving it.
Creating a route from another route copies the arrangement only; all scenes remain references.

### Behavioral rules

- Each route has a valid start and explicit ending. Essential/Optional describes preparation
  intent; it never traps a presenter or prevents a reader from leaving.
- Route order is authored deliberately. Reordering route stops changes that route only. Existing
  canvas Arrange and Reorder story operations keep their established scope and explicit labels.
- An adjacent pair without a suitable story connection needs a visible route transition and
  preview. Do not imply that a structural edge was created. Route-only transitions are stored
  with the route and identified in its overlay.
- Planned duration combines authored estimates for selected beats, media and sections. Optional
  detours appear separately. Avoid false precision; rehearsal supplies actual elapsed time.
- A presenter may skip an optional stop or jump elsewhere. Show this as a session deviation;
  do not mutate the authored route. Provide an explicit Resume route action.
- Source updates automatically refresh referenced content. If a published source removes a
  required target, show the route as needing repair; never substitute a guessed target or copy.
- Deleting a route does not delete scenes. Deleting a local scene shows affected routes before
  applying the change; Undo restores the scene and references together.

Compare two approaches in research: authored named routes versus automatically selected routes
based on audience/time. Recommend authored routes for predictable preparation, with suggestions
as a reviewed aid. Do not add opaque runtime personalization to the first concept.

## 5. Presenter workspace and rehearsal

### Two deliberate surfaces

The audience surface displays the scene, authored audience choices and minimal story controls.
The presenter workspace displays current content, notes, route position, available detours,
elapsed time and a preview of the next action. A presenter can open and verify the audience
window before beginning. A single-window presenting mode remains available; notes are collapsed
before that surface is shared. Selecting a screen-sharing target belongs to the conferencing tool.

```text
Executive overview     04:20 elapsed     Audience window ready

CURRENT SCENE                         NEXT ACTION
Platform overview                     Reveal: governance layer
[interactive native content]          Then: closing recommendation

NOTES                                 EXPLORE
Connect this to their priorities.     Security · about 3 min · returns here
                                      Architecture · about 8 min · returns here

Back · Next reveal          Find topic · Overview · Pause · End
```

The navigation control names its actual effect: Next reveal, Next scene or Finish section.
Upcoming previews remain presenter-only. Opening search, reading notes or inspecting another
topic must not change the audience scene. A separate **Show to audience** action commits a jump.
Selecting a topic in search first reveals its title, context, duration and return behavior.

### Interruption and return contract

1. From Overview, select Explore security. The presenter sees “Returns to Overview”; the
   audience sees the authored transition into security.
2. Save the origin scene, beat, native view state, selected route and next planned stop.
3. Nested detours push another context. Return goes to the immediate origin; Resume route goes
   to the prepared journey and previews any skipped context before the presenter commits.
4. Return restores the view and beat. Paused media does not restart automatically; the presenter
   chooses Resume. Arbitrary external frame state cannot be promised to restore.
5. Back follows actual session history, including beats where meaningful. It does not infer
   history from the graph or automatically replay media side effects.

Offer temporary pointer/spotlight and clearable annotations for native content. These never edit
the source and disappear when the session ends unless an explicit capture feature is later added.
Pause/blank audience display must have an obvious persistent presenter state and one-step return.
Presentation shortcuts stop when a text field or interactive embedded experience owns focus.

### Rehearsal

Rehearse uses the same player and route behavior, labelled as rehearsal. Show elapsed time by
section, skipped essential stops, visited detours and unresolved fallbacks at completion. Let the
author return to the relevant scene or route edit without losing their authoring context. Do not
make recording camera/audio a prerequisite. Local rehearsal timing is separate from analytics.

Early technical research must establish which native states can synchronize between presenter
and audience windows. Cross-origin frames require a supported provider integration or direct
interaction with the shared audience surface; do not assume generic mirroring is possible. State
the supported mode visibly before presenting an external demo.

## 6. Scene beats and consistent media behavior

### Authoring beats

In the focused scene workspace, **Builds / Focus** opens a compact beat strip below the stage.
The first beat is the entry state. Add beat captures a supported native view or reveal selection.
Each beat has a meaningful label, thumbnail and optional presenter cue. Selecting it previews
without changing the source asset. Reorder, duplicate configuration and remove are undoable.

Supported concepts: reveal named slide regions; focus stable diagram/illustration elements;
highlight supported elements; show an authored document section. Reuse existing diagram walkthrough
steps when appropriate rather than silently creating a second independent sequence. Exact mapping
to diagram steps requires a compatibility study before a source contract is fixed.

Unsupported arbitrary element animation is not part of this proposal. Missing referenced element
IDs produce a readiness issue, not a guessed camera target. Layout/reveal changes retain content
in recovery rather than deleting it.

| Situation | Proposed behavior |
| --- | --- |
| Enter a scene normally | Load the authored entry beat; focus stage heading; leave media paused unless explicitly activated under browser rules. |
| Next with remaining beats | Advance one beat; control label and next preview name the effect. |
| Next at final beat | Follow the selected route continuation, or the story continuation when no route is active. |
| Explore during a beat | Capture return context before entering the detour. |
| Leave native video/audio | Pause; retain position for the session; never allow hidden playback unintentionally. |
| Return to media | Restore position where supported and offer Resume; do not autoplay merely because of history. |
| Enter external demo | Display poster and Start demo; show external-launch/fallback actions consistently. |
| Reduced motion | Same destination and semantics through immediate changes or minimal fades. |
| Exit session | Stop owned media, release resources and offer a reviewed follow-up action. |

Choose a small governed transition vocabulary: immediate, fade and supported native focus move.
Camera movement should explain a change in attention, not become decoration. Captions, transcript
and a textual explanation preserve meaning when motion, audio or the live demo is unavailable.

## 7. Narrative craft and premium content creation

Add lightweight intention fields to story and section preparation: audience, question answered,
key takeaway, evidence and next action. These guide starters, search and external AI; they are not
a mandatory form before adding the first scene.

Offer starters for explain, compare, demonstrate, substantiate and conclude. A solution walkthrough
starter supplies suggested narrative roles and empty insertion points, not a library of copied
facts. Creators replace or link each slot using existing Atlas assets and reusable sections.

The focused slide editor continues to use governed layouts and named regions. A layout change
previews where content will move; unmatched content stays in a recovery tray. Add readable-size,
overflow, contrast and missing-description feedback beside the affected content. Do not silently
shrink text indefinitely to make a slide pass. Preview at presentation size and at audience reading
size, using the actual rendering path when the product exists.

Supporting evidence can be linked without cluttering the spoken presentation: a named source or
document part opens from an audience Resources action. Distinguish factual evidence from presenter
notes. Reader explanation is separately authored content, not a publication of the notes field.

External AI assistance uses Atlas's existing MCP boundary. Proposed operations should discover
assets first, produce a reviewable draft of route/scene changes, preserve source provenance, and
validate permissions and references under the acting user. Suggested rewrites never silently
publish or replace shared sources. Useful critique includes missing conclusions, unsupported
claims, broken return paths, excessive optional depth and duplicated material. Atlas itself calls
no model and stores no model key.

## 8. Independent exploration from opening to ending

### Home and entry

The authored Home combines a short promise, audience/context, a prominent recommended journey,
approximate duration and a small set of labelled topic entrances. An optional interactive overview
asset can supply hotspots, but every destination also appears in a keyboard-accessible list.

```text
Understand the platform
How the pieces fit together, and where to go deeper.

[Start the overview · about 8 minutes]

Architecture       Security       See the demonstration
Explore the design Understand...  Watch or try...

Continue where you left off     View all topics
```

Resume is offered only when progress is available for this viewer and story; it must not reveal
another user's activity. Direct links open the intended scene with story/section context and an
explicit route entry action. They do not force everyone through Home. Access failures avoid
disclosing restricted titles or thumbnails.

### In-story experience

Keep a quiet navigation band: current section, route progress, Back, Continue and Explore. A route
progress indicator refers to that journey only; avoid a misleading percentage of the entire graph.
An expandable outline distinguishes visited, current and available topics with text and icons.
Free exploration uses location/history rather than a completion percentage.

Reader explanation is available adjacent to or below the scene. On a phone, this and the outline
become the primary reading structure; large diagrams open in an intentional full-screen viewer
with a clear return. Do not simply shrink the desktop presentation and its controls to phone size.
Keyboard, touch, captions, transcript, reduced motion and screen-reader orientation are baseline.

Branch endings offer Return to the named origin and an optional next recommendation. The authored
route ending summarizes the takeaway, offers related depth and presents the next action/resources.
A visited scene is not proof of comprehension. Bookmarks are personal navigation aids; their
storage and synchronization need an explicit privacy/retention decision before implementation.

## 9. Reuse as a dependable authoring system

### Discover and insert

Extend the existing asset picker with reusable section results. Each result shows preview, title,
purpose, audience, estimated duration, owner, published status and number of scenes. Search/filter
uses existing Atlas permissions. Source-specific details appear in a preview panel, not on every
canvas card.

Preview shows the section route, optional depth, supported inputs and named exits. Insertion
names the receiving context: “Use after Overview; continue to Closing.” The author maps exits and
fills safe inputs such as customer name or chosen published variant. Preview local framing around
the source before insertion. Unsupported deep overrides require editing the source with authority,
not an invisible detached copy.

### Updates and maintenance

Published content updates flow automatically through dynamic references. Notifications explain
what changed and where it is used; actions are Inspect change, Open source and Review affected
routes. There is no Apply/Adopt gate. Notification dismissal does not pin or postpone content.

Proposed active-session consistency holds a resolved revision set for the session while later
sessions load latest published content. This is a rendering consistency boundary, not permission
to retain revoked material. Access revocation must prevent further access/display under the
eventual platform contract. Confidentiality always takes precedence over session continuity.

Source owners need an impact view before publishing: affected sections/routes, changed entry or
exit contracts, removed IDs and required input changes. A compatible publication updates consumers
automatically. An incompatible publication must be resolved at source or explicitly treated as a
breaking change with consumer failures surfaced; it must not masquerade as a safe content update.
The precise compatibility/version contract remains an implementation prerequisite.

Retirement should provide a replacement pointer and clear timing where policy permits. Never
silently substitute the replacement. Existing missing/restricted states retain local framing and
wiring so repair can target a new reference. Source retirement, hard deletion and revocation are
different events and need distinct behavior.

## 10. Prepare, validate and recover

**Prepare to present** uses the existing readiness/review pattern, grouped by route. It separates
issues that prevent starting a valid journey from advisory warnings. Each item links to the exact
scene, beat, source reference or connection and offers a concrete repair/preview action.

| Check | UI and recovery |
| --- | --- |
| Missing route start, unresolved essential target, invalid exit | Block that route from being declared ready; repair the target or explicitly revise the route. |
| Inaccessible referenced content | Show an authorized diagnostic; repair sharing, replace/remove the reference or use an authorized authored fallback. Never widen access automatically. |
| External demo not verified | Offer Test demo, Open externally and authored fallback. A load event is not proof of login or usable content. |
| Missing focus/reveal target | Open the scene at the affected beat; repair target or remove beat without discarding content. |
| Media unavailable | Preview poster/explanation and fallback; do not claim playable readiness. |
| Readability, missing explanation/caption | Show advisory at content; raise severity when required by the chosen audience accessibility contract. |
| Source update since rehearsal | Inform what changed; offer rehearse affected section; references already follow published content. |
| Save/conflict failure | Preserve the draft and show retry/compare; do not launch a supposedly saved revision silently. |

Label readiness scope and timestamp. “Ready on this device” does not mean every recipient has
access or an external service will be available later. Audience-access checks apply to a known
sharing scope; do not promise universal verification when the recipient is unknown.

For a blocked live demo, the presenter can intentionally show its fallback, launch externally or
skip and resume the route. Those actions are recorded only in transient session state unless the
presenter chooses to save a follow-up. Offline interactive packages are not added by this concept;
external demos cannot be bundled into an offline guarantee.

## 11. Share what was covered

On End presentation, offer **Review follow-up** beside Close. Do not send anything automatically.
The review lists scenes/sections actually shown, in order, excluding private presenter activity.
Repeated visits can be collapsed with an explicit preview; incomplete sections are labelled.

The author selects covered items, adds related reading, writes a short introduction and chooses
an ending. The result references existing scenes and published sections. Default consumer edits
cannot extract arbitrary internal pieces from a reused section if its source contract does not
expose them; offer the whole section or a source-supported entry instead.

Before sharing, preview as recipient and check access to all referenced material. The sharing UI
uses existing Atlas capabilities until guest access is separately decided. Speaker notes, search
queries, elapsed timings, temporary annotations and raw session history are excluded by default.
Existing note permissions still need to be reconciled; hiding them in this screen is not security.

Label the result “Topics we covered — content stays current.” It is not an exact historical
record of what was shown. A future immutable meeting record/export would need a separate explicit
contract, including permissions, retention and the owner's preference for dynamic references.

## 12. Collaboration, review and publication

Review should support comments anchored to a scene, beat, route transition or section instance.
Make the target clear when a section is reused: feedback on the source belongs to its source;
feedback on this story's introduction or route belongs locally. Reuse existing Atlas people,
comments and history UI, including the shared avatar component.

Story review compares narrative/content changes and changed source references. A reviewer can
preview the affected route from its entry and test its ending. Source publication and consumer
story publication are distinct operations; neither grants the other author's permissions.

Do not add real-time co-editing, approval bureaucracy or a new role system as a side effect of
story authoring. Existing authorization is enforced for every referenced resource, including
thumbnails, search results and audience delivery. Resource caches follow authorization scope.

## 13. Research that must precede implementation commitments

This is a research sequence, not an allocated delivery roadmap. Vendor observations are desk
research. A feature shown in documentation has not been usability-tested or integrated with Atlas.

| Investigation | Method and comparison | Required output |
| --- | --- | --- |
| Route preparation | Observe representative creators making short/long journeys; compare route overlay with a separate route list. | Task completion, mistaken copying, route/graph scope confusion, revised interaction design. |
| Interrupted presenting | Rehearse the reference scenario with questions; compare visible branch cards with searchable topic navigation. | Wrong turns, recovery time, lost context, audience leakage and a tested presenter layout. |
| Independent understanding | Give recipients the story without an author; include phone, keyboard and assistive-technology reviews. | Ability to state takeaway, choose relevant depth, return, resume and locate next action. |
| Reuse and change trust | Insert a section, personalize it, publish a source change, remove a target and revoke access. | Understanding of ownership/currentness; repair success without copies or lost local work. |
| Scene/beat interaction | Compare beat strip and inline reveal editing; test existing diagram walkthrough reuse. | Predictable Next/Back/Return behavior and a stable element-reference strategy. |
| Presenter/audience state | Prototype native camera, reveals, video and one supported external integration across windows. | Explicit supported state matrix, focus ownership, synchronization/recovery limits. |
| Rendering and scale | Benchmark a representative small story and a substantially larger nested/reused story, including a shared section used repeatedly. | Render/resolve/resource measurements, cache lifecycle and agreed numerical budgets. |
| Publication compatibility | Exercise source entry/exit changes, deleted IDs, repeated instances and stale drafts. | Versioned source/API proposal and diagnostics; no silent route retargeting. |

Compare official patterns from Prezi (conversational navigation), Figma Slides (interactive asset
permissions and audience modes) and Pitch (sharing/follow-up measurement). Use identical tasks
when hands-on evaluations become available. Record friction and recovery, not only feature counts.
The source record distinguishes observed documentation from inferred Atlas design lessons.

## 14. Testable design gates and sequencing

Each gate needs observed task evidence as well as later product checks. Scripted prototype tests
prove only implemented prototype mechanics. Set numerical usability/performance targets after
baseline sessions and representative workloads; do not invent supported maxima now.

| Gate | Acceptance evidence |
| --- | --- |
| One story, several routes | Two audience routes reuse the same section; editing its published content updates both next-session previews without copying. |
| Predictable presentation | From each beat type, Next has the displayed effect; audience never sees notes/search; nested Return restores the correct origin. |
| Meaningful exploration | An unbriefed recipient can find the takeaway, enter a topic, return and identify the next action using desktop and phone. |
| Trustworthy live reuse | Notification has no adoption action; source change, deletion and revocation each produce the specified distinct behavior. |
| Recoverable authoring | Cancel, Undo, failed save and invalid drop preserve draft content, references and prior working context. |
| Accessible essentials | Create a route, insert a scene, connect a branch, present and explore through keyboard-accessible operations; reduced motion preserves meaning. |
| Honest readiness | A broken reference fails readiness, a failed demo offers its authored fallback, and external loading is never labelled proof of success. |
| Controlled follow-up | Only reviewed content is shared; all references retain access checks; the resulting journey resolves current content and is labelled accordingly. |

**Design sequence:** first complete route preparation, presenter/rehearsal and Explore journeys
together; then deepen beats, reusable section lifecycle, readiness and follow-up; finally reconcile
the contracts with existing presentation foundations before allocating implementation work. Visual
quality reviews cover real content, light/dark themes, desktop/phone, empty/error states and a large
story. Keep actual brand-ui flow components and existing Atlas shell controls throughout.

**Research later unless a core use case requires them:** live polls/Q&A, remote co-presenting,
camera/voice recording, automatic adaptive routes, detailed audience analytics and multilingual
variants. They introduce session coordination, consent, moderation, content lifecycle or measurement
requirements. Analytics should start from a clear author question and avoid treating dwell time or
visits as understanding. These capabilities are not first-version commitments.

## 15. Open decisions and explicit assumptions

Already pending with the owner: whether new pages include scrollable reading pages, and whether
sharing includes external guests. Until resolved, reading-page creation stays provisional and
sharing uses existing authenticated capabilities. Both Present and Explore and both visual and
external AI authoring remain confirmed requirements.

Proposed defaults for review: authored named routes, per-session revision consistency subject to
access revocation, transient session history, a reviewed follow-up before sharing, a small beat and
transition vocabulary, and deliberate external-demo activation. These support design exploration;
the owner's request to enhance the concept is not blanket approval of every persistence or security
detail. Before implementation, settle source/API compatibility, notes access, session/progress
storage and retention, supported external integrations, and numerical performance budgets.

# Citations

- [Owner direction and decision register](../notes/2026-10-31-storytelling-owner-direction.md).
- [Story Studio UI/UX specification](2026-10-31-story-studio-interaction-design.md).
- [Authoring, live reuse and interactive openings](2026-10-31-story-authoring-and-reuse.md).
- [Original cross-asset story concept](2026-10-31-interactive-storytelling-concept.md).
- [Premium experience reference research](../sources/2026-10-31-premium-story-experience-references.md).
- [Initial vendor precedents and frame constraints](../sources/2026-10-31-interactive-storytelling-references.md).
- [Existing prototype evidence and limits](../notes/2026-10-31-story-studio-review.md).
- [Atlas architecture and external AI boundary](../../../../.claude/CLAUDE.md).
