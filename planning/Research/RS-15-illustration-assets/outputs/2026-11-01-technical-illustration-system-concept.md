---
type: "Research Output"
title: "Technical illustrations: primitives, assemblies, themes and standalone behavior"
description: "Revised standalone-first illustration concept and bounded research plan, with verified current coverage, brand-ui token mapping and proposed skill contract."
tags: ["research", "RS-15", "output"]
timestamp: "2026-12-02T05:29:39Z"
status: "review"
---

# Technical illustration system — revised concept

## Direction and standing

Owner direction, 2026-11-01: materially improve primitives as well as authoring; emphasize technical wireframes, complex multilayer architectures and isometric illustrations; use gray hairlines with primary chart colors one and two as selective highlights. Illustrations remain standalone assets on their own canvas, referenced by stories and slides. Atlas calls no model and stores no model key.

This is a design proposal, not a new implemented dialect or permission to relax validation. The prior trial establishes useful techniques, not production readiness. No product renderer, active skill, fixture, theme or existing published asset is changed by this document. The companion [skill redesign](2026-11-01-technical-illustration-skill-redesign.md) specifies the future workflow without teaching external agents nonexistent APIs.

**Core model:** an illustration is an explainable assembly of identifiable objects, surfaces, connections and local views. Geometry makes the subject recognizable; interactions expose its structure or behavior; color guides attention. It must remain meaningful as a static figure. A story is a consumer of these capabilities, never their owner.

## Verified baseline and gaps

Code inspected at `a489de55b4350ab55426ca5ea6e922b57e9fd592`:

| Area | Exists now | Gap / proposed evolution |
| --- | --- | --- |
| Solid geometry | Boxes with rounded profiles, cylinders, frustums, extrusion, pipes, panels; depth sorting | Do not rebuild these. Investigate compound profiles, real openings, exposed interiors, attachment anchors and precision of intersecting geometry. |
| Surface detail | Face-local rectangles, circles, lines, polygons, sketched text, bars, sparklines, grilles, ports, LEDs, screens, icons | Promote common combinations into parameterized technical objects. Inspect face text behavior before promising fully projected editable typography. |
| Composition | Six deterministic archetypes and detailed scene fixtures | Templates must not force every engine into a slab stack or omit essential relationships to meet an arbitrary template budget. |
| Asset semantics | Named parts, documentation, local walkthroughs and bounded SVG | Preserve IDs across rearrangement; introduce explicit assembly/view semantics only after contract design. Positional archetype IDs already failed the reorder probe in the trial. |
| Interaction | Existing native hover/focus, walkthroughs and per-part motion | Assembly inspection, attachment-aware movement and explicit public views need design/proof; recorded reveal/step playback remains DG-239. |
| Theme | Seven scoped illustration aliases, fixed kit palettes, app screen/print resolution | Fixed green/teal screen highlights do not implement the owner's requested chart-1/chart-2 mapping. Plain print currently maps primary/chart-1, also different. |
| Safety | Existing validator, named-part audits, byte/element caps | Preserve these. External parser acceptance without native parts is insufficient. |

## Visual language and theme ownership

The active application registers `org-light` and `org-dark` in `src/main.tsx`; the brand-ui CLI lists its reference light/dark themes, which are not the whole application registry. organization light chart-1 is Ocean and chart-2 Sky; organization dark chart-1 is Sky and chart-2 blue. Names indicate semantic positions, not a permanently green/teal pair. Do not copy the orange or black palettes from the reference screenshots.

Proposed new-profile roles (names below are design roles, not shipped CSS/API tokens):

| Role | Proposed theme source | Use and guard |
| --- | --- | --- |
| Structural edge | `--border-strong` | Neutral silhouettes, attachment points and essential connections; measure contrast against every adjacent face. |
| Fine detail | `--border` | Quiet nonessential seams and texture only. Promote to structural edge if the detail is necessary to understand the object. |
| Label | `--foreground` | Readable titles and actual text; never use a pale chart highlight as small text. |
| Secondary label | `--muted-foreground` | Supporting explanation, still contrast-tested. |
| Canvas | `--canvas` / host background | Surrounding surface, separate from solid faces. |
| Face tones | `--card`, `--surface-muted`, `--muted` | Candidate opaque top/side tones. Verify orientation distinctions in each theme; borders are not shading fills. |
| Primary emphasis | `--chart-1` | Current component or primary path. Keep a neutral contour when the chart color alone is insufficient. |
| Secondary emphasis | `--chart-2` | Related dependency, comparison or secondary path, with an explicit legend where needed. |
| Keyboard focus | `--ring` | Visible interaction focus independent of authored highlight or simulated operational state. |

