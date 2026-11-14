# Diagram composition and view switching

A technical diagram and its visual overview share one relationship model. Technical view
shows specific endpoints and detail; visual view groups them into capabilities. Switching
views never writes YAML or changes the technical graph.

## Technical grouping

Use `direction` for the flow axis inside a zone. An optional `arrangement` makes the order
of its direct children explicit:

- `sequence` places children in authored order along that axis.
- `parallel` places branches across that axis. Each branch retains its own flow direction.
- `align: start`, together with an explicit arrangement, aligns the leading borders of differently sized branches. Without this
  hint, ELK optimizes placement around connections.

```yaml
zones:
  - id: formulation
    title: Answer formulation
    direction: LR
    arrangement: parallel
    align: start
    children:
      - id: structured
        direction: LR
        arrangement: sequence
        children:
          - { id: search, title: Semantic search }
          - { id: analyze, title: Analyze }
      - id: unstructured
        children:
          - { id: retrieve, title: Retrieve passages }
flows:
  - search -> analyze: Relevant items
```

These are layout constraints, not additional relationships. ELK routes the real edges
against the resulting geometry; layout-only ordering edges never render. Existing diagrams
without these hints retain automatic placement. Manual layouts retain their saved positions.
`layoutRole: secondary` on a flow lowers its direction priority during cycle breaking. It
does not remove the edge or exclude it from layout; all labels, endpoints and metadata remain.

### Notes in the margin

`notes` on a zone says where the notes on its direct children are drawn:

- `inside` (the default, also when the key is omitted) keeps today's placement: each note
  sits beside its node inside the zone, and room for it is reserved in the zone's flow
  before ranking, so a long note can widen the zone or deepen it across the flow.
