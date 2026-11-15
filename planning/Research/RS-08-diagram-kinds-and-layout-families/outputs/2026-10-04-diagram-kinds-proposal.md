---
type: "Research Output"
title: "Diagram kinds and layout families — design proposal"
description: "Research output of RS-08: Diagram kinds and layout families."
tags: ["research", "RS-08"]
timestamp: "2026-10-06T13:58:02Z"
status: "final"
---

# Diagram kinds and layout families — design proposal

Status: accepted by the owner on 2026-10-04 (decisions in §10); allocated as DG-91…DG-96 in the V2 backlog. Nothing here is implemented. Internal V1 (the managed
platform) keeps priority; this design is the V2 authoring track and must not enter a V1
dependency chain (see `planning/Roadmap/plans/current.md`).

## 1. Diagnosis

Atlas authors exactly one kind of picture: a graph of zones, nodes and flows laid out by ELK
layered (`src/layout/run-elk.ts`, `semantic-layout.ts`). Everything else is built on top of
that single graph:

- The **visual lens** (`src/visual/lane-layout.ts`, `derive-visual.ts`) already contains a
  second, hand-written layout engine — fixed lanes, boxes, slots, control-plane band,
  deterministic text measurement. It is a marketecture engine, but it can only be *derived*
  from a technical diagram, never authored directly, and its lane vocabulary is fixed
  (`sources | customer-managed | customer-vpc | vendor-cloud | targets`).
- **Components** (`docs/component-lifecycle.md`) are architecture diagrams with a
  `component:` block. A reference collapses into one composite node and can expand inline.
  There is no way to put a component on an overview that is not itself a technical graph.
- **New diagram / New component / From template** create a blank or copied YAML with no
  choice of what kind of picture it will be (`src/home/browser-toolbar-controls.tsx`,
  `start-from.tsx`).
- The **catalog** knows products (icon entries) and preset nodes (parts) with six node kinds
  (`service | actor | datastore | queue | external | note`). It has no vocabulary for a
  decision, a lifeline message, a table column or a capability tile.

The pictures the owner needs to produce (attached references, 2026-10-04) fall into five
families that one layered graph cannot express:

| Reference picture                                            | What the layout really is                                                                                       |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| "AI Foundation → Access → Analyze / Answer / Act"            | Nested panels and bands; a chevron row of three columns; bullet lists inside; one framework bar underneath      |
| "Data Integration / Analytics / Foundational services"       | Stacked bands; each band a grid of icon tiles; a connectivity strip at the bottom; **no edges at all**          |
| "Answers Assistant / Agentic architecture → MCP → ecosystems"     | Left panel stack, a hub node, right stack of three panels; a handful of straight connectors                     |
| Sales hand-off flowchart                                     | Top-down flowchart with decision diamonds, labelled Yes/No branches and merges                                  |
| Data-model viewer (elabs-ai.com block)                       | Entity–relationship diagram: tables with column rows, foreign-key edges with crow's-foot ends attached to rows  |
| "How HTTPS works" (requested)                                | Sequence diagram: participants on the x-axis, time on the y-axis, ordered messages, activations, alt/loop boxes |

Three of the five are **not graph layouts**. Marketecture is a box model (containers with a
direction, gap, alignment and weights — the same problem CSS flexbox/grid solves). A sequence
diagram is a fixed two-axis grid. Only process, ERD and tree are graph problems, and they
need different graph algorithms or different constraints than the architecture kind.

## 2. Decision in one paragraph

Keep **one file format, one workspace, one component model, one renderer** and add a root
`kind:` key. Each kind brings its own small entity vocabulary (validated by the existing
dialect machinery), its own **layout family** (chosen from a registry, not always ELK) and its
own node/edge React components, and compiles into the same scene graph the canvas, story,
export, legend, references and MCP tools already consume. The visual lens is re-founded on
the marketecture layout family instead of keeping a private engine. A single **Create dialog**
replaces the three "New …" entries: pick a kind from illustrated cards, give it a name and
description, choose where it lives (diagram, component or template) and an optional starter.

## 3. Kind model

### 3.1 Root key and compatibility

