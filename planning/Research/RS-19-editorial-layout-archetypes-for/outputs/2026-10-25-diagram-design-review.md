---
type: "Research Output"
title: "What the diagram-design skill teaches the Atlas layout engine"
description: "Research output of RS-19: decomposition of the cathrynlavery/diagram-design composition rules into Atlas layout intents, a detail-level model for the technical lens, the mapping of its 45 visual types onto the Atlas kinds, what atlas-illustration takes from it, and a proposed DG order."
tags: ["research", "RS-19"]
timestamp: "2026-10-25T00:00:00Z"
status: "draft"
---

# What the diagram-design skill teaches the Atlas layout engine

Status: review written 2026-10-25 for the owner; nothing here is implemented or allocated.
Subject: the public repository `cathrynlavery/diagram-design` (MIT, skill version 2.6: one
`SKILL.md`, 66 reference files, 45 visual types, Python verifiers), read in full for the
types the owner named (high-level, dp-integration, dependency, deployment, data-flow, layers,
it-state, loop) plus architecture, primitives, layout budget, semantic patterns, animation and
style guide. The nine reference renders are beside this file as
`2026-10-25-diagram-design-<type>.png`.

## 1. Verdict

diagram-design is not a layout engine. It is a prompt that makes a model hand-place SVG
coordinates, with a parametric formula per type and Python checkers that fail a file on
geometry breaches. Nothing in it can be ported as an algorithm.

What it has, and Atlas lacks, is an **editorial grammar**: a handful of composition
archetypes (phase banner with columns, cross-cutting bars, sources-left/consumers-right
spine), one focal/accent rule, a per-diagram complexity budget with an explicit split rule,
and a node/label content budget. That grammar is why its `high-level` reads calm while the
gateway and lakehouse examples read busy. Every rule worth taking lands on machinery Atlas
already has (layout roles, `peers: compare` + `stages`, label modes, `layout_report`
advisories, `emphasis: subject` in the illustration kind, zone folds, the visual lens), so the
proposal is a set of intents and archetypes for the architecture kind, a detail level for the
technical lens, and archetype references for the illustration skill. Not a new engine, and
not a new set of kinds.

## 2. Why `high-level` reads calm: the rules, and where each lands in Atlas

| # | diagram-design rule | Atlas today | Proposal |
|---|---|---|---|
| 1 | **Phase axis drawn once as a banner.** Chevrons name the columns; every node's x-centre is bound to its phase column ("the banner is the legend"). | Columns exist only inside a `peers: compare` zone (`stages`, `stage:` on nodes, DG-120). | Root-level `stages:` for architecture: a drawn band across the canvas, top-level nodes and zones snapped to the columns. Reuses the DG-120 column machinery; new is the band and the root scope. |
| 2 | **Cross-cutting concerns are bars, not nodes.** Orchestration is one strip over the cluster; identity and logging are strips under it, joined by one `AUTH` arrow to the **zone border**, never to a component ("wiring the IdP to one tool understates the trust scope"). | `layoutRole: support` + `supports:` puts support in a tier below its consumers but still draws a box with one flow per consumer. | `layoutRole: crosscut`: a zero-rank bar spanning the parent's flow extent; flows to it are lifted to the parent's border (the existing `route.via` lift). The visual lens's control-plane band is nearly this and can share the code. |
| 3 | **Focal rule.** One or two accented elements per diagram; flows touching the focal node take the accent automatically; every other arrow is muted. "Coral is editorial, not a flag." | `tone` (five values), badges, classes; no notion of the element the picture is about. Stories carry emphasis; a static export or document embed has no hero. The illustration kind has `emphasis: subject`. | `emphasis: focal` on architecture nodes and flows, budget of two (`emphasis.budget` advisory), focal-touching flows drawn in the accent. organization green on the grey base. |
| 4 | **Node and label content budget.** A node is name + four-letter role tag + one mono sublabel. An arrow label is one token, ≤14 characters, caps, mono, 6–10 px clear of the stroke. | DG-119 `short` (2 × 16 characters) and `numbered` modes; a flow can still draw label, protocol chip, schedule and secure glyph as three annotation rows. | An `overview` label mode: one caps token (protocol if written, else the label), everything else in hover and details. |
| 5 | **Complexity budget with a split rule.** 9 nodes, 12 arrows, 3 flat zones ("more reads as a swimlane"); `dp-integration` deliberately allows 14–20 because the count is the claim; over budget → overview + detail. | No budget signal. | `layout_report` advisories `budget.nodes`, `budget.flows`, `budget.zones` with an Atlas-native remedy: fold a zone, or make it a component and reference it. Advisories, never errors (Atlas diagrams legitimately exceed nine nodes). |
| 6 | **Trunk routing.** Fan-outs run through one trunk 4 px past the column divider; at most two bends; ports fanned ≥12 px apart and ≥8 px from a corner; a bridge hop at a crossing; no transit behind a non-endpoint box. | Repair router, `route-tidy`, `segmentsThroughNodes` metric, `route-overlap`. No hop primitive. | Three cheap metrics from `verify-geometry.py`: port-to-corner distance, segment leaves perpendicular to its edge, label-mask-to-stroke gap. A crossing hop as a drawing primitive. |
| 7 | **Smaller things.** Zone eyebrow on a paper mask over the border; zone fill at 2 % ink; legend as a bottom strip in static output; 4 px grid for all structural geometry. | Zone chrome is close already; legend is a panel, static exports and document embeds draw none; 8 px grid in illustrations, mixed elsewhere. | Legend strip in the published static view and document figure embeds. Grid alignment is a later consistency item. |