- `margin` draws them outside the zone's box, before its leading border in the parent's
  flow: left of the zone when the parent flows `LR`, above it when `TB` (the nearest
  enclosing zone with a `direction`, else the diagram's). Several notes stack along that
  border in written order. The zone stays as small as its children; the parent reserves
  the margin column, so the notes clear sibling zones and connections route round them.

"A zone's notes" are the notes whose `at` names a node or zone directly inside it. A note
on a zone itself already sits outside that zone and follows the setting of the zone's own
parent. Margin notes stay visible when the zone is folded, beside the folded box. Manual
layout puts a margin note `24` px before the zone's leading border, top- or left-aligned.
The plan trace names each margin note on its zone (`notes.margin`).

```yaml
zones:
  - id: ingest
    notes: margin
    children:
      - { id: parser, title: Parser }
notes:
  - at: parser
    text: Rejects files over 2 GB before they reach the queue.
```

## Visual abstraction

`visual.composition: process` creates a compact stage progression, suitable for Answers'
Connect → Prepare → Ask → Explain → Review journey. The default `deployment` composition
reserves a control-plane band above the data plane.

A visual box may use:

- `summary: true` to show a concise capability title while retaining every `members` entry
  for drill-down and provenance.
- `slot: 0` (a non-negative integer) to keep comparable variants in the same row. Slots align
  across lanes; unoccupied positions are retained.
- `boundary: zone-id` to represent an exact technical zone endpoint. Its members must belong
  to that zone. An empty membership is valid for a boundary-only box.

A connection to a zone never silently targets a majority child. When no authored box
represents its boundary, an explicit boundary proxy is added. Connections retain their source
IDs, direction, kind, labels, protocol, schedule and security metadata. Internal relationships
remain in the lens model even when they do not need a visible connector.

`visual.flows` annotates existing box pairs; it cannot invent a connection. An explicit
annotation can bundle equivalent displayed arrows while retaining their complete source
records. Without an annotation, semantically distinct relationships retain separate labels.
Opposite arrows combine only when their relationship semantics match.

Lane widths use deterministic text estimates and bounded wrapping; spacing is allocated to
the corridors that need it. Process pills reserve space above a box at its top-right edge.
Visual geometry checks cover box, label and route collisions. Dense technical diagrams still
need zooming for their full detail; an overview should use authored summaries rather than
hide unreadably small details inside large boxes.

## Style profiles

The organization's style guide informs composition: zones describe context, boxes describe components,
and pills describe processes. Its palette, typography and vendor marks belong to
`src/style/profiles/marketecture.yaml`. Generic engine geometry stays vendor-neutral.
Generic capability icons are monochrome; named vendor/product marks keep their identity.
Contrast-safe profile colors take precedence over reproducing low-contrast slide colors.

## Switching and motion

Technical and visual topologies can differ substantially. The app crossfades the two complete
live drawings in 240 ms (120 ms with reduced motion). Labels and real routed edges remain
present; there are no synthetic centreline paths or moving empty zone rectangles. Both panes
are inert during preparation and transition. Each view retains its own camera and keyboard
focus; rapid reversals and navigation cancel stale preparation.

Validation lives in the visual/core and technical-composition unit tests, `#dev/lens-check`,
and the browser `lens-motion`, `lens-navigation`, `lens-recovery` and `lens-roundtrip` proofs.

## Semantic technical layout

Technical layout now distinguishes the main flow from supporting infrastructure. Catalog
entries, nodes, and zones may provide `layoutRole: auto | source | process | consumer | support`,
and zones also `crosscut` (see "Cross-cutting bars" below).
An instance overrides its catalog default; `auto` explicitly clears that default. Roles are
contextual: a database kind or vendor name alone never makes an element a source or support.
The visual lens retains its existing `role` vocabulary and presentation.

Use `supports` to identify infrastructure shared by one or several sibling sites:

```yaml
zones:
  - id: customer
    children:
      - id: site-a
        kind: cluster
        layoutRole: process
        children: [{ id: engine-a }]
      - id: site-b
        kind: cluster
        layoutRole: process
        children: [{ id: engine-b }]
      - id: persistence
        layoutRole: support
        supports: [site-a, site-b]
        children: [{ id: repository, type: datastore }]
flows:
  - site-a -> repository: { label: Repository, protocol: PostgreSQL }
  - site-b -> repository: { label: Repository, protocol: PostgreSQL }
```

Supporting infrastructure sits below its consumers in LR and to their right in TB, using
its parent's effective direction. Multiple consumers share one support tier. Layout-only
containers are removed before rendering: authored deployment parents, IDs, and connections
remain unchanged. Support flows use the perpendicular ports when those ports exist.

Without `supports`, a `support` role uses connected non-source/non-support sibling branches
as consumers. Explicit `supports: []` disables that inference. Unknown roles are rejected;
unknown or non-sibling targets, self-support, support chains, and explicit support placement
inside an explicitly arranged parent produce validation errors. Keep distant dependencies
in their real deployment boundary; this first slice does not reposition support across
boundaries. Existing manual positions and explicit arrangements retain priority.

People (`type: actor`, written or from a catalog entry) always line up with the other people,
facing the systems they use: a `support` role alone, such as a catalog's administrator, never
makes a person a support tier, and a support never takes a person as its consumer by inference.
A person with a written `supports:` list is still placed as support.

A zone whose only children are two zones, and that declares no arrangement, places them in
flow order with aligned leading borders when at least one visible connection joins them (from
anything inside one to anything inside the other, in either direction). Their extents across
the flow stay content-driven. Two such zones that no connection joins receive no automatic
arrangement: ordinary graph layout places them, and connections into either one keep their own
routes rather than being drawn to the parent's border.

Peer bands apply automatically under the top level, under any zone without an explicit
arrangement, and under `arrangement: parallel` (owner decision 2026-10-10); `peers` on the
zone overrides this (see "Peers and stages" below). The candidates are the parent's expanded zone children that hold visible children of their own;
collapsed and empty zones are left out. When there are two or more, no visible connection joins
any two of them, and the layout stacks every pair across the parent's flow (one above the other
in LR, side by side in TB), they become equal bands: each takes the extent of the largest along
the flow (the widest in LR, the tallest in TB), and they share a leading border. The parent's
flow is its own `direction`, else the nearest enclosing zone's, else the diagram's. One
connection between any two candidates leaves all of them as laid out, and a parent whose
children are regrouped around shared support (`supports`, `layoutRole: support`) is not banded
at all. When the canvas refits zones around their children, a band keeps its extent, in the
editor and in the published viewer, also while it is folded away and opened again. Manual
layouts are never banded; other peer groups keep ordinary graph layout or an authored
`sequence`.