```yaml
diagram: "2"            # dialect v2 = v1 + kind-specific vocabularies
kind: marketecture       # architecture | marketecture | process | sequence | erd | tree
title: the organization AI platform
description: One sentence under the title.
```

- `kind` defaults to `architecture`. Every v0/v1 file compiles unchanged (N3 compatibility);
  `pnpm dialect:upgrade` can write `kind: architecture` explicitly but never has to.
- The JSON schema becomes `oneOf` discriminated by `kind`, so Monaco completion shows only
  that kind's keys. Shared root keys stay valid for every kind: `title`, `description`,
  `theme`, `legend`, `layout: auto | manual`, `notes`, `styles`, `documentation`, `story`,
  `component`, `docs`/`status` on elements, `ref` on elements that may carry identity.
- `direction` keeps its meaning where a flow axis exists (architecture, process, tree) and is
  rejected with `not-for-kind` where it does not (sequence, marketecture).

### 3.2 Per-kind vocabulary (the "spine" each kind adds)

Each kind defines containers, leaves and links. Everything below is data; the existing
normalize/validate pipeline gains one table per kind.

| Kind              | Containers                                                                               | Leaves                                                                                                                 | Links                                                                                                   |
| ----------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| **architecture**  | `zones` (kind × owner × provider)                                                        | `nodes` (service, actor, datastore, queue, external, note)                                                             | `flows` with protocol/security/schedule/step — unchanged                                                |
| **marketecture**  | `regions`: `panel`, `band`, `column`, `row`, `grid`, `stack`, `hub` — nestable           | `tiles` (icon + label + optional caption; sizes `chip`, `tile`, `card`, `bullet`), `captions`, `badges`                | `arrows` (optional, region/tile to region/tile), `chevron` on a `row`                                   |
| **process**       | `lanes` (actor/role swimlanes, optional `phases` as perpendicular bands), `subprocess`   | `steps`: `start`, `end`, `task`, `decision`, `gateway` (parallel/exclusive), `document`, `data`, `event`, `annotation` | `next` edges with `label` (Yes/No), `condition`, `default`                                              |
| **sequence**      | `fragments`: `alt`, `opt`, `loop`, `par`, `break`, `critical` (nestable, span messages) | `participants` with stereotype `actor`, `system`, `service`, `boundary`, `control`, `database`; `notes` over/left/right | `messages`: `sync`, `async`, `return`, `self`, `create`, `destroy`; `activate`/`deactivate` implicit    |
| **erd**           | `schemas` (groups), optional `subject areas`                                             | `entities` with `columns` (`pk`, `fk`, `nullable`, `pii`, `type`), `views`                                             | `relations` with cardinality `one`, `many`, `zero-one`, `zero-many` per end, `identifying` flag         |
| **tree** (bonus)  | none                                                                                     | `nodes` with `children` (decomposition, org, capability, taxonomy, mind map)                                           | parent → child implied; optional `cross` links drawn as dashed                                          |

The sugar style stays consistent with today's `a -> b: label`: sequence messages are written
`client -> server: ClientHello`, process edges `check -> ship: Yes`, relations
`orders.customer_id -> customers.id: many-one`, marketecture arrows `foundation -> access`.

The organization-specific needs inside the vocabularies, not new kinds: ERD gets `org:` hints
(synthetic key, link table, data island, QVD/source lineage, fact/dimension role) so a data
model imported from an app via the vendor's MCP server (`org_get_data_model`) renders as the modeller
sees it; marketecture `tile` and `band` accept `catalog/` references so the organization capability
tiles carry curated names, icons and one-liners.

### 3.3 Why not the alternatives

- *Separate file types per kind* fragments the workspace tree, search, thumbnails, history,
  references, MCP tools and exports; everything that makes Atlas a library would need five
  copies. Rejected.
- *Everything as zones/nodes/flows plus layout hints* keeps one vocabulary but makes a lifeline
  message or a table column a "node", which breaks validation, inspector forms, catalog
  precedence and the semantic layout roles that RS-06 just made meaningful. Rejected.
