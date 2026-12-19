---
type: "Research Note"
title: "RS-26 study 2: nested reuse, contextual return and repeated instances"
description: "A pure navigation prototype over four story fixtures compares an explicit tab-local return stack against return derived from the path and structure (and, analytically, return edges authored per connection): the same linked section twice, two linked levels, the concept's decisive test, Explore against Go to and Continue, exit mapping, deep links and reload. The stack reaches every expected scene; the derived model fails each walk. Decision sentence for DG-289 and DG-294, two choices awaiting the owner."
tags: ["research", "RS-26", "spike", "evidence"]
timestamp: "2026-12-19T17:03:53Z"
status: "final"
---

# RS-26 study 2: nested reuse, contextual return and repeated instances

**Question** (study plan, study 2): when one story reuses a section of another, perhaps twice
and perhaps nested, what does the navigation controller (DG-289) remember so that Return goes to
the place the presenter actually came from, Continue follows the right sequence when a reused
section ends, and a deep link or a reload restores the same context? The runtime identity is
study 1's: the instance path plus the element id (`in-plat/in-pgov/s-how`).

**Alternatives compared**:

- **A, explicit return stack** (the study plan's (a)). A tab-local list of frames
  `{ origin, beat, capture, routeIndex, via }`, each origin keyed by instance path plus id.
  Explore pushes one frame, Return pops one and hands the frame's capture back to the scene,
  Go to, Map and a route switch clear the stack, and Back restores the stack as it was.
- **B, derived from the path and structure** (the plan's (c), given the benefit of instance
  paths). Nothing beyond the URL (scene, beat, route): Return goes to the source of the first
  Explore connection into the current scene, and the route position is wherever that scene sits
  on the route.
- **C, return edges authored per connection** (the plan's (b)). Argued from the fixtures, not
  run: see "Model C" below.

## Set-up

- Apple M4 Max, Node v22.22.0, pure Node with no browser, React or database. Branch
  `wp/rs26-2`, base `1359be607`.
- Prototype in [scripts/spikes/story-nav/](../../../../scripts/spikes/story-nav/compile.mjs):
  - `compile.mjs` reads a story with the shipped DG-221 parser (`parsePresentation`) plus study
    1's `story:` envelope, and expands linked sections into instance-path nodes. It diagnoses
    unresolved, cyclic and too-deep links, unmapped exits, and exit maps that contradict the
    route.
  - `navigation.mjs` is the controller. Every operation takes a state and returns a new one.
    The two models share everything except the detour memory.
  - `walks.mjs` holds the scripted walks. Each step names an operation and the scene a
    presenter must reach.
  - `print-walks.mjs` prints the tables below. `story-nav.test.mjs` is the `node --test` proof.
- New fixtures in `tests/fixtures/stories/` (study 1's four are unchanged and reused):
  - `reuse-governance-library.md`: a two-scene section with exits `done` and `deep`.
  - `reuse-platform-section.md`: a section that itself links the governance section and maps
    its `deep` exit to one of its own detail scenes.
  - `reuse-host.md`: links the governance section twice (`in-first`, `in-recap`) and the
    platform section once (`in-plat`, two levels: `in-plat/in-pgov/…`). Every instance maps
    `deep` to the same demo scene.
  - `concept-data-to-decisions.md`: the concept §5 scenes, connections and executive route.

## Results

Scenes reached per walk (all steps, both models, from `node scripts/spikes/story-nav/print-walks.mjs`):

| Walk    | What it exercises                                                                   | A: stack | B: derived | B's first wrong step                                                                                    |
| ------- | ----------------------------------------------------------------------------------- | -------- | ---------- | ------------------------------------------------------------------------------------------------------- |
| twice   | one linked section used twice, a detour from each instance, captures                | 16/16    | 13/16      | 14: Return from the recap's detour lands in `in-first/s-how`, and the story replays from the first pass |
| nested  | two linked levels, three detour frames, two Returns, then Continue at a branch end  | 15/15    | 11/15      | 12: Return from the demo lands in `in-first/s-how` instead of `in-plat/s-p-live`                        |
| concept | concept §5 decisive test: the demo as a detour from Architecture, then on the route | 14/14    | 7/14       | 7: Continue from the demo goes to Evidence, not back to Architecture                                    |
| branch  | Continue, beats, Explore, a Map jump, Back, Return                                  | 9/9      | 6/9        | 7: Return reaches the scene but loses beat 1 and the captured camera                                    |

Model A, the nested walk (stack after each step, innermost last):

| #   | Operation                | Control label                         | Scene reached                            | Return stack after                       |
| --- | ------------------------ | ------------------------------------- | ---------------------------------------- | ---------------------------------------- |
| 7   | next                     | Next scene                            | `in-plat/in-pgov/s-how`                  | empty                                    |
| 8   | explore (capture zoom 2) |                                       | `in-plat/s-p-live`                       | `in-plat/in-pgov/s-how`                  |
| 9   | explore                  |                                       | `sc-demo`                                | `…/s-how`, `in-plat/s-p-live`            |
| 10  | explore                  |                                       | `s-detail`                               | `…/s-how`, `in-plat/s-p-live`, `sc-demo` |
| 11  | return                   |                                       | `sc-demo`                                | `…/s-how`, `in-plat/s-p-live`            |
| 12  | return                   |                                       | `in-plat/s-p-live`                       | `…/s-how`                                |
| 13  | next                     | Return to How it works                | `in-plat/in-pgov/s-how`, restores zoom 2 | empty                                    |
| 14  | next                     | Finish Governance inside the platform | `in-plat/s-p-wrap`                       | empty                                    |
| 15  | next                     | Finish Platform essentials            | `in-recap/s-why`                         | empty                                    |

Why B fails: the demo scene has three incoming Explore connections (one per governance
instance, plus the platform's detail). Structure alone cannot tell which one the presenter
took, so B picks the first. Even its label is wrong: at step 14 of the twice walk it reads
"Return to How it works" and lands in the other instance's copy of that scene. A presenter
cannot see that the scene is the same title from another instance. The concept walk fails
earlier and worse: a scene that is both a route stop and a detour target (the demo) has no
detour context in B, so the decisive test fails at the first step that needs it.

**Model C** (each connection names its return target) reduces to B wherever a scene is the
target of more than one connection. That is the case in the decisive test (demo reached from
Architecture and on the route) and in every repeated instance (sc-demo has three incoming exit
edges in `reuse-host.md`). The authored return would need to be per _visit_, which is a stack.
C also adds an authoring field the concept never asked for. It was not run.

Test run (`node --test scripts/spikes/story-nav/story-nav.test.mjs`, 2026-11-06):

```text
ok 1 - a linked section used twice returns each detour to its own instance, captures kept apart
ok 2 - nesting two linked levels deep: three frames, two Returns, then Continue returns the last
ok 3 - concept §5: the demo returns to Architecture as a detour and continues to Evidence on the route
ok 4 - explore with return, go to and continue: beats, a Map jump and Back over actual history
ok 5 - section exit mapping: per instance, nested exits land in the enclosing section, mismatches are diagnosed
ok 6 - deep links: no invented history, instance paths and beats resolve, a reload restores the stack
ok 7 - bounds: the stack refuses a ninth detour, nesting beyond the include budget is refused
ok 8 - operations are pure: a frozen state is never written to
# tests 8
# pass 8
# fail 0
```

Fail-without-change proof, each mutation reverted afterwards:

- Explore no longer pushes a frame: tests 1–4 and 6–8 fail, and test 5 (compile-time exit
  mapping) still passes.
- Completion always follows the exit map (mapping-first): test 5 fails, the rest pass.

Prettier and ESLint are clean on the spike folder.

The tests also assert the derived model's wrong steps, so the comparison is part of the
evidence, not only the prose.

## What the controller remembers (model A)

| Field                                                        | Where                                                      | Why                                                                                                          |
| ------------------------------------------------------------ | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `node`, `beat`                                               | URL hash `#story/<story>/<instance path>/<scene>[/<beat>]` | Shareable location; deep links resolve the longest path the manifest knows                                   |
| `route`, `routeIndex`                                        | tab session entry                                          | Continue after a detour and "n of m main scenes" need the route position, which a repeated scene cannot give |
| `stack` of frames `{origin, beat, capture, routeIndex, via}` | tab session entry                                          | Return to the actual origin, with its beat and the scene's own capture (camera, zoom)                        |
| `history` (snapshots of the above)                           | tab session entry                                          | Back over actual history, which restores the stack a jump cleared (branch walk step 6)                       |
| `entry`                                                      | tab session entry                                          | `deep-link` with empty history offers only "Story overview" and "Start the main route" (concept §4)          |

The session entry measured 1,360 bytes at the nested walk's three-frame point and 1,429 bytes
at the end of the 16-step twice walk. Restore discards a corrupt or stale entry: a frame whose
origin the manifest no longer has gets the hash's scene opened as a deep link, with
`notice: "session-discarded"`. It never resumes a half-valid stack. S16 holds: nothing leaves
the tab.

## Findings that shape the items

- **Per-instance identity is necessary and sufficient.**
  - The twice walk's two Returns land in `in-first/s-how` and `in-recap/s-how` respectively, with
    captures `{cam: first}` and `{cam: recap}`. There is no cross-talk, which is DG-289
    acceptance 5.
  - Nothing else in a frame needs the source story's identity.
- **Exit mapping is per instance and written in the consumer's coordinates.**
  - The same `deep` exit leads to `sc-demo` from the host's instances.
  - Inside the platform section it leads to `in-plat/s-p-live`, because the platform section
    maps it there for its own nested instance.
  - The compiler resolves this once. The controller only follows edges.
- **Completion when a reused section is also a stop of a sequence** (decided by the owner 2026-11-06: continue the main path; the exit map applies only off-sequence).
  - Study 1's `linked-section-host.md` maps the recap's `done` to `s-close`, which sits _before_
    the recap on the route.
  - If completion always follows the map (mapping-first), Continue loops
    `s-close → recap → s-close` forever: the test runs 20 steps without reaching the end.
  - If the sequence decides and the map applies only when the instance was reached off the
    sequence (sequence-first, the prototype's default), the story ends.
  - The compiler reports the contradiction as `exit-route-mismatch` either way, so the studio
    can show it at save time.
  - Off the route (reached by Go to), completion follows the map. The test shows Go to into
    `in-x`, then Continue, then `s-close`.
- **Depth.**
  - The include budget of 3 levels (`in-1/in-2/in-3/…`) compiles cleanly.
  - A fourth level becomes an "Unavailable section" placeholder with a `depth` diagnostic.
  - The fixtures needed two levels. Nothing measured asks for more than 3, so DG-294's
    assumption stands.
- **Detour bound** (decided by the owner 2026-11-06: the ninth Explore is refused; the oldest frame is never dropped).
  - Frames are capped at 8. At the cap Explore is not offered and is refused, so a ping-pong
    pair of scenes cannot grow the stack without limit.
  - The concept's deepest authored chain needs 2 frames, and the nested walk needs 3.
- **Grammar the fixtures needed beyond study 1's draft** (proposals for DG-287 and DG-294,
  not contracts):
  - A section's `scenes` list is its main continuation, in order.
  - `details:` lists member scenes reached only by Explore.
  - A connection may end in `exit: <name>` instead of `to:`. The consuming instance maps the
    name in its `exits` map, and a nested instance may map an exit to a detail of its enclosing
    section.
  - The completion exit is `done` in study 1's fixtures and `complete` in DG-294's text. The
    prototype accepts both; DG-287 should pick one.
- **Deep links.**
  - `#story/branch/sc-lineage` gives an empty stack and history and offers exactly "Story
    overview" and "Start the main route" (DG-289 acceptance 4).
  - B, by contrast, offers a Return the reader never took.
  - `#story/host/in-recap/s-why` resolves into the instance, and Continue walks the section and
    then the route. A trailing beat number is honoured, and an out-of-range beat or a foreign
    story is refused.
  - Ids must not contain `/`, because the hash splits on it.

## Decision

DG-289 keeps an explicit, tab-local return stack of frames `{origin, beat, capture, routeIndex, via}` whose origin is the instance path plus the element id; Explore pushes one frame (refused at 8 frames), Return and Continue at a branch end pop one and hand its capture back to the scene, Go to, Map and a route switch clear the stack, Back restores the stack it had, a deep link starts with an empty stack and history, and a reload restores the stack from the tab only when every origin still resolves; Continue inside a reused section follows the section's own scene list, and a section that ends as a stop of the active route or enclosing section continues that sequence, its completion exit applying only when it was reached off the sequence (owner decision 2026-11-06); DG-294 names every instance by its instance path, maps exits per instance in the consumer's coordinates, keeps the include budget of 3 nested levels, and has the compiler report an exit that contradicts the route.

**What would change it**:

- If the owner prefers the section's own exit at its end (question 1), the item must refuse
  `exit-route-mismatch` at save, or Continue can loop.
- If the owner wants older detours dropped instead of refused at the cap (question 2), only the
  bound changes.
- A measured story that needs more than 3 nested levels would move the depth budget.
- If DG-288's manifest cannot list every instance path, the deep-link resolver needs another
  key.

**Not verified**:

- No browser, scene adapter or real manifest was used. Capture is an opaque object here, and
  DG-289's adapter contract decides what it holds.
- `sessionStorage` under the account prefix was not exercised. Only the JSON entry and its size
  were measured.
- `history` is unbounded in the prototype. DG-289 must cap it, and no cap was measured.
- Model C was argued from the fixtures, not run.
- Timing was not measured; every operation is a pure function over a 14-node story.

## Awaiting owner

1. **When a reused section ends while it is a stop on the main path**, what does Continue do?
   - (recommended) Continue the main path. The section's own "where to next" pointer applies
     only when the presenter jumped into the section from elsewhere.
   - Always follow the section's pointer. Atlas must then refuse to save a story whose pointer
     leads back along the path, because Continue would loop.
2. **When a presenter has taken 8 side trips without returning**, what happens on the ninth?
   - (recommended) Offer no further side trip until they return or jump to a scene.
   - Allow it and forget the oldest way back.

# Citations

- [Study plan, study 2](../outputs/2026-10-31-study-plan.md) — question, alternatives (a)–(c), evidence rules.
- [Study 1 note](2026-11-01-study-1-identity-and-envelope.md) — runtime identity and the `story:` envelope this builds on.
- [DG-289 item](../../../Roadmap/completed/DG-289-story-navigation-and-scene-adapters/item.md) — acceptance 2–5 the walks check.
- [DG-294 item](../../../Roadmap/completed/DG-294-reusable-sections/item.md) — depth budget, runtime identity, exits.
- [Interactive storytelling concept](../../../Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-31-interactive-storytelling-concept.md) — §4 connection meanings and controls, §5 the decisive test.
- [Story authoring and reuse](../../../Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-31-story-authoring-and-reuse.md) — §7 repeated and nested instances.
- [Decision register](../../../Research/RS-18-presentation-asset-governed-slide/outputs/2026-10-31-storytelling-decision-register.md) — S3, S16, S21, S22.
- [presentation-source.mjs](../../../../server/managed/story-source.mjs) — the DG-221 parser the compiler reuses.
- Prototype: [compile.mjs](../../../../scripts/spikes/story-nav/compile.mjs), [navigation.mjs](../../../../scripts/spikes/story-nav/navigation.mjs), [walks.mjs](../../../../scripts/spikes/story-nav/walks.mjs), [print-walks.mjs](../../../../scripts/spikes/story-nav/print-walks.mjs), [story-nav.test.mjs](../../../../scripts/spikes/story-nav/story-nav.test.mjs).
- Fixtures: [reuse-host.md](../../../../tests/fixtures/stories/reuse-host.md), [reuse-governance-library.md](../../../../tests/fixtures/stories/reuse-governance-library.md), [reuse-platform-section.md](../../../../tests/fixtures/stories/reuse-platform-section.md), [concept-data-to-decisions.md](../../../../tests/fixtures/stories/concept-data-to-decisions.md), [branching-two-routes.md](../../../../tests/fixtures/stories/branching-two-routes.md), [linked-section-host.md](../../../../tests/fixtures/stories/linked-section-host.md).