A one-rank member of an automatic band (one node, or nodes side by side across the flow) beside
a peer with several ranks keeps its own extent instead of becoming an empty box, and still
keeps to the band's leading border.

### Cross-cutting bars

A zone that every part of its parent uses, such as identity, observability or governance, can
be written `layoutRole: crosscut` (DG-232). It is drawn as one bar across its parent's content
instead of as one more box beside it:

```yaml
zones:
  - id: platform
    children:
      - { id: ingest, type: service }
      - { id: process, type: service }
      - { id: serve, type: service }
      - id: identity
        layoutRole: crosscut
        crosscut: after # before | after (default)
        children: [{ id: idp, type: service }]
flows:
  - ingest -> process
  - process -> serve
  - ingest -> idp: AUTH
  - process -> idp: AUTH
  - serve -> idp: AUTH
```

- **Place.** The bar sits after the parent's other children across the parent's effective
  flow (below them in LR, to their right in TB), or before them with `crosscut: before`. Its
  extent along that flow is the content's: as wide as the content in LR, as tall in TB. When
  the canvas refits zones round their children, the bar keeps that extent, in the editor and
  in the published viewer.
- **Flows.** Two or more flows between the content and the bar, of one kind, with one label
  and in one direction, are drawn as one straight route from the content's border to the
  bar's, with one label and one arrowhead. The route is lit when a story step lights any of
  the flows; the other flows draw nothing of their own. A single flow keeps its own route.
  Focal and muted flows (`emphasis: focal`) are never lifted together, so the one route
  carries the accent its flows share. The route starts in a gap between the boxes on the
  content's border, never on a component; another route crossing it hops as anywhere else.
  Its label sits beside its line like any `beside` label (right of it in LR, above or below
  it in TB), clear of every box and zone header; only when no such place is clear does it
  fall back to centred on the route. Port dots follow the drawn route: the route has one at
  each end, and no node shows a dot where a lifted flow would have attached.
- **Plan trace.** `crosscut.before` or `crosscut.after` on the bar, `crosscut.stretched` when
  it was widened or lengthened, and `crosscut.lifted` naming every flow drawn as one route.
- **Advisory.** The layout report suggests `crosscut.candidate` (info) for a
  `layoutRole: support` zone inside a zone that every other child (two or more; notes and
  people aside) has a flow with; its patch writes `layoutRole: crosscut` and `crosscut: after`
  and removes the zone's own `supports`.
- **Visual lens.** The nodes of a crosscut zone are its control-plane band, as if they were
  listed in `visual.controlPlane`; a hidden one stays hidden.
- **Limits.** A crosscut zone sits inside a zone (not at the top level), writes no `supports`
  and is named in none, and holds zones only one level deep. A parent has at most one bar per
  side: a second `after` (or `before`) bar is an error, since the first bar's route would
  cross it. Its parent's other children are
  not regrouped by the automatic two-zone sequence or banded as peers, and compaction leaves
  the parent's stack as laid out.

### Peers and stages

`peers` on a zone states the rule for its direct child zones instead of leaving it to the
automatic one:

- `equal`: the children take one extent along the zone's flow and share a leading border,
  under any arrangement and even when a connection joins two of them. Every member is
  stretched, one-rank members too.
- `compare`: `equal`, and the children's steps line up in shared **stage columns**. A child's
  steps are its ranks along the flow; its first and last steps take the first and last
  columns, so a two-step path beside a four-step one starts and ends with it (steps between
  are spread evenly). Each column is as wide as its widest step, and no path is drawn tighter
  than its own layout had it. Every route and label is still ELK's own. When the columns
  cannot be met (a child that flows across its parent, or written stages that contradict its
  order), the zones keep plain `equal` and the plan trace says why (`stages.unmet`).
