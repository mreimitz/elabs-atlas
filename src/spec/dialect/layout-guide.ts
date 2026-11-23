// DG-117 F: the "Layout" section of the MCP guide (verb write), generated from the dialect definitions.
//
// Marker approach: an exported list (`LAYOUT_KEYS`) of `{ kind, element, key }` and nothing
// else. Each entry names a field of a definition in `definitions.ts`; the values, default and
// description are READ from that field at runtime, so the guide cannot drift from the schema
// (a renamed or removed key fails `layoutGuide` loudly; a changed description or enum shows up
// here unchanged). This was chosen over a `layout: true` flag on the field helpers because the
// shared definition library (`src/compat/definition`) has no extra-metadata slot and several
// fields (`layoutRole`, `weight`, `slot`) are shared objects reused across elements.
//
// Pure module: no React, no DOM, no fs; importable from the managed content engine.
import {
  CAPTION_DEF,
  FLOW_DEF,
  NODE_DEF,
  REGION_DEF,
  ROOT_DEF,
  ROOT_DEF_MARKETECTURE,
  TILE_DEF,
  ZONE_DEF,
} from "./definitions";
import { COMPLEXITY_BUDGET } from "../../layout/complexity-budget-limits";

export type LayoutGuideKind = "architecture" | "marketecture";

export interface LayoutKeyRef {
  kind: LayoutGuideKind;
  /** Where the key is written: `diagram` (the root), `zone`, `node`, `flow`, `region`, `tile`, `caption`. */
  element: string;
  key: string;
}

export interface LayoutGuideKey {
  element: string;
  key: string;
  values?: readonly (string | number | boolean)[];
  default?: string | number | boolean;
  description: string;
}

export interface LayoutRecipe {
  title: string;
  when: string;
  yaml: string;
}

export interface LayoutGuide {
  keys: LayoutGuideKey[];
  recipes: LayoutRecipe[];
  text: string;
}

interface FieldLike {
  values?: readonly (string | number | boolean)[];
  default?: unknown;
  description?: string;
}

const DEFINITIONS: Record<
  LayoutGuideKind,
  Record<string, { fields: Readonly<Record<string, unknown>> }>
> = {
  architecture: {
    diagram: ROOT_DEF,
    zone: ZONE_DEF,
    node: NODE_DEF,
    flow: FLOW_DEF,
  },
  marketecture: {
    diagram: ROOT_DEF_MARKETECTURE,
    region: REGION_DEF,
    tile: TILE_DEF,
    caption: CAPTION_DEF,
  },
};