Gray is the default; two accents are a vocabulary, not a quota. One main focal group and optionally one clearly related secondary group may use color. Do not arbitrarily color every service. A path may include several objects sharing one semantic emphasis. Status such as failed/blocked must have text and shape cues; chart colors must not silently mean success/error.

Retain the existing 0.75/1/1.5 non-scaling stroke vocabulary as the initial experiment, not a new guarantee of legibility at every scale. Compare rounded and square edges by object purpose. Use opaque faces to establish depth. Glows, gradients, generic shadows and automatic bobbing are not prerequisites for richness. Default stillness is recommended for technical explanations; the current stage-float default is an explicit policy change to review, not silently removed here.

### Token compatibility and export

The seven current aliases cannot independently express label ink, two neutral line strengths and face tones without compromises. Compare (A) remapping the seven aliases and (B) a versioned role expansion; recommend B if separation is necessary after visual trials. Do not add unrecognized CSS variables to existing assets. Preserve legacy palette behavior for saved assets; new assets opt into a reviewed profile/version. A palette migration is explicit and previewable, never an incidental source update.

Resolve host theme tokens outside the SVG root, then pass scoped illustration values: the existing illustration `--accent` and brand-ui `--accent` have different meanings. Avoid circular aliasing and leaking overrides into surrounding UI. Store semantic roles, not computed colors, in editable source. A self-contained static export records resolved permitted colors and the chosen theme/profile so it does not depend on an external stylesheet. Print uses an intentional print profile; existing whitepaper overrides are preserved until a reviewed migration. Monochrome output retains labels, edges and pattern distinctions.

## Four levels of primitives

| Level | Purpose | Initial candidates | Ownership |
| --- | --- | --- | --- |
| Geometry | Reusable deterministic construction | Rounded extrusion, cylinder, ring, frame, thin sheet, compound profile with opening | Pure kit, no React or networking |
| Surface motifs | Recognizable details in face coordinates | Screen, table, chart, code rows, port bank, vent, control, indicator | Kit recipes with declared bounds and contrast roles |
| Technical objects | Parameterized assemblies of geometry and motifs | Compute module, server chassis, storage unit, queue, gateway, browser window, inspector panel | Versioned recipes, stable semantic subparts and anchors |
| Explanatory compositions | Relationships among objects | Deployment boundary, request path, engine cutaway, exploded assembly, UI walkthrough | Asset source and local view/step definitions |

Avoid naming every decorative screw as an interactive part. Distinguish semantic subparts (processor, queue, endpoint) from decorative geometry (vent marks, fastening marks). Decorative geometry belongs to a semantic parent and never becomes a keyboard stop.

### Proposed first catalogue and boundaries

1. **Frames and housings:** reusable chassis, window frame and inset screen; shared corner/edge rules. Openings must actually expose what is behind them, not paint a fake hole in the canvas color.
2. **Boards and modules:** board with chip, heat sink/vent and named connection points. Flat and isometric representations share meaning, not necessarily identical geometry.
3. **Storage and processing objects:** recognizable storage device/database and compute unit. Mark metaphors explicitly; do not imply physical hardware for a logical service without saying so.
4. **Interface surfaces:** browser chrome, sidebar, table, chart, status region, selection/control. Distinguish illustrative controls from real operable UI; local demonstration actions are labelled and perform no operational commands.
5. **Ports and connectors:** stable endpoint IDs, connection kind, direction and optional label. Connectors attach to objects and follow view transforms; never terminate merely near an unrelated silhouette.
6. **Assemblies:** parent-child transforms, named anchors, rest pose and exploded pose; local inspection restores the actual origin. Preserve IDs across collapse/expand/reorder.

First study excludes general CAD, arbitrary Boolean solids, photorealism, physics, WebGL, sound and a marketplace. Holes and intersecting solids require a bounded geometry investigation, not a promise of a general solid modeler. Keep catalog recipes small enough to explain and compose.

## Asset and interaction contract

Proposed conceptual source model: asset identity and revision; semantic parts and assembly hierarchy; recipe references with versions; geometry parameters; named connection endpoints; local views; local walkthrough; accessible explanations; theme-profile reference; static fallback. This is not a YAML syntax specification.