- *One kind per file* (no mixing kinds in one canvas) is accepted on purpose. Mixing happens
  through **references** (§5), which is what the component model is for.

## 4. Layout families

A `LayoutFamily` registry (`src/layout/families/`) replaces the single ELK path:

```ts
interface LayoutFamily {
  id: "layered" | "lane-grid" | "sequence" | "swimlane-layered" | "tree" | "radial";
  measure(scene, probe): SizeMap;          // reuses measure-probe.ts
  layout(scene, sizes, options): Geometry; // positions + container rects
  route(scene, geometry): Routes;          // edge paths, label anchors
  manual: "free" | "reorder" | "none";     // what dragging may change under layout: manual
  axes: { direction?: boolean };           // whether LR/TB applies
}
```

| Kind          | Family                    | Engine                                                                          | Notes                                                                                                                                                                                                                                      |
| ------------- | ------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| architecture  | `layered`                 | ELK layered (unchanged)                                                         | Keeps semantic roles, supports, arrangements, zone folds, manual positions.                                                                                                                                                                 |
| marketecture  | `lane-grid` (new)         | In-house box model, ~600 lines; **not ELK**                                     | Bottom-up intrinsic sizes → top-down flex/grid distribution → absolute rects. Arrows are straight or single-bend orthogonal between nearest region sides. Manual = reorder tiles and resize weights; free xy only as an explicit escape hatch. |
| visual lens   | `lane-grid`               | Same engine, fed by `derive-visual.ts`                                          | The five fixed lane roles become a generated `row` of `column` regions. Removes the private engine; the lens gains every marketecture feature for free, and "Promote lens to marketecture diagram" can materialise the YAML.                 |
| process       | `swimlane-layered` (new)  | ELK layered for ranking + in-house lane banding + ELK `INTERACTIVE` re-route    | Lanes are perpendicular to the flow axis, which ELK partitioning cannot express. Pass 1: layered on the whole graph with `considerModelOrder` so authored order survives. Pass 2: group each layer by lane, assign lane bands, fix positions, re-run ELK in interactive mode for orthogonal routes and label placement. Without lanes it is plain layered TB. |
| sequence      | `sequence` (new)          | In-house deterministic grid, ~400 lines; **not ELK** (elkjs ships no sequence algorithm) | x = participant order (authored, else first appearance), column width from the widest message label it touches; y = cumulative message rows; activations from sync/return pairs; fragments pad their span; self-messages add height. Manual = reorder participants only. Long sequences page onto sheets. |
| erd           | `layered` with ports      | ELK layered, `portConstraints: FIXED_SIDE`, orthogonal routing; `stress` as an alternative for large schemas | Each FK column is a port on its row so crow's-foot edges attach to the right line, as the DataModelViewer block already draws. Star/snowflake preset uses `concentric` from `@elabs-ai/components-flow` with the fact table as `centerId`. View modes (all columns / keys only / names only) change node heights and re-layout. |
| tree          | `tree`                    | d3-hierarchy tidy tree (tiny) or ELK `mrtree`; `radial` variant for mind maps   | Cheap once the registry exists; useful for decomposition and capability trees.                                                                                                                                                             |

Where ELK is appropriate: anything with real edges and ranks (architecture, process, ERD,
lineage, state machines, tree). Where it is not: authored box models (marketecture) and
fixed two-axis grids (sequence/timeline). ELK's `box`/`rectpacking` algorithms were
considered for marketecture and rejected: they optimise area and ignore authored order,
which is the whole point of a marketecture slide. No new heavy dependency is needed; the
only addition is `d3-hierarchy` if the tree kind is built.

Shared across families: the measurement probe, text-width estimates, sheet/scale
calculation, title block, legend builder (per-kind legend entries), route labels, story
camera, geometry checks (`check-visual-geometry.ts` generalised to any family), thumbnails
and SVG/PNG/PDF export. Each family declares what `layout: manual` may change, so manual
layout never turns a sequence diagram into free-floating boxes.

## 5. Components and references across kinds

This is where "component logic actually works": the overview is a marketecture, the tiles
are components, the technical diagram is the deep view.

