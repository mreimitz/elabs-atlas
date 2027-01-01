# Atlas diagram kinds

One kind per file. Architecture is today's dialect v1 (`diagram: "1"`, no `kind:`); every other
kind is `diagram: "2"` plus `kind:`. `diagram_kinds` says which kinds Atlas draws today and lists
each kind's starters; `spec_schema { kind }` is the exact schema of a kind; `docs/dialect-v2.md`
in the Atlas repository is the full reference. Every example below validates (a test checks it).

Keys every kind shares: `title`, `description`, `documentation`, `theme`, `style`, `legend`,
`layout`, `styles`, `component`, `notes`, `story`. Never write positions: Atlas lays every kind
out (except an illustration, which places each element with `at`). `layout: manual` only lets the person reorder things in the app.

Diagram references: an element's `ref: ws/<path>` opens that diagram read-only. With
`expand: true` beside it, the diagram is drawn read-only inside the element: an architecture node
naming an architecture and a subprocess step naming a process expand inline; any other pairing
(architecture node, participant, region, tile, tree node, ERD table or view, subprocess step) draws
a frame, zoomed to fit. A process lane never expands. Expansion stops at eight reference levels and
1,000 imported elements per diagram (`expand-limit`); a frame stays collapsed under
`layout: manual` (`expand-ignored`). Never copy the referenced diagram's contents by hand.

Editing (hosted): any kind with `diagram_read`, a minimal text change, `spec_validate`, then
`diagram_write` with the `etag` and `expectedRevisionId` of that read. `compose_add_nodes` and
`compose_add_flows` (diagrams group) cover architecture only; `compose_set` with target `""`
sets top-level keys of every kind.

### Protocol connections

All kinds accept `protocol` and `protocolRef: catalog/<vendor>/<entry>` on their
connections: architecture `flows`, sequence `messages`,
marketecture `arrows`, process `next`, ERD `relations`, and tree `cross`. Tree child nodes use
these fields alongside `linkLabel` for the incoming branch; roots reject them. Process
annotation steps use them for every `at` association; regular steps use `next` instead.
Security uses `secure` (`security` on sequence messages). Verify the catalog entry's `protocol` tag. `usableIn` restricts node placement only. Explicit
protocol text wins; the catalog label is the fallback. Preserve relationship labels and metadata.
Managed saves retain immutable pins; offline viewers include protocol metadata and artwork.

## architecture

Systems, the boundaries they sit in, and what flows between them. Zones (nest with `children:`),
nodes (reference-first: `ref: catalog/<pack>/<entry>` from `find` with verb `catalog`), flows `a -> b`. The
`author-diagram` prompt has the full cheat-sheet. Technical and Visual lenses.

Flows may include `protocolRef: catalog/generic/protocols/web/https` after verifying that exact
catalog identity and its `protocol` tag. This supplies the compact protocol icon and catalog-details popover. Explicit
`protocol` text controls the displayed text (including ports and versions); if absent, the catalog
label is used. Keep `label`, `secure`, and `schedule` unchanged. A flow-level `ref` is not supported.

A zone or node (not a note) takes `fill`, a theme fill name (`accent`, `infra`, `zone-sources`, ...;
`guide` with verb `write` lists them all), and `outline: solid | dashed`. Never write a
colour (`#hex`, `rgb()`) unless the diagram's top level says `brand: off`: without it a literal is
`not-in-enum`. The text on a fill takes whichever theme ink reads better on it.
`style: { canvas: dark }` draws the diagram on the theme's dark diagram ground (zones on the zone
fill with muted frames, text and flows in the typography colour) in every lens, the viewer, exports
and embeds, whatever the app's light or dark mode. `canvas: default` (or no key) draws as before.
`canvas: none` draws no ground panel at all: the zones stand on the page or app surface. One frame
per embed: a document embed with `frame` plain or card drops the diagram's panel itself; with
`frame="none"` the diagram's own canvas is the only frame.