The asset owns selection, inspect/reset, authored views, component explanations and local playback. A host owns framing, available space and broader navigation. Story integration may request an exposed view/step and capture/restore permitted local state through a capability interface. It may not invent IDs, mutate the asset source or take over every input event. Missing capabilities yield the asset's static view and explanation. Resolve exact integration with RS-26 and DG-290 rather than creating a competing story player.

Two instances of the same asset have separate transient state and namespaced DOM/SVG identifiers. Focusing one must not lift, recolor or advance the other. Moving from a story into the standalone asset exposes complete local navigation; no story session is required. Slide embedding references the source; duplication is not the default workflow. Permissions and publication resolution remain the governed platform's responsibility.

Every interactive state has a keyboard path and a textual explanation. Hover may preview, never be the sole way to reveal essential content. Touch uses explicit selection. Reset returns to the authored rest view. Reduced motion swaps complete states without animation; pause/resume and leaving/disposal cannot leave half-exploded objects. Empty, unknown-part, unavailable-asset and failed-save states preserve recoverable context.

## Reworked authoring skill

Change the primary question from “which of six archetypes?” to “what should the reader understand, what objects carry that meaning, and what relationships must remain true?” Reuse archetypes where they fit, as composition recipes rather than the ontology. Teach external AI to build deterministic source with semantic IDs, never hand-edit generated SVG or compensate for failed audits by stripping semantics.

The companion skill design includes input contract, capability checks, primitive selection, semantic budget, theme plan, interaction state table, validation and a content-bound handoff. The current skill remains active until its dependencies are implemented; proposed commands are not added to it as working instructions.

## Bounded investigations and delivery gates

| Investigation | Alternatives / test | Required evidence and decision unlocked |
| --- | --- | --- |
| Theme bridge | Seven aliases vs versioned roles; actual organization light/dark and brand-ui reference themes | Same fixture in each, computed colors, text >=4.5:1 and essential nontext boundaries >=3:1, grayscale check; selects mapping/profile migration. No current contrast pass claimed. |
| Compound geometry | Composed open frames vs profile contours/holes | Three openings with objects behind them, rotated placement and exploded pose; no false occlusion or self-crossing faces; decides smallest geometry extension. |
| Assembly identity | IDs authored in recipes vs generated namespaced instance IDs | Reorder, insert, remove and reuse same assembly twice; existing semantic IDs and connector endpoints remain stable; decides identity/recipe versioning contract. |
| Technical legibility | Detailed recipes vs coarse level-of-detail with explicit inspect | Wireframe, engine and deployment examples at desktop/phone, keyboard and reduced motion; no clipped labels, essential details accessible without hover; chooses detail/inspection rules. |
| State/lifecycle | Declarative views on existing runtime vs narrowly extended controller | Interrupt expand/reset, unmount, duplicate instances, no source mutation; ties into DG-239 and RS-26, selects shared runtime ownership. |
| Resource budget | Geometry density and number of active instances varied | Record bytes/elements/build/render/interaction/memory on named hardware; establish numerical budgets before delivery promises; never raise current caps without evidence. |

Suggested dependency order: theme + identity/geometry probes → recipe and profile contracts → three standalone reference assets → skill revision with executable examples → story/slide adapter parity. Theme and geometry investigations can proceed independently. No authoring-only milestone establishes standalone or embedded delivery.

The three proof assets are (1) an ingestion console with real text/table/status details, (2) an exploded analytics engine with housing and connected subassemblies, and (3) a multilayer deployment architecture with explicit requests and boundaries. Each must have a complete static explanation, native named parts, two independent instances and the same content in both registered themes. At least one changed input must rebuild deterministically without hand-patching SVG. Trial sources and screenshots are not production acceptance.

## Decisions and reconciliation

Confirmed: standalone ownership; technical topic focus; materially richer primitives; gray hairlines; chart-1/chart-2 highlights; external AI boundary. Recommended, not yet approved implementation choices: versioned palette roles, still-by-default technical profile, recipe catalogue above, declarative assembly views and staged scope. Unresolved before final build: migration policy, precise primitive API/opening representation, role count, runtime/state interface and measured performance budgets. Continue bounded research without inventing answers.