Three reference behaviours, decided by the kind of the referencing element and the kind of
the referenced document:

| Behaviour            | Allowed when                                                                                     | What the user sees                                                                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Inline expansion** | Same kind, and the kind supports nesting (architecture → architecture; process → subprocess)     | Existing `expand: true` behaviour, read-only imported contents                                                                                     |
| **Drill-in**         | Any kind → any kind, on an element that can carry identity (tile, step, participant, entity)     | Collapsed card with the component's icon, title, description and kind badge; double-click / Enter opens it in the read-only nested canvas with breadcrumbs — the existing `&into=` route |
| **Identity only**    | Element → catalog entry                                                                          | Supplies title, icon, subtitle, badges, description exactly as today's `SUPPLIED_KEYS` precedence                                                  |

Rules: a component declares its kind in `component.kind` (projected from the root `kind`);
publishing is unchanged; a reference never changes the host diagram's layout family; a cycle
across kinds is still a cycle. The replacement review (`component_replacements`) matches
tiles and steps by the same name/icon heuristics it uses for nodes today.

Consequence for the visual lens: because the lens is now a lane-grid document whose boxes
hold member ids, "Promote lens to marketecture" writes a real marketecture diagram whose
tiles reference the original architecture as drill-ins. That gives presales the slide and
the engineer the truth, linked.

## 6. The Create dialog

One dialog, opened from **New** (home toolbar), the tree context menu and the empty state,
replacing the three bare menu items.

```
┌─ Create ──────────────────────────────────────────────────────────────────────────┐
│  What are you making?                                                              │
│  ┌─────────┐ ┌─────────┐ ┌─────────┐ ┌─────────┐ ┌─────────┐ ┌─────────┐          │
│  │ illustr.│ │ illustr.│ │ illustr.│ │ illustr.│ │ illustr.│ │ illustr.│          │
│  │Architec-│ │Market-  │ │Process  │ │Sequence │ │Data     │ │Tree     │          │
│  │ture     │ │ecture   │ │         │ │         │ │model    │ │         │          │
│  │Systems, │ │Panels & │ │Steps &  │ │Who calls│ │Tables & │ │Hierarchy│          │
│  │zones,   │ │tiles,   │ │decisions│ │whom, in │ │relations│ │& break- │          │
│  │flows    │ │no wires │ │in lanes │ │order    │ │         │ │down     │          │
│  └─────────┘ └─────────┘ └─────────┘ └─────────┘ └─────────┘ └─────────┘          │
│                                                                                    │
│  Name          [ the organization AI platform overview                     ]                   │
│  Description   [ One sentence shown under the title            ]                   │
│  Save as       (•) Diagram   ( ) Component   ( ) Template      Folder [examples ▾] │
│  Start from    (•) Blank   ( ) Stack   ( ) Pillars   ( ) Hub   ( ) Capability map  │
│                                                                                    │
│                                                   [ Cancel ]  [ Create and open ]  │
└────────────────────────────────────────────────────────────────────────────────────┘
```

- **Kind cards** carry a small brand-style line illustration (built with the
  `org-web-illustration` skill, tokens only, light and dark), the kind name, a one-line
  "best for" and a hover preview of a real example from `workspace/examples/`. Arrow keys
  move between cards; the selected card is announced (N11).
- **Name and description** are written as `title:` and `description:` and give the file its
  name (`createUniqueFile` keeps the never-overwrite rule). The description is the sentence
  the title block and exports already show.
- **Save as** is the *role*, not the kind: Diagram (chosen folder), Component (`components/`
  plus `component:` block, the existing create route), Template (`templates/`). "New
  component" therefore becomes the same dialog with the role preselected.
- **Start from** lists starters *for the chosen kind*: marketecture `Stack`, `Pillars`,
  `Hub`, `Capability map`, `Journey` (chevron row); process `Blank`, `With swimlanes`,
  `Approval`; sequence `Blank`, `Request/response`, `HTTPS handshake`, `OAuth code flow`;
  ERD `Blank`, `Star schema`, **`From the organization app`** (calls the vendor's MCP server data model and writes
  entities, keys and synthetic keys); tree `Blank`, `Capability tree`. Starters are ordinary
  YAML under `workspace/starters/<kind>/`, so the MCP `diagram_create` gets a `kind` and
  `starter` parameter and an LLM session can use the same entry point.
