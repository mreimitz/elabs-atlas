---
type: "Research Output"
title: "Layout intent for architecture and marketecture — review and proposal"
description: "Research output of RS-09: diagnosis of the architecture and marketecture layout engines on three saved diagrams, the layout intent vocabulary, the plan/report layers and the LLM feedback loop."
tags: ["research", "RS-09"]
timestamp: "2026-10-10T10:00:00Z"
status: "final"
---

# Layout intent review: architecture and marketecture

Status: accepted by the owner on 2026-10-10; allocated as DG items (see §7 and the roadmap). Nothing here is implemented. Canonical copy: `docs/findings/2026-10-10-layout-intent-review.md`. Reproduced on the running
managed app (localhost:8080) against the three saved diagrams the owner named; the saved
revisions were read, never edited.

## 1. What the owner sees, and why

### 1.1 Answers Assistant (`3d2227e5`): two comparable paths that do not look comparable

Measured node boxes in the technical lens, LR (diagram units):

| Element | Size | What drives it |
| --- | --- | --- |
| `formulation` zone | 1032 × 838 | the two sibling zones, the note envelope and port chains |
| `structured` (4 stages, LR sequence) | 1000 × 216 | 4 × 128 px nodes plus three labelled gaps of ~140 px each |
| `unstructured` (3 nodes, 2 layers) | 427 × 386 | one labelled gap, two rows |
| `collation` zone (TB sequence of 4 stages) | 321 × 1246 | four stages with a label dummy between each pair |
| whole drawing | ~3450 × 1500 | six top-level zones in six ELK layers, a staircase |

Root causes, each visible in the pipeline:

1. **Labels are layers.** `run-elk.ts` passes every connection label to ELK as an inline label
   (`edgeLabels.inline: true`). ELK makes each one a dummy node in a layer of its own and keeps
   `nodeNodeBetweenLayers` on both sides of it, so two nodes joined by a labelled edge sit
   `2 × 32 + label width` apart in LR (`RANK_SPACING`, run-elk.ts). The label cluster may be
   192 px wide (`max-w-48`, edge-label-size.ts) with no character budget, so "Analysis package"
   alone costs ~140 px of horizontal distance. In TB the same happens vertically (the collation
   zone is 1246 px tall for four 140 px nodes). This is the "large distances because of
   connection labels" symptom; there is no wrapping budget, no truncation and no option to
   move a label off the layering axis.
2. **Peer siblings are sized by content, never by their story.** `structured` and
   `unstructured` are the two alternatives of one story ("either path or both"). The engine
   has no notion of *comparable peers*: each is laid out in its own ELK run (`SEPARATE_CHILDREN`
   because of the explicit `arrangement`), takes its intrinsic size, and `align: start` only
   lines up their leading borders. Nothing equalises their extent, nothing aligns their stages
   (context → agent → output) to shared columns, and nothing orders their nodes the same way.
   The 2026-10-09 *peer bands* give equal extents only to unconnected siblings **without** an
   explicit arrangement, so the hint the author wrote (`arrangement: parallel`, `align: start`)
   switches the better automatic behaviour off. Two mechanisms, one intent, and the explicit
   one is the weaker.
3. **Notes consume layout space inside the zone.** The note on `structured` is laid out as a
   layout-only envelope (`note-envelopes.ts`) between the two siblings, which is part of why
   `formulation` is 838 px tall while its content is 602 px plus gaps.
4. **Every top-level zone is a rank.** Six top-level zones with a chain of flows between them
   become six ELK layers; with labels between them each layer gap is 130–170 px. The story
   has three acts (connect/prepare, ask/formulate, explain/review), but the layering sees a
   chain of six.

### 1.2 Order platform (`0f80811f`): direction is absolute, not relative

The toggle "Direction (only for you)" rotates the root, but `cloud` carries an authored
`direction: LR`. In TB the root flows down while the cloud zone still flows right, so the
cloud becomes a separate ELK run with border ports, and the picture is a vertical chain with
a horizontal belly: customer → edge (top left) → cloud (horizontal) → warehouse (bottom
right). Measured in TB: `cloud` 1029 × 430 at (160, 464), `warehouse` at (1311, 1027). The
reading order is preserved but the shape no longer communicates "one request path, then
async fulfilment". A zone direction written as `LR`/`TB` cannot survive a view rotation; it
needs to be *relative* to the parent (`along` / `across` the flow).

