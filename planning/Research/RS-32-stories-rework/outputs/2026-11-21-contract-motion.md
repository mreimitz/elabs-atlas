---
type: "Research Output"
title: "Contract: motion in stories (transitions, auto-animate, builds, visibility)"
description: "The motion vocabulary a Story design may offer, where a transition can be set and which one wins, how the player keeps one stage across a scene change, how paired elements morph, the build keys with exits and timing, and the retirement of the hidden flag."
tags: ["research", "output", "RS-32", "contract"]
timestamp: "2026-11-21T11:30:00Z"
status: "review"
---

# Contract: motion

Date: 2026-11-21. Commit 8ad5c9d. Binding for WP4 (motion in the player), WP5 (builds) and WP6
(auto-animate) of the [rework plan](2026-11-21-stories-rework-plan.md). Fixtures:
`tests/fixtures/stories-rework/motion/`. Owner decision 2026-11-21: motion uses the design's
named presets only.

## 1. The vocabulary a Story design offers

The design's `motion` block keeps `transitions` and `animations` and gains four optional keys
(`motion.design.yaml` in the fixtures):

| Key | Meaning | When absent |
|---|---|---|
| `transitions` | scene transitions (today) | required |
| `animations` | enter effects of a build (today) | required |
| `exits` | exit effects of a build | `[disappear]` |
| `speeds` | `fast`, `base`, `slow` in ms, each 100 to 1200 | `200, 400, 700` |
| `easings` | names out of `standard`, `enter`, `exit` | all three |
| `meaning` | a transition per navigation meaning: `continue`, `explore`, `goto` | none |

The engine owns the curves of the three easings and the keyframes of every named transition and
effect; a design chooses among names, never writes values other than the three speeds. A story
names nothing outside its design's lists (L-007).

## 2. Where a transition is set, and which one plays

A transition can be set in five places. The first that is set wins:

1. the connection taken (`transition:` on a connection, **new**);
2. the scene entered (a slide's header `transition=`, or `transition:` on a native scene's
   envelope entry, **new**);
3. the story (`defaults.transition`, today);
4. the design, for the meaning of the step (`motion.meaning`, **new**);
5. the design's stage (`stage.transition`, today);
6. otherwise `fade`.

A step along a route that no connection describes counts as `continue`.

Direction is `forward` for continue, explore and go-to. **Back** and **return** play the
transition that led into the scene being left, with direction `back`: what zoomed in zooms out.