```yaml
diagram: "1"
title: Orders platform
direction: LR
zones:
  - id: customer
    owner: customer
    title: Customer site
    children:
      - { id: shop, title: Web shop, icon: lucide/globe }
  - id: cloud
    owner: saas
    title: Order service
    children:
      - { id: api, title: Orders API }
      - { id: db, title: Orders DB, type: datastore }
flows:
  - shop -> api: HTTPS
  - api -> db: SQL
```

## sequence

Who calls whom, in time order: a login, an OAuth or TLS handshake, an API call chain. Root keys
`participants`, `messages`, `fragments`, and `notes` in its own shape. Rejects `zones`, `nodes`,
`flows`, `direction`, `nodeStyle`, `visual`.

- `participants`: list order is column order; `type` is actor | system | service | boundary |
  control | database; `ref` works as on nodes. A participant with `ref: ws/<path>` and
  `expand: true` draws that diagram in a frame at its head, widening its column. Without the
  list, participants are inferred from the messages.
- `messages`: in time order. Sugar `a -> b: Label` (sync), `a ->> b` (async), `a --> b`
  (return), or a map with `id`, `from`, `to`, `label`, `kind`, `protocol`, `protocolRef`.
  `protocolRef` has the same catalog identity and text fallback as architecture flows.
- `fragments`: `type` alt | opt | loop | par | break | critical over a message range
  (`from`, `to`: a message id or 1-based number); `else:` lists an alt's other branches.
- Lenses: Full and Compact. Manual layout reorders participants only.

```yaml
diagram: "2"
kind: sequence
title: Sign in with a token
participants:
  - { id: user, title: Browser, type: actor }
  - { id: app, title: Web app }
  - { id: idp, title: Identity provider }
messages:
  - user -> app: Open page
  - app -> idp: Authorize
  - id: token
    from: idp
    to: app
    label: ID token
    kind: return
fragments:
  - { type: opt, title: first visit, from: 2, to: token }
```

## marketecture

A slide-style overview: portfolios, platform stacks, capability maps, a customer journey. Boxes,
no wires needed. Root keys `regions` and `arrows`. Rejects `zones`, `nodes`, `flows`,
`direction`, `nodeStyle`, `visual`.

- `regions`: top-level regions stack top to bottom. A region has `type` panel | band | column |
  row | grid | stack | hub, a `title` and `children`.
- In `children`, an entry is a region (has `type`, `title` or `children`), a tile (`label`,
  `caption`, `size` chip | tile | card | bullet, `badges`; or just a string, or `ref: catalog/…`),
  a caption (`text:`) or a badge (`badge:`).
- A region or tile with `ref: ws/<path>` opens that diagram; with `expand: true` it draws the
  diagram in a frame inside the region or tile.
- A region or tile takes `fill` (a theme fill name, never a colour) and `outline: solid | dashed`,
  as architecture zones and nodes do.
- A horizontal region (`row`, `band`, or `role: layer | platform | foundation`) with a `title`
  takes `titlePlacement: cell` to draw the title as its first, filled cell (`titleFill`, a fill
  name; `infra` when omitted) instead of a header.
- `arrows`: `a -> b: label` between region or tile ids; `a <-> b` (or `direction: both` in an
  object arrow) draws a head at each end.
- Root `legend`: `auto` draws a key of the fills and outlines used, in the sheet under the
  regions; a map `{ accent: Analytics, dashed: Optional }` keys exactly those; `none` (the
  default) draws no key.
- Lenses: Slide (16:9) and Canvas. Manual layout reorders tiles and resizes regions.
- For a deck slide or a room: `density: presentation` draws bold 26 px tile labels, 18 px captions
  and bold uppercase region titles in framed tiles that fill their cells (pillar tiles fill their
  column); `bullet` items stay left-aligned 18 px list lines with their dot, wrapped and never
  cut, and free `text` draws at 18 px; `style: { canvas: dark }`
  draws the dark ground, zone-filled regions, muted frames and light text and arrows.
- `style: { canvas: none }` draws no slide panel: regions stand on the page (see the one-frame
  rule under architecture).

