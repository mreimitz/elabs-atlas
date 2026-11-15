---
type: "Research Output"
title: "Atlas story experience — narrative, craft and audience choreography"
description: "A unified experience design for defining a narrative, supporting it with Atlas assets, composing scenes, presenting a responsive conversation and guiding independent readers; includes motion rules, component behavior and review gates."
tags: ["research", "RS-18", "concept"]
timestamp: "2026-11-01T09:54:29Z"
status: "draft"
---

# Atlas story experience

Further refinement: [navigation, interactive primitives and creative brand composition](2026-11-01-navigation-brand-and-asset-composition.md)
specifies object actions, return behavior, brand-owned scene families and local views of referenced
assets. It is a proposal supplement; the linked prototype does not yet implement those new controls.

## 1. The design brief

The owner asked for substantially deeper planning and concept work: creation should be a true
experience, the first live presentation should produce a memorable impression, and the audience
should be impressed. Asked which audience the showcase should serve, the owner answered **“can be
all of it”**: business, technical and leadership. This is authorization to deepen the concept and
its review prototype, not approval of new runtime scope or a replacement renderer decision.

The [unified interaction study](2026-11-01-story-experience.md) follows one illustrative story,
**From signal to decision**, through three prepared conversations. It advances the earlier studies
by using the same editable narrative and scene model across creator, presenter and reader views.
It remains a standalone study with invented content, not the hosted Atlas product.

### The promise to each participant

- **Creator:** I can develop a clear argument, find existing evidence, and shape the experience
  without recreating the platform's assets or learning a production timeline tool.
- **Presenter:** I can follow the conversation, guide attention, answer questions, and recover my
  place without exposing my preparation controls.
- **Audience:** I understand where we are, why this matters and what to do next. The content is
  alive when interaction adds meaning, and calm when a message needs attention.

The desired impression should come from clarity, continuity and responsive depth. Visual craft
must support that impression: clear hierarchy, deliberate empty space, excellent type, consistent
asset framing and restrained motion. “Wow” remains an outcome to observe with people, not a claim
established by a screenshot or an automated test.

## 2. Confirmed boundaries carried forward

Use the current [decision register](2026-10-31-storytelling-decision-register.md), including the
later owner decisions that supersede provisional choices in the October 31 prototypes:

- Shared with signed-in colleagues; no guest/public sharing workflow in this version.
- New scenes are slide-sized; document excerpts remain referenced assets, not a new reading-page
  creation contract.
- Source revisions resolve at session start; revocation retains its approved precedence. The
  precise platform recheck window is still an investigation, not a number this design invents.
- Presenter notes are readable by those allowed to present, which includes story readers. Keeping
  notes off the audience window does not make them a confidential field.
- History stays in the open tab. No persisted progress, resume across visits, recording or analytics.
- Synchronize supported native state; do not promise to steer arbitrary external frames.
- PDF handout of the default route is the offline deliverable. The standalone HTML here is a
  research artifact, not a newly authorized offline product.
- Full linked-section reuse, authored named routes, and scene comments remain in approved scope.
- The product does not call an AI model. External assistants operate through Atlas's shared
  authoring contracts and permissions. An assistant-brief affordance is not a new internal chat.

The engine recommendation in the November 1 renderer study remains subject to its recorded owner
confirmation. This design specifies observable behavior independently of that engine choice.

## 3. Experience structure: five working contexts

The creator can move among five contexts without completing a wizard. Each context has one clear
job; its primary action leads naturally to the next. Existing work can be entered at any stage.

| Context | Main question | Main content | Primary next action |
| --- | --- | --- | --- |
| Define the story | What should change for the audience? | Brief, audience, takeaway and route previews | Shape the narrative |
| Shape the narrative | What argument gets us there? | Ordered narrative moments, questions, evidence links | Connect the evidence |
| Connect the evidence | Which existing knowledge supports this point? | Selected moment, asset results, source preview | Compose the scenes |
| Compose the scenes | How should this moment be experienced? | Story map or focused scene editor | Prepare |
| Prepare to present | Can I deliver this confidently? | Route, readiness, fallback review | Rehearse this route |

The product must reuse the Atlas shell, document identity, save/Undo, themes and navigation
patterns. The study's stage navigation is a review proposal, not an additional permanent global
application sidebar. User testing should compare it with contextual navigation within the existing
shell. The stage names must survive keyboard and narrow-screen layouts without shrinking targets.

The earlier [studio specification](2026-10-31-story-studio-interaction-design.md) remains the more
detailed source for canvas drag/reorder, connected insertion and selection mechanics. The new
study concentrates on connecting the full lifecycle; it does not remove those requirements.