## 3. The detailed-to-high-level transition

diagram-design has **no transition**. "High-level" is a separate, authored diagram with its own
budget. Imports pass a *detail dial* before drawing — `faithful` (≤24 nodes, zoned),
`balanced` (≤12), `simplified` (≤7) — and report a fidelity ledger of what was merged or
dropped. The overview is never a derived aggregation of the detail graph.

That matches what the visual lens does with `summary: true` boxes and argues against morphing
one layout into the other. What Atlas lacks is the middle step. Proposal: a per-reader
**detail level on the technical lens** (`faithful | balanced | simplified`, view state, not
YAML) that

- hides subtitles and descriptions,
- switches labels to the `overview` mode (rule 4),
- folds the deepest zones until the visible node count is under budget (folds and their
  persistence exist),
- draws `support` and `crosscut` roles as bars.

Authors pin it with an `overview:` hint (which zones fold, which node is focal). The result
is a three-step gradient on one authored document — technical faithful → technical simplified
→ visual lens — and the simplified step is where an Atlas architecture starts to look like
`high-level`.

## 4. The 45 visual types against the seven Atlas kinds

Most of the 45 are charts (bar, line, sankey, heatmap, treemap, radar, polar, scatter,
waterfall) or slide content (timeline, Gantt, kanban, story map, quadrant, pyramid, Venn,
Wardley, fishbone) that belong to the chart editor (DG-176, DG-196) and the Presentation
asset (RS-18), not to diagram kinds. The structural ones:

