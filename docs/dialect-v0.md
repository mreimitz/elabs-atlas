# Architecture diagram dialect v0 — reference

The YAML an author (or an LLM) writes to describe an architecture diagram. Source of the rules:
plan §4 (`2026-09-26-plan.md`), decisions D1, D11, D12 and §11. Code: `src/spec/dialect/`
(React-free). Fixtures: `src/spec/dialect/__fixtures__/`, checked live at `#spec-check`.

## 1. Overview

**Two layers (plan D1).** This dialect is the architecture layer: it knows zones, owners,
providers, icon names and the `a -> b: label` sugar. A later step (DG-10) compiles it into the
generic FlowSpec v1, which then becomes React Flow nodes and edges. The dialect never carries
code: every value is data.

**Pipeline.** `checkArchYaml(text, iconNames)` (`index.ts`) runs three stages and returns
`{ ast, issues, ok }`:

1. `parseArchYaml` (`parse.ts`) — the `yaml` package parses the text, keeping every value's
   and key's source offsets (the source map). YAML errors stop here.
2. `normalizeArch` (`normalize.ts`) — field checks against the entity definitions (ui
   definition base), sugar expansion (flow shorthand, `children:` → `parent`), defaults.
3. `validateArch` (`validate.ts`) — cross-reference checks (ids, parents, endpoints, classes,
   icons, providers, notes).

Every issue has a `path` (`zones[0].children[1].id`), a `code`, a `message`, a `severity`
(`error`, `warning`, `info`) and a 1-based `range` (Monaco-ready). `ok` is `false` when any
issue is an `error`. `ast` is `null` only when the text is not a diagram at all (YAML error,
no `diagram:` key, wrong version).

**The file.** Line 1 is the schema modeline, so any editor with the YAML language server gets
autocomplete and structural checks; then `diagram: "0"`:

```yaml
# yaml-language-server: $schema=./schema/arch-diagram.v0.schema.json
diagram: "0"
title: Snowflake with a customer-hosted gateway
zones:
  - id: customer
    owner: customer
    children:
      - id: gateway
        icon: snowflake/snowflake
nodes:
  - id: users
    type: actor
flows:
  - users -> gateway: SSO
```

The modeline path is relative to the YAML file (the fixtures use
`../../../../schema/arch-diagram.v0.schema.json`).

## 2. Top level

| Key              | Type                             | Allowed values                                                                                  | Default                  | Example                                          |
| ---------------- | -------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------ | ------------------------------------------------ |
| `diagram`        | string (the number `0` accepted) | `"0"`                                                                                           | required                 | `diagram: "0"`                                   |
| `title`          | string                           | any                                                                                             | none                     | `title: Lakehouse on AWS`                        |
| `description`    | string                           | one sentence, shown under the title in the title block (also in the exported picture, DG-68)    | none                     | `description: How data flows into the lakehouse` |
| `direction`      | enum                             | `LR`, `TB` (the ELK direction)                                                                  | `LR`                     | `direction: TB`                                  |
| `nodeStyle`      | enum                             | `icon`, `card` — the default node `variant` (D5)                                                | `icon`                   | `nodeStyle: card`                                |
| `theme`          | string                           | a brand theme family, e.g. `snowflake`, `clickhouse`                                            | none (the default theme) | `theme: snowflake`                               |
| `legend`         | enum or list                     | `auto`, `none`, or a list of `owners`, `providers`, `edges`                                     | `auto`                   | `legend: [owners, edges]`                        |
| `layout`         | enum                             | `auto`, `manual` (see §9)                                                                       | `auto`                   | `layout: manual`                                 |
| `labelMode`      | enum                             | `inline`, `short`, `numbered` — how flow labels are drawn (§5.1); a flow's own `labelMode` wins | `inline`                 | `labelMode: short`                               |
| `labelPlacement` | enum                             | `center`, `beside`, `turn` — where flow labels sit (§5.2); a flow's own `labelPlacement` wins   | `beside`                 | `labelPlacement: center`                         |
| `acts`           | list of lists of zone ids        | top-level zones per story act, in reading order (§3.3); `[]` switches acts off                  | inferred from the story  | `acts: [[edge], [cloud], [shop, ship]]`          |
| `stages`         | list of names, or a count        | the phases of the whole diagram, drawn as a band of chevrons (§3.5)                             | none                     | `stages: [Sources, Ingest, Store, Serve]`        |
| `overview`       | `{ fold, focal }`                | the zones the overview detail levels fold and the element they emphasise (§3.6)                 | none                     | `overview: { fold: [db], focal: api }`           |
| `zones`          | list of zones (§3)               | nested with `children:`                                                                         | empty                    | `zones: [{ id: vpc, owner: customer }]`          |
| `nodes`          | list of nodes (§4)               | items outside every zone (external systems, end users)                                          | empty                    | `nodes: [{ id: users, type: actor }]`            |
| `flows`          | list of flows (§5)               | three written forms                                                                             | empty                    | `flows: [a -> b]`                                |
| `styles`         | map: class name → style (§6)     | any class name                                                                                  | empty                    | `styles: { pii: { tone: warning } }`             |
| `notes`          | list of notes (§7)               | `{ at, text }`                                                                                  | empty                    | `notes: [{ at: gateway, text: Hi }]`             |
| `style`          | map                              | `technical`, `visual` (a style profile id per lens) and `canvas` (`default`, `dark`, `none`)    | none                     | `style: { canvas: dark }`                        |

Any other top-level key is an `unknown-prop` warning.

