---
type: "Research Output"
title: "Story navigation, interactive primitives and creative brand composition"
description: "Proposed presenter navigation grammar, primitive actions, governed scene families and reference-based asset compositions, with authoring flows, recovery behavior and design acceptance tasks."
tags: ["research", "RS-18", "concept"]
timestamp: "2026-11-01T09:51:10Z"
status: "draft"
---

# Story navigation, interactive primitives and creative brand composition

## Brief and decision status

The owner asks how presenters navigate stories, how primitives open detail or continue to another
scene, how corporate headers/footers/front pages/fonts/colours coexist with creativity, and how
Atlas assets become visual design material as well as supporting content.

The aim is a recognizable company story that responds to the conversation. A presenter should
predict every action, return from questions without losing their place, and compose a distinctive
experience from maintained assets. This is a design proposal extending the unified experience
study. It adds no working prototype behavior, product implementation or roadmap commitment.

**Confirmed foundations:** brand-owned templates, protected fixed elements, approved fonts/tokens,
curated primitives and motion, free composition within approved content regions; live references
with notification only; session-start revisions subject to revocation; authored routes; nested
section reuse; both Present and Explore. These come from the existing owner decisions.

**Recommended defaults:** the interaction grammar, scene families, action treatments, local asset
presentation settings and validation rules below. They are proposed behavior, not approved schema.

**Open owner questions:** how much framing may vary by approved scene family, and whether authors
choose audience-visible versus presenter-only action cues. Two questions have been asked. Until
answered, the study recommendation is approved families with protected mandatory marks, and
per-action visibility constrained by brand policy. Neither recommendation changes the existing
fixed-element contract without confirmation.

## 1. Presenter navigation: one reliable path and explicit side journeys

Use a small vocabulary everywhere: **Next**, **Explore**, **Return**, **Go to**, and **Overview**.
Do not make a control's meaning depend on the scene's position on the authoring canvas.

| Intent | Presenter interaction | Audience consequence | Exit or recovery |
| --- | --- | --- | --- |
| Next | Clicker/Right/Next reveals the next authored beat; after the last beat, follows the active route | One predictable change of attention or scene | Back restores the previous discrete navigation state. |
| Next scene | Explicit secondary action skips remaining beats | Moves directly to the next route scene | Distinct from ordinary Next; preview its destination. |
| Explore | Activate a labelled detail affordance | Visits a topic or section while holding the origin | Return restores the origin and supported native view state. |
| Return | Persistent named action while in optional depth | Resumes the precise explanation that was interrupted | At the detour's end, Next means Return, not an unrelated continuation. |
| Go to | Explicitly choose a destination or change route | Starts another continuation; replaces the current detour context | Warn in the preview that this leaves the detour; Back retains visit history. |
| Overview | Open the presenter topic map or search privately | No change until Show to audience | Cancel returns focus to the opening control. |

The presenter workspace should always name its next action: “Reveal the opportunity,” “Continue
to the demonstration,” or “Return to the system overview.” It can show a small destination preview.
One neutral “Next” icon without a predictable outcome is insufficient for a branching story.

### Directional model

Retain the owner's right-for-continuation and down-for-detail model in the map. For presentation
keys, Right follows the route. Down opens the current scene's detail chooser; if there is exactly
one clearly labelled detail, it can enter it. With multiple details, Down must not guess. Up offers
the named return when in a detour. Left is visit history, not a spatial neighbour.

These are shortcut proposals, to be tested with standard presenter clickers and native assets.
When focus is inside a diagram, chart, media player, form or external frame, its native keys own
that interaction. An explicit Leave interaction control restores story control. Do not rely on a
parent page capturing Escape inside an arbitrary external frame.

Clicking blank slide space does not navigate. This prevents a missed diagram target from skipping
the scene. Ordinary clicker navigation remains available without precise pointing.

### Return is a first-class visual object

An optional section displays a calm return strip such as **Back to: How the system works**.
The presenter sees its origin thumbnail and short description of the held state. Readers get a
readable return control rather than needing the browser Back button. A nested question adds a
nested origin; opening the same shared section from a different scene returns to that new caller.

Save route, call-site/section-instance identity, scene, beat and supported native view state at
departure. Diagram focus/camera and authored chart selection can be restored. Media should pause
on departure and return paused at a supported position, pending the media contract. An external
frame may have no restorable internal state; label that limitation before entry. Do not imply that
all asset adapters can preserve everything.

