---
type: "Research Output"
title: "Contract: the story operations the rework adds"
description: "Eight new story operations with their arguments, the bytes they write, their refusals and previews, each with byte-exact fixtures, and the map from every planned UI action to the operation it runs."
tags: ["research", "output", "RS-32", "contract"]
timestamp: "2026-11-21T11:30:00Z"
status: "review"
---

# Contract: operations

Date: 2026-11-21. Commit 8ad5c9d. Binding for every work package of the
[rework plan](2026-11-21-stories-rework-plan.md): the UI changes a story only through these
operations and the existing ones, and each reaches MCP `story_write` in the item that adds it.
Fixtures: `tests/fixtures/stories-rework/operations/`, in the shape of
`tests/fixtures/story-ops/` (`before`, `operations`, `after`, `previews`,
`newStoryDiagnostics`, `repeat`; refusals with `index`, `reason`, `messageIncludes`).

## 1. Rules every operation keeps

The existing tables' contract: text in, text out; a splice scoped to the lines it names; every
other byte kept; a typed refusal and no partial change otherwise; a new id from the caller or
from the seeded id pass, so a dry run and its save agree; one operation is one undo step. The
dispatch module registers the new names, and the story guide lists them
(`STORY_GUIDE_OPERATIONS` must equal `DISPATCHED_OPERATIONS`).

## 2. The operations

### duplicateScene

`{ id, newId?, ids?, autoAnimate? }`

- **Slide.** The copy of the slide's text follows its source. Its header takes the new slide id
  and keeps every other key; with `autoAnimate: true` it gains `auto-animate=true`. Element ids,
  title, body and notes are copied unchanged. A slide's envelope entry (its explanation) is
  copied with the new id.
- **Native scene.** The copy of the envelope entry follows its source, with the new scene id;
  its beats take new ids (`ids` maps old to new; generated when absent).
- **Routes.** On every route that stops at the source, the copy becomes the next stop, with the
  source's optional mark.
- **Connections** are not copied.
- Refused: `unknown-scene`; `duplicate-id` (a `newId` or `ids` value in use); `invalid-value`
  (`autoAnimate` on a native scene); `in-section` for a shared-section instance (copy the
  section with `makeSectionCopy`).
- Preview: `Scene s-overview duplicated as s-overview-2 on 2 routes, auto-animate on.`
- Fixtures: `duplicate-slide`, `duplicate-asset-scene`.

### duplicateBlock

`{ slideId, blockId, id?, ids? }` for a box, primitive or embed.

- The copy follows its source in the region, with one blank line between. It and every
  directive inside it take new ids. A box moves 2 per cent right and down, kept inside its
  region.
- Refused: `unknown-id`, `duplicate-id`, `fixed-chrome`.
- Preview: `Slide s-overview: box b-engine duplicated as b-engine-2.`
- Fixture: `duplicate-block`.

### setBuild

`{ slideId, elementId, set: { reveal?, only?, animate?, exit?, speed?, delay?, easing? } }`;
`null` removes a key.

- Writes the keys at the end of the element's braces in the order `reveal`, `only`, `animate`,
  `exit`, `speed`, `delay`, `easing` (existing keys keep their place). For a box it writes the
  bytes `setBox` writes today.
- Refused: `unknown-id`; `invalid-value` (a step that is no step, range or list; a delay outside
  0 to 30); `fixed-chrome`. Names outside the design's lists are the compiler's L-007, as for
  `setBox` today.
- Preview: `Slide s-value: element p-aae reveal, animate, speed, delay, easing set.`
- Fixture: `build-set`.

### setBuildOrder

`{ slideId, order: [[elementId, …], …] }`

- Group k enters at step k: each listed element gets `reveal=k-`. An element with an open
  `reveal` that is not listed loses it. One call is one undo step for a drag in Build mode.
- Refused: `unknown-id`; `invalid-value` for an element that has `only` or a closed range (it
  also leaves: set it with `setBuild`).
- Preview: `Slide s-overview: build order set, 2 steps.`
- Fixture: `build-order`.

### setSceneVisibility

`{ id, route, state, at? }` with `state` one of `stop`, `optional`, `off`, and `route` a route
id or `"*"` (every route; only with `off`).

- `off` removes the stop and its optional mark; `optional` marks an existing stop, or adds it
  first; `stop` adds it at `at` (the end when absent) or clears its optional mark. On a slide
  that carries `hidden=true` the flag is removed in the same step.
- It writes exactly what `removeStop`, `addStop`, `markStopOptional`, `markStopEssential` and
  `setSlideHeader` write.
- Refused: `unknown-scene`, `unknown-route`, `last-stop`, `implicit-route` (a slides-only story:
  use `setSlideHeader` there), `out-of-range`.
- Previews: `Scene s-security is off Technical tour.` / `… is optional on Executive walkthrough.`
  / `… is a stop of Executive walkthrough.` / `Scene s-security is off every route; hidden removed.`
- Fixtures: `visibility-off`, `visibility-optional`, `visibility-stop`,
  `visibility-hidden-migrated`.

### addDetailScene

`{ from, scene, label, connectionId? }` with `scene` as `insertScene` takes it.