- `free`: no band; each child keeps its content-driven extent.

`stages` on a `compare` zone names its columns in order, or gives their count; `stage` on a
node of a compared child pins that node's step to a column, by number from 1 or by name.

```yaml
zones:
  - id: formulation
    title: Answer formulation
    arrangement: parallel
    align: start
    peers: compare
    stages: [context, agent, result]
    children:
      - id: structured
        arrangement: sequence
        children:
          - { id: semantic, title: Semantic layer }
          - { id: analyst, title: Analyst agent, stage: agent }
          - { id: chart, title: Chart }
      - id: unstructured
        arrangement: sequence
        children:
          - { id: retrieval, title: Retrieval }
          - { id: kb-agent, title: Knowledge agent }
```

The layout report's `peers.unequal` advisory names unconnected peers whose extents still
differ by more than 25% where no `peers` is written, and suggests `peers: compare` when each
of them is a chain of steps along the parent's flow, else `peers: equal`. The plan trace names
the rule that fired, for example `peers.equal`, `peers.compare`, `peers.default`, `peers.free`,
`peers.single-rank`, `peers.unmet`, `stages.shared`, `stages.authored`, `stages.inferred`,
`stages.unmet`.

Control, access, and network connections receive lower cycle-breaking priority than
data/request flows unless `layoutRole: primary` explicitly overrides it. Reverse arrow spelling
affects arrowheads, not the actual data progression used for ranking.

Connection names are plain text above the route. Protocol/security stay in a compact chip
centered on the route; schedules appear below. Both renderer and measurement probe use the
same bounded, symmetric annotation rows. Story-managed names retain the existing walkthrough
presentation. Routes reserve the whole annotation, including wrapped text, and can take a
clear detour when a segment cannot hold its caption.

Regression coverage: `scripts/tests/semantic-layout.test.mjs`, catalog/reference regression
suites, existing composition/routing tests, and browser inspection of the gateway and
on-premises diagrams in both directions and themes. Diagram-space sizes are independent
of viewport fit; reduced bounding-box size alone does not guarantee legibility at every zoom.

### Root stages

Root `stages` (DG-233, `docs/dialect-v0.md` §3.5) gives a whole architecture diagram stage
columns. The compiler resolves each top-level node's and zone's column from its written
`stage` or its flow rank (`src/spec/dialect/stages.ts`, sharing the `rankColumn` anchoring with
`peers: compare`) and hands it on as node data `rootStage`. The layout makes each column one
ELK partition, as acts do (`applyActPartitions`, run-elk.ts), so a column's members lie between
its neighbours along the flow. The band is computed from the laid-out nodes alone
(`src/layout/stage-band.ts`): a filled column spans its members plus the edge padding, the gap
between two filled columns is split evenly with the empty columns between them, and the band
lies `STAGE_BAND_GAP` before the content. One geometry serves the canvas and viewer layer
(`stage-band-layer.tsx`), the fit and export frame (`layoutInk`, `DRAWN`) and the layout
sketch.

Regression coverage: `scripts/tests/root-stages.test.mjs` (dialect, LR and TB geometry, written
stages, the advisory, picture parity and the RS-19 high-level reference recreated as
`workspace/examples/data-platform-stages.yaml`).

### Compaction across the flow

ELK places the nodes of a layer for straight connections, not for a small extent across the
flow: a layer of sinks fanning out of one node hangs below it in one stack, a layer that shares a
zone with a tall nested zone sits under it, and the zone grows across the flow while the room
beside its tallest layer stays empty. After ELK, Atlas compacts every container (the diagram and
each zone) across its flow (`src/layout/compaction.ts`):