Back records discrete beats and visits, not every pixel of a pan gesture. A departure snapshot
captures the current native view. Return and chronological Back must remain separate operations.
If access is revoked, Return cannot reveal a cached source; offer the nearest permitted context.
A cycle cannot auto-play indefinitely: all optional traversal requires deliberate user action.

## 2. Interactive primitives: visual form plus a small action contract

A primitive is a reusable visual building block: card, icon, diagram node, metric, image, quote,
chapter tile or callout. It may carry an explicit action. Its appearance and action are independent:
a card does not automatically navigate, and a diagram node does not automatically leave its scene.

| Action attached to a primitive | Example | What it changes |
| --- | --- | --- |
| Reveal | Select a question card to show its answer | Current scene beat only. |
| Focus | Select a system component | Native focus within the current asset; no story-route change. |
| Inspect | Open the evidence behind a metric | A modest local detail surface; close restores selection. |
| Explore and return | Open the security explanation from a shield callout | A named scene/section visit with an origin. |
| Continue | “See this in action” after an explanation | The next scene on the active route. |
| Go to | Choose “Technical route” on the opening | An explicit destination/route change. |
| Open external | Launch an external demonstration | External context, clearly labelled; no promised frame steering. |

The same primitive has one primary activation. A diagram component may focus on body click and
have a separate “Explore security” action chip. It must not focus and change scene from one click.
Nested controls need independent hit targets and no accidental propagation to a parent action.

### Action anatomy and states

Use a concise verb plus destination, with a small consistent icon: **Explore trust**, **Inspect
source**, **See the demo**. Do not force the audience to infer behavior from colour or animation.
A whole-card target must still expose its action through a visible label and accessible name.
Avoid invisible hotspots; image hotspots require a visible marker and a text-list alternative.

Provide default, hover, keyboard focus, pressed/loading, visited and unavailable states. Loading
holds the current scene until a permitted destination is ready. A failed activation offers Retry,
Return or Continue as appropriate; it does not leave a blank projected screen. Repeated activation
must not create duplicate detour frames. Tooltips enhance labels but never supply the only meaning.

Proposed visibility options are **On the scene**, **Presenter cue**, and **No authored action**.
A presenter cue lives on the presenter overlay/side panel, never in the audience's projected
composition. It is not a permission boundary. In Explore, eligible story destinations remain
available through a labelled reader control or Topics list; an author must not make essential
content discoverable only through a presenter cue. Publication preview shows both modes.

Actions attach to stable object/fragment identities, not DOM selectors or screen coordinates.
For assets whose renderer does not expose an action slot, place a local callout beside the asset.
Do not inject controls into source-owned internals or override an asset's native interaction.

### Authoring the action

1. Select an object or local callout; choose **Add interaction** in its contextual toolbar.
2. Choose the intent, then a compatible target: beat, asset part, scene, section or route.
3. Preview the destination and the return/continuation behavior. Show source and permission scope.
4. Write the audience-facing action label; choose permitted visibility and an unavailable fallback.
5. Use **Try from here**. A test starts at the selected scene and lets the author complete the return.
6. Show the action in the object inspector and as a corresponding labelled connection in the map.

There is one navigation relationship with multiple views, not independent links in the slide and
graph. Moving the visual object preserves the relationship. Removing it asks whether to keep the
route connection without an on-scene cue or remove an otherwise unused optional connection.
Removing a route connection must identify its bound object actions. Undo restores both together.

## 3. Brand identity with room for creative storytelling

A single repeated frame is easy to govern but can make openings, diagrams and demonstrations feel
like the same document page. Unrestricted author framing offers expression but undermines reliable
identity. Recommend **brand-approved scene families**, with creative composition inside each
family's permitted regions. The brand owner, not each story author, determines the variations.

### Three layers

| Layer | Controlled by | What belongs here |
| --- | --- | --- |
| Brand foundation | Brand template owner | Fonts, semantic colour roles, logos, clear space, mandatory legal/classification marks, protected regions, permitted motion and artwork. |
| Scene family | Brand template owner; selected by author | Front page, chapter opener, explanation, evidence, immersive asset/demo, closing decision; placement of title, footer and content regions. |
| Story composition | Story author within the selected family | Message, arrangement, emphasis, imagery, linked assets, optional depth, narrative rhythm and approved motion. |

