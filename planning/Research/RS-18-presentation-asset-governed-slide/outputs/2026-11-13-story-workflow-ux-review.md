---
type: "Research Output"
title: "Story workflow UX review: storyline entry, asset identity and explicit modes"
description: "Source and supplied-screenshot review of the complete story workflow, with confirmed storyline direction, prioritized findings, roadmap reconciliation and proposed acceptance criteria."
tags: ["research", "RS-18"]
timestamp: "2026-12-19T15:21:53Z"
status: "draft"
---

# Outcome and evidence boundary

Atlas currently exposes a story through disconnected document and player destinations. Ordinary opening shows slides; presentation exit reveals a separate opening without an active asset tab. Changing only the default slide will leave the navigation problem intact.

This review combines the owner's screenshot, current source inspection, and an independent agent UX critique. The inspected base is `d042cdc7cc2b682afb6bf395b9877d0e0d7437f9`, with pre-existing uncommitted story-player, presenter, studio and test changes. Those changes were preserved. Findings describe this working tree, not a deployed release. No feature code or story content was changed.

Live browser inspection was unavailable: Playwright reported its browser profile was already in use; native inspection required pending computer-use permissions. No browser instance was killed or reused forcibly. Phone, dark theme, keyboard, screen-reader, contrast, runtime timing, persistence and permission behavior have not been verified in this review. The screenshot supports the visual observations only; source supports the routing findings. This is not a usability study with human participants.

# Confirmed owner direction

- Ordinary story opening must show the storyline in viewing mode, not the first slide or authoring controls.
- The owner defined storyline as **an ordered overview of all scenes and routes, with previews, in viewing mode** on 2026-11-13.
- Presentation exit returns to the context where it started, with Storyline always available. Direct presentation links return to Storyline (owner decision 2026-11-13).
- Present uses the version currently being viewed or edited, clearly labelled, and waits for edits to save first (owner decision 2026-11-13). A save failure blocks launch with recovery rather than silently using an older publication.
- The owner requested implementation of the reviewed workflow on 2026-11-13. The review remains the evidence and acceptance input; implementation proof is recorded separately.

# Open decisions

None remain for this review's navigation direction. The three decisions above are confirmed; detailed layout and the implementation brief remain proposals. Already-open tabs retaining authoring context and unsaved work is a recommended assumption, distinct from the confirmed viewing default for fresh opens.

# Prioritized findings

| Priority | Finding and evidence | Consequence and correction |
| --- | --- | --- |
| P1 | Reading cannot show the studio map: `markdown-document-workspace.tsx:1796` requires editing, result layout and map surface; line 1803 returns slides for readers. `story-editor/store.ts:103,114` starts at slide zero and defaults the global surface to slides. | Viewing story structure is coupled to authoring. Introduce the approved ordered storyline as the ordinary read entry; preserve the graph as a secondary structural view. |
| P1 | `shell/mode-store.ts:68-75` maps document routes to asset tabs but returns null for story routes; normal opening navigates to a document route at line 756. | The overview is effectively an orphan in the workspace. Resolve all story views to one asset/tab identity. |
| P1 | `story-modes.tsx:130-132` makes Close navigate unconditionally to the player opening. | An exit exposes a different destination from ordinary opening. Make Storyline directly reachable and preserve a deliberate return target according to the owner decision. |
| P1 | `story-studio-link.ts:48-49` returns the generic document address, without selecting studio or editing. | “Open in studio” promises more than the link guarantees. Use an explicit Edit story action with a deterministic authoring destination and permission check. |
| P1 | Home opens with view mode (`home-view.tsx:243`); the tree calls `openDoc(path)` (`workspace-tree.tsx:1231`) and can retain prior mode (`mode-store.ts:760-762`). | Entry behavior depends on where the asset was opened. Define fresh open, existing-tab activation, explicit Edit and New story separately. Source does not establish that every current opening enters edit mode. |
| P1 | `manifest-client.ts:122-151` prefers a publication and falls back to a draft only after 404. | Presenting from an editor may select a different version from the one the author sees. Make version provenance explicit and never silently switch it. |
| P2 | The screenshot repeats the title in the hero and cover, then shows only three route stops and “and 6 more”; the route card starts playback (`opening.tsx:156-193,362-465`). | The opening does not let readers inspect the whole storyline. Show numbered scene previews, useful titles and section/branch relationships before playback. |
| P2 | “Story overview,” “Story map,” “Back to the opening,” “Open in studio,” “Start,” and “Start this route” coexist (`explore-model.ts:60-87`). | The vocabulary blurs views, modes and actions. Use Storyline, scene title, Edit story and Present consistently. Routes are selections within Storyline. |
| P2 | Header identity is hardcoded to “Story” (`top-bar.tsx:1040`); tabs do not assign stories their own kind icon (`doc-tabs.tsx:103-119`). | Users cannot confidently match the visible surface to its asset tab. Show the actual story title and consistent story identity across modes. |
| P2 | The hosted Explore mount supplies no `info` (`story-modes.tsx:333-337`), which defaults to an empty object (`explore.tsx:36,52`). | The context input for promise, audience, estimates and ending content is absent at this seam. Trace authored data to the page before claiming those fields work; omit missing optional fields honestly. |
| P2 | Overview cards insert scene titles directly as text (`opening.tsx:144,184`); the screenshot exposes highlight markers around words. | Authoring syntax leaks into navigation labels. Produce safe, readable plain-text labels or consistent supported inline rendering, including accessible names. |