## 4. Narrative before media

### The brief

Four short fields establish a story's intention: title, audience, desired outcome and one
remembered takeaway. Example values are suggestions, never presented as actual customer facts.
The opening preview reflects the brief; route previews explain how one story can support business,
technical and leadership conversations.

The creator can proceed with an incomplete brief. Missing intention becomes guidance during
review, not a mandatory form wall. Existing material can also start the process: select assets,
then articulate the audience and outcome before accepting an outline from an external assistant.

### The narrative moment

An outline row represents a point in the argument, not a file. Its primary information is:

1. Narrative role: invite, establish tension, explain, demonstrate, decide, optional depth.
2. The intended message, editable directly in the outline.
3. The audience question this moment answers.
4. Supporting source or explicitly local content.
5. Route actions and a Find support action.

The expanded product design should let a row remain **unresolved** while its message is known but
its medium is undecided. This needs an authored-draft representation with a clear publication
rule; it must not be silently compiled into an empty slide. The study instead starts each new
moment as a slide or diagram placeholder, and labels that narrower behavior.

Reordering a route changes that route, not another route or the source section. Undo restores the
previous order. Editing a shared scene's local narrative content affects every route that uses
that same scene; the interface must communicate that scope. A duplicate route copies traversal
configuration, not the supporting assets.

### Narrative review

Separate structural checks from editorial judgment. A missing ending, empty explanation or
unresolved reference can be detected. Accuracy, relevance, causal logic and persuasive strength
require a person or a reviewed external-assistant proposal. Do not brand simple checks as an AI
critique or give an ungrounded quality score.

A useful editorial review asks: Why this audience? Why this order? Where is the evidence? What can
be skipped? What is the audience expected to do at the end? Feedback anchors to the relevant
moment or transition so the author can act on it.

## 5. Evidence selection as a narrative task

The asset picker keeps the selected narrative question visible. Search results should make the
asset's purpose, source, published status and reuse scope understandable before insertion.

Compare two entry models: a general asset library versus a picker scoped to the current narrative
moment. Recommend the scoped picker as the default, with a way to browse the full library. Its
advantage is clarity about where insertion acts; its risk is over-filtering useful material.
Keep suggestions inspectable and never imply that a recommended asset proves a claim.

Use three explicit verbs:

- **Use as this scene:** attach a full-stage native asset and configure its entry state.
- **Place in this slide:** insert into a selected governed content region.
- **Link as supporting reading:** keep evidence available without adding a mandatory narrative stop.

The existing studio demonstrates the first two distinctions. The new study connects full-scene
binding to a narrative moment. Supporting-reading selection still needs a complete interaction
study before it can be considered settled.

A linked section previews its internal shape, source ownership, input fields and return/exit
contract. A person must know whether a local edit changes their framing or a shared source.
The consumer cannot silently reorder or rewrite source-owned content. Authoring another route
never grants access to an asset the audience cannot read.

## 6. Scene composition and motion authoring

### Focused composition

Open a scene from the map or outline into a full working stage, with breadcrumb/Back, content
selection, contextual properties, beat strip and Preview from here. Return restores selection,
view and expansion. Small inspector fields alone are insufficient for composing slides.

The proposed editor has three task-oriented views:

- **Message:** heading, local content, audience explanation and supporting material. Object
  selection reveals relevant controls rather than a wall of every possible property.
- **Motion:** attention steps, effect presets and scene transition. A compact sequence is the
  default; a free keyframe timeline is outside the current concept.
- **Notes:** presenter cues, visible scope reminder and local rehearsal context.

Source-owned sections open inspect-only in the consumer. A source-edit action must be explicit
and use the source's normal permissions/workspace. The study displays source ownership but does
not implement source editing or live resolution.

### Object model still required for the product

Before implementation, specify stable object identity, selectable boundaries, text runs versus
whole blocks, grouped primitives, stacking, align/distribute, media crop/fit, snap rules, selection
recovery and layout remapping. Preserve the existing governed regions and fixed brand elements.
A layout switch must keep unmatched content in recovery rather than delete it.

The motion editor targets the selected object/group and shows its authored states. In this study,
heading selection and editing work, but entrance presets apply to the sample scene's reveal
objects as a group. This is not proof of arbitrary per-object animation or a full object editor.

### Proposed first motion contract

