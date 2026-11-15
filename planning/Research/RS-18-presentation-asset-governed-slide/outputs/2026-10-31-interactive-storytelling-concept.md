---
type: "Research Output"
title: "Atlas interactive stories — product and experience concept"
description: "A reviewable concept for authoring, presenting and independently exploring branching stories made from governed slides, diagrams, illustrations, demos and video."
tags: ["research", "RS-18", "concept"]
timestamp: "2026-10-31T10:53:24Z"
status: "draft"
---

# Atlas interactive stories

**Draft for discussion.** This extends the October 24 presentation concept following the
[owner's new direction](../notes/2026-10-31-storytelling-owner-direction.md). It is not an approved
runtime contract or delivery commitment. “Story” is a working product name.

**Latest lifecycle refinement:** [premium storytelling experience](2026-10-31-premium-story-experience.md)
adds named routes, presenter/rehearsal workflows, scene beats, audience exploration, reuse
management, readiness and follow-up, with a research agenda and acceptance evidence. It extends
this concept; it does not turn the existing studies into product implementation proof.

**Authoring refinement:** [authoring, live sequence reuse and interactive openings](2026-10-31-story-authoring-and-reuse.md)
adds the actual brand-ui canvas, focused editing, dynamically referenced sections and Home. Where
reuse/update recommendations differ, the later refinement and owner decision S9 take precedence.

## 1. Product promise

**Build one story from your Atlas knowledge. Present it as a conversation, or let someone explore
it at their own pace.**

A creator arranges scenes and connects them into a clear route with optional depth. Each scene
uses the format best suited to its purpose: a governed slide, a large interactive diagram, an
illustration, a document excerpt, a live demo or a video. Content stays connected to its source.
The presenter can follow the route, answer a question by opening a detail branch, and return
without losing their place. An independent reader gets the same route and choices, with enough
context to understand them without a speaker.

The unit of authoring is a **scene with an intention**, such as “Explain the platform at a glance”
or “Show how an event reaches a decision.” An asset is the evidence or experience used there.

## 2. What makes this useful

- A solution architect uses the same story for a ten-minute overview and a detailed technical
  discussion, choosing branches as questions arise.
- A seller moves between narrative slides and an actual architecture or demo without rebuilding
  those assets into screenshots.
- A recipient revisits the explanation, chooses topics of interest and resumes later.
- An author or external AI assistant assembles existing material, then checks both the logic of
  the story and the quality of each scene.

Success means the speaker can take a detour and recover naturally, the reader can navigate
without the author present, and updating a source asset does not require editing every story.

## 3. The model: story, scene, asset, connection

| Term | Meaning | Example |
| --- | --- | --- |
| Story | A governed container with purpose, scenes, routes and references. | From data to decisions |
| Scene | A stable address in the story, with intent, content, entry state, explanation and notes. | Platform overview |
| Asset | Reusable source content; it may serve several scenes and stories. | One architecture diagram |
| Chapter | A named group of scenes; it helps orientation without being another asset. | Understand / Explore / Decide |
| Connection | An authored destination and its meaning. | Continue, explore architecture, see demo |
| Visit | A temporary encounter with a scene during one viewing session. | This time we entered the demo from architecture |

A scene and a slide are different units. Slides remain valuable authored content. An architecture
scene can use the whole stage instead of shrinking a diagram into a fixed slide rectangle.
Two scenes can reference the same diagram with different focus, lens, callouts or starting step.
Changing that scene's view never edits the diagram.

The existing diagram `story.steps` mechanism remains an **asset walkthrough**. A cross-asset
story may enter or step through one, but it does not replace its schema or make the same arrow
key advance both levels at once. “Customer story,” a document kind, is also distinct.

## 4. Narrative structure and navigation

Recommended structure: **one default route, optional detours, and explicit named jumps**. Linear
stories are the simplest case. More involved stories can branch, merge, revisit a scene and
reach different endings. There is no scoring, hidden conditional logic or automatic choice of
branch in the first concept.

The map's coordinates are editorial layout, not navigation rules. Moving a card visually does
not change its connections. Reordering the default route is an explicit operation.

### Three connection meanings

| Connection | Author defines | Viewer experiences |
| --- | --- | --- |
| Continue | At most one default successor per scene. | The predictable next point in this route. |
| Explore | A labelled optional branch; entering remembers its origin and the origin's continuation. | A detour, with a visible Return action. |
| Go to | A labelled destination elsewhere, without an implied return. | A deliberate change of direction; Back still works. |

A branch can contain several scenes and nested detours. It ends at an explicit Return or a
declared join into another route. Continue chains must terminate; revisits use explicit choices
so an innocent Next action cannot trap a viewer in a cycle. Multiple incoming connections to the
same scene are allowed. The return point belongs to the visit, not to the shared scene.

### Controls with consistent meanings

| Control | Behaviour |
| --- | --- |
| Right / Continue | Follow the current route's default successor. At a branch end, the control reads Return to [origin]. At a story end it is disabled. |
| Down / Explore | Open the only detail branch, or open a labelled choice list when there are several. It never guesses among branches. |
| Up / Return | Pop the current detour and restore its origin's view. Without a detour, show no Return action. |
| Left / Back | Retrace actual visits, including jumps. Restore the corresponding detour context and scene state; do not infer a parent from screen position. |
| Continue main story | From a detour, skip its remaining detail and follow the outermost origin's main successor. Label the destination before acting. |
| Map | Show current scene, visited scenes, main route and available branches. Select a scene to jump; explicitly leaving a detour clears its return stack. |

Do not show “slide 7 of 20” as if every visit were mandatory. Show chapter, current scene, and
optional “4 of 6 main scenes visited.” Returning to a scene does not inflate progress.

A direct link to a branch scene has no invented visit history. Back/Return is absent; the reader
gets “Story overview” and may deliberately start the main route. The URL identifies the story,
revision/publication and scene; it does not encode confidential context or authentication tokens.

### Asset interaction and focus

Story controls remain outside the asset surface and are always reachable by keyboard. When a
diagram or demo owns focus, its keys stay local. The outer player does not intercept arrows in
text fields, media controls, an active canvas, or a frame. A cross-origin frame may consume
Escape; therefore a visible, outside-frame control is required. Leaving a scene pauses its
media, closes local transient UI and releases active resources. A return restores supported
local state but does not autoplay a video or restart a demo action.

## 5. A concrete story to review

Example: **From data to decisions**. These are illustrative content and proposed interactions.

```text
Opening → Platform overview → Business value → Demo → Evidence → Next steps
                    ↓
              Architecture → Engine illustration
                    ↓               ↓
              Security detail   How a query runs
                    └── Return      └── Return
```

The overview offers “Explore the architecture” and “How the engine works.” Each branch returns
to the overview from which it was entered. Architecture may also offer “See the demo” as a
detour: the same demo scene now returns to architecture, while entering it along the main route
continues to Evidence. This is the decisive test of visit context versus fixed slide order.

- **Executive walkthrough:** opening → overview → value → demo → evidence → next steps.
- **Technical conversation:** overview → architecture → security → return to architecture →
  engine → return to overview → value.
- **Independent reader:** start at overview, choose engine, read its explanation, interact with
  it, return and continue. No presenter narration is required to understand the route.

The companion [interaction study](2026-10-31-storytelling-walkthrough.md) demonstrates the
navigation and mode separation with sample scenes. It is not a live Atlas integration.

## 6. Scene types and their responsibilities

| Scene | Main experience | Authored entry state | Static alternative |
| --- | --- | --- | --- |
| Slide | Governed slide layouts, text, graphics and builds. | Slide id; initial reveal state. | Final intended build state, respecting audience exclusions. |
| Diagram | Native pan/zoom, inspection and optional walkthrough. | Asset/part, lens, focus targets, starting step. | Meaningful authored camera view with caption. |
| Illustration | Native interactive illustration with its supported controls. | Focus or interaction preset supported by the asset. | Authored rest state and explanation. |
| Document excerpt | A readable selected section, chart or table. | Stable part id; bounded excerpt. | Selected content with attribution. |
| Demo | A titled external web experience within a controlled frame when permitted. | HTTPS URL, permitted origin, access explanation and fallback. | Poster or recording plus destination link. |
| Video | Native/provider playback with captions and transcript. | Start/end time, poster, caption/transcript reference. | Poster, summary and link. |

No scene accepts arbitrary executable story code. New scene types are explicit capabilities.
The slide template governs slide content; the story's chrome governs framing and navigation.
Existing diagrams and illustrations retain their own design contracts. A brand logo must not be
duplicated on both the story frame and a slide's fixed master.

## 7. Creator experience

**Start with purpose and audience.** A blank story or starter asks for a working title, the
audience, the outcome and an outline. Creating a story must also work without AI.

**Build in Map or Outline.** Map shows thumbnail cards with scene type, title, connections and
validation state. Outline is the keyboard-friendly, small-screen alternative, with the main
route and indented branches. They edit one model; the map is not the only authoring surface.

**Add a scene.** Choose a type, find an existing asset or create a governed slide, set what the
audience should notice, choose its entry view, then attach it as Continue or Explore. The picker
shows asset versus scene clearly. Reusing an asset should not silently duplicate it.

**Select a scene.** Preview in the centre; a contextual panel offers Content, Connections,
Explanation, Presenter notes and Validation. Inline editing a new slide changes its story-owned
content. Editing a referenced asset explicitly opens the original under its own permissions.
“Make an independent copy” is a separate, clear operation with provenance retained.

**Connect scenes.** “Continue to…” sets the default successor. “Add detail…” creates a labelled
detour. “Link to…” creates a jump. The editor previews the audience-facing label. Replacing a
connection shows what will become unreachable. Deleting a scene with incoming links requires
repairing or explicitly removing those links in the same edit; undo restores the whole operation.

**Rehearse and validate.** Preview as presenter or reader from any scene. Show unavailable assets,
unlabelled choices, missing fallback, unreachable scenes, unclosed detours and unsafe automatic
cycles. Optional disconnected authoring notes stay visibly outside the published story. A
thumbnail is not proof that a live demo will work.

**Prepare and publish.** Show changes, route structure, reference versions and incomplete scene
requirements in one review. The existing ownership/proposal model remains the gate. AI-generated
content follows the same review rules as human edits.

## 8. Present and Explore: one story, two experiences

| Concern | Present | Explore |
| --- | --- | --- |
| Primary activity | A speaker guides a conversation. | A person follows or chooses their own path. |
| Audience surface | Scene, unobtrusive choices, optional chapter context. | Scene, readable explanation, choices and route map. |
| Supporting surface | Presenter workspace: notes, elapsed time, current scene, next destination, branch choices and visit history. | Optional contents/explanation panel and local resume. |
| Progress | Time and visited topics; branch depth is visible. | Main-route progress plus optional topics explored. |
| End | Finish, return to overview or explicitly start again. | Summary and suggested next actions; optional revisit. |

The reader explanation is separate from presenter notes. It can be concise, but every scene
must make sense without hidden narration. A creator can derive a first explanation from notes
with AI, then review it for confidentiality and clarity.

Presenter notes are excluded from the audience/Explore payload. However P37 allows all readers
to present; notes visible in Present are not confidential from those readers. Confidential
sales guidance needs a separately permissioned reference, not a field merely hidden by CSS.

Both modes support reduced motion, visible focus, non-colour route cues, captions, text
alternatives and direct selection of scenes. Phone readers get a fitted stage, readable
explanation and a contents list; they are not forced to navigate a desktop-sized mind map.

## 9. AI and human authorship

Atlas continues to host no model or model key. An external assistant uses the acting person's
MCP identity. The concept requires the assistant to be able to:

1. Read the story/scene contracts and permitted templates.
2. Search assets and addressable parts that the person can access.
3. Propose an outline, main route and labelled branches before elaborating content.
4. Create and update scenes, connections, entry states, explanation and notes.
5. Validate graph integrity, references and brand rules, then render representative scenes and
   exercise navigation to inspect the result.
6. Present a reviewable draft and a human-readable change summary.

Whole-source writes and small operations use the same validator, stable scene ids, optimistic
concurrency and idempotency. A visual reorder must preserve references, notes and scene ids.
An AI rewrite cannot silently rewire branches or replace source assets. Exact tool names and
schemas are deferred to the contract spike; the existing planned `presentation_*` names must
not accidentally become a second competing authoring API.

## 10. References, permission and dependable presenting

**Live knowledge with a stable session.** Follow published source versions by default in editing
and between sessions, with explicit pinning. At session start, resolve the story and referenced
versions into a session manifest. Content should not change halfway through a conversation.
An as-approved view uses the approval's recorded dependency set. Neither a pin nor a session
cache preserves access after permission is revoked.

**No access expansion.** Reading a story does not grant access to its assets. All map labels,
thumbnails, notes, exports and renders follow the recipient's authorization. A restricted scene
must not leak the asset's title or thumbnail. Offer a neutral unavailable state, an approved
fallback, or a permitted continuation; do not guess a bypass around required context.

**External demo honesty.** Embedding depends on the destination's framing policy, login flow and
browser restrictions. No credential forwarding, proxy workaround, or automatic form submission.
The frame gets least-privilege sandbox/provider rules. External launch requires a user action
and preserves the story position. A generic frame cannot reliably report all failures or allow
Atlas to pause its internal media; unmounting is the default on departure, with loss of local
demo state disclosed. Only a trusted, origin-checked adapter may support richer resume/lifecycle.

Loading, unavailable, revoked, offline and incompatible-embed states all keep story navigation
usable. A published demo requires a usable static fallback. Videos pause when leaving and resume
paused; entering a scene never automatically navigates to another scene when playback ends.

## 11. Publishing, handouts and history

Publish the story structure and recorded dependencies through Atlas's existing review model.
Reviewers can inspect the route map and compare changed scenes and connections, not only a text
diff. Comments anchor to stable scene ids; asset-specific comments remain on their source.

A PDF cannot preserve a branching experience. The first handout is the **default route**, one
scene per page with authored static alternatives for interactive content and an optional branch
index. Full exports must enforce audience exclusions and reference access. A “route I presented”
handout is a useful later capability; it is not required for the first version. External content
is not automatically captured or redistributed.

Keep the prior deferral of editable PPTX and fully interactive offline export. “Shared story”
means an authorized hosted experience; guest access remains subject to the open scope answer.
Local resume stores only bounded session navigation, clears on sign-out, and rechecks access on
restore. Session content and private notes must not leak into URLs or analytics. Usage analytics
and server-stored audience journeys require a later explicit product decision.

## 12. Architecture recommendation and compatibility

Recommended responsibility split:

```text
Authoring surfaces / external MCP assistant
                 ↓ same source and validation
Story structure → resolver → permission-checked session manifest
                 ↓
Story navigation controller → scene adapter → native asset renderer
                 ↓
Present / Explore / static handout projections
```

Atlas owns the graph, return stack, session state, authoring and access rules. Each scene adapter
declares its capabilities: load, render, focus, optional local stepping, pause, dispose, optional
capture/restore of transient state, static fallback and accessible description. A simple static
scene does not implement every capability. The runtime keeps the active scene and a bounded
cache of adjacent native scenes; it does not mount the whole graph or preload external demos.

The existing pure slide compiler, renderer and governed template are reusable. Reveal.js remains
a candidate for slide-local builds/rendering; its two-dimensional index cannot be the canonical
identity of a branching story. A compatibility spike must test whether an outer Atlas controller
can delegate slide behaviour cleanly or whether a smaller slide-local adapter is preferable.
This is a proposed change to P15, not a claim that the selected library has already been replaced.

Proposed source structure: a versioned, text-authored story manifest with scenes, connections,
explicit entry states and references; slide bodies retain the existing Markdown grammar. Owned
slide content and story metadata should save atomically. Prefer one editable source container to
an opaque visual-editor database. The exact envelope and persisted asset-kind id remain a design
checkpoint: test extending the current presentation envelope against a separate story kind with
legacy slide references before choosing. A migration must preserve old slide ids, source text,
published links and template pins. Existing decks can be projected as a default linear route.

Internal module boundaries: pure story parsing/validation; managed authorization, reference and
publication services; client authoring state; player/session controller; native renderer adapters;
shared diagnostic/operation contracts. Browser-only asset interactions never enter the server
compiler. Rendering jobs use the same validated scene model and cannot fetch arbitrary URLs.

Diagnostics should identify a scene/connection, severity, code, location and repair action.
Server logs distinguish story resolution failures, adapter failures and external-demo failures
without recording notes or sensitive URLs. Navigation stays local after resolution; permissions
are rechecked at controlled resource boundaries and on session renewal. Exact revocation timing
must follow the managed platform's agreed policy.

## 13. Effect on the existing presentation work

| Work | Treatment proposed for the next planning pass |
| --- | --- |
| DG-221 source/compiler and DG-222 brand templates | Preserve; they supply the Slide scene. No fixture edits in this concept task. |
| DG-223 renderer and presenter view | Re-scope around story navigation and two consumption modes; retain slide-local rendering requirements. |
| DG-224 embeds/parts | Expand to full-stage scenes and explicit adapters, with the existing part-reference rules. |
| DG-225 editors | Replace slide-sorter-only assumptions with Map/Outline plus scene editing; keep the governed slide editor. |
| DG-226 exports | Define default-route handout, scene fallbacks and scene thumbnails; retain measured slide checks. |
| DG-227 MCP | Add graph/scene operations and shared validation; settle naming once. |
| DG-228 starters/template migration | Introduce narrative starters; retain template pin/compare for slide content. |
| DG-229 collaboration | Stable scene and connection review; preserve slide-area comments where applicable. |
| DG-230 pilot | Keep slide fidelity proof and add the mixed-asset branching pilot below. |

No roadmap item is changed, completed or dispatched by this research output. The new design
needs an approved replacement plan before implementing those changed assumptions.

## 14. First-version scope and validation

First version includes both modes, visual and external-AI authoring, a default route, nested
detours, explicit joins/jumps, the six scene types, explanations/notes, authorized references,
proposal review, scene comments, history, thumbnails, and a default-route PDF. This is a material
increase over a slide player; delivery should be split into independently proven vertical slices.

Suggested order: prove the story model and navigation with two scene types; prove native asset
interaction and focus; prove demos/video/fallbacks; complete creator and reader parity; then
prove collaboration, exports, MCP and the real pilot. These are sequencing recommendations,
not a schedule or a reduced final scope.

| Acceptance case | Observable result required before product readiness |
| --- | --- |
| Linear path | All six main sample scenes work using only Continue; optional details are never forced. |
| Nested detail | Overview → architecture → security → Return → architecture → Return → overview restores the correct state. |
| Shared destination | Demo entered from architecture returns there; demo on the main route continues to Evidence. |
| Actual history | Back after a jump restores the actual previous scene and detour context. |
| Deep link | Direct entry into a detail has no fabricated Back history and offers a clear overview route. |
| Native interaction | Panning/typing/playing media never also advances the outer story. |
| Resource lifecycle | Leaving a scene stops supported audio/video and disposes untrusted frames; resume never autoplays. |
| Reader comprehension | Every scene has useful audience explanation; no presenter notes appear in Explore responses or exports. |
| Permission loss | Revoked assets expose no cached title/thumbnail/content after the platform's revocation boundary. |
| Demo failure | Blocked embedding, login requirement and unavailable network have usable fallbacks without losing the current scene. |
| Stable session | Publishing a new source version does not change an already-open session; a fresh session follows the new version. |
| Authoring parity | Visual and MCP operations produce the same structure, preserve ids and reject the same invalid graph. |
| Device/accessibility | Main route and branches work at desktop/phone widths, in both themes, with keyboard and reduced motion; media has alternatives. |
| Handout | Default route is deterministic, authorized and free of private notes, with meaningful static substitutes. |
| Pilot review | The owner can complete an overview, take an unplanned technical detour, resume, show a demo/video, and share the story for independent reading. |

Proposed performance targets to validate in a spike: navigation shell feedback within 100 ms;
already-loaded native scene visibly ready within 300 ms on a reference laptop; stress the map
with 100 scenes/200 connections, measuring input latency and memory. These are provisional
targets, not observed results or hard product limits. External page loading has its own status.

## 15. Decisions and proof still needed

Confirmed: mixed assets, nonlinear navigation, both consumption modes and both authoring
channels. The currently pending owner scope question is authenticated-only versus guest sharing.
The concept review should validate the proposed navigation and vocabulary before a contract is
written. Source envelope, renderer ownership and adapter state boundaries need technical spikes,
with results brought back as concrete recommendations. No product browser, DB, export or security
proof is established by the companion prototype.

# Citations

- [Owner direction and decision register](../notes/2026-10-31-storytelling-owner-direction.md).
- [Prior art and browser constraints](../sources/2026-10-31-interactive-storytelling-references.md).
- [Previous presentation concept](2026-10-24-presentation-concept.md).
- [Previous owner interview](../notes/2026-10-24-owner-interview.md).
- [Presentation template contract](2026-10-24-template-contract.md).
- [Existing diagram walkthrough contract](../../../../docs/dialect-v1.md).
- [Asset-kind registry](../../../../server/managed/asset-kinds.mjs).
- [Product and hosting policy](../../../../PRODUCT.md).
- [Recorded template delivery](../../../Docu/DC-01-dialect-and-composition/doc.md).