| diagram-design type | Atlas today | Recommendation |
|---|---|---|
| high-level, dp-integration, it-state | architecture via ELK | Not new kinds: one **spine archetype** of architecture — sources column (dashed) \| platform zone with rows and bars \| consumers column, footer bars, root stages banner. `it-state` is the same spine with `tone: warning` as the pain-point flag; `high-level` adds the chevron band. |
| deployment | architecture nodes | Small dialect addition, high presales value: `artifacts: [{ name, version }]` chips inside a node and `replicas: n` badge; cross-zone paths blue, in-zone grey, replication dashed. |
| dependency | tree with `cross` | `variant: ranked` on tree: rank rows by depth, a fan-in badge per node, exactly one highlighted cycle routed outside the stack. Useful for Atlas's own component and reference graphs. |
| layers | marketecture `role: layer` | Covered. |
| loop / flywheel | marketecture `hub` region | Partly covered; ring arcs plus dashed write-back spokes are a small deterministic family (the station math is in the skill's `type-loop.md`). Low priority. |
| architecture-delta | — | Worth a mode: synchronised before/after architecture with a changes ledger — the presales current-state → target-state story. Two referenced diagrams plus a ledger reuse everything. |
| state machine / lifecycle phase map | — | Fits Atlas's own platform documentation (proposal, publication, draft-lock lifecycles). Medium. |
| exploded axonometric, axonometric plan | illustration, iso camera | An illustration archetype, not a kind (§5). |
| nested, swimlane, service blueprint, data-flow, process, org chart, ER, db schema, sequence, UML class | process, tree, erd, sequence | Covered. `data-flow`'s input/output data-type chips on each step would suit the process kind. |

## 5. What `atlas-illustration` takes from it

The Atlas skill already has what diagram-design lacks: a kit that computes geometry, an
audit, per-theme capture. It lacks what diagram-design does well:

- **Archetype references.** Each type file is Best for / When not / parametric inputs →
  formulas / connector rules / budget / reproducibility checklist / anti-patterns. The Atlas
  skill has one house style and six fixtures, so two authors drawing "a hub with four spokes"
  get different geometry. Five or six archetype references with parametric contracts —
  fan-out, hub-and-spokes, cycle ring, stacked cards, exploded stack (levels pulled apart
  along one axis with leader labels and three detail levels), layered platform — answer the
  owner's "same look regardless of who builds it" requirement (RS-15).
- **Selection, then confirm before drawing.** Semantic pattern first, then the nearest
  visual type; then one plan message (archetype, size preset, what the budget forces out)
  before drawing. The Atlas skill goes straight from parts list to builder.
- **Motion contract.** Modes `none | reveal | step | loop`; the static frame is always
  complete; one clock (`--motion-step` 480 ms, ≤8 steps, ≤2 items per step); reduced motion
  shows the complete frame. Atlas `data-motion` (`draw`, `flow`, `pulse`) is per part;
  `step` maps to stories. Adopt the timing tokens and the rule that motion never adds
  meaning.
- **Size presets with a type ramp** (`doc-inline`, `slide-16x9`, `social-og`,
  `print-a4`): font sizes follow the preset. Relevant to document figures and the
  Presentation asset.

## 6. Not adopted, and why

- Its design system (Instrument Serif, coral, dot paper): Atlas has the organization tokens.
- Hard budget caps as errors: Atlas diagrams legitimately exceed nine nodes; budgets become
  advisories with fold and reference remedies.
- Hand-placed coordinates and the ban on automatic layout ("reproducing Mermaid's layout" is
  its anti-pattern): the lesson is to put editorial constraints into the engine, not to drop
  it.
- Its Python checkers as-is: Atlas has `layout-metrics.ts` and `check-visual-geometry.ts`;
  only the three metrics in rule 6 are new.
- The chart and slide-content types (§4).

## 7. Proposed DG order

1. `emphasis: focal` on architecture nodes and flows, with the accent-edge rule and the
   `emphasis.budget` advisory.
2. `layoutRole: crosscut` bars with border-lifted flows.
3. Root `stages:` banner for architecture.
4. Technical-lens detail level (`faithful | balanced | simplified`) with auto-fold and the
   `overview` label mode, plus the `overview:` author hint.
5. Budget advisories and the three geometry metrics; crossing hop primitive.
6. Deployment artifact chips and replica badge.
7. Illustration archetype references and the motion contract in `atlas-illustration`.
8. Later, by demand: architecture-delta mode, ranked tree variant, state kind, loop family.

Items 1–4 are what change how the gateway and lakehouse examples look.

# Citations

- `cathrynlavery/diagram-design` on GitHub (MIT), skill version 2.6: `skills/diagram-design/SKILL.md`
  §1 philosophy, §6 connector rules, §7 complexity budget, §11 output dials;
  `references/type-high-level.md`, `type-dp-integration.md`, `type-it-state.md`,
  `type-deployment.md`, `type-dependency.md`, `type-data-flow.md`, `type-layers.md`,
  `type-loop.md`, `type-architecture.md`, `primitives-core.md`, `layout-budget.md`,
  `semantic-patterns.md`, `animation.md`, `style-guide.md`; `scripts/verify-geometry.py`.
  Renders: the nine `2026-10-25-diagram-design-<type>.png` files beside this document.
- [docs/layout-composition.md](../../../../docs/layout-composition.md) (peer bands, stages,
  compaction, route tidy, support tier), [docs/dialect-v0.md](../../../../docs/dialect-v0.md)
  §3–§5 (zones, acts, nodes, flows, label modes), [docs/dialect-v2.md](../../../../docs/dialect-v2.md)
  §8.1.1 (marketecture roles) and §14 (`emphasis: subject`),
  [docs/illustration-standard.md](../../../../docs/illustration-standard.md).
- [RS-09](../../RS-09-layout-intent/topic.md) and its delivered items DG-117…DG-122, DG-135;
  [RS-15](../../RS-15-illustration-assets/topic.md); [RS-18](../../RS-18-presentation-asset-governed-slide/topic.md).
- `src/layout/layout-report.ts`, `layout-metrics.ts`, `layout-advisories.ts`, `compaction.ts`,
  `route-tidy.ts`, `semantic-layout.ts`; `src/visual/derive-visual.ts`, `visual-model.ts`;
  `.claude/skills/atlas-illustration/SKILL.md`.
- Atlas renders compared: `workspace/examples/analytics-cloud-data-gateway.thumb.png` and
  `lakehouse-aws.thumb.png`. Not run here: `scripts/layout-sketch.mjs` (the linked shell is an
  arm64 Linux VM; the checkout's `node_modules` are macOS builds).