# Recommended experience

One story is one workspace asset. Storyline is its default reading view. Scene reading, structural inspection and editing stay attached to that asset. Presentation temporarily takes over the screen and has a defined return destination.

```text
Open existing story -> selected story tab -> Storyline (viewing)
  select route -> ordered route scenes and optional branches
  select scene -> scene reading -> Storyline
  Edit story -> explicit authoring -> Done -> viewing
  Present -> presentation -> approved return destination

Explicit scene link -> named scene -> visible Storyline action
Create story -> intentional authoring -> Done -> Storyline
```

The ordered storyline should have a compact identity row with title, meaningful summary when authored, and explicit version/access state. Below it, show route selection when multiple routes exist, the selected route's complete ordered sequence, scene previews, scene numbers and type, and labelled optional branches. Other routes and scenes outside the chosen route remain discoverable; do not flatten a graph into a false universal sequence. Expanded sections disclose their child scenes. Readers can inspect a non-first scene without starting a presentation.

Avoid the current oversized duplicate cover and truncated route teaser. Previews should help distinguish content. Lazy-load thumbnails so a useful outline appears before all previews complete; do not initialize every live diagram or video merely to draw its card. Restricted content uses neutral placeholders without cached titles or thumbnails.

An optional Map view may explain branching, but it is secondary to the approved ordered overview. A read-only map must not require Edit. Use the existing Atlas components, tokens and shared identity controls; people shown in metadata retain their shared avatars.

Keep Storyline visibly reachable from every scene. Use a clear reader action such as Open scene, distinct from Present. In authoring, selecting a scene and opening it for editing must not accidentally change route order; creation, movement, branch connections and content editing need distinct affordances and Undo. Save failure or conflict retains the person's work and gives an actionable retry/recovery state.

# Journey coverage and proposed acceptance

| Journey | Proposed measurable behavior | Evidence still required |
| --- | --- | --- |
| Find and open | Fresh opens from Home, tree, search/palette and generic copied story links show the same Storyline in viewing mode; no content write occurs. | Hosted entry-point matrix, including a previously edited story. |
| Return to an open tab | Activating an already open authoring tab preserves unsaved work and its context; it is distinct from a fresh open. This is a recommended assumption. | Two-story tab switching, refresh and save-failure scenarios. |
| Understand the story | All routes and all permitted scenes are discoverable; every main-route stop has an ordered preview or meaningful loading fallback. Optional branches and nested sections are labelled. | Single/multiple-route, long-story and nested-content fixtures. |
| Read a scene | Selecting scene five opens scene five in reading mode; Storyline returns to the relevant route/scene card. Explicit scene links retain their scene and do not invent Back history. | Direct link, route switch, nested return and focus checks. |
| Edit deliberately | Edit story is permission-aware and enters the appropriate authoring surface; Done returns to viewing. Merely opening the asset never enables mutation. | Owner, editor, reader and copy-to-edit cases under existing policy. |
| Create and organize | New story intentionally enters authoring; empty stories explain how to add the first scene. Reorder, connection editing and scene editing have separate actions and Undo. | Empty/populated authoring and source-preservation checks. |
| Present and rehearse | Selected route, starting scene and version are visible before launch. Exit follows the approved rule and returns keyboard focus appropriately. Unsaved work cannot silently disappear. | Launch from Storyline, reading, editing and direct presentation link. |
| Share and publish | General story links resolve to Storyline, scene links to their scene. Draft/publication semantics and access remain explicit; story viewing does not publish or widen access. | Authorized/unauthorized recipients, old publication, withdrawn source and permission-loss cases. |
| Recover | Loading, empty, unavailable scene, failed save, revoked access and failed manifest states retain appropriate navigation and actionable feedback without leaking content. | Hosted failure and server authorization tests; no claims from UI-only checks. |
| Use with keyboard or phone | Open, choose scene, return, edit, present and exit work without a pointer. At 360 px no horizontal page scroll; Storyline uses a readable vertical sequence. | Light/dark, phone/desktop, reduced motion, focus and assistive-technology review. |