/** Every key that steers layout today, in the order the guide lists them. */
export const LAYOUT_KEYS: readonly LayoutKeyRef[] = [
  { kind: "architecture", element: "diagram", key: "direction" },
  { kind: "architecture", element: "diagram", key: "layout" },
  { kind: "architecture", element: "diagram", key: "labelMode" },
  { kind: "architecture", element: "diagram", key: "labelPlacement" },
  { kind: "architecture", element: "diagram", key: "acts" }, // DG-122 C
  { kind: "architecture", element: "diagram", key: "stages" }, // DG-233
  { kind: "architecture", element: "diagram", key: "overview" }, // DG-234
  { kind: "architecture", element: "zone", key: "flow" },
  { kind: "architecture", element: "zone", key: "direction" },
  { kind: "architecture", element: "zone", key: "arrangement" },
  { kind: "architecture", element: "zone", key: "align" },
  { kind: "architecture", element: "zone", key: "notes" },
  { kind: "architecture", element: "zone", key: "peers" },
  { kind: "architecture", element: "zone", key: "stages" },
  { kind: "architecture", element: "zone", key: "stage" }, // DG-233
  { kind: "architecture", element: "zone", key: "collapsed" },
  { kind: "architecture", element: "zone", key: "layoutRole" },
  { kind: "architecture", element: "zone", key: "supports" },
  { kind: "architecture", element: "zone", key: "crosscut" }, // DG-232
  { kind: "architecture", element: "node", key: "layoutRole" },
  { kind: "architecture", element: "node", key: "supports" },
  { kind: "architecture", element: "node", key: "stage" },
  { kind: "architecture", element: "flow", key: "direction" },
  { kind: "architecture", element: "flow", key: "layoutRole" },
  { kind: "architecture", element: "flow", key: "labelMode" },
  { kind: "architecture", element: "flow", key: "labelPlacement" },
  { kind: "architecture", element: "flow", key: "shareLabel" }, // DG-316
  { kind: "architecture", element: "node", key: "emphasis" }, // DG-231
  { kind: "architecture", element: "zone", key: "emphasis" }, // DG-231
  { kind: "architecture", element: "flow", key: "emphasis" }, // DG-231
  { kind: "marketecture", element: "diagram", key: "sheet" },
  { kind: "marketecture", element: "diagram", key: "density" }, // DG-416
  { kind: "marketecture", element: "region", key: "type" },
  { kind: "marketecture", element: "region", key: "role" },
  { kind: "marketecture", element: "region", key: "direction" },
  { kind: "marketecture", element: "region", key: "gap" },
  { kind: "marketecture", element: "region", key: "padding" },
  { kind: "marketecture", element: "region", key: "align" },
  { kind: "marketecture", element: "region", key: "justify" },
  { kind: "marketecture", element: "region", key: "weight" },
  { kind: "marketecture", element: "region", key: "slot" },
  { kind: "marketecture", element: "region", key: "span" },
  { kind: "marketecture", element: "region", key: "columns" },
  { kind: "marketecture", element: "region", key: "connector" },
  { kind: "marketecture", element: "tile", key: "size" },
  { kind: "marketecture", element: "tile", key: "emphasis" },
  { kind: "marketecture", element: "tile", key: "weight" },
  { kind: "marketecture", element: "tile", key: "slot" },
  { kind: "marketecture", element: "tile", key: "span" },
  { kind: "marketecture", element: "caption", key: "weight" },
  { kind: "marketecture", element: "caption", key: "slot" },
  { kind: "marketecture", element: "diagram", key: "items" },
];

