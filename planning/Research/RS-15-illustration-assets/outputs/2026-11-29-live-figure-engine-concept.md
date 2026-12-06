---
type: "Research Output"
title: "Live figures: a declarative object model and the engine that draws it"
description: "Concept for the live half of the line-figure direction of 2026-11-29: a declarative figure model that replaces figure code, three engine options compared (bundle the reference, an own GPU engine, an own engine on the existing kit), the recommendation as revised after the owner confirmed the shader styles, the runtime behaviour with starting values, static fallbacks, safety limits, the MCP path and the spikes to run before any build."
tags: ["research", "RS-15", "output"]
timestamp: "2026-12-06T19:29:15Z"
status: "review"
---

# Live figures: model and engine

Status: a proposal. No model format, engine or runtime described here exists. Field names and the identifier `atlas-figure/1` are working names. Values marked "starting value" are taken from the owner's reference as observed and are to be tuned in review, not adopted as a contract by this document.

## What a live figure is

One object that the viewer can handle:

- it **assembles** when it first appears, in the order the real thing is put together;
- its **hero part** answers hover and click with the move the real part makes;
- the viewer can **turn** it within limits and **zoom** it, and it returns to its composed view;
- a host (a story, a slide, a page) can **drive** it by a progress value or a named state;
- and at every moment there is a **still** that is a valid Atlas illustration.

The last point is the constraint everything else is designed around. Atlas publishes to print, PDF, slides and story pages that run no script. The still must be the same figure, from the same source, with the same named parts.

## The model replaces figure code

The reference describes a figure as a script: a function draws the parts each frame and handlers move the hero. Atlas refuses script in every asset and in every hosted build input, and that does not change. So the first deliverable is a **declarative model**: data that says what the solids are, how they mount, and which states a part has. An engine interprets it; nothing in the file runs.

### Shape (draft)

A fourth body for an illustration file, beside `elements`, `scene` and `svg`. Exactly one of the four.

```yaml
diagram: "2"
kind: illustration
title: A store beside a compute block
figure:
  model: atlas-figure/1
  intro: stack # stack | draw | none
  hero: lid
  parts:
    - id: base
      solids:
        - { rrect: [-78, -52, 78, 52], r: 14, span: [-8, 0], crease: 2.2 }
    - id: compute
      mounts: { on: base, from: up }
      solids:
        - { rrect: [-66, -30, -6, 40], r: 7, span: [0, 46] }
        - { rrect: [-58, -22, -14, 32], r: 5, span: [46, 50], crease: 1.4 }
        - rrect: [-52, -14, -47, 24]
          r: 1.5
          span: [50, 52]
          repeat: { count: 4, step: [9, 0, 0] }
    - id: feed
      mounts: { on: compute, from: [1, 0, 0] }
      solids:
        - { circle: 4.5, at: [-6, 12], axis: x, span: [-6, 15.8] }
    - id: store
      mounts: { on: base, from: up }
      solids:
        - circle: 26
          at: [42, -6]
          span: [0, 10]
          repeat: { count: 3, step: [0, 0, 13] }
    - id: lid
      mounts: { on: store, from: up }
      solids:
        - { circle: 26, at: [42, -6], span: [39, 49], crease: 2.6 }
      states:
        peek: { move: [0, 0, 3] }
        open: { move: [0, 0, 12] }
      on: { hover: peek, click: { to: open, hold: 600 } }
      clock: spring
parts:
  lid: { title: Store, documentation: Opens to show what is kept. }
```

This is the subject of [the spike](2026-11-29-line-look-spike.mjs), written as data. The numbers are the spike's. (Amended 2026-11-30: the repeated store ring carries no `crease`, as the table below requires.)

### Fields