- Templates (`From template`) stay as they are: a template already has a kind.

## 7. Catalog additions

The catalog stays a catalog of *identities* (names, icons, one-liners, docs). Shapes belong
to the dialect vocabularies, not to the catalog. What the new kinds need from the catalog:

1. **`usableIn` facet** on entries and parts (default: all kinds). Lets the editor's
   suggestion list and the palette show capability tiles in a marketecture and protocols on a
   sequence message without showing lifelines in an architecture.
2. **`catalog/parts/<org>-capabilities.yaml`** — the tile vocabulary from the reference
   marketectures as curated parts: *Analyze / Answer / Act* capabilities (in-memory models,
   analytics apps, visualisation & discovery, advanced/predictive analytics, Gen AI
   assistants, natural-language query, unstructured search, AI monitoring, alerting,
   automation, reporting, mobile, embedded), *foundational services* (catalog & lineage, AI,
   associative engine, orchestration, governance & security, reporting collaboration,
   developer API), *agentic framework* (analytics engine, knowledge bases, machine learning,
   workflow automation, APIs, MCP), *agents* (data pipeline, governance, data product,
   analytics, knowledge, discovery, helper), each with `tile: { short, caption }` so a tile
   can show the short label and the card can show the sentence.
3. **`catalog/parts/connectivity.yaml`** — the universal-connectivity strip: RDBMS, data
   warehouse, data lake, SAP, SaaS, apps, mainframe, stream, files, and the target list
   (the organization, Iceberg, database, lakehouse, warehouse, streaming, vector, file). Generic icons,
   vendor-neutral.
4. **Protocols promoted** from `kind: note` in `parts/generic.yaml` to a real `protocol`
   kind with `usableIn: [architecture, sequence]`: TLS 1.3, HTTP/1.1, HTTP/2, WebSocket,
   gRPC, OAuth 2.0 / OIDC, SAML, JWT, ODBC/JDBC, QIX Engine API, REST, SSE, MCP. A sequence
   message with `protocol:` draws the same chip the architecture flow draws today.
5. **Personas** already exist (users, business user, data engineer, administrator, external
   partner); add `developer`, `data steward`, `executive`, `support engineer` for process
   lanes and sequence actors, with `layoutRole` left unset for non-architecture use.
6. **Folders** (`catalog/.folders.yaml`): add *Capabilities*, *Connectivity*, *Protocols*,
   *Personas* so the catalog shelves (DG-84) can show them as their own shelf.
7. **Catalog entry pages** gain a "Use in" row showing which kinds can place the entry and a
   per-kind snippet (`entry-snippet.ts` learns tile, step, participant and entity forms).

Nothing in the catalog becomes a shape library: a decision diamond is `type: decision` in a
process diagram, never a catalog item, exactly as `type: actor` is today.

## 8. Shared surfaces that need kind awareness

- **Lenses**: Technical/Visual only exist for architecture. Sequence offers *Compact*
  (collapse returns and activations); ERD offers *All columns / Keys / Names*; marketecture
  offers *Slide* (16:9 sheet fit) and *Canvas*. The lens control reads the kind.
- **Stories**: sequence messages and process edges are natural steps; the implicit
  walkthrough (`step:` order) applies to them unchanged. Marketecture stories highlight
  regions.
- **Legend**: per kind — owners/providers/edges for architecture, lanes for process,
  message kinds for sequence, cardinality for ERD, tile categories for marketecture.
- **Inspector and inline edit**: field tables come from the kind's definitions; the existing
  definition-driven forms need no new form code, only new tables.
- **MCP**: `spec_schema(kind)`, `spec_validate`, `diagram_create(kind, starter)`,
  `compose_add_*` accept the kind's element names; `catalog_search(usableIn)`.
- **Export**: one path; marketecture exports at slide ratio by default. PPTX stays V2
  (DG-40), but the marketecture kind is exactly the input an editable PPTX export wants.