const RECIPES: Record<LayoutGuideKind, readonly LayoutRecipe[]> = {
  architecture: [
    {
      title: "Two comparable paths",
      when: "Two chains of steps that should read side by side. Siblings stack in parallel across the flow; each path is a sequence. peers: compare gives both paths one extent and lines up their stages in shared columns, first and last steps aligned; stage pins a step to a named column.",
      yaml: `diagram: "1"
title: Two comparable paths
direction: LR
zones:
  - id: paths
    owner: customer
    title: Paths
    arrangement: parallel
    align: start
    peers: compare
    stages: [ingest, index, answer]
    children:
      - id: path-a
        owner: customer
        title: Path A
        arrangement: sequence
        children:
          - { id: a-ingest, title: Ingest }
          - { id: a-index, title: Index }
          - { id: a-answer, title: Answer }
      - id: path-b
        owner: customer
        title: Path B
        arrangement: sequence
        children:
          - { id: b-ingest, title: Ingest }
          - { id: b-index, title: Index }
          - { id: b-answer, title: Answer }
flows:
  - a-ingest -> a-index
  - a-index -> a-answer
  - b-ingest -> b-index
  - b-index -> b-answer
`,
    },
    {
      title: "Control plane above data plane",
      when: "Two zones that must stay one above the other in a left-to-right diagram. flow: across turns the zone's axis against its parent's (and turns with the diagram's direction); a sequence keeps the authored order, first on top.",
      yaml: `diagram: "1"
title: Control plane above data plane
direction: LR
zones:
  - id: planes
    owner: customer
    title: Platform
    flow: across
    arrangement: sequence
    children:
      - id: control
        owner: customer
        title: Control plane
        children:
          - { id: api, title: API }
          - { id: scheduler, title: Scheduler }
      - id: data
        owner: customer
        title: Data plane
        children:
          - { id: worker, title: Worker }
          - { id: store, title: Store }
flows:
  - api -> scheduler
  - worker -> store
  - scheduler -> worker
`,
    },
    {
      title: "Story acts",
      when: "A chain of top-level zones that the story tells in fewer acts. acts puts the zones of one act in one band, stacked across the flow, with a wider gap before the next act. Without acts, story steps whose targets are all top-level zones are used; acts: [] turns this off.",
      yaml: `diagram: "1"
title: Story acts
direction: LR
zones:
  - id: edge
    owner: customer
    title: Public edge
    children:
      - { id: gateway, title: Gateway }
  - id: cloud
    owner: customer
    title: Order service
    children:
      - { id: orders, title: Orders }
  - id: warehouse
    owner: customer
    title: Warehouse
    children:
      - { id: picking, title: Picking }
  - id: distribution
    owner: customer
    title: Distribution
    children:
      - { id: shipping, title: Shipping }
acts:
  - [edge]
  - [cloud]
  - [warehouse, distribution]
flows:
  - gateway -> orders
  - orders -> picking
  - orders -> shipping
`,
    },
    {
      title: "Pipeline stages",
      when: "A whole diagram that reads as phases (sources, ingest, store, serve). Root stages draws a band of chevrons across the flow and puts every top-level node and zone in one stage column, from the flow order; stage on a top-level node or zone pins it to a column. The band turns with the direction.",
      yaml: `diagram: "1"
title: Pipeline stages
direction: LR
stages: [Sources, Ingest, Store, Serve]
zones:
  - id: store
    title: Store
    children:
      - { id: lake, title: Lake, type: datastore }
nodes:
  - { id: crm, title: CRM }
  - { id: ingest, title: Ingest }
  - { id: bi, title: BI, stage: Serve }
flows:
  - crm -> ingest
  - ingest -> lake
  - lake -> bi
`,
    },
    {
      title: "Shared support below sites",
      when: "One service used by several sibling sites. supports places it in its own tier below them in LR (right of them in TB) and adds no flow.",
      yaml: `diagram: "1"
title: Shared support below sites
direction: LR
zones:
  - id: site-a
    owner: customer
    title: Site A
    children:
      - { id: app-a, title: App A }
  - id: site-b
    owner: customer
    title: Site B
    children:
      - { id: app-b, title: App B }
nodes:
  - id: identity
    title: Identity
    layoutRole: support
    supports: [site-a, site-b]
`,
    },
    {
      title: "Identity bar under a cluster",
      when: "A service every part of a zone relies on (identity, logging, orchestration). layoutRole: crosscut draws it as a bar as long as the zone's content along the flow, after it (below in LR) or before it with crosscut: before, and its flows to the content are drawn once, to the content's border.",
      yaml: `diagram: "1"
title: Identity bar under a cluster
direction: LR
zones:
  - id: cluster
    owner: customer
    title: Cluster
    children:
      - { id: ingest, title: Ingest }
      - { id: process, title: Process }
      - { id: serve, title: Serve }
      - id: identity
        title: Identity
        layoutRole: crosscut
        crosscut: after
        children:
          - { id: idp, title: Identity provider }
flows:
  - ingest -> process
  - process -> serve
  - ingest -> idp: AUTH
  - process -> idp: AUTH
  - serve -> idp: AUTH
`,
    },
  ],
  marketecture: [
    {
      title: "Three pillars on a foundation",
      when: "Write what each region is, not its sizes. role: pillar columns share their row equally with their rows lined up; a role: layer band spreads its tiles into equal cells; role: foundation is the muted ground tier. Arrows between layers share one gutter, so their labels line up. The slide fills 16:9 by default (sheet: free opts out).",
      yaml: `diagram: "2"
kind: marketecture
title: Three pillars on a foundation
regions:
  - id: channels
    type: band
    role: layer
    title: Channels
    children:
      - Web
      - Mobile
      - Partners
  - id: pillars
    type: row
    children:
      - id: first
        type: column
        role: pillar
        title: First
        children:
          - { label: Capability one, size: card }
          - { label: Capability two, size: card }
      - id: second
        type: column
        role: pillar
        title: Second
        children:
          - { label: Capability three, size: card, emphasis: hero }
          - { label: Capability four, size: card }
      - id: third
        type: column
        role: pillar
        title: Third
        children:
          - { label: Capability five, size: card }
          - { label: Capability six, size: card }
  - id: foundation
    type: band
    role: foundation
    title: Foundation
    children:
      - { label: Governance, size: chip }
      - { label: Security, size: chip }
      - { label: Operations, size: chip }
arrows:
  - channels -> pillars: Reach
  - foundation -> pillars: Enables
`,
    },
    {
      title: "Hub and spokes",
      when: "A hub region centres on its middle child, with a group on each side. Arrows stay explicit: write them under arrows.",
      yaml: `diagram: "2"
kind: marketecture
title: Hub and spokes
regions:
  - id: overview
    type: hub
    gap: 48
    children:
      - id: inputs
        type: panel
        title: Inputs
        children:
          - { id: source-a, label: Source A }
          - { id: source-b, label: Source B }
      - { id: core, label: Hub, size: card }
      - id: outputs
        type: panel
        title: Outputs
        children:
          - { id: output-a, label: Output A }
          - { id: output-b, label: Output B }
arrows:
  - { from: inputs, to: core, route: straight }
  - { from: core, to: outputs, route: straight }
`,
    },
    {
      title: "Process row with chevrons",
      when: "Stages that follow one another left to right. connector: chevron draws an arrow in every gap; equal weights give equal stages.",
      yaml: `diagram: "2"
kind: marketecture
title: Process row
regions:
  - id: stages
    type: row
    connector: chevron
    children:
      - { label: Discover, size: card, weight: 1 }
      - { label: Build, size: card, weight: 1 }
      - { label: Run, size: card, weight: 1 }
`,
    },
  ],
};