```yaml
diagram: "2"
kind: marketecture
title: Analytics platform
regions:
  - id: outcomes
    type: row
    children:
      - id: analyze
        type: column
        title: Analyze
        children:
          - Dashboards
          - {
              label: Alerts,
              size: card,
              caption: A message when a number moves.,
            }
      - id: act
        type: column
        title: Act
        children: [Automations, Write-back]
  - id: foundation
    type: band
    title: Data foundation
    children:
      - Catalog and lineage
      - badge: Governed
arrows:
  - foundation -> outcomes: powers
```

## process

Steps and decisions, optionally in swimlanes: an approval, a hand-off between teams, an
onboarding runbook. Root keys `lanes`, `phases`, `steps`, `next`; keeps `direction` (TB unless
written). Rejects `zones`, `nodes`, `flows`, `nodeStyle`, `visual`.

- `lanes`: one per role or team (`id`, `title`, `ref: catalog/…` for a persona). With lanes,
  every step names its `lane`.
- `phases`: optional bands across the lanes, in flow order.
- `steps`: `type` start | end | task (default) | decision | gateway | document | data | event |
  annotation | subprocess. A subprocess may `ref: ws/<path>` a diagram; with `expand: true` a
  process expands inline and any other kind is drawn in a frame inside the step. A lane's
  `ws/` ref only opens its diagram; `expand` on a lane is the `expand-lane` warning.