The ballooned zones in the owner's screenshots 3 and 4 (a 400 px tall "Public edge" with a
dashed inner frame, "Distribution center" twice its content) did **not** reproduce in a fresh
tab after LR → TB → LR, icon → card → icon, and technical → visual → technical switches: the
zone came back at 293 × 162 every time. The dashed frame is the passive zone frame drawn at
the zone's *measured* size while the React Flow node box is larger, which points at
`fitZones`/`keepFloors` (use-zone-autofit.ts) applying a stale floor or measured size,
most likely after an edit, a fold, or a story step. Needs the exact click sequence to pin
down; see §5.

### 1.3 Commerce capabilities (`651d0b57`): a web flexbox, not a slide

The `lane-grid` engine is a faithful CSS flex/grid clone with web defaults
(`justify: start`, `weight` absent = intrinsic size, `align: stretch`;
`LANE_GRID_REGION_DEFAULTS`). On a slide the expectations are the opposite: pillars in a row
share the width equally, tiles in a band spread across it, headers line up, and the whole
thing fills a 16:9 sheet. Today the three operation columns take their intrinsic width and
leave the right third of the row empty, and the two bands show their tiles left-packed with
different gaps. Every knob to fix it exists (`weight`, `justify`, `slot`, `minWidth`), but
each must be written by hand and none is mentioned in `spec_guide` for marketecture, so an
LLM session cannot discover them.

### 1.4 The LLM cannot see or steer any of this

- `spec_guide(kind: architecture)` documents zones, nodes, flows and icons but **not** one
  layout hint: `arrangement`, `align`, `layoutRole`, `supports`, zone `direction` semantics or
  the peer-band rule are absent. The marketecture guide has four rules and a one-tile example.
- `spec_validate` returns syntax diagnostics only. There is no tool that returns what the
  layout *did*: zone sizes, aspect, bends, lifted connections, which hint applied. The
  quality harness (`scripts/layout-quality.mjs`) exists but only as a script.
- The authoring rules tell the agent to "inspect the rendered result" in a browser, which a
  text-only session cannot do, and even a vision session only gets a screenshot, not the
  cause.

So the loop is: write YAML → look → guess a hint from memory of the source code → write
again. That is why "we need more smart tags" feels like the answer; what is missing first is
a *contract* between the YAML and the layout, and a *report* that closes the loop.

## 2. Reframe: three layers instead of one engine

Both engines fuse intent, constraints and geometry. The proposal separates them:

```
authored YAML  ─▶  Layout intent (kind-specific, small, documented)
                      │  plan: deterministic rules, pure, testable, explainable
                      ▼
                  Layout constraints (engine-neutral: ranks, peers, columns, budgets)
                      │  solve: ELK layered (architecture) / lane-grid (marketecture)
                      ▼
                  Geometry  ─▶  Layout report (metrics + which rule fired + advisories)
```