- The tight stack that sets the container's extent (nodes of one layer at the layer spacing,
  a note counted with its anchor) slides toward the leading edge — up in LR, left in TB — only
  as far as its layer has room, only as far as needed to reach the next stack's end, and only
  when that is at least half a node spacing. Nothing is reordered and no node changes its
  layer. When every stack at the extent is out of room, the zones in those columns are
  compacted first (a zone is compacted only when its parent needs the room), then the parent
  looks again. A zone that shrinks keeps its position; a peer-band member keeps the band's
  extent; a zone with an arrangement or manual sizing keeps ELK's placement inside it.
- Routes follow the boxes: a route whose ends moved alike moves whole, a route with one moved
  end takes the move on its end segment (a straight route gets a step at its middle), and a
  route ELK drew round a border that moved shifts with it. ELK's own labels (`labelPlacement:
center`) are in a stack's way like nodes are, and move with the segment they sit on. Every
  touched route is checked and, where it now runs through a box or a label, drawn again by the
  repair router.
- The compacted layout stands only when it costs nothing a reader would notice: no label over a
  box or another route and no route through a box that the layout before did not have, and no
  label newly numbered unless the compaction saves at least a fifth of the extent across the
  flow. Otherwise the layout before stands.

After the compaction (and after the repair router), routes are tidied (`src/layout/route-tidy.ts`):
a detour in an orthogonal route — the up-and-down bump a flow gets when it leaves its zone
through a border port ELK ordered next to a neighbour's, a staircase in a layer gap — is replaced
by the straight segment or an L between the window's ends when that path is clear of boxes, zone
headers, foreign zones and other flows' labels, and does not run along another route. Ends keep
the direction they are left in; a route never gets longer.

The plan trace says what happened: `compaction.stack` on the container (which nodes moved how
far and why), `compaction.numbered` when a label went numbered for a large saving, and
`compaction.dropped` with the reason when the layout before stands.

Notes reserve room on the side they are drawn on only (below the anchor in LR, right of it in
TB); the anchor's handles stay at its real box, so ELK still aligns the centres of a chain.

`node scripts/layout-sketch.mjs [--dir LR|TB] [--png] files...` writes the layout report and the
SVG sketch (what `layout_report` and `diagram_render` answer) of YAML files to `/tmp/sketches`,
for looking at a layout change without a browser.

## Reading and walkthroughs

The title panel has title-only, summary and documentation states. Expanded documentation
reserves space in Fit and walkthrough framing, including connection routes. Opening it
reframes obscured content once; subsequent manual panning remains under the reader's control.
On narrow canvases the prose scrolls within a bounded panel so that the diagram and story
controls remain available. The navigation panel offers 100% actual-size reading as well as
Fit for an overview; neither changes the authored layout or its direction.

Story markers (the numbered green chips) stand clear of lines and borders
(`src/story/marker-placement.ts`): a node's or zone's markers form a row 6 px above its
left corner, and move to above-right, below, or beside it when a route, a neighbouring box or
the parent zone's header strip is in the way; a flow's marker stands beside the segment its
label sits on, across the line from the label, 6 px off the line.

Walkthrough captions use only the space required by their content, up to a scrollable maximum.
Process steps retain their authored lane/phase context and highlight connections whose two
endpoints are selected. Sequence steps retain participant context. During a Sequence
walkthrough, Full is shown as the effective mode and lens switching is unavailable; the
previous Full/Compact preference returns when the walkthrough ends. Missing explanations
are not synthesized, and the viewer does not invent reliability or transaction guarantees.

Derived Architecture Visual views follow the application's theme, preserve independent
deployment boundaries, and use directed relationships to order derived lanes. Authored
visual ordering remains authoritative. External nodes without an authored boundary are
described as outside a boundary rather than as missing ownership metadata.

Marketecture layer connections use a header gutter rather than implying attachment to a
central child. ERD rows retain both primary- and foreign-key roles; a containing schema
frame supplies the schema label without repeating it on every entity. Tree roots, branches
and leaves have distinct visual hierarchy; dependency links remain distinguishable from
parent-child connectors. These are rendering rules, not source migrations.