- **Search index, thumbnails, history, references, permissions**: unchanged; they operate
  on files.

## 9. Delivery phasing (candidate roadmap items, not yet allocated)

Order set by the owner on 2026-10-04: sequence first (TLS, HTTPS and authentication flows), then marketecture, process, ERD, tree. Each item is independently
shippable behind `kind:`; the architecture kind never changes behaviour.

| Item                                               | Scope                                                                                                                                          | Depends on | Order |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ----- |
| [DG-91](../../../Roadmap/completed/DG-91-diagram-kind-spine/item.md) | **Kind spine**: `kind` key, dialect v2 schema `oneOf`, `LayoutFamily` registry with the existing ELK path registered, kind-aware lens/legend/export switches, Create dialog with illustrations, `diagram_create(kind, starter)`, starters folder | DG-83      | 1     |
| [DG-92](../../../Roadmap/completed/DG-92-sequence-kind/item.md)      | **Sequence kind** (`sequence` family), fragments, protocol chips, HTTPS/OAuth starters                                                           | DG-91      | 2     |
| [DG-93](../../../Roadmap/completed/DG-93-marketecture-kind/item.md)  | **Marketecture kind + lane-grid family**, visual lens re-founded on it, "Promote lens", drill-in references, `org-capabilities` and `connectivity` parts, `usableIn` facet | DG-91      | 3     |
| [DG-94](../../../Roadmap/completed/DG-94-process-kind/item.md)       | **Process kind** with swimlanes (`swimlane-layered`), decision/gateway shapes, subprocess drill-in                                               | DG-91      | 4     |
| [DG-95](../../../Roadmap/completed/DG-95-erd-kind/item.md)           | **ERD kind**: ports on columns, crow's-foot edges from `@elabs-ai/components-data`, view modes, star-schema preset, *From the organization app* starter via the vendor's MCP server | DG-91      | 5     |
| [DG-96](../../../Roadmap/completed/DG-96-tree-kind/item.md)          | **Tree kind** (optional): tidy tree and radial variants                                                                                         | DG-91      | 6     |

All are V2 by the current roadmap boundary. DG-91 is the only one with cross-cutting risk
(schema discriminator, registry refactor of `use-diagram-layout.ts`); the kind items are
additive.

## 10. Owner decisions — 2026-10-04

1. **Kind names**: `architecture, marketecture, process, sequence, erd, tree` as the YAML values; the dialog may show friendlier labels.
2. **Marketecture manual layout**: reorder tiles and resize region weights only; no free xy.
3. **Visual lens**: re-founded on the lane-grid family inside DG-93.
4. **ERD nodes**: consume the published `@elabs-ai/components-data` API (N10 satisfied by using the published surface; gaps go through `src/compat/`).
5. **Allocation**: all six allocated now into the V2 backlog as DG-91…DG-96, none in the V1 chain.
6. **Delivery order after the spine**: sequence → marketecture → process → ERD → tree.
7. **Starters**: kind-specific starters include MCP-driven ones such as *From the organization app*; Atlas still calls no model.

# Citations

- `docs/layout-composition.md`, `docs/dialect-v0.md`, `docs/dialect-v1.md`,
  `docs/component-lifecycle.md` — current behaviour.
- `src/visual/lane-layout.ts`, `src/visual/visual-model.ts`, `src/layout/`, `src/home/start-from.tsx`,
  `src/home/browser-toolbar-controls.tsx`, `catalog/README.md`, `catalog/parts/generic.yaml` — code read for the diagnosis.
- `node_modules/@elabs-ai/components-flow/dist/index.d.ts` — `layoutGraph` algorithms
  (`concentric | force | layered-lr | layered-tb | grid`) available from brand-ui.
- Owner's reference pictures, 2026-10-04 (the organization AI foundation marketecture, organization platform
  marketecture, Answers Assistant/MCP ecosystem, sales hand-off flowchart) and the Data Model
  Viewer block at elabs-ai.com.
- RS-04 visual lens concept and RS-06 semantic layout proposal — prior decisions this builds on.