| Operation | Proposed design behavior | Review requirement |
| --- | --- | --- |
| Appear | Opacity entrance, 240 ms ease-out | Legible final state; no shifting surrounding layout. |
| Slide up | Opacity plus small upward movement, 320 ms with a quiet deceleration | Motion scales with stage, not viewport; object does not collide with fixed regions. |
| Grow | Opacity plus scale from 0.94 to 1, 320 ms | No overshoot; text remains readable at rest. |
| Scene fade | Cross-scene handoff, 240 ms | Old/new state and navigation must stay consistent; avoid a blank frame. |
| Immediate | Instant destination state | Same content and focus semantics as animated navigation. |
| Native focus | One defined focus state replaces another; suggested 320 ms | Spatial context is preserved; distant targets do not produce uncontrolled camera travel. |
| Reduced motion | No movement or delayed reveal; same step semantics | No missing information; no animation-dependent controls. |

These numbers are design-review defaults, not measured performance guarantees. The study's scene
fade is a simple incoming-state fade, not a proven dual-frame crossfade. Slide/zoom transitions
and matching-object interpolation from the earlier template contract remain renderer work; they
are not removed or claimed implemented by this narrower preview.

For the first motion editor, prefer explicit click-driven beats with simultaneous objects inside
one beat. More complex After previous, exit, emphasis, stagger and cross-scene matching controls
need separate examples and a contract before being exposed. Never let an implementation invent
those semantics from a generic “animate objects” task.

Fast Next/Back must settle the current state and apply the requested navigation deterministically.
No hidden queue of clicks, double advancement or stale animation completion may move the user to
a different scene. Return restores the originating beat and native focus. Autoplaying media on
return requires explicit policy; never restart it merely because the scene becomes visible.

## 7. Visual direction and the intended memorable moments

Use brand type, surfaces and semantic tokens. The opening and conclusion may use a governed dark
surface while explanatory scenes use the surrounding theme. Theme switching in the workspace is
independent of the chosen authored slide surface. The same scene composition must be reused in
preview, presenting and reading rather than recreated as three unrelated designs.

### Moment A: an opening with a point

A short question, large intentional typography and a meaningful system visual invite the audience
into the story. Reveal the supporting promise after the presenter has established the question.
The sample signal illustration is original schematic artwork, not a real Atlas diagram or a
claim about customer metrics.

### Moment B: the narrative becomes explorable

The explanation opens as a whole connected system. Selecting Data, Context or Action emphasizes
that stage while retaining the others as context. A question about control opens the trust section.
Its ending returns to the exact focus state where the question arose. This continuity is the main
signature interaction; visual effects are subordinate to preserving meaning.

### Moment C: a live example remains a good story when it fails

A demo has a poster/introduction, an intentional activation point and a prepared explanation or
recording fallback. The presenter can switch without exposing a raw browser failure. The sample
uses invented local interactive data; real iframe login, media playback and external navigation
remain outside its proof. No implied cross-origin control or automatic access repair.

### Moment D: an ending that invites action

The conclusion introduces one decision, one owner and one experiment in deliberate beats. It ends
with a practical conversation, not a list of feature logos. Follow-up offers a reviewed journey
through what was covered, retaining references and excluding presenter activity.

## 8. Presenter and audience are distinct surfaces

The presenter workspace exposes current scene, current beat, next action, route position, notes,
topic search, optional depth, elapsed time, pause and end. These controls stay outside the audience
surface. The creator can rehearse using the same controls without opening an audience window.

**Find a topic** is a staged operation: search → inspect → Show to audience. Inspection must not
navigate the audience. A committed topic visit records its origin and offers a return. A nested
question gets another origin; Back history and Return context are distinct and must be tested.

The study opens a second same-origin window and sends supported native sample state through a
browser channel. It demonstrates focus/beat, demo sample selection, pause and scene synchronization.
It does not establish hosted session security, renderer parity, reconnect handling or external-frame
synchronization. Notes are not rendered in the audience window; the study is not a secrecy boundary.

Pause replaces the audience stage with a calm conversation screen; the presenter retains context
and sees Resume audience. Topic search is not an excuse to flash a technical authoring graph onto
the projected display. Presenter overview should use readable scene previews and audience labels.

The product must handle blocked/closed pop-ups, reconnect, audience-window selection, full-screen,
conference screen-sharing and shortcuts owned by embedded content. The current study handles a
blocked-open notice; robust reconnect/window-loss recovery is still a required investigation.

## 9. Independent exploration

The authored opening offers a clear promise, one primary start, route descriptions and a small
number of direct topic entrances. Business, technical and leadership journeys are routes through
the same sources; the reader can choose what fits the question they came with.