**Auto.** When the scene entered is a slide with `auto-animate=true` and at least one pair
exists with the scene left (the identity contract's rules), the transition is `auto`. With no
pair it is the ordinary result of the list above. Going back over such a step is `auto` again.

**Reduced motion** (the system setting or Atlas's own) and render mode always give `none`.

Fixture: `transition-resolution.cases.json` (15 cases).

## 3. One stage, two layers

Today the player mounts each scene on its own and animates only the entering one
(`chrome/scene-transition.ts`: one opacity animation, no outgoing scene). Two designs were
compared:

- **A. Let slides share one `SlideStage`.** Runs of slide scenes would reuse the existing
  `slide-motion.ts` engine, which already plays leave and enter layers and auto-animate when it
  holds the whole deck (`scripts/tests/story-slide-browser.mjs`). It covers slides only: a
  diagram, demo or image scene would still need a second mechanism, and a slide followed by a
  diagram would not transition at all.
- **B. The player's stage keeps two layers for every scene kind** (chosen). The scene runtime
  keeps the scene being left mounted while the transition plays; the stage animates the two
  containers and, for `auto`, the paired elements inside them. One mechanism, every scene kind,
  and the audience window follows the same rule. `slide-motion.ts` keeps its build effects; its
  slide-to-slide transitions stay for the editor's preview.

Rules of the stage:

- The entering scene's container carries `data-stage-layer="enter"`, the one left
  `data-stage-layer="leave"`. While a transition plays the stage carries `data-transition` and
  `data-direction`. Afterwards the leave layer is disposed and both attributes are gone.
- A new step while a transition plays finishes the running one at once. There is never more
  than one leave layer.
- A scene transition lasts the design's `base` speed, on the `standard` easing.
- The scene left stops media and input the moment the step is taken, not when it is disposed.
- Presenter and audience window play the same transition for the same step.

## 4. The named transitions

| Name | Enters (forward) | Leaves (forward) | Back |
|---|---|---|---|
| `none` | at once | at once | the same |
| `fade` | opacity 0 to 1 | opacity 1 to 0 | the same |
| `slide` | from 100% right | to 100% left | mirrored |
| `zoom` | scale 0.8 to 1, fading in | scale 1 to 1.2, fading out | enters from 1.2, leaves to 0.8 |
| `auto` | pairs morph, the rest fades in | fades out | the same |

## 5. Auto: how a pair morphs

- **Place** is a translate from the old position.
- **Size** animates `width` and `height`, so text reflows. Text is never scaled: during the move
  the element's transform has no scale.
- **Style** interpolates ink colour, fill, border colour, opacity and type size.
- Changed words switch at the start; they do not cross-fade in this version.
- Only the outermost pair of a nesting chain moves; its paired children travel with it and
  interpolate their own style.
- An unpaired element of the scene entered fades in; the scene left fades out as a whole.
- A paired element may carry `speed`, `delay` and `easing` (section 6). Without them it takes
  the scene transition's timing.

Reference implementation and its 15 browser checks: `scripts/spikes/rs32/morph/`.

## 6. Builds

A build is written on any directive that has an id (box, primitive, embed), as today for
`reveal`, `only` and `animate`; list items keep `{.fragment}` and `:::incremental`. New keys:

| Key | Value | Meaning |
|---|---|---|
| `exit` | a name of `motion.exits` | the effect when the element leaves |
| `speed` | `fast`, `base`, `slow` | how long its enter, exit or morph takes |
| `delay` | a whole number 0 to 30 | tenths of a second before it starts |
| `easing` | a name of `motion.easings` | its curve |

Keys are written at the end of the braces in the order `reveal`, `only`, `animate`, `exit`,
`speed`, `delay`, `easing`. An element shows one state per beat: gone, hidden, entering, shown,
leaving (`build-beats.cases.json`). Stepping back a beat plays nothing.

In the editor a slide is shown at a chosen beat (a scrubber), not only at its last one.

Fixtures: `build-attributes.md` (accepted), `build-attributes-refused.md`, their
`build-attributes.expected.json`.

## 7. The hidden flag is retired where routes exist

Owner decision 2026-11-21. In a story with routes, being off every route is what "hidden" meant.
Today a slide with `hidden=true` that is also a stop of a route raises no diagnostic at all
(`hidden-retired.md`: the compiler at 8ad5c9d is silent).

- The compiler raises **L-413** (warning) for `hidden=true` in a story that has routes, and
  treats the slide as off every route.
- The Validation fix runs `setSceneVisibility` with `route: "*"`, `state: "off"`, which removes
  the stops and the flag (`visibility-hidden-migrated`).
- A slides-only story keeps `hidden` as it is.
- A scene on no route is a **backup scene**. L-405 stays a compiler warning (it serves MCP
  clients), but the Story view lists backup scenes under that name and does not count them as a
  problem.

## 8. Diagnostics

| Code | Change |
|---|---|
| L-007 | also: an exit effect, speed or easing that is not in the design's list |
| L-009 | also: a `delay` that is no whole number from 0 to 30; warning for an `exit` on an element that never leaves |
| L-010 | error becomes warning, per incoming step (identity contract, section 7) |
| L-413 | new: `hidden=true` in a story with routes |
| L-001 | no longer raised for `transition` on a connection or a native scene |
| L-006 | no longer raised for `exit`, `speed`, `delay`, `easing`, `link` on a directive with an id |

## 9. MCP

`story_contract` returns the four new keys in its `motion` section. The story guide documents
the five places of section 2, the build keys of section 6 and L-413.

## 10. Done when (browser proof on the adapter harness, then one walk step in the app)

- During a step a leave layer and an enter layer exist, and `data-transition` and
  `data-direction` name the fixture's expected result for all 15 resolution cases.
- Back after continue plays the mirrored transition; return after explore zooms out.
- For an auto step the paired box is between its old and new place at the midpoint, its
  transform has no scale, and its fill is between the two fills.
- Two steps within one transition leave one leave layer at most and end on the last scene.
- Under reduced motion no animation exists and no leave layer is kept.
- Slide to diagram and diagram to slide both transition.

# Citations

- Shipped code: `src/story-player/chrome/scene-transition.ts`,
  `src/story-player/slide/slide-motion.ts`, `src/story-player/slide/slide-view.tsx`
  (`SlideStage`, `measureAutoAnimate`), `src/story-player/slide/slide-adapter.ts`,
  `src/story-player/slide/slide-steps.ts`, `src/spec/story-stage.mjs`,
  `server/managed/story-compile.mjs` (`BUILD_KEYS`, `HEADER_KEYS`, L-007, L-009, L-010),
  `server/managed/story-envelope.mjs` (`CONNECTION_KEYS`, `SCENE_KEYS`, hidden slides),
  `schema/story-template.v1.json` (`motion`), `scripts/tests/story-slide-browser.mjs`.
- Measured in the running app on 2026-11-21: a scene change in the reader is one 160 ms opacity
  animation with no leave layer.
- Fixtures: `tests/fixtures/stories-rework/motion/`; `todayDiagnostics` in them were produced by
  the compiler at 8ad5c9d.
- Spike: `scripts/spikes/rs32/morph/` and [the spike note](2026-11-21-stage-spike.md).
- Slides.com documentation (slide transitions, auto-animate, fragments and fragment styles,
  hidden slides), reveal.js documentation (auto-animate, transitions), Slidev guide (animations:
  forward and backward transitions), Prezi support (zoom), read 2026-11-21.
- [Rework plan](2026-11-21-stories-rework-plan.md), sections 3.3 to 3.6;
  [identity contract](2026-11-21-contract-element-identity.md).