Several families may share precisely the same header/footer. A keynote opener may have different
approved geometry; it is still fixed once selected. An immersive family is available only if the
brand allows it. It must retain whatever marks that family requires. A presenter cannot toggle off
mandatory branding to gain space. Where a required fixed frame applies everywhere, content works
inside it and the family's variation comes from composition rather than changing that frame.

### Proposed families to review against the actual company template

| Family | Composition opportunity | Typical interaction |
| --- | --- | --- |
| Front page / invitation | Large title, one visual subject, controlled brand artwork | Start or choose a named route. |
| Chapter / question | Short provocative statement; strong whitespace and scale | Continue, or select a question. |
| Explanation | Diagram plus concise editorial framing | Reveal, focus, explore detail. |
| Evidence | Chart, quotation or comparison with protected source/legend | Inspect support without obscuring context. |
| Immersive asset / demonstration | Asset dominates the approved content region; minimal permitted framing | Enter native interaction; leave interaction; fallback. |
| Decision / closing | One proposed action and supporting rationale | Choose next topic or finish. |

Creativity comes from scale, asymmetry, rhythm, grouping, crop, contrast, annotation, spatial
continuity and choice of medium. It does not require arbitrary fonts, new colours on every scene,
or custom motion curves. Provide curated compositions as starting points, not only empty slots.
Authors can rearrange permitted content with alignment aids and preview all beats for collisions.

Keep authoring UI theme separate from the story's authored surface. A company-approved dark
opening remains dark when the editor switches to light. Reader theme changes must not recolour
meaningful chart encodings or turn a brand-approved slide into an unreviewed composition.

### Brand guidance should teach and recover

Protect mandatory elements in editing and validate them again through the shared authoring and
publication contracts, including external-assistant writes. A lock explains its reason: “Company
footer — controlled by this layout.” Guidance should suggest a valid alternative: “Use the
immersive diagram layout for more space,” rather than merely rejecting the placement.

Block missing mandatory marks, unsupported tokens, forbidden region overlap and invalid required
sources. Treat density, weak emphasis and repetitive layouts as editorial advice unless the brand
policy explicitly makes them requirements. Avoid an unexplained numerical brand-quality score.
Layout changes preview the result and preserve unmatched content in a recovery area. Templates
follow existing version policy; a current presentation session stays on its resolved template.

## 4. Assets as evidence, visual subjects and design material

Add **Use in story** to the asset selection experience. It asks what role the asset should play,
then presents supported views. A reference plus local presentation settings produces the result;
the author does not need to fork the underlying content.

| Use | Example | Permitted local presentation settings |
| --- | --- | --- |
| Full scene | Architecture becomes the whole explanation | Entry focus, lens, allowed native controls and framing. |
| Embedded composition | Diagram beside a headline and local annotation | Approved region, fit, crop, focus and optional callout. |
| Hero visual | Large illustration or product image on an opening | Safe crop, focal point and brand-permitted background treatment. |
| Selected detail | A maintained component/group becomes the subject | Published stable part, surrounding context and link to full view. |
| Decorative artwork | Approved motif behind a chapter title | Allowed scale, opacity, masking and token-based treatment. |
| Navigation tile | Existing asset preview represents a topic | Preview view, local title, destination and action label. |

“Decorative” is a supported use of designated artwork, not a universal permission to strip meaning
from any asset. A chart is normally evidence: do not remove its axes, change category colours or
crop its baseline for visual effect. A diagram crop can conceal relationships, so show a focused
view with access to its whole context. Logos use approved variants; arbitrary tinting is forbidden.
Source citations and classification requirements survive visual treatment.

### A reference with a local view

Conceptually keep separate: source identity and published part; purpose; lens/focus; geometry and
crop; permitted visual treatment; local annotations; action binding; fallback. These are design
requirements for a later shared contract, not a newly invented syntax.

A local view changes how this story presents the asset. It does not rewrite the source, recolour
semantically meaningful content or grant access. Local annotations visibly belong to the story.
A source-owned component's appearance changes only through supported views or its own governance.
If a reusable visual composition is worth sharing, save it as a proposed governed composition
containing references and declared inputs, not a flattened screenshot; this is a further design
candidate, not a new asset kind or first-release commitment.

### Authoring the composition