- `next`: `a -> b` or `a -> b: Yes` (a decision's branch label), or a map with `condition`,
  `default`.
- One picture, no lenses. No dragging yet.

```yaml
diagram: "2"
kind: process
title: Expense approval
lanes:
  - { id: employee, title: Employee }
  - { id: manager, title: Manager }
steps:
  - { id: submit, type: start, title: Submit claim, lane: employee }
  - { id: check, type: decision, title: Under 500?, lane: manager }
  - { id: approve, title: Approve, lane: manager }
  - { id: review, title: Finance review, lane: manager }
  - { id: paid, type: end, title: Paid, lane: employee }
next:
  - submit -> check
  - check -> approve: Yes
  - check -> review: No
  - review -> approve
  - approve -> paid
```

## tree

A hierarchy or breakdown: a capability map, a work breakdown, an org chart, a mind map. Atlas
draws it as a tidy tree (one layer per depth, top to bottom or left to right) or as a radial mind
map around the root; cross links are dashed and never move a node. A story step that names a node
frames that node's whole subtree. A node with `ref: ws/<path>` opens that diagram read-only;
with `expand: true` it draws that diagram in a frame inside the node.

- `nodes`: roots; each node is a string (its title) or a map with `id`, `title`, `description`,
  `icon`, `ref`, `children`. Ids are derived from titles when not written (`Data integration` →
  `data-integration`).
- `cross`: extra links `a -> b: label`, drawn dashed, never moving anything.
- `variant`: tidy (default) or radial (a mind map). `direction`: TB (default) or LR.
- Rejects `zones`, `flows`, `nodeStyle`, `visual`.

```yaml
diagram: "2"
kind: tree
title: Release breakdown
nodes:
  - title: Ship the release
    children:
      - title: Build
        children: [Compile, Package]
      - Test
      - Publish
cross:
  - test -> publish: gates
```

## erd

Tables, views, columns and the relations between them: {{pack:erdSubject}}.
Atlas draws it: entity cards with their column rows and relations with crow's-foot ends on the
rows; the reader switches between all columns, keys and names. Keys: `entities` and `views` (`name`, optional `schema`, `rows`, `{{pack:hintsKey}}`,
`columns`), `schemas` (`name`, `title`), `relations`, plus `direction` (`LR` or `TB`), `detail`
(`columns`, `keys` or `names`) and `arrangement` (`layered`, `stress` or `star`, with `center`
naming the middle entity). Do not write `zones`, `nodes` or `flows`.

- A table or view with `ref: ws/<path>` opens that diagram; with `expand: true` it draws the
  diagram in a frame below its columns.
- A column is the string `name [type] [pk] [fk] [nullable] [pii]`, or a mapping (`name`, `type`,
  `pk`, `fk`, `nullable`, `pii`, `description`) when a name has spaces. Several `pk` columns are a
  composite key.
- A relation is `from.column -> to.column: cardinality` (the `from` side holds the foreign key);
  the default is `many-one`. A cardinality is `<from>-<to>` of `one`, `many`, `zero-one`,
  `zero-many` (`zero-many-one`). Add `identifying: true` or `label:` in the mapping form.
- Entity ids come from the name (`order_lines` is `order-lines`); a relation end may use the id
  or the exact name.
- `{{pack:hintsKey}}:` on an entity holds hints: `role` (`fact` or `dimension`), `source`, `synthetic-key`,
  `link-table`, `data-island`.
- {{pack:erdImport}}

```yaml
diagram: "2"
kind: erd
title: Order to cash
schemas:
  - { name: sales, title: Sales }
entities:
  - name: customers
    schema: sales
    {{pack:hintsKey}}: { role: dimension }
    columns: [id uuid pk, name text, email text pii nullable]
  - name: orders
    schema: sales
    {{pack:hintsKey}}: { role: fact }
    columns: [id uuid pk, customer_id uuid fk, ordered_at timestamptz]
relations:
  - orders.customer_id -> customers.id: many-one
```

## illustration

A whitepaper figure in the brand line style: tiles, stacks of layers, rings, cylinders and arrows
on a sheet, drawn in the six brand colours and two line weights. Nothing is laid out: each
element is placed with `at: [x, y]` in pixels on the 8 px grid (an off-grid value is a warning
naming the nearest grid point). Build it from text; it is never generated from another diagram.

`projection: iso` draws the same vocabulary isometrically: `at` is a cell `[col, row, level]` in
whole numbers (a cell is 32 px, a level 16 px; col runs down-right, row down-left, level up), and
sizes are whole cells (`[w, d]`; a screen `[w cells, h levels]`; a cube one number). An element's
level is the height it stands on, so a prop on a level-0 slab is at level 0. A stack's `gap` is in
levels. Depth order is computed; `region` is refused (draw the area as a slab).

- `elements`: each has `id`, `type` and `at`. Types: `tile` (`label`, `icon`, `ref`, `art`,
  `caption`, `size`), `caption`, `badge`, `region`, `slab`, `stack` (`layers`), `card`, `screen`,
  `cube`, `cylinder`, `disc-stack`, `hexagon`, `ring` (`segments`), `label` and `leader`; each
  type reads only its own keys. Iso adds `block` (a solid box: `size: [w, d]`, `height`,
  `rounded`), `panel` (an upright board: `size: [w cells, h levels]`, `facing: left | right`,
  `lift`), `pipe` (`path` of two or more cells, each leg along one axis; no `at`) and `cone`
  (`radius`, `top`, `height`).
- Iso face details: `block`, `slab` and `cube` take `details: { top, left, right }` (a
  `cylinder` its top only), a `panel` one list on its front. Each detail is one preset: `text`,
  `bars`, `spark`, `grille`, `ports`, `led`, `screen` or `icon`, placed in whole pixels on the
  face; the only colour choice is `accent`. A detail outside its face is a warning and is drawn
  where written.
- Iso `scene: { grid, float, plinth }` draws the floor grid, then the figure as one floating
  group. `grid` and `float` default to true; there is no plinth unless the file asks
  (`plinth: true` fits one, `{ at, size, height }` places it, its `at` level its top).
- `arrows`: `a -> b`, `a <- b`, `a <-> b`, or a mapping with `line: solid | double | dashed |
dotted`, `head`, `label`, `route`.
- `emphasis: subject` on at most one element. There is no colour or stroke key.
- Whitepaper line figures (DG-179): a tile with `frame: none` and `label: ""` is its icon alone
  filling its box (96×48 for a row of three bare icons); a `card` or `hexagon` with
  `fill: accent | accent-2 | ink` is a solid box with paper text; a caption inside a paper card
  on a dark figure keeps the ink colour. `caption` and `label` take `strong: true`, `small: true`
  and `width` (wrap); a `leader` takes `width`. A `ring` with `line: dashed` is a lifecycle wheel
  (dashed arcs with arrowheads, the icon on the ring, the label beyond). Icons are
  `{{pack:illustrationIconSet}}/<name>`; the pack converts `<use>`-based icons too.
- For a document figure keep the sheet compact (352 px for a column, 560 px for a page width):
  the document scales the whole figure to its slot and small labels shrink with it. Check it in
  the document's page view, not only on the canvas.
- Story steps target an element id, an arrow id, or `<element>#<part>` (a stack layer or ring
  segment).
- Rejects `zones`, `nodes`, `flows`, `direction`, `nodeStyle`, `visual`.

```yaml
diagram: "2"
kind: illustration
projection: flat
title: One platform
elements:
  - {
      id: hub,
      type: tile,
      label: Platform,
      {{pack:illustrationIconHub}}
      at: [176, 0],
      emphasis: subject,
    }
  - { id: apps, type: tile, label: Apps, {{pack:illustrationIconApps}}at: [0, 160] }
  - {
      id: data,
      type: tile,
      label: Data,
      {{pack:illustrationIconData}}
      at: [352, 160],
    }
arrows:
  - hub -> apps
  - hub -> data
```

### Free drawing (DG-183)

When the figure needs shapes the element types cannot make, or motion, write the whole drawing
yourself: `svg: |` holds one `<svg>` with a `viewBox`, and `parts` documents its parts. `svg` is
never combined with `elements`, `arrows`, `projection` or `scene`. `guide` (verb `write`, kind
`illustration`) has the full rules and `drawingExample`.

- Every part you want to hover, document or show in a story is an element with
  `data-part="<id>"` (a letter, then up to 63 letters, digits, `_` or `-`). `parts:
{ <id>: { title, documentation } }` gives it a hover card; `documentation` is Markdown. Story
  `targets`, `callouts` and `notes` name these ids, and a step also lights the parts drawn inside
  the one it names.
- Paint with `var(--ink | ink-faint | paper | wash | shade | accent | accent-2)` so the drawing
  follows the light and dark theme. A line figure (profile `atlas-line/1`) may also use the line
  tones `var(--ink-edge)` for its silhouette, `var(--ink-mid)` for an inner line and
  `var(--ink-mark)` for a flat mark or dashed guide, and `var(--accent-side)` for the side faces
  of a solid accent hero: eleven tokens in all. `data-hover` (`lift | tint | glow | float | none`) sets a
  part's hover.
- Motion Atlas plays: `data-motion="draw"` (draw the line on at load), `"flow"` (dashes run
  along it), `"pulse"` (a light pulses); combine them, as `"draw flow"`. The drawing may also
  carry its own `animate`, `animateTransform`, `animateMotion` and one `<style>` with
  `@keyframes`. All motion stops for reduced motion and in print, so the figure must read at rest.
- Refused: script, event attributes, links, images, `foreignObject`, external or `data:` URLs and
  `set`. A refused drawing is one `bad-svg` error whose line and column point where the check stopped;
  fix it and validate again before saving.
- In this repository the illustration kit can build the drawing and write the whole file
  (`illustrationFile`); see `.claude/skills/atlas-illustration`.

```yaml
diagram: "2"
kind: illustration
title: Event pipeline
svg: |
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 160">
    <g data-part="sources" data-hover="lift">
      <rect x="16" y="40" width="112" height="80" rx="8" fill="var(--paper)" stroke="var(--ink)"/>
      <text x="72" y="84" text-anchor="middle" font-size="14" fill="var(--ink)">Sources</text>
    </g>
    <path data-part="stream" data-motion="draw flow" d="M128 80 H256" stroke="var(--accent)"
      stroke-width="1.5" stroke-dasharray="6 6" fill="none"/>
    <g data-part="processor" data-hover="glow">
      <rect x="256" y="40" width="128" height="80" rx="8" fill="var(--wash)" stroke="var(--ink)"/>
      <circle data-part="status" data-motion="pulse" cx="368" cy="56" r="5" fill="var(--accent)"/>
    </g>
  </svg>
parts:
  sources:
    { title: Sources, documentation: Applications emit **change events**. }
  processor:
    {
      title: Processor,
      documentation: Filters and joins events as they arrive.,
    }
story:
  steps:
    - { title: Capture, targets: [sources, stream] }
    - {
        title: Process,
        targets: [processor],
        callouts: [{ at: status, text: Pulses while events flow. }],
      }
```