- Creates the scene after `from` in the text, on no route, and an explore connection from
  `from` to it with the label. The bytes of `insertScene` and `createConnection`.
- Refused: `unknown-scene`, `duplicate-id`, `invalid-value` (an empty label: an explore
  connection needs one).
- Preview: `New detail scene s-detail from s-overview, labelled "Architecture in detail".`
- Fixture: `detail-scene`.

### setTransition

`{ target, transition }` with `target` one of `{ scene }`, `{ connection }`, `"story"`;
`null` removes it.

- A slide: its header key (the bytes of `setSlideHeader`). A native scene: `transition:` after
  its entry keys and before `explanation`. A connection: `transition:` as its last key. The
  story: `defaults.transition` (the bytes of `setFrontmatter`).
- Refused: `unknown-scene`, `unknown-connection`. A name outside the design's list is L-007.
- Previews: `Slide s-value: header transition=zoom.` / `Scene sc-arch: transition fade.` /
  `Connection cn-query: transition zoom.` / `Front matter: defaults set.`
- Fixtures: `transition-slide`, `transition-scene`, `transition-connection`,
  `transition-story`.

### linkElement

`{ slideId, elementId, target }` with `target` `{ scene }`, `{ url }` or `null`.

- Writes `link="#<scene id>"` or `link="<address>"` as the element's last key. In the player,
  activating a scene link is a go-to; the session manifest lists it as a derived go-to
  connection so the storyline can draw it. Linked words in text are ordinary Markdown links
  (`[words](#s-next)`), written by the text editor, not by this operation.
- Refused: `unknown-id`, `unknown-scene`, `invalid-value` (an address that is not http or
  https), `fixed-chrome`.
- Preview: `Slide s-overview: element b-engine links to scene sc-arch.`
- Fixtures: `link-scene`, `link-website`.

Refusal fixtures for all of the above: `operations/refusals/` (11 cases).

## 3. From UI action to operation

| Where | Action | Operation |
|---|---|---|
| Story page | Rename, describe, cover | `setFrontmatter` |
| Story page | New, rename, duplicate, delete a route; audience; main route | `createRoute`, `renameRoute`, `setRouteAudience`, `deleteRoute`, `setDefaultRoute` |
| Storyline | Click a dot; the eye control | `setSceneVisibility` |
| Storyline | Drag a scene | `moveStop` (per route shown), `moveSlide` |
| Storyline | Add scene, + between scenes | `insertScene` |
| Storyline | Add detail scene | `addDetailScene` |
| Storyline | Duplicate; Duplicate and animate | `duplicateScene` |
| Storyline | Delete; bulk delete | `removeScene` |
| Scene inspector | Rename, explanation | `renameScene`, `setSceneExplanation` |
| Scene inspector, Scene tab | Layout, surface, footnote | `setSlideHeader` |
| Scene inspector, Scene tab | Transition | `setTransition` |
| Story settings | Default transition | `setTransition` with `"story"` |
| Slide editor | Type in a title, subtitle or region | `setSlot` |
| Slide editor | Type into an empty region's placeholder | `setSlot` |
| Slide editor | Insert text, picture, primitive, diagram | `appendSlot`, `insertSlideAsset` |
| Slide editor | Insert, move, resize, delete a box | `insertBox`, `setBox`, `deleteBox` |
| Slide editor | Duplicate a block | `duplicateBlock` |
| Slide editor | Link | `linkElement` |
| Slide editor | Notes | `setSlideNotes` |
| Build mode | Add to, remove from, reorder the build | `setBuildOrder` |
| Build mode | Effect, behaviour, speed, delay, easing | `setBuild` |
| Diagram scene | Lens, entry | `setSceneEntry` |

Two gaps the table shows, for the items that reach them: there is no operation to edit a
diagram scene's beats (WP5 adds `setSceneBeats` with its own fixtures), and inserting a
primitive needs a starter body per primitive from the design (a `starter` text in the design's
primitive entry, served by `story_contract`).

## 4. Found while writing the fixtures

- An operation preview shows a title with its raw mark syntax
  (`"One platform, from source to ==answer=="`). Previews should show the plain title.
- `setSlideHeader` accepts `hidden: true` on a slide that is a stop of a route, and the compiler
  says nothing (motion contract, section 7).

## 5. Done when

Every fixture passes byte for byte through `dispatchStoryOperations`, each `repeat` holds, every
refusal fixture is refused with its reason, and `story_write` with `operations` saves the same
text as the UI.

# Citations

- Shipped code: `src/spec/story-ops/dispatch.ts`, `story-ops.ts`, `scene-ops.ts`,
  `slide-ops.ts`, `section-ops.ts`, `src/story/slide-source-edit.ts`,
  `server/managed/mcp/story-guide.mjs`, `tests/fixtures/story-ops/`.
- Fixtures: `tests/fixtures/stories-rework/operations/`. The `after` texts that existing
  operations can produce were produced by running `dispatchStoryOperations` at commit 8ad5c9d on
  2026-11-21; the others were spliced by hand under this contract.
- [Rework plan](2026-11-21-stories-rework-plan.md);
  [identity contract](2026-11-21-contract-element-identity.md);
  [motion contract](2026-11-21-contract-motion.md).