function readKey(ref: LayoutKeyRef): LayoutGuideKey {
  const def = DEFINITIONS[ref.kind][ref.element];
  const f = def?.fields[ref.key] as FieldLike | undefined;
  if (!f)
    throw new Error(
      `layout guide: ${ref.kind} ${ref.element}.${ref.key} is not in the dialect definitions`,
    );
  const out: LayoutGuideKey = {
    element: ref.element,
    key: ref.key,
    description: f.description?.trim() ?? "",
  };
  if (f.values) out.values = f.values;
  if (
    typeof f.default === "string" ||
    typeof f.default === "number" ||
    typeof f.default === "boolean"
  )
    out.default = f.default;
  return out;
}

const line = (k: LayoutGuideKey): string => {
  const values = k.values ? ` (${k.values.join(" | ")})` : "";
  const dflt = k.default === undefined ? "" : ` [default: ${k.default}]`;
  return `- \`${k.element}.${k.key}\`${values}${dflt}: ${k.description}`;
};

/**
 * DG-235: the complexity budget layout_report advises on (`complexity-budget-limits.ts`), so an
 * author knows the numbers and the remedies before the report names them.
 */
function budgetSection(): string[] {
  const b = COMPLEXITY_BUDGET;
  return [
    "### Complexity budget",
    "",
    `layout_report adds an info advisory (never an error) when a diagram is over budget: \`budget.nodes\` above ${b.leaves} drawn nodes (${b.leavesWithStages} when root \`stages\` is written: the band names the phases, so a reader holds more nodes), \`budget.flows\` above ${b.flows} flows, \`budget.zones\` above ${b.topLevelZones} zones side by side at the top level. A folded zone or a referenced component counts as one node; notes do not count. Remedies: fold a zone (\`collapsed: true\`; the nodes and flows advisories patch the zone that removes the most), or move the zone into a component and reference it (\`ref: ws/<path>\`), which draws it as one node with its detail one click away. Diagrams may exceed the budget when the count is the point.`,
    "",
  ];
}

/** The Layout guide for one diagram kind; deterministic. */
export function layoutGuide(kind: LayoutGuideKind): LayoutGuide {
  const keys = LAYOUT_KEYS.filter((r) => r.kind === kind).map(readKey);
  const recipes = RECIPES[kind].map((r) => ({ ...r }));
  const text = [
    "## Layout",
    "",
    kind === "architecture"
      ? "Layout is automatic. These keys steer it; none is required."
      : "Regions are a flex/grid box model. Prefer a region role (layer, pillar, platform, foundation, aside) over hand-written sizes: it sets equal pillars, spread tiles and aligned rows, and the slide fills a 16:9 sheet by default. Written weight, justify, slot and direction always win.",
    "",
    ...keys.map(line),
    "",
    ...(kind === "architecture" ? budgetSection() : []),
    "### Layout recipes",
    ...recipes.flatMap((r) => [
      "",
      `#### ${r.title}`,
      r.when,
      "",
      "```yaml",
      r.yaml.trimEnd(),
      "```",
    ]),
    "",
  ].join("\n");
  return { keys, recipes, text };
}