Inside a route, use quiet controls, named location, visible optional depth and a separate audience
explanation. A reader should not need presenter notes to understand a slide. On a phone, the
explanation is normal readable text below the scaled stage. This makes the sample usable, but it
does not solve small diagram labels; a dedicated inspect/full-screen diagram interaction remains
a required design task. Do not claim full mobile asset usability from lack of horizontal overflow.

Progress describes the current route only. Out-of-route exploration must say that it is optional
or unplanned rather than fabricate a scene count. History is tab-only under the owner decision;
no persistent Resume or unseen tracking appears in the opening.

## 10. Preparation, ending and follow-up

Readiness must name its scope and show actionable issues. An unavailable essential source prevents
a route from being declared ready; advisory editorial guidance is separate. A fallback review is
something the author can actually inspect, not a checkbox that pretends to test a remote service.

At session end, show the path visited and offer Review what we covered. The author selects scenes,
checks the order, adds context and previews the follow-up. The study previews the chosen sequence
locally; it does not save it, publish it or create a sharing link. Product sharing must check the
recipient scope and referenced-source access through the existing hosted system.

Source updates remain dynamic. Label a follow-up as current content, not an immutable record of
what was shown. No notes, search queries, raw timing or private preparation activity should enter
that audience artifact as a side effect.

## 11. Complete tasks for design review

Use these as uncoached creator/presenter/reader tasks. Observe behavior before explaining controls.

1. Define one desired outcome; edit the narrative and attach an existing supporting diagram.
2. Prepare business and technical routes without duplicating the shared explanation.
3. Add a missing narrative moment, choose its medium, and recover with Undo.
4. Open a scene, revise its message, preview its reveals and return to the original map context.
5. Rehearse a question-driven detour and return to the same diagram focus.
6. Inspect another topic while the audience remains on the current scene, then intentionally show it.
7. Recover from a failed demo using the prepared fallback and continue the conversation.
8. Open the story independently, choose a route and explain its takeaway without a speaker.
9. Review the actual session path and preview a selected follow-up journey.
10. Repeat core navigation with keyboard, reduced motion and a phone viewport.

Record completion, wrong destinations, source-scope mistakes, time spent recovering, assistance
needed and how clearly the audience can state the intended takeaway. Ask what felt distinctive
and what felt distracting. The sample studies have no observed-user evidence yet. Set success
thresholds after baseline sessions rather than inventing a satisfaction percentage.

## 12. Planning handoff and remaining precision work

This refinement informs the existing roadmap rather than allocating duplicate items:

| Existing work | Clarification this design supplies | Remaining prerequisite |
| --- | --- | --- |
| Creation/starters | Brief and narrative stages, three audience examples, external assistant brief | Decide first-draft representation for a message without a medium; exact starter content. |
| Story Studio | Same model from outline through assets/map/scene; route edit scope | All earlier canvas behaviors, linked-section boundaries, conflict recovery and real asset picker. |
| Slide editor | Message/Motion/Notes, object selection intent and attention strip | Granular object contract, selection/grouping and layout remapping; full motion-authoring prototype. |
| Renderer/controller | Predictable beat/Next/Return and bounded visual presets | Owner engine decision; interruption, auto-animate and cross-scene transitions with real assets. |
| Present/Explore | Separate audience surface, inspect-before-show, reading explanations | Hosted/native integration, window loss, conferencing, phone asset inspection, accessibility review. |
| Readiness/follow-up | Concrete fallback review and reviewed session path | Real permissions, publication, unavailable-source cases and save/share contracts. |

Before final implementation briefs, close these through targeted interaction studies and technical
investigations. Keep uncertain behavior labelled rather than passing a vague task to an implementer.
Do not reopen confirmed page, guest, note or retention scope under the label of premium polish.

# Citations

- [Current owner decision register](2026-10-31-storytelling-decision-register.md).
- [Premium lifecycle concept](2026-10-31-premium-story-experience.md).
- [Authoring and reuse model](2026-10-31-story-authoring-and-reuse.md).
- [Detailed Story Studio specification](2026-10-31-story-studio-interaction-design.md).
- [Original slide layout and motion contract](2026-10-24-template-contract.md).
- [Renderer investigation](../../RS-26-story-platform-investigations/notes/2026-11-01-study-10-renderer-ownership.md).
- [Unified interaction study and exact boundaries](2026-11-01-story-experience.md).
- [Initial vendor references](../sources/2026-10-31-interactive-storytelling-references.md).
- [Premium experience references](../sources/2026-10-31-premium-story-experience-references.md).

- [Navigation, interactive primitives and creative brand composition](2026-11-01-navigation-brand-and-asset-composition.md).