Across every journey, exactly one correctly titled asset tab represents the story. Browser Back/Forward and refresh resolve a valid view without creating duplicate tabs. Explicit scene and presentation URLs remain supported. Closing presentation must not rely on browser Back as its sole return mechanism.

Acceptance should include three colleagues completing these tasks without coaching: identify the story's structure, inspect a non-first scene, return to Storyline, present, and exit. Record task completion and observed confusion separately from automated assertions. Do not claim comprehension from a passing scripted walk.

# Roadmap reconciliation and delivery sequence

This overlaps existing work rather than requiring an isolated cosmetic ticket:

- DG-292 (Explore, active): already promises a non-present opening, reader map and overview access from scene deep links. Extend its opening contract to the owner-confirmed ordered preview storyline.
- DG-293 (Story studio, blocked): says a story opens in studio while also describing read-only studio access. Clarify that an existing story opens in Storyline viewing; deliberate editing and creation enter authoring. Reading structure must not require edit mode.
- DG-291 (Present): align exit behavior with the owner decision and carry asset identity, route, scene and version context.
- DG-225 (editors): preserve its source/editing guarantees while correcting the older slide-first reading entry.
- DG-289 (navigation): retain scene links, route semantics and contextual return; workspace identity should integrate with that controller rather than introduce a competing navigation stack.

Recommended implementation order: (1) a shared navigation/version contract and a representative storyline layout; (2) asset/tab identity, deterministic entry and explicit editing; (3) ordered previews and complete route discovery; (4) presentation return and version handoff; (5) focused hosted workflow checks and observed usability review. No roadmap status or production contract was changed by this review.

# Risks and mitigations

- Existing concurrent changes: use the final integrated source as the implementation baseline and coordinate ownership before editing player/studio files.
- Draft/publication mismatch: carry explicit provenance into presentation, wait for required saves and surface failures rather than presenting a different version.
- Graph complexity: show route-specific order and separate optional branches; preserve instance identity for reused/nested scenes.
- Performance: use bounded thumbnail loading and outline-first rendering; retain existing measured budget requirements rather than invent a new threshold.
- Permissions: use the server-authorized manifest and document permissions; hiding editor controls is not an authorization boundary.
- Compatibility: preserve existing managed-document, story, scene and presentation links through normalization into one asset identity.
- Unsaved work: mode changes must respect pending saves, conflicts and retained authoring state. Do not persist reading progress beyond the existing tab-only policy.

# Citations

- [Explore roadmap](../../../Roadmap/completed/DG-292-explore-mode/item.md)
- [Story studio roadmap](../../../Roadmap/completed/DG-293-story-studio/item.md)
- [Navigation roadmap](../../../Roadmap/completed/DG-289-story-navigation-and-scene-adapters/item.md)
- [Prior studio interaction design](2026-10-31-story-studio-interaction-design.md)
- [Prior experience design](2026-11-01-story-experience-design.md)
- [Managed story reading/editor integration](../../../../src/managed/markdown-document-workspace.tsx)
- [Editor defaults](../../../../src/story-editor/store.ts)
- [Workspace navigation and tab identity](../../../../src/shell/mode-store.ts)
- Workspace tree: `src/shell/workspace-tree.tsx` (removed by DG-113 slice 5)
- [Home entry](../../../../src/home/home-view.tsx)
- [Shell header](../../../../src/shell/top-bar.tsx)
- [Asset tabs](../../../../src/shell/doc-tabs.tsx)
- [Story modes and presentation close](../../../../src/story-player/page/story-modes.tsx)
- [Studio link](../../../../src/story-player/page/story-studio-link.ts)
- [Manifest version selection](../../../../src/story-player/page/manifest-client.ts)
- [Reader opening](../../../../src/story-player/explore/opening.tsx)
- [Reader model and labels](../../../../src/story-player/explore/explore-model.ts)
- [Reader surface](../../../../src/story-player/explore/explore.tsx)