Retain DG-171/DG-182/DG-183/DG-237 delivered foundations and historical decisions. DG-239 already owns reveal/step playback; amend its future brief only after the state study. DG-290 owns story scene integration, not primitive creation. RS-26 owns shared story identity/adapter boundaries. No new roadmap IDs or delivery commitments are allocated here; the research should first establish which gaps are geometry, recipes, runtime or skill-only work.

## Quality correction after reference comparison

Owner review rejects the current gallery's precision and finish as a target. Functional selection/export checks do not establish visual quality. The four examples remain early studies; their flattened side shading and largely slab-based construction must not become the primitive specification.

Compare two approaches: further decorating the current gallery is cheap but preserves its weak construction; rebuilding one representative assembly through the native geometry kit exposes the real geometry, theme and playback gaps. Recommend the latter before multiplying examples.

The next benchmark is one analytical query engine: a supported chassis with column-storage cartridges, a cache bank, processing module and inset result display. This is explicitly a software metaphor, not a hardware architecture claim. Show one synthetic query through scan, filter, aggregate and result, with all visible counts derived from the same small deterministic dataset. An optional cache-hit path must actually bypass the scan in that model.

Required primitive improvements and proof:

- Restore separately shaded top, left and right faces; add a controlled recess tone. Resolve a neutral tonal ramp from the actual themes, rather than treating arbitrary surface tokens as interchangeable lighting values. Review both themes before approving a profile change.
- Build thickness, inset screens, rims, mounted modules and port sockets as coherent geometry. Share boundaries so edges are drawn once; clips must agree with the surrounding face. Keep theme radius roles, scaled in object coordinates, consistent through projection.
- Attach routes to declared ports. Review each join and overlap at normal size and 4x, at rest and during movement. No loose line ends, double strokes, false holes or accidental intersections.
- Add meaningful details appropriate to each object: column segments, memory slots, connector contacts, recessed controls and legible display content. Do not reach a part-count quota with decorative screws or invent mechanical detail that misrepresents software.
- Keep neutral contours and selective chart-1/chart-2 highlights. Reference glow, shaders and shadows are not approved changes to the SVG standard. Demonstrate convincing volume with supported opaque geometry first.
- Require actual local playback, pause, step, restart and reduced-motion states. Selection and expanded spacing are not playback. Reconcile native capabilities and DG-239 before teaching new runtime APIs; any study-only controller must be labelled and cannot certify native delivery.

Acceptance: an inspected contact sheet of both themes at overview and 4x; all joins and main face orientations readable; keyboard and 390px inspection usable; query results and phase readout consistent; pause/resume/reset correct at each phase; static export understandable; two standalone instances independent. Verify the same asset in a story only after standalone proof. No production performance promises or native compatibility claim from this study.

Evidence boundary: the Anatomy skill and craft/motion guides were read; the Iso-glow stack was visually inspected and pressing 1 changed its readout to a Java request through worker 1. This is a source/interaction observation, not an audit of their geometry or performance. No new illustration or animation implementation is claimed by this correction.

# Citations

- [Existing skill and prior trial](2026-11-01-technical-illustration-skill-trial.md)
- [Proposed skill workflow](2026-11-01-technical-illustration-skill-redesign.md)
- [Current illustration standard](../../../../docs/illustration-standard.md)
- [Current native skill](../../../../.claude/skills/atlas-illustration/SKILL.md)
- [Geometry and face details](../../../../src/illustration/kit/solid.mjs)
- [Kit tokens](../../../../src/illustration/kit/tokens.mjs)
- [Screen token resolver](../../../../src/illustration/inline/tokens.ts)
- [Print token resolver](../../../../src/illustration/inline/print-tokens.ts)
- [App theme registration](../../../../src/main.tsx)
- organization light (in the source repository) and organization dark (in the source repository)
- [Existing motion work](../../../Roadmap/completed/DG-239-illustration-motion-playback/item.md)
- [Native scene adapters](../../../Roadmap/completed/DG-290-native-scene-adapters/item.md)
- [Story investigations](../../RS-26-story-platform-investigations/outputs/2026-10-31-study-plan.md)
- [Owner-supplied references](../sources/2026-11-01-primitive-design-references.md)

- [Anatomy authoring skill](https://github.com/wheresryan22/anatomy/blob/main/SKILL.md)
- [Anatomy craft](https://github.com/wheresryan22/anatomy/blob/main/references/craft.md)
- [Anatomy motion](https://github.com/wheresryan22/anatomy/blob/main/references/motion.md)
- [Iso-glow system stack](https://isoglow.dev/demo/objects#stack)