`plan` is where the story enters. It reads the intent vocabulary below, the graph and the
catalog roles, and emits constraints plus a trace ("structured/unstructured: peers, equalised
along LR, stages aligned 3 columns"). `solve` stays ELK and lane-grid. The report is what the
UI's details card, the quality harness and the MCP all read.

## 3. Architecture: intent vocabulary

Keep the existing keys; make the semantics relative and add the missing intents. Every key
has a default that reproduces today's output, so no saved diagram moves until it opts in.

### 3.1 Zone level

| Key | Values | Meaning |
| --- | --- | --- |
| `flow` | `along` (default) · `across` | Flow axis **relative to the parent**. Replaces absolute `direction` on nested zones; the root keeps `direction: LR/TB`. A view rotation rotates every zone consistently. `direction` on a nested zone stays accepted and is translated (`LR` under an `LR` parent = `along`). |
| `arrangement` | `sequence` · `parallel` · `auto` | As today. `parallel` siblings are laid out across the flow. |
| `peers` | `compare` · `equal` · `free` (default) | `equal`: siblings take the same extent along the flow (the peer-band rule, now available with an explicit arrangement). `compare`: `equal` plus **stage alignment**: the siblings' internal ranks are mapped onto shared columns (see `stage`), their first and last nodes line up, and the same node order rule applies to each. This is the structured/unstructured ask. |
| `stages` | `[id, id, …]` or a count | Names the columns of a `compare` group so children can be pinned with `stage:`. Omitted: columns are inferred from each sibling's longest path. |
| `acts` | `[[zone, zone], [zone], …]` at the root | Groups top-level zones into story acts; each act becomes one rank band instead of one rank per zone, and acts are separated by a wider gutter. Removes the six-layer staircase. |
| `density` | `compact` · `comfortable` (default) · `spacious` | Scales node and rank spacing per zone, inherited. |
| `notes` | `inside` (default today) · `margin` · `tooltip` | Where a zone's notes are placed. `margin` puts them outside the zone's box beside the leading border; `tooltip` keeps them out of layout entirely. |

### 3.2 Node level

| Key | Values | Meaning |
| --- | --- | --- |
| `stage` | integer or stage id | The shared column of a `compare` group this node sits in. Same idea as marketecture `slot`. |
| `anchor` | `start` · `end` · `across-start` · `across-end` | Keep the node at that edge of its zone (an entry point stays left, a review portal stays at the bottom). ELK: layer constraint `FIRST`/`LAST` plus alignment. |
| `layoutRole` | as today | unchanged. |

### 3.3 Flow level and the label budget

| Key | Values | Meaning |
| --- | --- | --- |
| `labelMode` (root and per flow) | `inline` (today) · `short` (default proposed) · `numbered` · `none` | `short`: the label is wrapped at two lines of ≤ 16 characters (~110 px), longer text is ellipsised and shown in full in the details card and on hover. `numbered`: a small circled index on the route, the text in the legend/story; the right default for dense diagrams and for the visual lens. |
| `labelPlacement` | `between` (today) · `beside` · `turn` | `beside`: the label is not a layer dummy; it is placed by Atlas after ELK along the route's longest segment with a collision check. `turn`: on the perpendicular segment of an elbow (free space in a layered drawing). |
| `layoutRole` | `primary` · `secondary` | unchanged. |

Engine work behind the table, in the order it pays off:

1. **Label budget** (`short` default, `beside` placement): stop the doubling of rank spacing.
   Two implementations to compare with the quality harness: (a) keep inline labels but cap
   the cluster at ~110 px and lower `elk.layered.spacing.edgeNodeBetweenLayers` for label
   dummies; (b) take labels out of ELK and place them in `route()` on the longest segment,
   falling back to `numbered` when no segment fits. (b) is what every slide tool does and is
   independent of ELK's internals.
2. **Peers** as a planned post-pass: lay out the siblings, compute shared stage columns from
   their ranks (ELK's `layering` output is available per run), re-run each sibling with
   `elk.layered.layering.layerConstraint` / partition per stage and `nodeSize.minimum` from
   the shared column widths. The second fixed pass already exists for bands and ports.
3. **Relative flow** (`along`/`across`): a pure mapping in `decorateElkGraph`'s `effective()`
   plus a dialect upgrade that rewrites nested `direction` to `flow`.
4. **Acts** at the root: a partition per act, with `acts` inferred by default from story steps
   when every target of a step is a top-level zone.
5. **Notes off the layout axis**: `margin` default for zones with `peers`.

### 3.4 Defaults that change without a hint

Only two, both low-risk and both reproducing what an author would write:

- Two or more sibling zones under a zone with `arrangement: parallel` and no flow between
  them get `peers: equal` (today only the no-arrangement case does).
- `labelMode: short` with `labelPlacement: beside`, once the harness shows it does not
  increase `segmentsThroughNodes`.

## 4. Marketecture: slide semantics on top of the box model

The lane-grid engine is right (deterministic, authored order wins). What is missing is a
semantic layer that turns region *roles* into weights, justification and slots, so the
author writes meaning and the engine writes CSS.

### 4.1 Region roles

| `role` | Default geometry it implies |
| --- | --- |
| `layer` (a horizontal tier: experiences, operations, foundation) | `band`, full width, tiles spread `between`, equal tile cells, header left |
| `pillar` (a vertical capability group) | `column` inside a `row` of pillars, **equal weights**, slot rows aligned across pillars (`alignSlots: true` on the parent) |
| `platform` / `foundation` | `band` at the bottom, muted fill, tiles spread |
| `hub` | as today |
| `aside` | a narrow column at the side (`weight: 0`, `minWidth` from content) |

Rules: a `row` whose children are all regions gets `weight: 1` on each child unless one is
written; a `band` whose children are all tiles gets `justify: between` (two tiles) or equal
cells (three or more); sibling pillars with the same number of tiles get `alignSlots: true`
automatically. All of it is default-only: an authored `weight`, `justify` or `slot` wins.

### 4.2 Element level

| Key | Meaning |
| --- | --- |
| `emphasis: hero · normal · muted` | hero tiles get the card size and a tinted frame; muted tiles the bullet size. |
| `span: n` | a tile spanning `n` cells of its band/grid. |
| `slot` | as today, now inferred for pillars. |

### 4.3 Sheet

`sheet: 16:9 · 4:3 · free` at the root. `16:9` (the default for marketecture) makes the
root fill the sheet: the layer bands take the remaining height in proportion to their content,
the pillar row takes the rest. Today the sheet fit only scales the finished box; it should
also distribute slack.

### 4.4 Arrows

Layer-to-layer arrows (`foundation -> operations: Enables`) already use the header gutter.
With `role: layer` the gutter should be the same height for every layer pair so the
"Enables / Delivers" chips align; the chips should sit at the same x.

## 5. Zone ballooning: what to check

The screenshots show a React Flow node box larger than the drawn frame. The candidates, in
order of likelihood, each a one-line test in the browser:

1. `keepFloors` keeps a band floor after the band condition stopped holding (a fold, a
   story step hiding a sibling, a lens switch). Test: open the diagram, run a walkthrough to
   step 3 and back, read the zone's `offsetHeight` against its `data-measured` frame.
2. `fitZones` reads a stale `measured` size of a collapsed/expanded child (comment in
   use-zone-autofit.ts says `measured` lags one render).
3. The note envelope's virtual wrapper surviving into the fit pass.

Whichever it is, the fix belongs in the plan layer: zone size = max(header, content, floor
**for the current layout only**); floors must be keyed by the layout run that produced them.

## 6. Closing the loop for an LLM session

1. **Document the vocabulary where the agent reads it.** `spec_guide` per kind gets a
   "Layout" section: every key above with one line, plus three recipes per kind (architecture:
   "two comparable paths", "control plane above data plane", "shared support below sites";
   marketecture: "three pillars on a foundation", "hub and spokes", "process row with
   chevrons"). The guide is generated from the same table the dialect validates, so it cannot
   drift.
2. **A layout report tool.** `layout_report(documentId | yaml, direction?)` returns, with no
   browser: canvas size and aspect, per-zone size and fill, the quality metrics the harness
   already computes (lifted, unrouted, bends, route length, segments through nodes, bands),
   per-zone *which intent rule fired* (the plan trace), and **advisories**: deterministic
   findings with a suggested patch, e.g. "`structured` and `unstructured` are unconnected
   siblings of `formulation` with different widths (1000 vs 427): add `peers: compare`";
   "`collation` is 1246 px tall from four labels: set `labelMode: short` or `numbered`";
   "`cloud` has an absolute `direction: LR`; write `flow: along` so TB reads correctly".
   `diagram_write` returns the report's summary line so every save shows its effect.
3. **Same report in the UI.** The details card of a zone shows its size, its fill and the
   rule trace; the quality harness asserts the advisories list is empty for the corpus. The
   author and the agent read the same numbers.
4. **Thumbnails for vision sessions.** The existing canvas preview as a `layout_preview`
   tool (PNG, canvas only) for sessions that can look; the report stays the primary signal.

With 1–3 in place the session's loop becomes: write YAML → read report → apply the advisory
patch → read report. No screenshot needed, and the "smart tags" are a finite, documented
list instead of folklore.

## 7. Delivery (allocated 2026-10-10)

| Item | Scope | Depends on |
| --- | --- | --- |
| DG-117 Layout plan and report | the `plan` trace, `layout_report` MCP tool, advisories, spec_guide "Layout" sections generated from the dialect table | — |
| DG-119 Label budget | `labelMode`/`labelPlacement`, `short`+`beside` default, harness metric for label-driven rank growth | DG-117 (for the metric) |
| DG-120 Peers and stages | `peers: equal/compare`, `stage`, `stages`, parallel-siblings default | DG-117 |
| DG-122 Relative flow and acts | `flow: along/across`, dialect upgrade of nested `direction`, `acts` with story inference | DG-117 |
| DG-121 Marketecture roles and sheet | `role`, slide defaults, `emphasis`, `span`, `sheet: 16:9` slack distribution, aligned layer gutters | DG-117 |
| DG-118 Zone size floors | reproduce §5, key floors by layout run, `notes: margin` | — |

Order: DG-117, DG-118, DG-119, DG-120, DG-121, DG-122. DG-117 first because every later item is judged by its
report; DG-118 because it is a bug in shipped behaviour; DG-119 because it shrinks every diagram at once.

# Citations

- Node geometry read from the running app with the React Flow node transforms (this review).
- `src/layout/run-elk.ts` (`RANK_SPACING`, inline labels, `decorateElkGraph` separate runs),
  `src/edges/edge-label-size.ts` (`max-w-48`), `src/layout/semantic-layout.ts` (peer bands),
  `src/layout/families/lane-grid-model.ts` (`LANE_GRID_REGION_DEFAULTS`), `src/layout/families/lane-grid-layout.ts` (`justify` default `start`).
- `docs/layout-composition.md`, `docs/findings/2026-10-09-layout-peer-bands-and-ports.md`.
- MCP `spec_guide` output for `architecture` and `marketecture` (no layout keys).
- Not run here: `scripts/layout-quality.mjs` (the linked shell is an arm64 Linux VM; the
  checkout's `node_modules` are macOS builds, and Playwright has no browser there). The
  numbers above come from the browser, not the stub-size harness.