| Field | Meaning | Bound |
| --- | --- | --- |
| `figure.model` | The model version | `atlas-figure/1` |
| `figure.intro` | How it first appears | `stack`, `draw`, `none` |
| `figure.hero` | The hero: one part, or one family of identical parts | one existing part id, or 2 to 12 existing part ids whose solids are the same up to a move; at most one family |
| `parts[].id` | The part's id; becomes `data-part` in the still and the key in the file's `parts` map | the existing id pattern; at most 24 parts |
| `parts[].mounts.on` | The part this one is fixed to; the first part has none | an earlier part's id |
| `parts[].mounts.from` | The outward normal of the face it mounts on: the direction it arrives from | `up`, `front`, `side`, or a unit axis vector |
| `parts[].solids[]` | One footprint extruded along an axis | at most 80 solids per figure, counting repeats |
| footprint | `rrect: [u0, v0, u1, v1]` with `r`, or `circle: radius` with `at: [u, v]`, or `polygon: [[u, v], ...]` | a polygon has 3 to 64 points and may not cross itself |
| `axis`, `span` | The extrusion axis (`z` by default) and its start and end | `x`, `y` or `z`; end greater than start |
| `crease` | The inset of the crease ring from the top edge | under half the shorter side; omitted on repeats by rule |
| `marks` | Flat marks on one face of the solid, drawn thin in the mark tone. Each has a `face` (`up`, `front` or `side`: the solid's +z, +y or +x face) and one shape: `line: [[u, v], [u, v]]`, `rrect: [u0, v0, u1, v1]` with `r`, or `circle: radius` with `at: [u, v]`, in model units in the face's plane ((x, y) on `up`, (x, z) on `front`, (y, z) on `side`) | at most 32 marks per figure; each inside its face; not on a repeat; never text |
| `repeat` | The same solid `count` times, each moved by `step` | count 2 to 24 |
| `tone` | A line tone for a part that is not the hero | `edge` (default), `mid`, `lo` |
| `states` | Named poses of a part, each a `move: [dx, dy, dz]` and/or a `turn: { about: [x, y, z], axis, degrees }` from rest | at most 4 states per part; only the hero, or each part of the hero family, may have states in version 1; every part of a family has the same `states`, `on` and `clock`, written out on each |
| `on` | Which state a pointer event selects: `hover`, `click`. `leave` always returns to rest. A click may `hold` for a time and return | hold 0 to 5000 ms |
| `clock` | How a state change is played | `tween` or `spring` |

All coordinates are model units; the plate fit scales them. Every value is a number, an id or a word from a closed list. There are no expressions, no references outside the file, no colours and no timing values other than `hold`.

Amended 2026-11-30 (owner decision, from the DG-472 round trip of six objects): `marks` and the hero family were added, because a gauge's scale ticks, a crate's label plate and a device's family of keys could not be written otherwise.

Not in version 1, named so nobody slips them in: a part that follows the pointer continuously (a needle turning toward it), cut-outs and openings, more than one hero family, free curves, text on a face, and camera moves authored in the file.

### What the model guarantees

- **A still by construction.** The rest view, every part seated, every part in its rest state, drawn by the kit under the [line look profile](2026-11-29-line-look-profile.md). Each model part is one `data-part` with role `prop`; the hero carries the accent slot. That still passes the existing SVG contract and audit unchanged.
- **Stable ids.** Titles, documentation, story targets and comments attach to part ids written by the author. Reordering parts changes paint order only where geometry demands it, never an id.
- **A fit for the widest pose.** The plate fit takes the union of every declared state.
- **An assembly order.** `mounts` forms a tree; a part arrives after the part it mounts on. A cycle, a missing parent or a part mounted on a later part is a validation error.

## Engine options

Three ways to draw the model live. All three read the same model.

| | A. Bundle the reference engine | B. Own engine on a GPU library | C. Own engine on the existing kit |
| --- | --- | --- | --- |
| How it draws | The reference's renderer; an adapter turns the model into its calls | New code: extruded footprints, ground-coloured fills, wide lines, on a 3D library | The kit's own solids and projection, re-run each frame into the figure's SVG |
| Still and live from one renderer | No. The kit draws the still, the engine draws the live view; two looks to keep equal | No, same as A | **Yes.** The still is a frame of the same code |
| Named parts, tokens, theme | Not in its output; the adapter must add them and track them through its frames | To be built | Already there |
| Print, PDF, slides, script-free pages | Kit still | Kit still | Kit still; identical to the live rest frame |
| New dependency | The engine (about 114 KB of source) and a 3D library (671 KB minified in the version it pins), plus optional style files (13 to 42 KB each) | The 3D library | None |
| Shader styles (dot matrix, pencil, wall textures, soft glow) | Included | To be written | Not possible in the SVG contract (no filters, no bitmap); see "Styles" |
| Occlusion when turned | The GPU path | The GPU path | Painter's order recomputed per frame; **must be proven** |
| Render service and hosted preview | Needs a GPU path in a headless browser; indicated to work with software rendering, not proven in the service | Same as A | Plain SVG; no change |
| MCP preview determinism | Frames depend on the GPU path | Same as A | Byte-identical frames for the same input and time |
| Licence and naming | Its notice, with its name, must ship in the repository's notice files (see the note) | The library's notice only | None |
| Upgrade path | Tied to the reference's releases and its pinned library version | Own | Own |
| Effort, as a judgement not a measurement | Smallest to first pixels; an open-ended adapter and parity cost | Largest | Middle: camera parameters, per-frame ordering, a small runtime |

### Recommendation

**Revised on 2026-11-29, after the owner confirmed that the shader styles are wanted.**

The first draft of this document recommended option C, with a GPU layer as a later option. That recommendation rested on the shader styles being optional. They are not, so a GPU engine will exist in Atlas whichever way the core is built, and the picture changes:

- **One live engine, on the GPU, for every style including the line look.** Running the kit as a second live renderer beside it would mean three renderers to keep equal (kit still, kit live, GPU live) for no gain the owner asked for.
- **The kit stays the still renderer.** Print, PDF, slides, script-free pages, hosted previews and every place without a GPU get the kit's still under the line look profile. That is the fallback contract, and it is why the profile is built first.
- **The model stays the contract.** The file holds data; the kit derives the still from it and the GPU engine draws it live. Neither engine's own format is stored.

Option C is therefore set aside, not rejected on evidence: its two spikes were never run. If the GPU path fails its own spikes, C is the fallback for the line and accent styles.

That left A or B. **The owner chose A on 2026-11-29: bundle the reference engine.** The comparison is kept for the record:

| | A. Bundle the reference engine | B. Own GPU engine |
| --- | --- | --- |
| Styles on day one | All five, already working: seen running from a local copy with nothing fetched from outside | Line first; each further style is its own shader work, and the pencil and textured styles are the bulk of the reference's code |
| Work in Atlas | An adapter from the model to the engine's drawing calls; part ids carried through for hit testing and the hover card; theme roles mapped onto the engine's tone variables | The same, plus the engine and every style |
| Tones and theme | The engine reads its tones from style variables on the figure's element, so mapping theme roles onto them is direct; its accent takes one colour and derives the rest | Designed to Atlas's roles from the start |
| Pinned dependency | The 3D library at the version the engine pins | Atlas chooses |
| Notice files | The engine's notice, with its name, ships in the repository's notice files. The planning bundle still does not name it. | Only the 3D library's notice |
| Risk | Tied to an outside project's releases; an adapter over calls that were written for hand-authored figures | The largest piece of new rendering code in Atlas |

Consequence of choosing A: the engine's licence notice, with its name, ships in the repository's notice files beside the existing third-party notices. That is outside the planning bundle, which continues not to name it. The engine and the 3D library are pinned to the versions tested; an upgrade is a deliberate change with its own parity check.

Either way the still and the live view are two renderers, so **parity is an acceptance check, not an assumption**: the GPU engine's line look at the rest view is compared against the kit's still for the same model (same camera, same plate fit, same tones within a stated tolerance).

## Runtime behaviour

Starting values; each is reviewable.

| Behaviour | Starting value | Notes |
| --- | --- | --- |
| Rest view | Azimuth 45 degrees, elevation 30 degrees | The line look's camera |
| Turn | Drag; azimuth within 40 degrees of rest, elevation 15 to 60 degrees | Damped; lines stay 1 px |
| Return | About 2 s after release, on the spring | The composed view is always where it ends |
| Zoom | 0.8 to 2.5 times, toward the pointer; double click or double tap resets | Inside a scrolling page: only with Ctrl or a pinch, so the page still scrolls |
| Assembly intro | Each part travels 15 to 25 % of the object's size along `mounts.from`, 120 to 180 ms apart, about 1.6 to 2 s in all; the hero last | No bounce on parts |
| Draw intro | Each line draws on over one tween; starts spread over about 500 ms | |
| Tween | One step of the motion contract's clock | See "Clock", below |
| Spring | k 100, c 18 | The values the 2026-10-18 baseline already adopted |
| Hero | Hover selects its hover state, leave returns to rest, click selects its click state | The cursor is the only hint |
| Live from the first frame | Turning works during the intro; touching the hero cuts its own intro move short | No dead time |
| Reduced motion | The final state at once; states switch without a spring; the view stays where it is left | The user may still turn and click |
| Idle | Frames are drawn only while something moves | Paused when off screen or the page is hidden |
| Two instances | Separate state, separate ids | Turning one never moves the other |
| Dispose | Listeners, timers and nodes released; the still remains | |

**Keyboard and touch.** The existing part walk stays: arrows step through parts, the hover card shows a part's title and documentation. On the hero, Enter or Space is its click. Escape returns the view and the hero to rest. Touch uses an explicit tap. Hover never is the only way to reach anything.

**Clock.** The motion contract allows three durations (160, 480 and 720 ms) and says no figure sets its own timing. The reference's tween is 700 ms. Proposal: a live figure's tween is the contract's 720 ms on the curve `cubic-bezier(.32, .72, 0, 1)`, and the spring is added to the contract as its one physical clock. The model carries no durations, so the rule "no figure sets its own timing" holds.

**The still stays complete.** The motion contract says motion never carries meaning. A figure therefore may not hide something essential in a state other than rest. What an open state shows is said in the part's documentation.

## Host contract

| Host need | Figure offers |
| --- | --- |
| A story beat or a scroll position drives the figure | `progress(t)`, t from 0 to 1: the assembly over the first three quarters, the hero's click state over the last quarter. While driven, the figure plays nothing of its own. |
| A step names a state | `state(partId, name)` |
| A page reacts to the hero | An `action` event when the hero reaches its click state. The page owns the words and the button; the figure draws neither. |
| A loading screen or a recorded loop | A turntable mode: a slow swing within the turn limits, no pointer |
| A capture | `seek(ms)` on a fixed clock, and the frame as SVG |

Story integration belongs to the scene adapters item; this document only names what the figure must expose.

## Styles

One model, a style chosen by the host, not baked into the file. All five are wanted (owner, 2026-11-29).

| Style | Live | Print, PDF, slides, script-free pages |
| --- | --- | --- |
| Line | GPU engine | Kit still, vector, line look profile |
| Accent part | GPU engine | Kit still, vector: the hero as a solid part, top in the accent, sides one step darker. No glow: the standard has no filters. |
| Dot matrix, pencil, wall textures, soft glow | GPU engine | **The same style, as a frame the engine draws at the target's resolution** (below) |

### Styles away from the screen

The owner rejected "fall back to plain lines" and "store a picture" as the only choices and asked for a solution. The solution, tested (see the [note](../notes/2026-11-29-line-figure-direction-and-evidence.md) and [the crops](2026-11-29-print-capture-crops.png)):

- **The engine redraws, Atlas places.** Whenever a styled figure leaves the screen, the engine is asked for one settled frame at the resolution the target needs, and Atlas places that frame where the figure stood. It is drawn at that size, not enlarged from the screen. In the test, a frame 3600 px wide (30 cm at 300 dpi) took 1 to 4 s per style with software rendering.
- **Why not literally "print the page".** A browser printing the page as it stands leaves the figure blank; the test showed that too. The redraw is what makes it print.
- **Where the redraw happens.**

  | Surface | Who draws the frame |
  | --- | --- |
  | The browser's own print | The figure's runtime, on the print event, swaps its drawing surface for the frame and swaps back afterwards |
  | PDF, slides and image exports made by the server | The render service's headless browser, which loads the same engine |
  | A published story page that runs no script | The frame is drawn when the story is published and embedded as an image; that page's content policy already admits images |

- **Resolution rule.** Placed width times 300 dpi, with a stated upper bound; a figure 12 cm wide needs about 1400 px, not 3600.
- **Nothing new is stored in the file.** The frame is derived from the model, the style and the theme each time. The illustration SVG contract is untouched: no bitmap ever enters an SVG. The model stays the only source.
- **Size and quality, decided by the owner on 2026-11-29.** One captured frame may be up to **50 MB**, and quality is not traded for size: frames stay lossless and the paper grain stays on in print. For scale, lossless frames at 3600 by 2880 px measured 0.4 MB (accent part), 1.1 MB (dot matrix), 5.6 MB (pencil) and 13.4 MB (textured walls), so the budget leaves room for larger placements. The resolution rule above still applies, because drawing more pixels than the target can show adds size without adding quality. A frame over the budget is reported, not silently reduced.
- **If no GPU path is available at all** (a server without one, a failed capture), the kit's line still is shown and the export says so. That is a failure path, not the design.

## Safety and limits

- The model is data under a closed schema: validated by the same code in the editor, on save and in hosted builds. Unknown fields are errors.
- Existing build limits apply: 24 parts, 80 solids, 4,000 elements and 256 KiB for the derived still, 32 KiB of input.
- Per-frame cost is bounded by those limits, so a hostile file cannot make a frame arbitrarily expensive.
- The hosted page's content policy needs no change as long as every script is bundled with the app: nothing is imported from another origin. A GPU surface is added only to pages that show a live figure.
- No model call, no key, no network from a figure.

## MCP

A new hosted capability reaches MCP in the same item. For the model that means:

- `illustration_build` and `illustration_validate` accept a `figure` input under the model's schema beside today's recipe input; the contract version is bumped and the capability is advertised.
- `illustration_preview` returns the still. For a figure it can also return named frames (assembly at a quarter, a half and three quarters; the hero's click state), so a client without a browser can check motion. They are frames of the kit still at named assembly positions and states, so they are deterministic and need no GPU.
- `diagram_create` and `diagram_write` save a file whose body is `figure`.
- The documented row, the kind guide and the skill reference change with it.

This also closes the largest hosted gap in the analysis: an MCP-only client can model a new object, not only place six recipes.

## Spikes before any build

Each is small and ends in a number or a contact sheet. Revised with the recommendation: the two kit-as-live-renderer spikes of the first draft (ordering under a turned view, frame cost of the kit) are parked with option C.

| Spike | Question | Method | Pass |
| --- | --- | --- | --- |
| S1 Model round trip | Does the draft model express real objects? | Write the three line-look fixtures and three more (a container with a hinged lid, an instrument with a turning part, a device with a family of keys) as models | Each fits version 1, or the missing field is named |
| S2 Model to engine | Can a model drive the GPU engine without figure code? | An adapter that reads one model and issues the engine's drawing calls, with part ids kept for hit testing; the spike's subject first | The figure draws, assembles in `mounts` order and its hero reaches its states; every part id is reachable from a pointer hit |
| S3 Parity | Does the GPU line look match the kit still? | The same model through both at the rest view, overlaid | Camera, plate fit and outlines agree within a stated pixel tolerance; tones within a stated contrast tolerance |
| S4 Bundle and load | What does the GPU path cost the app and the published viewer? | Build with the engine and the 3D library loaded only when a figure is on the page | Size and first-frame time recorded for the owner's decision; a page without a figure loads nothing new |
| S5 Frames on real hardware | Does it hold while turning, with several figures on a page? | One figure, then six, on a named laptop and a named phone | A stated frame budget met; frames stop when nothing moves; off-screen figures paused |
| S6 Capture | Can hosted Atlas capture a shader style where it needs a bitmap? | One figure through the render service's headless browser | A non-blank frame equal to the screen frame at the requested resolution; cold-start time and file size per style recorded, each inside the 50 MB budget. **Required:** every export of a shader style depends on it. |

## Decisions for the owner

Taken on 2026-11-29:

- The shader styles are wanted, so a GPU path is required.
- The engine is the reference, bundled (option A).
- A shader style keeps its look in print and exports: the engine redraws a frame at the target's resolution.
- The crease returns, and the hero is an accent line by default (see the line look profile).

- A captured frame may be up to 50 MB; no loss of quality to save size.

Still open, and not blocking:

1. Whether a later model version may carry a hero that follows the pointer continuously.

# Citations

- [Direction and evidence note](../notes/2026-11-29-line-figure-direction-and-evidence.md)
- [Gap analysis](2026-11-29-line-figure-gap-analysis.md)
- [Line look profile](2026-11-29-line-look-profile.md)
- [Delivery proposal](2026-11-29-line-figure-delivery-proposal.md)
- [Line look spike, source](2026-11-29-line-look-spike.mjs)
- [Illustration standard, motion contract](../../../../docs/illustration-standard.md)
- [Illustration runtime](../../../../docs/illustration-runtime.md)
- [Authoring contract and build limits](../../../../src/illustration/authoring/contract.mjs)
- [Kit solids](../../../../src/illustration/kit/solid.mjs)
- [Hosted response headers](../../../../server/managed/http.mjs)
- [Story page rendering](../../../../server/managed/story-render.mjs)
- [Render service](../../../../services/render/service.mjs)
- [Scene adapters item](../../../Roadmap/completed/DG-290-native-scene-adapters/item.md)
- [Hosted illustration builder item](../../../Roadmap/completed/DG-306-atlas-hosted-illustration-builder/item.md)