`style.canvas` (DG-416) chooses the diagram's ground. `default` (or no key) draws on the theme's
canvas, exactly as before. `dark` draws the canvas background in the content theme's `diagram`
ground role, zones (every fill) and node cards in its `zone` role with `muted` frames, and titles,
labels and flows in its `typography` role. It holds in both lenses, the live view, the published
viewer, PNG and SVG export and document and story embeds, whatever the application's light or
dark mode. `none` (DG-468) draws no ground panel at all: no canvas fill and, on a marketecture
slide, no sheet border, corner radius or shadow (the sheet keeps its box, so the slide is fitted
and exported at the same size); regions and tiles stand on the surface around the diagram, in the
application's light and dark themes alike, and a PNG or SVG export has a transparent ground.
Another value is `not-in-enum` with `invalid-style` ("Use default, dark or none for the
canvas."); on any other kind `canvas` is `not-for-kind` and not read. The workspace `styles:`
configuration has no `canvas`: it is a diagram's own choice.

One frame per embed (DG-468, owner decision 2026-11-29): a document embed whose frame the
document draws (`::diagram{frame}` `plain` or `card`, card being the default; on paper only a
chosen `card`) draws a `default` canvas without its ground panel, because the document's frame
is the one frame; with `frame="none"` the diagram's own canvas is the only frame. A `dark` canvas
keeps its ground in every embed: its text is drawn for it. The diagram's text never changes.

## 3. Zones

A zone is a boundary: an account, a region, a network, a cluster, a trust boundary. Zones are
typed on three independent axes (plan D3): topology `kind` × `owner` × `provider`.

| Key           | Type                       | Allowed values                                                                                               | Default                           | Example                             |
| ------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------- | ----------------------------------- |
| `id`          | string (§8)                | the id grammar                                                                                               | required                          | `id: vpc`                           |
| `kind`        | enum                       | `cloud-account`, `region`, `vnet`, `subnet`, `cluster`, `on-prem`, `datacenter`, `trust-boundary`, `generic` | `generic`                         | `kind: vnet`                        |
| `owner`       | enum                       | `customer`, `saas`, `hosted`, `partner`                                                                      | nested: inherited; top: see below | `owner: saas`                       |
| `provider`    | string                     | an icon pack prefix (`aws`, `azure`, `snowflake`, …)                                                         | none                              | `provider: azure`                   |
| `title`       | string                     | any                                                                                                          | the `id`                          | `title: Azure subscription`         |
| `subtitle`    | string                     | any                                                                                                          | none                              | `subtitle: West Europe`             |
| `description` | string                     | any (hover and inspector only)                                                                               | none                              | `description: Prod only`            |
| `icon`        | string                     | an icon name `vendor/name`                                                                                   | none                              | `icon: aws/virtual-private-cloud`   |
| `class`       | list of strings            | names under `styles:`                                                                                        | none                              | `class: [pii]`                      |
| `collapsed`   | boolean                    | `true`, `false`                                                                                              | `false`                           | `collapsed: true`                   |
| `flow`        | enum                       | `along`, `across` — this zone's flow axis relative to its parent's (§3.2)                                    | `along`                           | `flow: across`                      |
| `direction`   | enum                       | `LR`, `TB` — legacy absolute axis for this zone; prefer `flow` (§3.2)                                        | the parent's flow                 | `direction: TB`                     |
| `parent`      | string                     | the id of a zone (alternative to nesting)                                                                    | none                              | `parent: acct`                      |
| `position`    | `{ x, y }`                 | numbers; only under `layout: manual` (§9)                                                                    | none                              | `position: { x: 0, y: 0 }`          |
| `size`        | `{ width, height }`        | numbers ≥ 1; only under `layout: manual` (§9); a zone resized by hand                                        | auto-fit around the children      | `size: { width: 320, height: 200 }` |
| `peers`       | enum                       | `equal`, `compare`, `free` — how its direct child zones compare along its flow (§3.1)                        | see §3.1                          | `peers: compare`                    |
| `stages`      | list of strings or integer | stage names in order, or a count from 1 to 50; only with `peers: compare` (§3.1)                             | inferred from the children        | `stages: [ask, answer]`             |
| `crosscut`    | enum                       | `before`, `after` — where a `layoutRole: crosscut` zone's bar sits beside its parent's content (§3.4)        | `after`                           | `crosscut: before`                  |
| `children`    | list                       | zones and nodes                                                                                              | empty                             | see below                           |
| `emphasis`    | enum                       | `focal` — the zone is what the picture is about (§5.3)                                                       | none                              | `emphasis: focal`                   |
| `fill`        | enum                       | a theme fill name — paints the zone body (§5.5)                                                              | none (the owner's ground)         | `fill: zone-vendor-cloud`           |
| `outline`     | enum                       | `solid`, `dashed` — a 2 px line round the zone (§5.5)                                                        | none                              | `outline: dashed`                   |

**Owner.** A nested zone without `owner:` inherits its enclosing zone's owner (resolved when
the diagram is compiled, DG-10; the AST leaves it absent). A **top-level** zone — one with no
parent, by nesting or by `parent:` — without an owner gets a `missing-owner` warning and is
drawn as `customer`. The owner sets the border, fill and legend entry only; a header chip is
the v1 `badge` key (`dialect-v1.md`, owner decision 2026-10-21).

**Nesting (plan D11).** `children:` is the primary form; `parent:` is accepted. Both give the
same AST (the fixtures `valid-nesting-children.yaml` and `valid-nesting-parent.yaml` are
compared at `#spec-check`):

`children:` (nested)

```yaml
zones:
  - id: vpc
    kind: vnet
    children:
      - id: subnet
        kind: subnet
        children:
          - id: api
            title: API
```

`parent:` (flat)

```yaml
zones:
  - id: vpc
    kind: vnet
  - id: subnet
    kind: subnet
    parent: vpc
nodes:
  - id: api
    title: API
    parent: subnet
```

**Zone or node inside `children:`.** Top-level `zones:` entries are always zones, top-level
`nodes:` entries are always nodes. Inside `children:` an entry is a **zone** if it has any
zone-only key (`kind`, `owner`, `provider`, `collapsed`, `direction`, `flow`, `children`), otherwise
a **node**. An entry with both zone-only and node-only keys (`type`, `variant`, `badges`,
`tone`, `href`, `text`) is an `ambiguous-entry` error. Writing both `children:` nesting and a
different `parent:` on the same entry is a `parent-conflict` error.

### 3.1 Peers and stages

`peers` (dialect v1, DG-120) says how a zone's direct child zones compare along its flow.
`equal` gives them one extent (the widest in `LR`, the tallest in `TB`) and a shared leading
border, under any `arrangement` and even when a connection joins two of them. `compare` does
the same and also lines up their steps in shared **stage columns**: each child's first and last
steps take the first and last columns, so two paths of different length still start and end
together. `free` leaves every child its own extent. Omitted: unconnected child zones of a zone
with no arrangement or with `arrangement: parallel` are treated as `equal` (owner decision
2026-10-10); under `arrangement: sequence` they are not compared.

`stages` on a `peers: compare` zone names its columns (`stages: [ask, answer, review]`) or
counts them (`stages: 3`); omitted, there are as many as the longest child has steps. A node
of a compared child pins its step with `stage` (§4): a column number from 1 or a name from
`stages`. Validation (`invalid-layout`, error): `stages` without `peers: compare` on the same
zone; a stage name listed twice; `stage` on a node whose zone is not a direct child of a
`peers: compare` zone; a stage name the compare zone does not list (with the nearest name as a
suggestion) or any name when it lists none; a number beyond the written stages. A zero, a
fraction, an empty list or an empty name is `wrong-type`. See `docs/layout-composition.md`,
"Peers and stages".

### 3.2 Relative flow

`flow` (dialect v1, DG-122) sets a zone's flow axis **relative to its parent's effective
direction**: `along` keeps the parent's axis (the default), `across` takes the other one. A
top-level zone's parent is the diagram, so its root `direction:` (or the view's "Direction
(only for you)" choice) decides, and turning the diagram turns every `flow` zone with it.
`arrangement: parallel` does not change what a child zone is relative to: it is the parent's
own axis, not the turned one its branches are stacked on.

A zone `direction: LR | TB` is the older, **absolute** form: it keeps that axis whatever the
diagram's direction, so it does not turn with the view. It stays valid and draws exactly as
before. Writing both keys on one zone follows `flow`; `direction` is reported as
`direction-with-flow` (warning, on the key). The one rule every layout pass and the upgrade
share is `src/layout/zone-direction.ts`.

The legacy key translates to the `flow` that draws the same, computed against the parent's
effective direction under the file's own root `direction`:

| Parent's effective direction | Zone writes     | Same drawing as | After rotating the root to the other axis      |
| ---------------------------- | --------------- | --------------- | ---------------------------------------------- |
| `LR`                         | `direction: LR` | `flow: along`   | `direction` stays `LR`; `flow: along` is `TB`  |
| `LR`                         | `direction: TB` | `flow: across`  | `direction` stays `TB`; `flow: across` is `LR` |
| `TB`                         | `direction: TB` | `flow: along`   | `direction` stays `TB`; `flow: along` is `LR`  |
| `TB`                         | `direction: LR` | `flow: across`  | `direction` stays `LR`; `flow: across` is `TB` |

At depth the parent's effective direction is itself resolved first: under `direction: LR`, a
zone with `flow: across` inside a zone with `flow: across` flows `LR` again. A `flow` zone
below a legacy `direction` zone is relative to that zone's fixed axis.

`flowFromDirectionText(text)` (`src/spec/dialect/upgrade.ts`, also exported by the server
surface and the managed content engine) rewrites every nested `direction` into that `flow` as
a text edit: one key renamed in place, its line, indent, order and trailing comment kept. It
never touches the root `direction`, a flow's `direction` (arrowheads), a zone that already
writes `flow` (both keys stay as written and are listed in `kept`), or a key set through a
YAML anchor or alias. A file without a nested `direction` comes back byte-identical, and a
second run changes nothing. Before returning, it re-reads the result and refuses
(`drawing-changed`) if any zone's effective direction or the issue list would differ. Not yet:
calling it on save (DG-122 B).

### 3.3 Acts

`acts` (dialect v1, DG-122, architecture diagrams only, at the top level) groups top-level
zones into the acts of the story, in reading order. Each act is one band along the main flow:
its zones are stacked across the flow, start-aligned, and the next act begins after a wider gap
(twice the usual rank spacing). Acts follow the effective direction, so they work in `LR` and
`TB`, with relative `flow`, and when the view turns the diagram.

```yaml
acts:
  - [edge]
  - [cloud]
  - [warehouse, distribution]
```

**Inferred by default.** Without an `acts` key, every story step whose targets are all
top-level zones is an act, in step order. A zone an earlier step already placed is skipped, and
the zones of one act keep their document order. The inferred acts apply only when at least one
act holds two or more zones (a story that names one zone per step already reads in flow order)
and no flow path runs from a zone of a later act back to one of an earlier act, directly or
through zones and nodes no act names. Zones no act names keep the place their flows give them,
as before. So inference only ever groups zones the story already presents together, and only
when that keeps every flow running forward.

**Switching off.** `acts: []` turns acts off, inference included.

**Validation.** Each entry must be the id of a top-level zone, listed once across all acts. A
node id, an unknown id, a nested zone or a repeated zone is `invalid-layout` (error) on that
entry; the layout ignores the entry. A value of the wrong shape (not a list of non-empty lists
of ids) is a schema error and reads as `acts: []`. On another `kind` the key is `not-for-kind`.
The layout report's root `trace` lists the acts applied (`acts.written` or `acts.inferred`).

### 3.4 Cross-cutting bars

`layoutRole: crosscut` (DG-232) marks a zone that every part of its parent uses,
such as identity, observability or governance. It is drawn as one bar across its parent's
content: as wide as the content in an LR parent, as tall in a TB one (the parent's effective
flow, §3.2), after the content across that flow (below in LR, to the right in TB) or, with
`crosscut: before`, before it. Two or more flows of one kind and one label between the content
and the bar (in one direction) are drawn as one straight route from the content's border to
the bar's, with one label and one arrowhead; a single flow keeps its own route. Validation
(`invalid-layout`, error): the role on a node; `crosscut` without `layoutRole: crosscut`; a
crosscut zone at the top level; a crosscut zone with `supports`, a child zone of its own that
holds zones, or named in another element's `supports`; a second crosscut zone on the same
side (`before` or `after`) of one parent. See `docs/layout-composition.md`,
"Cross-cutting bars".

### 3.5 Root stages

`stages` (dialect v1, DG-233, architecture diagrams only, at the top level) names the phases of
the whole diagram: a list of unique names in reading order, or a count (`stages: 4`, labelled 1
to 4). The diagram draws a band of chevrons, one per stage, before the content across the main
flow (above it in LR, left of it in TB); it turns with the direction and appears on the canvas,
in the published viewer, in the picture export and in the layout sketch.

```yaml
stages: [Sources, Ingest, Store, Serve]
nodes:
  - { id: bi, title: BI, stage: Serve }
```

**Columns.** Every top-level node and zone sits in one stage column. Its column is its written
`stage` (a name from the list, or a number from 1); otherwise its rank along the flows (a flow
between descendants counts for their top-level elements), mapped onto the columns the way a
compared zone maps its steps (§3.1): the first rank on the first column, the last rank on the
last, ranks between spread evenly. An unwritten element never sits before a column its sources
reach. `stage` is valid on a top-level node or a top-level zone; inside a zone it keeps its
`peers: compare` meaning (§3.1). Root stages switch acts (§3.3) off.

**Validation.** A duplicate name is `invalid-layout` on `stages`. A `stage` naming no stage in
the list, a number past the count, a name under a count, or a zone `stage` on a nested zone or
without root `stages` is `invalid-layout` (error) on that `stage`; an unknown name suggests the
nearest one. On another `kind` the key is `not-for-kind`. The layout report's root `trace` lists
`stages.root.columns`, `stages.root.written`, `stages.root.inferred` and, when acts were
written, `stages.root.acts-off`. Its info advisory `stages.unmet` names a written stage that
contradicts the flow order (a flow from a later stage into an earlier one) with a patch that
moves the written end; with root stages the `budget.nodes` advisory waits until 20 drawn nodes.

### 3.6 Detail levels and the overview hint

The technical lens has three detail levels (DG-234): **Faithful** draws the file as written;
**Balanced** folds zones until at most 12 leaves are visible; **Simplified** folds to at most 7,
hides every subtitle and description, draws each flow label as one caps token (the flow's
`protocol` when written, else its label, at most 14 characters; the whole label, protocol and
schedule on hover) and draws a nested `layoutRole: support` zone as a cross-cutting bar (§3.4).
A visible leaf is an open node or a folded zone's chip. The level is view state: the control
beside the lens switch, the page address (`?detail=balanced`, `?detail=simplified`; absent is
Faithful) and the published viewer (it opens at the level it was published at unless the address
names one). It is never written to the file; switching to the visual lens and back keeps it.

**Automatic folds.** The deepest open zone folds first; between zones of one depth the one that
hides the most leaves, then the first in the file. A zone folds only when that hides at least one
leaf; a cross-cutting bar and a zone holding a focal element never fold. The same file always
folds the same zones.

`overview` (dialect v1, architecture only, at the top level) steers both overview levels:

```yaml
overview: { fold: [persistence], focal: gateway }
```

- `fold`: the zone ids to fold. When written, exactly these fold and no automatic fold runs, even
  when the budget would allow more or fewer.
- `focal`: one node or zone id, emphasised as `emphasis: focal` is (DG-231): it replaces any
  written focal, the flows that end on it take the accent and every other flow mutes.

Faithful ignores the hint. **Validation** (`invalid-layout`, error): a `fold` entry that names no
zone (a node id included) or repeats one, and a `focal` naming no node or zone. On another `kind`
the key is `not-for-kind`. `layout_report` and `diagram_render` take `detail` (`faithful`,
`balanced`, `simplified`); the report traces each folded zone as `detail.fold.hint` or
`detail.fold.auto`.

## 4. Nodes

| Key           | Type              | Allowed values                                                     | Default                   | Example                                      |
| ------------- | ----------------- | ------------------------------------------------------------------ | ------------------------- | -------------------------------------------- |
| `id`          | string (§8)       | the id grammar                                                     | required                  | `id: api`                                    |
| `type`        | enum              | `service`, `actor`, `datastore`, `queue`, `external`, `note`       | `service`                 | `type: datastore`                            |
| `variant`     | enum              | `icon`, `card`                                                     | the diagram's `nodeStyle` | `variant: card`                              |
| `title`       | string            | any                                                                | the `id`                  | `title: SAP S/4HANA`                         |
| `subtitle`    | string            | any                                                                | none                      | `subtitle: ERP`                              |
| `description` | string            | any (hover and inspector only)                                     | none                      | `description: Primary ERP`                   |
| `icon`        | string            | an icon name `vendor/name`, or `lucide/<name>`                     | the type's icon           | `icon: sap/s4hana`                           |
| `badges`      | list of strings   | any                                                                | none                      | `badges: [pii]`                              |
| `artifacts`   | list of objects   | `{ name, version }`, both non-empty strings; up to 8               | none                      | `artifacts: [{ name: api, version: 5.2.0 }]` |
| `replicas`    | integer           | 1 to 999                                                           | none                      | `replicas: 3`                                |
| `class`       | list of strings   | names under `styles:`                                              | none                      | `class: [pii]`                               |
| `tone`        | enum              | `neutral`, `info`, `success`, `warning`, `destructive`             | none                      | `tone: warning`                              |
| `href`        | string            | a URL                                                              | none                      | `href: https://example.com`                  |
| `text`        | string            | the body text of a `note` node                                     | none                      | `text: Outbound only`                        |
| `parent`      | string            | the id of a zone (alternative to nesting)                          | none                      | `parent: subnet`                             |
| `position`    | `{ x, y }`        | numbers; only under `layout: manual` (§9)                          | none                      | `position: { x: 40, y: 60 }`                 |
| `stage`       | integer or string | a column from 1, or a name from the compare zone's `stages` (§3.1) | its step's place          | `stage: answer`                              |
| `emphasis`    | enum              | `focal` — the node is what the picture is about (§5.3)             | none                      | `emphasis: focal`                            |
| `fill`        | enum              | a theme fill name — paints the node's card (§5.5)                  | none                      | `fill: accent`                               |
| `outline`     | enum              | `solid`, `dashed` — a 2 px line round the card (§5.5)              | none                      | `outline: solid`                             |

`artifacts` and `replicas` state what runs on a node. Each artifact is drawn as a chip inside the
node, name on the left and the version in mono on the right, stacked 8 px apart; the node grows
to hold them (the icon look widens from 128 to 192 px). `replicas` draws an `xN` badge on the
node's top-right corner. A `version` is a string: quote one that reads as a number (`version: "16.4"`). A `note` node draws neither. The legend lists the chip and the badge
once a drawn node carries them. A catalog part may supply both as defaults; the node's own key
wins (dialect v1 §2.2, DG-240).

An `external` node usually lives outside every zone; inside one it gets an `external-in-zone`
warning. An icon name the app cannot draw is an `unknown-icon` warning (the node falls back to
its type icon).

## 5. Flows

A flow is a directed edge between two nodes or zones (a zone endpoint attaches to the zone's
border). This is a supported connection, not a diagnostic. Children can illustrate the zone
without being individual flow endpoints.

| Key              | Type            | Allowed values                                                                                                                                                     | Default                                | Example                                            |
| ---------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------- | -------------------------------------------------- |
| `from`           | string          | a node or zone id                                                                                                                                                  | required (or in the arrow)             | `from: erp`                                        |
| `to`             | string          | a node or zone id                                                                                                                                                  | required (or in the arrow)             | `to: gateway`                                      |
| `direction`      | enum            | `forward`, `back`, `both` — where the arrowhead sits                                                                                                               | `forward`                              | `direction: both`                                  |
| `label`          | string          | any                                                                                                                                                                | none                                   | `label: CDC`                                       |
| `kind`           | enum            | `data`, `request`, `access`, `control`, `network`                                                                                                                  | `data`                                 | `kind: access`                                     |
| `style`          | enum            | `solid`, `dashed`, `dotted`                                                                                                                                        | `solid` (`dotted` for `kind: control`) | `style: dashed`                                    |
| `animation`      | enum            | `none`, `pulse`, `continuous` — the moving beam (§5.4)                                                                                                             | `pulse` for `kind: data`, else `none`  | `animation: continuous`                            |
| `frequency`      | enum            | `slow`, `medium`, `fast` — how often the beam moves (§5.4)                                                                                                         | from `schedule`, else `medium`         | `frequency: slow`                                  |
| `animated`       | boolean         | `true`, `false` — older alias: `animation: continuous` / `none`                                                                                                    | none                                   | `animated: true`                                   |
| `secure`         | enum            | `tls`, `vpn`, `private-link`, `sso`, `none`                                                                                                                        | none                                   | `secure: tls`                                      |
| `protocol`       | string          | a mono badge, e.g. `HTTPS 443`, `JDBC`, `Kafka`                                                                                                                    | none                                   | `protocol: JDBC`                                   |
| `protocolRef`    | string          | catalog entry (supplies compact icon and details) or workspace diagram (`ws/<path>`); see [protocol catalog references](dialect-v1.md#protocol-catalog-references) | none                                   | `protocolRef: catalog/generic/protocols/web/https` |
| `schedule`       | string          | e.g. `real-time`, `hourly`, `nightly batch`                                                                                                                        | none                                   | `schedule: hourly`                                 |
| `step`           | integer         | 1 or more — numbers a walkthrough                                                                                                                                  | none                                   | `step: 3`                                          |
| `labelMode`      | enum            | `inline`, `short`, `numbered` — how this label is drawn (§5.1)                                                                                                     | the diagram's `labelMode`              | `labelMode: numbered`                              |
| `labelPlacement` | enum            | `center`, `beside`, `turn` — where this label sits (§5.2)                                                                                                          | the diagram's `labelPlacement`         | `labelPlacement: turn`                             |
| `shareLabel`     | boolean         | `true`, `false` — `false`: never share this label with other flows (§5.2)                                                                                          | `true`                                 | `shareLabel: false`                                |
| `class`          | list of strings | names under `styles:`                                                                                                                                              | none                                   | `class: [pii]`                                     |
| `emphasis`       | enum            | `focal` — draw this flow in the accent (§5.3)                                                                                                                      | none                                   | `emphasis: focal`                                  |

### Flow tone across zones

When a diagram has zones, a flow's stroke colour tells where it runs. A flow whose two ends lie
in different top-level zones, or one in a zone and one outside every zone, is drawn in the link
tone. A flow inside one top-level zone is muted. A flow between two elements outside every zone
keeps its kind's colour. Only the colour changes: the route, the dash (`kind: control` stays
dotted), the width and the arrowheads are the kind's own. `kind: access` and `kind: network`
keep their own colours. Nothing is written for this; it follows from where the ends are.

### 5.1 Label mode

A long connection label widens the gap between the two things it joins: the layout gives every
label a layer of its own. `labelMode` (dialect v1, at the top level and on a flow; the flow's own
key wins) sets how labels are drawn, in the technical lens, on the canvas and in a published view:

- `inline` (the default): the whole text, wrapped at 192 px.
- `short`: whole words in at most two lines of at most 16 characters; a longer word is broken
  every 16 characters. When text is left over, the second line ends in "…" (still at most 16
  characters) and the full text shows on hover and on keyboard focus of the label.
- `numbered`: a small circled number on the line instead of the text, with the full text on
  hover and focus. The legend's Labels section lists every number with its text. Numbers follow
  flow order in the file; flows with the same text share a number. A flow whose label a story
  step marker replaces gets no number.

The layout and the layout report size the label by the same rule, so a shorter mode also
shortens the gap. The text in the file is never changed. Not yet: `labelMode` in the visual
lens, and a story step referring to a label's number.

### 5.2 Label placement

`labelPlacement` (dialect v1, architecture diagrams only, at the top level and on a flow; the
flow's own key wins) sets where a label sits relative to its line:

- `beside` (the default, for every diagram, saved ones included, since DG-119 E): the words sit
  next to the line (above a horizontal segment, right of a vertical one), on the longest
  segment that has a free spot. The layout keeps a modest gap for the label where its line
  crosses between two ranks (at most 48 px more along a left-to-right flow, 24 px along a
  top-to-bottom one), not the label's whole size.
- `center`: the label sits between the ranks, where the router puts it, and the gap there takes
  the label's whole size: the look before DG-119. Write `labelPlacement: center` at the top
  level (or on a flow) to keep it.
- `turn`: the words sit at the outside corner of a bend of the line; a line with no bend takes
  the `beside` spots.

A `beside` or `turn` label is placed after the layout and never covers a node, a zone header,
another label or any line. When no free spot exists the flow falls back to a numbered marker on
the line, with its text in the legend's Labels section (the same marker as `labelMode:
numbered`); when the line itself has no free point the marker sits beside it, clear of every
node where it can be. Labels shared by several flows at one port stay where the router put
them.

**With `labelMode`**: `labelMode` decides what is drawn and `labelPlacement` where. `labelMode:
numbered` with `labelPlacement: beside` draws the small circled number beside the line (not
on it), listed in the legend as usual; if it finds no free spot beside the line it keeps its
number and sits on the line's midpoint. `short` with `beside` or `turn` places the two-line
cut text. The text in the file is never changed. Not yet: `labelPlacement` in the visual lens.

**Shared labels**: flows with the same label (and the same kind, style, protocol and other
drawn details) that meet a common box on the same side share one caption, "label ×N", drawn
once beside that box. Flows that meet the box on different sides, or from across it, keep
their own labels. `shareLabel: false` (dialect v1, architecture diagrams only, on a flow) keeps
that flow's own label even where it would share; the default is `true`.

**Three written forms**, side by side with the object each expands to (the AST records which
form was used, so a write-back keeps it):

| Written                                       | Form        | Expands to                                                       |
| --------------------------------------------- | ----------- | ---------------------------------------------------------------- |
| `- erp -> gateway`                            | `string`    | `{ from: erp, to: gateway, direction: forward }`                 |
| `- qca <- users`                              | `string`    | `{ from: qca, to: users, direction: back }`                      |
| `- qca <-> qtdi`                              | `string`    | `{ from: qca, to: qtdi, direction: both }`                       |
| `- erp -> gateway: CDC`                       | `shorthand` | `{ from: erp, to: gateway, direction: forward, label: CDC }`     |
| `- a <- b: { kind: access, secure: sso }`     | `shorthand` | `{ from: a, to: b, direction: back, kind: access, secure: sso }` |
| `- { from: a, to: b, label: Nightly export }` | `object`    | itself                                                           |

- `a <- b` keeps the written order (`from: a`, `to: b`) and only flips the arrowhead
  (`direction: back`); layout follows the text order (plan §11).
- The shorthand's value is a label (a string, number or boolean), a mapping of flow keys, or
  empty. The mapping must not repeat `from`, `to` or `direction` — the arrow already names
  them (`bad-flow`).
- Spaces around the arrow are optional; both ends follow the id grammar (§8). Anything else
  (`a => b`) is `bad-flow`.

### 5.3 Focal emphasis

`emphasis: focal` (dialect v1, architecture diagrams only; on a node, a zone or a flow) marks the
one or two things the picture is about. Without it nothing in the picture is singled out, and a
static export or document figure has no hero. The technical lens draws it from theme tokens, so
light and dark follow:

- a focal **node** or **zone** gets a tinted fill, the accent stroke and the accent title (an
  `icon` node carries them on its mark tile);
- every **flow** that starts or ends on a focal node or zone takes the accent stroke and
  arrowhead, and so does a flow that writes `emphasis: focal` itself;
- once any flow is focal, every **other** flow is drawn muted, so the accent reads as the path.

Keep it to two focal elements. More is the `emphasis.budget` advisory in `layout_report`: one
advisory per extra element (in document order, nodes and zones first, then flows), each with a
patch that removes that element's `emphasis`. It is not a validation issue and the drawing
still shows every focal element. The canvas, the published viewer, PNG/SVG export and a
document figure draw the same accent. Any other value is `not-in-enum`. The `illustration` kind
keeps its own `emphasis: subject`; `marketecture` keeps `emphasis: hero | normal | muted` on a
tile. A `process`, `sequence`, `erd` or `tree` file has no architecture `zones`, `nodes` or
`flows`, so writing them (with `emphasis` inside) is `not-for-kind` on that root key.

### 5.4 Motion

A flow can carry a moving beam: a short line in the theme accent that fades towards its tail and
travels along the flow in its direction (`direction: back` runs from `to` to `from`; `both` sends
beams each way). A beam crosses every flow in the same time, however long the route.

- `animation: pulse` sends one beam now and then; `continuous` keeps a steady, soft stream;
  `none` draws no motion. Unwritten, a `kind: data` flow pulses and every other kind is still.
- `frequency` sets how often (`slow`, `medium`, `fast`). Unwritten, `schedule` picks it: one
  starting with `real-time` or `stream` is `fast`, `hourly` is `medium`, `nightly`, `daily` or
  `batch` is `slow`, anything else (or none) is `medium`.
- `animated: true` is the older spelling of `animation: continuous`, `animated: false` of
  `animation: none`; `animation` wins when both are written.
- Reduced motion (the system setting or Atlas's own) and the pause control stop every beam. The
  published view moves the same flows the canvas does; still exports (PNG, SVG, PDF) carry no
  motion.
- `animation` and `frequency` belong to architecture flows; on another kind's elements they are a
  `not-for-kind` diagnostic.

### 5.5 Fills and outlines

`fill` and `outline` (DG-415; dialect v1 and v2, architecture zones and nodes, and marketecture
regions and tiles, dialect-v2 §8.12) paint a box with the diagram's theme, never a colour.
Neither has a default, so a box without them draws as before.

- `fill` is a theme fill name: `hero`, `other`, `zone`, `pill`, `muted` (the `diagram.*` roles),
  any `zone-*` role the theme defines (`zone-vendor-cloud`, `zone-sources`,
  `zone-customer-managed`, `zone-customer-vpc`, `zone-targets`), `accent`, `highlight`,
  `contrast` (the `brand.*` roles), `paper` (`brand.surface`) and `infra` (`diagram.infra`,
  default `brand.accent-2`). On a node it paints the card (in the `icon` look, the mark's tile);
  on a zone the body, in place of the owner's ground and hatch (the owner keeps its legend entry
  and the header chip keeps its own ground). The box loses its own stroke unless `outline` is
  written; its words and marks take whichever of `brand.ink-inverse` and `brand.ink-strong` has
  the higher WCAG contrast on the resolved fill in the diagram's theme and scheme. `tone` keeps
  its marker and `emphasis: focal` its accent title.
- `outline: solid` draws a 2 px line round the box, `dashed` 8 px dashes with 6 px gaps, in the
  theme's `diagram.muted` when the theme writes it, else the canvas's muted ink. A dashed box
  without a fill has no background.
- An unknown name is `not-in-enum` with the nearest name as `suggestion`; a literal colour is
  `not-in-enum` with "Use a theme fill name (…), not a colour."; a wrong `outline` is
  `not-in-enum`. The value is not used. A process, sequence, erd or tree element writing either
  key gets `not-for-kind`.

## 6. Styles and classes

`styles:` defines reusable classes; `class:` on a zone, node or flow applies them.

| Key     | Type   | Allowed values                                         | Default | Example         |
| ------- | ------ | ------------------------------------------------------ | ------- | --------------- |
| `tone`  | enum   | `neutral`, `info`, `success`, `warning`, `destructive` | none    | `tone: warning` |
| `badge` | string | a short badge text                                     | none    | `badge: PII`    |

```yaml
styles:
  pii: { tone: warning, badge: PII }
nodes:
  - id: mssql
    class: [pii]
```

A class name with no entry under `styles:` is an `unknown-class` warning.

## 7. Notes

| Key    | Type   | Allowed values    | Default  | Example                   |
| ------ | ------ | ----------------- | -------- | ------------------------- |
| `at`   | string | a node or zone id | required | `at: gateway`             |
| `text` | string | the note's text   | required | `text: No inbound ports.` |

A note whose `at` names no node or zone is an `unknown-note-target` error.

Automatic layout reserves space for anchored notes beside their components before
routing connections. Notes do not act as downstream flow steps. In `TB` layout,
notes sit to the right, aligned with the top of their component; in `LR` layout,
they sit below, aligned with its left edge. The enclosing zone's direction takes
precedence over the diagram direction. Sibling components use a common annotation
column or row, accounting for their measured sizes. Multiple notes on one component
stack along the flow direction. Notes attached to a zone sit beside its final
boundary, and enclosing zones include the reserved annotation space. A zone with
`notes: margin` draws the notes on its direct children outside its box instead, before
its leading border (see `docs/layout-composition.md`, "Notes in the margin").

Manual layout retains authored component positions and the existing beside-right
note placement. Unanchored `type: note` nodes remain ordinary layout nodes.

## 8. Ids

- Grammar (`ids.ts` `ID_SOURCE`): `[A-Za-z_](?:[A-Za-z0-9_-]*[A-Za-z0-9_])?` — a letter or
  `_` first, then letters, digits, `_` and `-`; never ends in `-`. `my api` or `-x` is a
  `bad-id` error.
- **One id space** for zones and nodes: the same id twice (a zone and a node included) is a
  `duplicate-id` error. Flow endpoints, `parent:` and note targets all refer to this space.

## 9. Positions

`position: { x, y }` (top-left, numbers) exists only under `layout: manual` (plan L158): with
`layout: auto` (the default) the validator reports `position-without-manual` (an error, on the
`position` key) and the JSON Schema rejects the file, so auto and manual layout never mix
silently. Under `layout: manual` both zones and nodes may carry a position. A zone's size
comes from its children (DG-06 auto-fit) unless the zone carries `size: { width, height }`
(numbers ≥ 1; zones only; written when a zone is resized by hand on the canvas): then it is
drawn at that size and the auto-fit leaves it alone. `size:` under `layout: auto` is reported
like a position (`position-without-manual`, on the `size` key) and the JSON Schema rejects it.

## 10. Issue codes

Severity decides `ok` (`false` if any `error`). Every code has a fixture under
`src/spec/dialect/__fixtures__/`; the position is the issue's start (1-based line:col).

A YAML alias (`*name`) reads as a copy of its anchor's value. The reader stops with one
`yaml-syntax` error at an alias, and reads nothing more of the file, when the alias sits inside
the value it names (it would never end), when aliases nest more than 64 deep, or when more than
100,000 values in all come from inside aliases (DG-98). A key written as a list or mapping reads
as that node's JSON, with an alias inside it written as its name.

| Code                      | Severity | Message (template)                                                                                                                                                                                                                      | Fixture @ line:col                         |
| ------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `yaml-syntax`             | error    | yaml's first message line without "at line …", plus "." — e.g. `Missing closing "quote.`                                                                                                                                                | `issue-yaml-syntax.yaml.txt` @ 5:1         |
| `yaml-duplicate-key`      | error    | `Map keys must be unique.`                                                                                                                                                                                                              | `issue-yaml-duplicate-key.yaml.txt` @ 4:1  |
| `yaml-warning`            | warning  | yaml's message — e.g. `Unresolved tag: !shout.`                                                                                                                                                                                         | `issue-yaml-warning.yaml` @ 3:8            |
| `not-a-diagram`           | error    | `This is not an architecture diagram: the file needs a top-level mapping that starts with diagram: "0".`                                                                                                                                | `issue-not-a-diagram.yaml` @ 2:1           |
| `unsupported-version`     | error    | `diagram: <value as JSON> is not supported; this app reads dialect "0".`                                                                                                                                                                | `issue-unsupported-version.yaml` @ 2:10    |
| `unknown-prop`            | warning  | `"<key>" is not a prop of <Diagram \| Zone \| Node \| Flow \| Style>.` (on the key)                                                                                                                                                     | `issue-unknown-prop.yaml` @ 3:1            |
| `wrong-type`              | error    | `"<path>" must be <a string \| a number \| true or false \| …>.`                                                                                                                                                                        | `issue-wrong-type.yaml` @ 5:12             |
| `not-in-enum`             | error    | `"<path>" must be one of "LR", "TB".` (the field's values)                                                                                                                                                                              | `issue-not-in-enum.yaml` @ 3:12            |
| `missing-prop`            | error    | `"<path>" is required.`                                                                                                                                                                                                                 | `issue-missing-prop.yaml` @ 4:5            |
| `out-of-range`            | error    | `"<path>" must have a value at least 1.`                                                                                                                                                                                                | `issue-out-of-range.yaml` @ 7:29           |
| `bad-id`                  | error    | `"<id>" is not a valid id: use letters, digits, _ and -, starting with a letter or _.`                                                                                                                                                  | `issue-bad-id.yaml` @ 4:9                  |
| `ambiguous-entry`         | error    | `This entry mixes zone keys (<keys>) and node keys (<keys>); split it into a zone and a node.`                                                                                                                                          | `issue-ambiguous-entry.yaml` @ 6:9         |
| `parent-conflict`         | error    | `"<id>" is nested in "<zone>" but says parent: <other>; remove one of the two.`                                                                                                                                                         | `issue-parent-conflict.yaml` @ 7:17        |
| `bad-flow`                | error    | `Flow "<text>" is not "a -> b"; ids use letters, digits, _ and -.` · `The shorthand "<key>" already names both ends; remove from, to and direction from its value.` · `The value of "<key>" must be a label or a mapping of flow keys.` | `issue-bad-flow.yaml` @ 7:5                |
| `duplicate-id`            | error    | `The id "<id>" is used twice; ids must be unique.`                                                                                                                                                                                      | `issue-duplicate-id.yaml` @ 6:9            |
| `unknown-parent`          | error    | `No zone has the id "<id>".`                                                                                                                                                                                                            | `issue-unknown-parent.yaml` @ 5:13         |
| `parent-not-zone`         | error    | `"<id>" is a node; parent must name a zone.`                                                                                                                                                                                            | `issue-parent-not-zone.yaml` @ 6:13        |
| `parent-cycle`            | error    | `Zone "<id>" ends up inside itself through parent:.` (one per zone on the cycle)                                                                                                                                                        | `issue-parent-cycle.yaml` @ 5:13 and 7:13  |
| `external-in-zone`        | warning  | `"<id>" is external but sits inside zone "<zone>"; external nodes usually live outside every zone.`                                                                                                                                     | `issue-external-in-zone.yaml` @ 6:9        |
| `missing-owner`           | warning  | `Zone "<id>" has no owner; it is drawn as customer.` (top-level zones only)                                                                                                                                                             | `issue-missing-owner.yaml` @ 4:9           |
| `position-without-manual` | error    | `position: is only read under layout: manual; remove it or set layout: manual.` (on the key)                                                                                                                                            | `issue-position-without-manual.yaml` @ 5:5 |
| `unknown-endpoint`        | error    | `No node or zone has the id "<id>".` (on the id, inside `a -> b` too)                                                                                                                                                                   | `issue-unknown-endpoint.yaml` @ 6:10       |
| `duplicate-step`          | warning  | `step: <n> is also used by <from> -> <to>; steps number a walkthrough and should be unique.`                                                                                                                                            | `issue-duplicate-step.yaml` @ 8:21         |
| `unknown-class`           | warning  | `No style named "<name>" under styles:.`                                                                                                                                                                                                | `issue-unknown-class.yaml` @ 5:13          |
| `unknown-icon`            | warning  | `No icon named "<name>"; the node falls back to its type icon.`                                                                                                                                                                         | `issue-unknown-icon.yaml` @ 5:11           |
| `unknown-provider`        | warning  | `No icon pack named "<name>"; the zone shows no provider logo.`                                                                                                                                                                         | `issue-unknown-provider.yaml` @ 5:15       |
| `unknown-note-target`     | error    | `No node or zone has the id "<id>".`                                                                                                                                                                                                    | `issue-unknown-note-target.yaml` @ 6:9     |

A value with an error is not copied into the AST, so one bad value never cascades into
`unknown-endpoint` and friends.

## 11. Schema

`schema/arch-diagram.v0.schema.json` (JSON Schema draft 2020-12) describes the **authoring**
form. It is generated — never edit it by hand. Regenerate after changing
`src/spec/dialect/definitions.ts`, `ids.ts` or `schema.ts`:

```sh
pnpm --filter @elabs-ai/diagram schema:build
# → arch-diagram.v0.schema.json: 8 $defs (then Prettier formats the file)
```

Entity fragments come from the ui definition base (`toJsonSchema`); recursion (`children:`),
the flow shorthand, the `styles:` map, the id pattern and the `position` rule are added by hand
in `schema.ts` (library gaps, `docs/findings/DG-09-definition-gaps.md`).

Check it with an external validator (no app dependency; `pnpm dlx` fetches ajv-cli), from
`apps/diagram`:

```sh
pnpm dlx ajv-cli@5 validate --spec=draft2020 --strict=true -s schema/arch-diagram.v0.schema.json -d "src/spec/dialect/__fixtures__/valid-*.yaml"
```

Every `valid-*.yaml` prints `… valid`. The schema checks structure only: the structural
`issue-*` fixtures (for example `issue-position-without-manual.yaml`, `issue-bad-flow.yaml`,
`issue-unknown-prop.yaml`) are schema-invalid, while cross-reference fixtures such as
`issue-unknown-endpoint.yaml` are schema-valid by design — those are the validator's job.