Select scene or region → Add Atlas asset → inspect source and permitted uses → choose role →
choose whole asset or stable part → compose within the brand region → choose treatment → preview
in Present and Explore. Show **Source content** and **This scene's appearance** as separate inspector
sections. Offer Reset appearance without replacing the reference. An alternate composition keeps
the same asset bindings wherever compatible.

The source remains live between sessions, with notification-only updates under the confirmed
policy. During a session use its resolved revision, subject to revocation. A removed part cannot
silently become an unrelated whole asset. An author receives a specific repair issue and can
select a replacement part. Source removal/denial must also cover thumbnails, decoration and cached
renders; styling does not create an access-control exception. An essential visual blocks readiness;
optional decoration may use an explicitly approved neutral fallback without leaking source data.

## 5. One continuous example

Use a maintained architecture illustration in four roles without four copies:

1. **Invitation:** a large permitted crop sits beside the story's opening question.
2. **Overview:** the whole illustration becomes visible, with the same component identities.
3. **Detail:** the presenter focuses one component, then selects a separate Explore action to
   visit its maintained explanation. The return restores the overview's component focus.
4. **Decision:** a small preview of the relevant component anchors the proposed next action.

A visual match can make the crop appear to expand into the overview. It must be a renderer-supported
transition between compatible views, with a fade fallback and an immediate reduced-motion mode.
It is not guaranteed for arbitrary assets, external frames or changing source identities. Even
without matching-object animation, consistent framing and identity establish continuity.

This is the intended memorable quality: the story's visuals become useful explanations and then
return to the argument. Decoration, evidence and navigation have explicit roles, so the audience
is not forced to guess what is interactive or what a visual claims.

## 6. Required review artifacts and measurable tasks

Before final implementation briefs, produce a focused interaction study with the same example in:
front page, diagram composition, optional detail, immersive demo and closing. Include a strict
fixed-frame template and an approved varied-family template to expose the actual design trade-off.

| Review task | Acceptance observation |
| --- | --- |
| Present with a basic clicker | Next advances exactly one beat or route step; optional depth is never entered accidentally. |
| Open two nested details | Each Return restores its own call-site, beat and supported focus; no wrong-source instance. |
| Activate a diagram component | Focus and scene navigation have separate discoverable controls; no double action. |
| Search while presenting | Audience remains on the current scene until an explicit show action. |
| Follow the story independently | Every essential action is discoverable without presenter cues or hover. |
| Compose three visually different scenes | Mandatory brand elements remain protected; content does not collide with them at any beat. |
| Reuse one asset in three roles | Source identity stays the same; changing one local crop does not change other uses or the source. |
| Remove the referenced part or revoke access | No unrelated substitution or cached disclosure; actionable recovery preserves the story. |
| Switch layout | No content disappears; recovery/Undo returns the prior composition. |
| Export the default-route PDF | Final revealed content remains legible, interactive-only controls are adapted, and branch-only content is not silently appended. |

These are proposed acceptance tasks, not passing results. Test novice creators, occasional
presenters and independent readers before treating the interaction grammar as settled. Particular
risks are hidden interactivity, small target selection on projected content, overuse of motion,
overly restrictive layouts, and reference changes that invalidate crops or actions.

## 7. Fit with existing work

This proposal informs the existing navigation/controller, native adapters, Present, Explore,
Story Studio, reusable-section, renderer/embed and readiness work. No additional roadmap numbers
are allocated. A technical brief must define typed action targets, source-owned action slots,
view-capability negotiation, session return state and diagnostics before implementation.

Existing prototype behavior proves only its documented sample mechanics. It does not yet prove
the action composer, family switcher, asset-role picker, dynamic crop repair, arbitrary primitive
bindings or continuity transitions described here. The current open renderer, video-sourcing and
revocation questions remain unchanged.

# Citations

- [Original owner decisions](../notes/2026-10-24-owner-interview.md), especially P5, P7–P14, P16, P25, P26, P29 and P39–P44.
- [Current storytelling decisions](2026-10-31-storytelling-decision-register.md).
- [Governed presentation foundation concept](2026-10-24-presentation-concept.md).
- [Detailed Story Studio design](2026-10-31-story-studio-interaction-design.md).
- [Unified experience and motion design](2026-11-01-story-experience-design.md).
- [Unified study proof boundary](2026-11-01-story-experience.md).
