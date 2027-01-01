import type { ProtocolFields } from "./protocol";
import { STYLE_CANVASES, type StyleSelection } from "../../style/types";
import { DEFAULT_LABELS, styleSpelling } from "./aliases"; // DG-354
import {
  FILL_NAMES,
  OUTLINES,
  type FillName,
  type Outline,
} from "./fill-names"; // DG-415
/**
 * Field definitions of the dialect's entities, on the shared ui definition
 * base. One source for the validator (validateProps) and the JSON Schema
 * (toJsonSchema). React-free.
 */
import {
  defineComponent,
  field,
  headerGroup,
  statusGroup,
  type HeaderGroupProps,
} from "../../compat/definition";
import {
  DIAGRAM_KINDS,
  MAX_TREE_DETAILS,
  type TreeNodeDetail,
  DIRECTIONS,
  KIND_DESCRIPTION,
  KIND_DIALECT_DESCRIPTION,
  KIND_DIALECT_VALUES,
  LAYOUT_ROLES,
  type LayoutIntent,
  FLOW_DIRECTIONS,
  FLOW_KINDS,
  FLOW_SECURE,
  FLOW_STYLES,
  LAYOUT_MODES,
  LEGEND_MODES,
  LEGEND_PARTS,
  NODE_STATUS,
  NODE_AUDIENCES,
  NODE_STYLES,
  NODE_TYPES,
  VISUAL_ROLES,
  type VisualRole,
  type ArchVisualSpec,
  ZONE_KINDS,
  ZONE_NOTES,
  CROSSCUT_PLACEMENTS,
  type CrosscutPlacement,
  LABEL_MODES,
  type LabelMode,
  type LabelPlacement,
  LABEL_PLACEMENTS,
  EMPHASES,
  type Emphasis,
  MAX_STAGES,
  ZONE_PEERS,
  ZONE_FLOWS,
  type NodeStage,
  type ZoneFlow,
  type ZonePeers,
  type ZoneStages,
  ZONE_OWNERS,
  type ArchNodeType,
  type DiagramKind,
  type Direction,
  type FlowDirection,
  type FlowKind,
  type FlowSecure,
  type FlowStyle,
  type LayoutMode,
  type LegendPart,
  type NodeStatus,
  type NodeAudience,
  type NodeStyle,
  type Point,
  type Size,
  type Tone,
  type ZoneKind,
  type ZoneNotes,
  type ZoneOwner,
  // DG-92
  DEFAULT_PARTICIPANT_TYPE,
  FRAGMENT_TYPES,
  MESSAGE_KINDS,
  NOTE_SIDES,
  PARTICIPANT_TYPES,
  type FragmentType,
  type MessageKind,
  type MessageRef,
  type NoteSide,
  type ParticipantType,
  // DG-93
  ARROW_ROUTES,
  DEFAULT_MK_ITEM_STYLE,
  DEFAULT_TILE_SIZE,
  MK_ITEM_STYLES,
  // DG-121
  DEFAULT_MK_DENSITY,
  DEFAULT_MK_SHEET,
  MK_REGION_ROLES,
  MK_DENSITIES,
  MK_SHEETS,
  MK_SPAN_MAX,
  MK_ARROW_DIRECTIONS, // DG-417
  MK_TITLE_PLACEMENTS, // DG-417
  type MkArrowDirection, // DG-417
  type MkTitlePlacement, // DG-417
  MK_TILE_EMPHASES,
  type MkRegionRole,
  type MkDensity,
  type MkSheet,
  type MkTileEmphasis,
  REGION_ALIGNS,
  REGION_CONNECTORS,
  REGION_DIRECTIONS,
  REGION_JUSTIFIES,
  REGION_TYPES,
  TILE_SIZES,
  type ArrowRoute,
  type MkItemStyle,
  type MkPadding,
  type RegionAlign,
  type RegionConnector,
  type RegionDirection,
  type RegionJustify,
  type RegionType,
  type TileSize,
  // DG-94
  DEFAULT_GATEWAY_KIND,
  DEFAULT_PROCESS_DIRECTION,
  DEFAULT_STEP_TYPE,
  GATEWAY_KINDS,
  STEP_TYPES,
  type GatewayKind,
  type StepType,
  // DG-96
  DEFAULT_TREE_DIRECTION,
  DEFAULT_TREE_VARIANT,
  TREE_VARIANTS,
  type TreeVariant,
  // DG-95
  DEFAULT_ERD_ARRANGEMENT,
  DEFAULT_ERD_DETAIL,
  ERD_ARRANGEMENTS,
  ERD_DETAILS,
  ERD_HINT_ROLES,
  type ErdArrangement,
  type ErdDetail,
  type ErdHintRole,
} from "./types";
// DG-243: flow motion.
import {
  FLOW_ANIMATIONS,
  FLOW_FREQUENCIES,
  type FlowAnimation,
  type FlowFrequency,
} from "./types";

// DG-119 B: one key, written at the root and on a flow (the flow's own key wins).
const ROOT_LABEL_MODE = field.enum({
  values: LABEL_MODES,
  default: "inline",
  description:
    "How connection labels are drawn: inline (the default) draws the whole text; short wraps it to two lines of at most 16 characters with an ellipsis, the full text on hover; numbered draws a circled number on the line and lists the text in the legend. A flow's own labelMode wins.",
});
const ROOT_LABEL_PLACEMENT = field.enum({
  values: LABEL_PLACEMENTS,
  default: "beside",
  description:
    "Where connection labels sit: beside (the default) puts the words next to the line, with a modest gap kept for them; center between the ranks, the earlier look; turn at a bend of the line. When no free spot exists the label becomes a numbered marker listed in the legend. A flow's own labelPlacement wins.",
});
const FLOW_LABEL_PLACEMENT = field.enum({
  values: LABEL_PLACEMENTS,
  description:
    "Where this flow's label sits; overrides the diagram's labelPlacement. center: between the ranks; beside: next to the line; turn: at a bend. With no free spot it becomes a numbered marker.",
});
const FLOW_LABEL_MODE = field.enum({
  values: LABEL_MODES,
  description:
    "How this flow's label is drawn; overrides the diagram's labelMode. inline: the whole text; short: two lines of at most 16 characters with an ellipsis, the full text on hover; numbered: a circled number on the line, the text in the legend.",
});

// DG-120 C: comparable sibling zones and their shared stage columns.
const ZONE_PEERS_FIELD = field.enum({
  values: ZONE_PEERS,
  description:
    "How this zone's direct child zones compare along its flow. equal: they take one extent and share a leading border, under any arrangement; compare: equal, and their steps line up in shared stage columns with first and last nodes aligned (pin a node with stage); free: each keeps its own extent. Omitted: unconnected child zones of a zone with no arrangement or arrangement: parallel are treated as equal.",
});
const ZONE_STAGES_FIELD = field.union({
  of: [
    field.array({ of: field.string({ min: 1 }), min: 1, max: MAX_STAGES }),
    field.integer({ min: 1, max: MAX_STAGES }),
  ],
  description:
    "Only with peers: compare. The shared stage columns of the compared child zones: a list of stage names in order, or a count. A node of a compared zone names its column with stage. Omitted: as many columns as the longest child has steps.",
});
const NODE_STAGE_FIELD = field.union({
  of: [field.integer({ min: 1, max: MAX_STAGES }), field.string({ min: 1 })],
  description:
    "The stage column this node sits in: a number from 1, or a stage name. A top-level node takes a column of the diagram's root stages banner; a node of a zone compared by its parent's peers: compare takes one of that parent's stages. Omitted: its place along the flow decides.",
});
// DG-233: the root stages banner (architecture only) and a top-level zone's column in it.
const ROOT_STAGES_FIELD = field.union({
  of: [
    field.array({ of: field.string({ min: 1 }), min: 1, max: MAX_STAGES }),
    field.integer({ min: 1, max: MAX_STAGES }),
  ],
  description:
    "Architecture only. The phases of the whole diagram, in flow order: a list of stage names, or a count. Draws a band of chevrons across the flow (above it in LR, beside it in TB) and puts every top-level node and zone in a stage column: its written stage, else its place along the flows. Other kinds report not-for-kind.",
});
const ZONE_STAGE_FIELD = field.union({
  of: [field.integer({ min: 1, max: MAX_STAGES }), field.string({ min: 1 })],
  description:
    "Only on a top-level zone, with root stages: the stage column the zone sits in, a number from 1 or a name from the root stages. Omitted: its place along the flows decides.",
});

// DG-234: the root overview hint (architecture only), read by the balanced and simplified
// detail levels of the technical lens; the faithful level draws the file as written.
const ROOT_OVERVIEW_FIELD = field.object({
  fields: {
    fold: field.array({
      of: field.string({ min: 1 }),
      description:
        "Zone ids the balanced and simplified detail levels fold to a chip, instead of folding the deepest zones automatically to the leaf budget (12 balanced, 7 simplified).",
    }),
    focal: field.string({
      min: 1,
      description:
        "The node or zone id the balanced and simplified detail levels mark focal (drawn in the accent, its flows too), instead of any written emphasis: focal.",
    }),
  },
  description:
    "Architecture only. How the reader's balanced and simplified detail levels of the technical lens show this diagram: which zones fold and which element is focal. The detail level is view state, never written here; the faithful level ignores this hint. Other kinds report not-for-kind.",
});

// DG-231: one key on a node, a zone and a flow.
const EMPHASIS_FIELD = field.enum({
  values: EMPHASES,
  description:
    "focal marks what the picture is about: drawn in the accent (tinted fill, accent stroke and title); a flow touching a focal element takes the accent stroke and arrowhead, every other flow stays muted. Keep to one or two per diagram; more is an emphasis.budget advisory in layout_report, still drawn. Architecture diagrams only: any other kind reports not-for-kind.",
});

// DG-415 (RS-36 A1, A3): a theme fill and an outline, on marketecture tiles and regions and on
// architecture nodes and zones.
const FILL_FIELD = field.enum({
  values: FILL_NAMES,
  description:
    "A theme fill for the box's background: hero, other, zone, pill, muted (the diagram roles), accent, highlight, contrast (the brand family), paper (the theme's surface), infra (infrastructure) or zone-<x> (the theme's zone roles). The text and icons inside take the theme's inverse or strong ink, whichever reads better on it; the frame line goes unless outline is written. Never a colour. Omitted: today's look.",
});
const OUTLINE_FIELD = field.enum({
  values: OUTLINES,
  description:
    "solid or dashed: a 2 px border (dashed: 8 on, 6 off) in the diagram's muted line colour. A dashed box without fill has no background. Omitted: today's frame.",
});

const LAYOUT_INTENT_FIELDS = {
  layoutRole: field.enum({
    values: LAYOUT_ROLES,
    description:
      "Contextual layout role. support: placed as a tier beside the siblings it connects to (below them in LR, right of them in TB), unless it has written supports; crosscut (zones only): a bar as long as its parent's content along the flow, before or after it (crosscut), whose flows to that content are drawn once, to the content's border; source: never taken as the thing a support serves; process and consumer name the role without moving it; auto (the default) ignores a catalog entry's role.",
  }),
  supports: field.array({
    of: field.string({ min: 1 }),
    description:
      "Sibling node/zone IDs this item supports (shared infrastructure). Places it below them in LR, to their right in TB; adds no flow; an arrangement written on the parent turns it off.",
  }),
};

const TONES = statusGroup.fields.status.values;

// P4: library gap — no recursive/$ref field kind; children are checked entry by entry.
const OPEN_ENTRY = field.object({ fields: {}, open: true });
const POSITION = field.object({
  fields: {
    x: field.number({ required: true }),
    y: field.number({ required: true }),
  },
  description: "Top-left position; only under layout: manual.",
});
// Owner decision 2026-10-10: a zone resized by hand on the canvas keeps that size here
// (`sizing: manual` on the canvas); without it the zone wraps its children (auto-fit).
const SIZE = field.object({
  fields: {
    width: field.number({ required: true, min: 1 }),
    height: field.number({ required: true, min: 1 }),
  },
  description:
    "Width and height of a zone resized by hand; only under layout: manual. Omit to size it around its children.",
});
const CLASS_LIST = field.array({
  of: field.string({ min: 1 }),
  description:
    "Names of style classes defined in the diagram’s styles section.",
});

// DG-26 — v1 keys (maintainer ruling 2026-09-27: nodes are reference-first). No `tier` on
// DOCS/STATUS/EXPAND: the inspector shows them under Advanced (form-spec.ts:89). REF is
// essential: it is what the node is.
// DG-147: or one section of a hosted document (docs-link.ts); another ws/ value is a warning.
const DOCS = field.string({
  description:
    "Link to the product's documentation (https://…), or to one section of a hosted document: ws/<document id>#section:<heading id>, or ws/<document id>#part:<part path>/section:<heading id> in a research document.",
});
// DG-286 M6: what opens from the element (element-links.ts); targets are checked there.
const LINKS = field.array({
  max: 50,
  of: field.union({
    of: [
      field.string({ min: 1 }),
      field.object({
        fields: {
          to: field.string({ required: true, min: 1 }),
          title: field.string(),
        },
      }),
    ],
  }),
  description:
    "What opens from this element, in the order readers see it. Each link is a target, or { to, title } with the title readers see: a workspace item ws/<id>, one section of a document ws/<id>#section:<heading id>, a diagram's story ws/<id>#story (or ws/<id>#story:<step id> from one step), or a web address https://…. Another value is a warning and opens nothing.",
});
const STATUS = field.enum({
  values: NODE_STATUS,
  description:
    "Run state: ok, degraded, down or planned. Shown on the details card (DG-25).",
});
// DG-138: the author's local choice, so never one a catalog or diagram reference supplies.
const AUDIENCE = field.enum({
  values: NODE_AUDIENCES,
  description:
    "Who may see this element in exported output: internal elements carry an Internal mark and are left out of customer output with everything inside them, every flow touching them (a chain of flows is cut there, never bridged), every zone left empty, and every note, supports entry, story target and callout naming them, and every story step left with no target; the customer figure is then laid out again. customer (or absent) is shown to everyone.",
});
const REF = field.string({
  min: 1,
  tier: "essential",
  description:
    "What this node is: catalog/<vendor>/<folder>/…/<entry> for a catalog item (catalog/aws/databases/rds), or ws/<folder>/<file name> for another diagram. Keys written beside it override what it supplies.",
});
const EXPAND = field.boolean({
  default: false,
  description:
    "Only when ref names a diagram: false draws it as one node, true draws its content inline as a zone.",
});
/**
 * DG-116: `expand` on a host of another kind (participant, region, tile, tree node, ERD table):
 * with a `ws/` ref, true draws the referenced diagram read-only in a frame inside the host.
 */
const FRAME_EXPAND = field.boolean({
  default: false,
  description:
    "Only when ref names a diagram (ws/…): true draws that diagram read-only in a frame inside this element; false or absent opens it as a drill-in.",
});
const COMPONENT = field.object({
  fields: {
    catalog: field.string({
      description: "Full source catalog reference for this component.",
    }),
    state: field.enum({
      values: ["draft", "published"],
      description:
        "Resolved publication state; managed by the component service.",
    }),
    icon: field.string({
      description:
        "Icon (vendor/name) of this diagram when another diagram references it.",
    }),
    description: field.string({
      description:
        "One sentence about this diagram (Home, the collapsed reference).",
    }),
    // Carried, not checked in R1: the point shape and protection are R2's (success-plan :69).
    extensionPoints: field.array({ of: OPEN_ENTRY }),
  },
  description:
    "Describes this diagram as a reusable part (it usually lives under components/).",
});
// end DG-26

const STORY = field.object({
  fields: {
    autoplay: field.boolean({
      description:
        "Reserved preference. Start playback with Play; stories never start automatically.",
    }),
    steps: field.array({
      required: true,
      max: 100,
      of: field.object({
        fields: {
          title: field.string({ required: true, min: 1 }),
          // DG-137: the pattern (STORY_STEP_ID_SOURCE, types.ts) is added in schema.ts.
          id: field.string({
            description:
              'Stable id a document references this step by: "st-" and 3 to 8 lowercase letters or digits, unique in the story. Omitted: the hosted editor and MCP add one on save.',
          }),
          targets: field.array({
            required: true,
            min: 1,
            max: 100,
            of: field.string({ min: 1 }),
            description:
              "Node, zone, diagram instance, qualified inner id, or an existing flow expression.",
          }),
          text: field.string({
            description:
              "Markdown narration; raw HTML and images are not rendered.",
          }),
          duration: field.number({ min: 1, max: 300, default: 8, unit: "s" }),
          callouts: field.array({
            max: 20,
            of: field.object({
              fields: {
                at: field.string({
                  required: true,
                  min: 1,
                  description:
                    "Node or zone endpoint id, including qualified inner ids.",
                }),
                text: field.string({ required: true, min: 1 }),
              },
            }),
          }),
        },
      }),
    }),
  },
});

const VISUAL_IDS = field.array({ max: 1000, of: field.string({ min: 1 }) });
const VISUAL = field.object({
  fields: {
    composition: field.enum({
      values: ["deployment", "process"],
      description:
        "Deployment separates a control plane; process lays out a compact stage journey.",
    }),
    controlPlane: VISUAL_IDS,
    hide: VISUAL_IDS,
    lanes: field.array({
      max: 100,
      of: field.object({
        fields: {
          id: field.string({ required: true, min: 1 }),
          role: field.enum({ required: true, values: VISUAL_ROLES }),
          title: field.string({ required: true, min: 1 }),
          of: VISUAL_IDS,
        },
      }),
    }),
    boxes: field.array({
      max: 1000,
      of: field.object({
        fields: {
          id: field.string({ required: true, min: 1 }),
          lane: field.string({ required: true, min: 1 }),
          title: field.string({ required: true, min: 1 }),
          members: field.array({
            required: true,
            max: 1000,
            of: field.string({ min: 1 }),
          }),
          boundary: field.string({
            min: 1,
            description:
              "Exact technical zone or component represented by this box.",
          }),
          processes: field.array({ max: 20, of: field.string({ min: 1 }) }),
          sub: VISUAL_IDS,
          aside: field.boolean(),
          summary: field.boolean({
            description:
              "Show the capability title while retaining all members for drill-down.",
          }),
          slot: field.integer({
            min: 0,
            max: 1000,
            description:
              "Stable row index shared by comparable boxes across lanes.",
          }),
        },
      }),
    }),
    flows: field.array({
      max: 2000,
      of: field.object({
        fields: {
          from: field.string({ required: true, min: 1 }),
          to: field.string({ required: true, min: 1 }),
          process: field.string({ min: 1 }),
          label: field.string(),
        },
      }),
    }),
  },
});

export interface RootInput {
  diagram: "1" | 1 | "0" | 0;
  title?: string;
  // DG-68: one-sentence prose under the title, in the title block.
  description?: string;
  /** Optional long-form Markdown, separate from the summary. */
  documentation?: string;
  direction?: Direction;
  nodeStyle?: NodeStyle;
  theme?: string;
  style?: StyleSelection;
  legend?: (typeof LEGEND_MODES)[number] | readonly LegendPart[];
  layout?: LayoutMode;
  labelMode?: LabelMode;
  labelPlacement?: LabelPlacement;
  acts?: readonly (readonly string[])[]; // DG-122 C
  stages?: ZoneStages; // DG-233
  overview?: { fold?: readonly string[]; focal?: string }; // DG-234
  zones?: readonly Record<string, unknown>[];
  nodes?: readonly Record<string, unknown>[];
  flows?: readonly (string | Record<string, unknown>)[];
  styles?: Record<string, unknown>;
  notes?: readonly { at: string; text: string }[];
  // DG-26
  component?: Record<string, unknown>;
  story?: {
    autoplay?: boolean;
    steps: readonly {
      title: string;
      id?: string; // DG-137
      targets: readonly string[];
      text?: string;
      duration?: number;
      callouts?: readonly { at: string; text: string }[];
    }[];
  };
  visual?: ArchVisualSpec;
  // end DG-26
}

const V1_DIAGRAM = field.enum({
  values: ["1", 1, "0", 0],
  required: true,
  description: 'Dialect version: "1". Files that say "0" still open.',
});

// The v1 root fields. `ROOT_DEF` (below) is exactly these and still generates
// schema/arch-diagram.v1.schema.json byte for byte; `ROOT_DEF_V2` adds `kind` (DG-91).
const ROOT_FIELDS = {
  diagram: V1_DIAGRAM,
  title: field.string(),
  // DG-68: the title block's prose line (title-block.tsx); previously accepted nowhere,
  // so a `description:` key was a silent "unknown-prop" warning.
  description: field.string({
    description:
      "One-sentence summary of the diagram, under the title on the canvas.",
  }),
  documentation: field.string({
    max: 100_000,
    description:
      "Optional long-form Markdown documentation; raw HTML is not rendered.",
  }),
  direction: field.enum({
    values: DIRECTIONS,
    default: "LR",
    description:
      "Main flow axis of the whole diagram: LR (left to right, the default) or TB (top to bottom); a zone's own direction overrides it inside that zone.",
  }),
  nodeStyle: field.enum({ values: NODE_STYLES, default: "icon" }),
  theme: field.string({ description: "Brand theme family for the canvas." }),
  style: field.object({
    fields: {
      technical: field.enum({
        values: ["inherit", styleSpelling("atlas-clean")],
        description:
          "Technical drawing profile; inherit uses the workspace or theme selection.",
      }),
      // DG-354: the built-in profiles as the active pack spells them (canonical atlas-clean and
      // marketecture), so the validator's messages name the stored ids; the schema builder
      // respells them for another table (aliases.ts `spellSchema`).
      visual: field.enum({
        values: ["inherit", styleSpelling("marketecture")],
        description:
          "Visual drawing profile; inherit uses the workspace or theme selection.",
      }),
      // DG-416 (RS-36 A2): the diagram's ground, independent of the app's light or dark mode.
      // DG-468: `none`, no ground panel; and the one-frame rule of a document embed.
      canvas: field.enum({
        values: STYLE_CANVASES,
        default: "default",
        description:
          "Architecture and marketecture only. default draws the diagram on a framed ground panel: the theme's canvas colour and, on a marketecture slide, a sheet with its own border, corner radius and shadow. dark draws the ground panel dark, with region frames, text and arrows in the theme's diagram roles (ground, zone, muted, typography). none draws no ground panel at all (no fill, border, radius or shadow): regions and tiles stand on the surface around the diagram. Each holds in every lens, the viewer, exports and embeds. One frame per embed: a document embed whose frame is plain or card (card is the default) draws a default canvas without its ground panel, because the document's frame is the one frame; with frame=none the diagram's own canvas is the only frame. A dark canvas keeps its ground in every embed: its text is drawn for it.",
      }),
    },
  }),
  legend: field.union({
    of: [
      field.enum({ values: LEGEND_MODES }),
      field.array({ of: field.enum({ values: LEGEND_PARTS }) }),
    ],
    default: "auto",
  }),
  layout: field.enum({
    values: LAYOUT_MODES,
    default: "auto",
    description:
      "auto (the default) places everything from the flows and hints; manual uses the written position of every zone and node.",
  }),
  labelMode: ROOT_LABEL_MODE, // DG-119 B
  labelPlacement: ROOT_LABEL_PLACEMENT, // DG-119 D
  // DG-122 C: story acts, one rank band each (resolveActs, acts.ts).
  acts: field.array({
    of: field.array({ of: field.string({ min: 1 }), min: 1 }),
    description:
      "Groups top-level zones into story acts, in reading order: each act is one band along the main flow, its zones stacked across it, with a wider gap between acts. Omitted: inferred from story steps whose targets are all top-level zones. [] switches acts off.",
  }),
  stages: ROOT_STAGES_FIELD, // DG-233
  overview: ROOT_OVERVIEW_FIELD, // DG-234
  zones: field.array({ of: OPEN_ENTRY }),
  nodes: field.array({ of: OPEN_ENTRY }),
  flows: field.array({
    of: field.union({ of: [field.string(), OPEN_ENTRY] }),
  }),
  // P4: library gap — no map-of field kind; each style is checked with STYLE_DEF.
  styles: OPEN_ENTRY,
  notes: field.array({
    of: field.object({
      fields: {
        at: field.string({ required: true }),
        text: field.string({ required: true }),
      },
    }),
  }),
  // DG-26
  component: COMPONENT,
  story: STORY,
  visual: VISUAL,
  // end DG-26
};

export const ROOT_DEF = defineComponent<RootInput>()({
  id: "arch-diagram",
  version: 0,
  label: "Diagram",
  description: "brand-ui architecture diagram, dialect v1.",
  groups: [],
  fields: ROOT_FIELDS,
  codeOnly: [],
  targets: [],
});

// DG-91 — dialect v2 = v1 + root `kind`. Only a `diagram: "2"` file is checked with this
// definition; v0/v1 files keep ROOT_DEF, where a root `kind` stays an unknown-prop warning.
// `kind` absent adds nothing to the AST.
export interface RootInputV2 extends Omit<RootInput, "diagram"> {
  diagram: "2" | 2;
  kind?: DiagramKind;
  brand?: "on" | "off"; // DG-610
}

export const ROOT_FIELDS_V2 = {
  ...ROOT_FIELDS,
  diagram: field.enum({
    values: KIND_DIALECT_VALUES,
    required: true,
    description: KIND_DIALECT_DESCRIPTION,
  }),
  kind: field.enum({
    values: DIAGRAM_KINDS,
    default: "architecture",
    tier: "essential",
    description: KIND_DESCRIPTION,
  }),
  // DG-610: read in every dialect version; it stands here so the v1 schema stays as it is.
  // normalize reports a wrong line itself (brand-rules.mjs `readBrand`).
  brand: field.enum({
    values: ["on", "off"],
    default: "on",
    description:
      "on (the default, the same as no line) keeps every fill to the theme's fill names. off also allows a custom colour in fill and titleFill. Written in lower case.",
  }),
};

export const ROOT_DEF_V2 = defineComponent<RootInputV2>()({
  id: "arch-diagram",
  version: 0,
  label: "Diagram",
  description: "brand-ui architecture diagram, dialect v2.",
  groups: [],
  fields: ROOT_FIELDS_V2,
  codeOnly: [],
  targets: [],
});
// end DG-91

// DG-92 — the sequence vocabulary (docs/dialect-v2.md §7). A `diagram: "2"`, `kind: sequence` file
// is checked with ROOT_DEF_SEQUENCE: the v2 root plus `participants`, `messages` and `fragments`,
// with `notes` in the sequence shape. The keys NOT_FOR_KIND.sequence rejects stay in the
// definition (their shape is still checked) and are reported `not-for-kind` by normalize.
// List items are open here and checked entry by entry, like zones and nodes, so one bad entry
// does not hide the others.
/** A message by id or by 1-based position (`MessageRef`). */
const MESSAGE_REF_OF = [
  field.string({ min: 1 }),
  field.integer({ min: 1 }),
] as const;
const MESSAGE_REF = (description: string) =>
  field.union({ of: MESSAGE_REF_OF, description });
const MESSAGE_REF_REQUIRED = (description: string) =>
  field.union({ of: MESSAGE_REF_OF, required: true, description });

export interface ParticipantInput {
  id: string;
  title?: string;
  type?: ParticipantType;
  icon?: string;
  ref?: string;
  expand?: boolean;
}

export const PARTICIPANT_DEF = defineComponent<ParticipantInput>()({
  id: "seq-participant",
  version: 0,
  label: "Participant",
  groups: [],
  fields: {
    id: field.string({ required: true, min: 1 }),
    ref: field.string({
      min: 1,
      tier: "essential",
      description:
        "What this participant is: catalog/<vendor>/<folder>/…/<entry> or ws/<folder>/<file name>. Keys written beside it override what it supplies.",
    }),
    expand: FRAME_EXPAND,
    title: field.string({ tier: "essential" }),
    type: field.enum({
      values: PARTICIPANT_TYPES,
      default: DEFAULT_PARTICIPANT_TYPE,
      tier: "essential",
      description:
        "Stereotype drawn on the lifeline header: actor, system, service, boundary, control or database.",
    }),
    icon: field.string({
      description: "Icon name vendor/name; overrides the reference's icon.",
    }),
  },
  codeOnly: [],
  targets: [],
});

/** Connection metadata; usableIn governs node placement, not connection identity. */
const PROTOCOL_FIELDS = {
  protocol: field.string({
    tier: "essential",
    description:
      "Compact protocol text, including ports or versions; otherwise the referenced catalog label.",
  }),
  protocolRef: field.string({
    min: 1,
    tier: "essential",
    description:
      "catalog/<vendor>/<entry> for any catalog item, or ws/<folder>/…/<diagram> for a workspace diagram of any kind; the chip shows its icon and name; an explicit protocol label wins.",
  }),
  secure: field.enum({
    values: FLOW_SECURE,
    description:
      "Connection security, retained in accessible text and catalog details.",
  }),
};

export interface MessageInput {
  id?: string;
  from: string;
  to: string;
  label?: string;
  kind?: MessageKind;
  protocol?: string;
  protocolRef?: string;
  security?: FlowSecure;
  step?: number;
}

export const MESSAGE_DEF = defineComponent<MessageInput>()({
  id: "seq-message",
  version: 0,
  label: "Message",
  groups: [],
  fields: {
    id: field.string({
      min: 1,
      description:
        "Names this message for fragments, notes and stories (otherwise use its 1-based position).",
    }),
    from: field.string({ required: true, min: 1 }),
    to: field.string({ required: true, min: 1 }),
    label: field.string({ tier: "essential" }),
    kind: field.enum({
      values: MESSAGE_KINDS,
      tier: "essential",
      description:
        "sync (default), async, return, self (from equals to), create or destroy.",
    }),
    protocolRef: field.string({
      min: 1,
      tier: "essential",
      description:
        "catalog/<vendor>/<entry> for any catalog item, or ws/<folder>/…/<diagram> for a workspace diagram of any kind; the chip shows its icon and name; an explicit protocol label wins.",
    }),
    protocol: field.string({
      description: "Mono badge, e.g. HTTPS 443, TLS 1.3, TCP.",
      tier: "essential",
    }),
    security: field.enum({
      values: FLOW_SECURE,
      description: "Security chip, as on an architecture flow.",
    }),
    step: field.integer({ min: 1 }),
  },
  codeOnly: [],
  targets: [],
});

export interface FragmentInput {
  type: FragmentType;
  title?: string;
  from: MessageRef;
  to?: MessageRef;
  else?: readonly { at: MessageRef; title?: string }[];
  and?: readonly { at: MessageRef; title?: string }[];
  fragments?: readonly Record<string, unknown>[];
}

/** An `else`/`and` list: where each further operand starts (owner decision 2026-10-04). */
const OPERANDS = (description: string) =>
  field.array({
    max: 20,
    description,
    of: field.object({
      fields: {
        at: MESSAGE_REF_REQUIRED(
          "First message of this operand: its id or 1-based position.",
        ),
        title: field.string({ description: "This operand's guard." }),
      },
    }),
  });

export const FRAGMENT_DEF = defineComponent<FragmentInput>()({
  id: "seq-fragment",
  version: 0,
  label: "Fragment",
  groups: [],
  fields: {
    type: field.enum({
      values: FRAGMENT_TYPES,
      required: true,
      tier: "essential",
    }),
    title: field.string({
      tier: "essential",
      description: "Guard or label beside the operator, e.g. ticket valid.",
    }),
    from: MESSAGE_REF_REQUIRED(
      "First message inside: its id or 1-based position.",
    ),
    to: MESSAGE_REF(
      "Last message inside: its id or 1-based position. Defaults to from.",
    ),
    else: OPERANDS(
      "alt only: where each further alternative starts, drawn as a dashed separator above that message.",
    ),
    and: OPERANDS(
      "par only: where each further parallel branch starts, drawn as a dashed separator above that message.",
    ),
    fragments: field.array({ of: OPEN_ENTRY }),
  },
  codeOnly: [],
  targets: [],
});

export interface SeqNoteInput {
  at: string | readonly string[];
  side?: NoteSide;
  text: string;
  after?: MessageRef;
}

export const SEQ_NOTE_DEF = defineComponent<SeqNoteInput>()({
  id: "seq-note",
  version: 0,
  label: "Note",
  groups: [],
  fields: {
    at: field.union({
      required: true,
      of: [
        field.string({ min: 1 }),
        field.array({ min: 2, max: 2, of: field.string({ min: 1 }) }),
      ],
      description:
        "A participant id, or two participant ids for a note over both.",
    }),
    side: field.enum({
      values: NOTE_SIDES,
      description:
        "over, left or right of the participant; a two-participant note is always over. Defaults to right (over for two).",
    }),
    text: field.string({ required: true }),
    after: MESSAGE_REF(
      "The message this note follows: its id or 1-based position. Omitted: above the first message.",
    ),
  },
  codeOnly: [],
  targets: [],
});

export interface RootInputSequence extends Omit<RootInputV2, "notes"> {
  notes?: readonly Record<string, unknown>[];
  participants?: readonly Record<string, unknown>[];
  messages?: readonly (string | Record<string, unknown>)[];
  fragments?: readonly Record<string, unknown>[];
}

export const ROOT_DEF_SEQUENCE = defineComponent<RootInputSequence>()({
  id: "arch-diagram",
  version: 0,
  label: "Diagram",
  description: "brand-ui sequence diagram, dialect v2.",
  groups: [],
  fields: {
    ...ROOT_FIELDS_V2,
    participants: field.array({
      max: 100,
      of: OPEN_ENTRY,
      description:
        "Lifelines, left to right. Omitted: every participant named in messages, in order of first appearance.",
    }),
    messages: field.array({
      max: 2000,
      of: field.union({ of: [field.string(), OPEN_ENTRY] }),
      description:
        "Top to bottom: a -> b: label (sync), a ->> b (async), a --> b (return), or a mapping.",
    }),
    fragments: field.array({ max: 500, of: OPEN_ENTRY }),
    notes: field.array({ max: 500, of: OPEN_ENTRY }),
  },
  codeOnly: [],
  targets: [],
});
// end DG-92

// DG-93 — the marketecture vocabulary (docs/dialect-v2.md §8). A `diagram: "2"`,
// `kind: marketecture` file is checked with ROOT_DEF_MARKETECTURE: the v2 root plus `regions`
// and `arrows`. The keys NOT_FOR_KIND.marketecture rejects stay in the definition (their shape is
// still checked) and are reported `not-for-kind` by normalize. Region children are open here and
// checked entry by entry (normalize-marketecture.ts tells a region, tile, caption and badge apart
// by their keys), so one bad entry does not hide the others.
const MK_ID = field.string({
  min: 1,
  description:
    "Names this entry for arrows, stories and layout. Omitted: derived from its ref, label or title (docs/dialect-v2.md §8.5).",
});
const MK_WEIGHT = field.number({
  min: 0,
  description:
    "Share of the parent's main axis among weighted siblings (never below the entry's own size); 0 or omitted (the default) = its own size. Equal weights make equal pillars. Ignored in a grid.",
});
const MK_SLOT = field.integer({
  min: 0,
  description:
    "Shared row: entries with the same slot number in sibling columns start at the same height. Omitted (the default): stacked without alignment.",
});
// DG-121: shared by every entry, as weight and slot are.
const MK_SPAN = field.integer({
  min: 1,
  max: MK_SPAN_MAX,
  description:
    "How many cells of its band or grid the entry takes, with the gaps between them, so it lines up with a neighbour of single cells. Omitted (the default): one cell. In a grid, at most its columns.",
});
const MK_REF = (what: string) =>
  field.string({
    min: 1,
    tier: "essential",
    description: `What this ${what} is: catalog/<vendor>/<folder>/…/<entry> for a catalog item, or ws/<folder>/<file name> for another diagram (a drill-in, or with expand: true a frame drawing it). Keys written beside it override what it supplies.`,
  });
const MK_ICON = field.string({
  nullable: true,
  description: "Icon name vendor/name; overrides the reference's icon.",
});
const MK_ART = field.string({
  nullable: true,
  description:
    "Drawing reference: design/<slug> (a bundled illustration), catalog/illustration-primitives/<slug> (a drawing of the catalog's Illustration Primitives) or ws/<id> (an uploaded Image asset). Drawn in place of the icon; the icon stays as the fallback.",
});
const MK_LENGTH = (description: string) =>
  field.number({ min: 0, max: 400, description });

export interface RegionInput {
  id?: string;
  type: RegionType;
  role?: MkRegionRole;
  title?: string | null;
  icon?: string | null;
  ref?: string;
  expand?: boolean;
  direction?: RegionDirection;
  gap?: number;
  padding?: MkPadding;
  align?: RegionAlign;
  justify?: RegionJustify;
  weight?: number;
  slot?: number;
  span?: number;
  columns?: number;
  connector?: RegionConnector;
  fill?: FillName; // DG-415
  outline?: Outline; // DG-415
  titlePlacement?: MkTitlePlacement; // DG-417
  titleFill?: FillName; // DG-417
  children?: readonly (string | Record<string, unknown>)[];
}

export const REGION_DEF = defineComponent<RegionInput>()({
  id: "mk-region",
  version: 0,
  label: "Region",
  groups: [],
  fields: {
    id: MK_ID,
    type: field.enum({
      values: REGION_TYPES,
      required: true,
      tier: "essential",
      description:
        "panel (framed, stacked), band (full-width strip), column (one pillar), row (side by side), grid (columns), stack (invisible vertical group) or hub (a row centred on its middle child).",
    }),
    role: field.enum({
      values: MK_REGION_ROLES,
      tier: "essential",
      description:
        "What the region means on the slide; it sets layout defaults and never changes the type. layer: a full-width tier whose tiles spread (two to both ends, three or more in equal cells); pillar: a column sharing its row equally with its sibling pillars, rows aligned across them; platform or foundation: a bottom tier like a layer, drawn with a muted fill; hub: as the hub type; aside: a narrow side column at its content width. Consecutive layers get one gutter height so their arrows line up. A written weight, justify, slot or direction wins. Omitted (the default): no role defaults.",
    }),
    title: field.string({
      nullable: true,
      tier: "essential",
      description: "Header text; a region with a title gets a header band.",
    }),
    icon: MK_ICON,
    ref: MK_REF("region"),
    expand: FRAME_EXPAND,
    direction: field.enum({
      values: REGION_DIRECTIONS,
      description:
        "Main axis: row (left to right) or column (top to bottom). Default by type: band, row, grid and hub row; panel, column and stack column. A grid is always row-major.",
    }),
    gap: MK_LENGTH(
      "Space between children in px. Default by type: panel 12, band 16, column 12, row 16, grid 12, stack 16, hub 48.",
    ),
    padding: field.union({
      of: [
        field.number({ min: 0, max: 400 }),
        field.object({
          fields: {
            top: field.number({ min: 0, max: 400 }),
            right: field.number({ min: 0, max: 400 }),
            bottom: field.number({ min: 0, max: 400 }),
            left: field.number({ min: 0, max: 400 }),
          },
        }),
      ],
      description:
        "Inner space in px: one number, or top/right/bottom/left. Defaults by type.",
    }),
    align: field.enum({
      values: REGION_ALIGNS,
      description:
        "Cross-axis placement of the children: start, center, end or stretch. Default: stretch (hub: center).",
    }),
    justify: field.enum({
      values: REGION_JUSTIFIES,
      description:
        "Where spare main-axis space goes when no child has a weight: start, center, end or between. Default: start, so tiles pack to the left.",
    }),
    weight: MK_WEIGHT,
    slot: MK_SLOT,
    span: MK_SPAN,
    columns: field.integer({
      min: 1,
      max: 12,
      description: "grid only: the number of equal columns (default 3).",
    }),
    connector: field.enum({
      values: REGION_CONNECTORS,
      description:
        "row only: chevron draws a chevron in every gap (a process row). Omitted (the default): no connector.",
    }),
    fill: FILL_FIELD, // DG-415
    outline: OUTLINE_FIELD, // DG-415
    // DG-417 (RS-36 A6): the title as the first cell of a horizontal region.
    titlePlacement: field.enum({
      values: MK_TITLE_PLACEMENTS,
      description:
        "header (the default) draws the title in a band above the children; cell draws it as a filled label cell at the start of a horizontal region (a row or band, or a layer, platform or foundation), one cell as wide as a tile, in centred bold text. Needs a title.",
    }),
    titleFill: field.enum({
      values: FILL_NAMES,
      description:
        "The theme fill of the title cell (titlePlacement: cell), a fill name as for fill. Omitted: infra.",
    }),
    children: field.array({
      max: 500,
      of: field.union({ of: [field.string({ min: 1 }), OPEN_ENTRY] }),
      description:
        "In order: regions (with type), tiles (label or ref; a bare string is a tile label), captions (text) and badges (badge).",
    }),
  },
  codeOnly: [],
  targets: [],
});

export interface TileInput {
  id?: string;
  label?: string | null;
  caption?: string | null;
  icon?: string | null;
  /** DG-172: `design/<slug>` or `ws/<id>`, drawn in place of the icon. */
  art?: string | null;
  size?: TileSize;
  emphasis?: MkTileEmphasis;
  ref?: string;
  expand?: boolean;
  badges?: readonly string[];
  members?: readonly (string | { label: string; icon?: string })[];
  fill?: FillName; // DG-415
  outline?: Outline; // DG-415
  weight?: number;
  slot?: number;
  span?: number;
}

export const TILE_DEF = defineComponent<TileInput>()({
  id: "mk-tile",
  version: 0,
  label: "Tile",
  groups: [],
  fields: {
    id: MK_ID,
    ref: MK_REF("tile"),
    expand: FRAME_EXPAND,
    label: field.string({
      nullable: true,
      tier: "essential",
      description: "The tile's name; a catalog ref supplies its short name.",
    }),
    caption: field.string({
      nullable: true,
      description:
        "A sentence under the label; a catalog ref supplies it on card and bullet sizes.",
    }),
    icon: MK_ICON,
    art: MK_ART,
    size: field.enum({
      values: TILE_SIZES,
      default: DEFAULT_TILE_SIZE,
      tier: "essential",
      description:
        "chip (one-line pill), tile (icon above label), card (header, members and caption) or bullet (a list line).",
    }),
    emphasis: field.enum({
      values: MK_TILE_EMPHASES,
      description:
        "hero: the card size and a tinted frame (the tile the slide is about); muted: the bullet size; normal: no change. A written size wins. Omitted (the default): normal.",
    }),
    badges: field.array({
      max: 20,
      of: field.string({ min: 1 }),
      description: "Small pills on the tile.",
    }),
    members: field.array({
      max: 50,
      of: field.union({
        of: [
          field.string({ min: 1 }),
          field.object({
            fields: {
              label: field.string({ required: true, min: 1 }),
              icon: field.string({ min: 1 }),
            },
          }),
        ],
      }),
      description: "card only: one line per member.",
    }),
    fill: FILL_FIELD, // DG-415
    outline: OUTLINE_FIELD, // DG-415
    weight: MK_WEIGHT,
    slot: MK_SLOT,
    span: MK_SPAN,
  },
  codeOnly: [],
  targets: [],
});

export interface CaptionInput {
  id?: string;
  text: string;
  weight?: number;
  slot?: number;
  span?: number;
}

export const CAPTION_DEF = defineComponent<CaptionInput>()({
  id: "mk-caption",
  version: 0,
  label: "Caption",
  groups: [],
  fields: {
    id: MK_ID,
    text: field.string({
      required: true,
      min: 1,
      tier: "essential",
      description: "Free text inside a region; wraps at 360 px.",
    }),
    weight: MK_WEIGHT,
    slot: MK_SLOT,
    span: MK_SPAN,
  },
  codeOnly: [],
  targets: [],
});

export interface BadgeInput {
  id?: string;
  badge: string;
  weight?: number;
  slot?: number;
  span?: number;
}

export const BADGE_DEF = defineComponent<BadgeInput>()({
  id: "mk-badge",
  version: 0,
  label: "Badge",
  groups: [],
  fields: {
    id: MK_ID,
    badge: field.string({
      required: true,
      min: 1,
      tier: "essential",
      description: "A standalone pill's text.",
    }),
    weight: MK_WEIGHT,
    slot: MK_SLOT,
    span: MK_SPAN,
  },
  codeOnly: [],
  targets: [],
});

export interface ArrowInput extends ProtocolFields {
  id?: string;
  from: string;
  to: string;
  label?: string;
  route?: ArrowRoute;
  direction?: MkArrowDirection; // DG-417
}

export const ARROW_DEF = defineComponent<ArrowInput>()({
  id: "mk-arrow",
  version: 0,
  label: "Arrow",
  groups: [],
  fields: {
    ...PROTOCOL_FIELDS,
    id: field.string({
      min: 1,
      description: "Names this arrow for stories. Omitted: <from>-><to>.",
    }),
    from: field.string({ required: true, min: 1 }),
    to: field.string({ required: true, min: 1 }),
    label: field.string({ tier: "essential" }),
    route: field.enum({
      values: ARROW_ROUTES,
      description:
        "auto (straight when the ends face each other, else one bend), straight or elbow (one bend).",
    }),
    // DG-417 (RS-36 A4)
    direction: field.enum({
      values: MK_ARROW_DIRECTIONS,
      description:
        "forward (the default) draws one arrowhead, at the to end; both draws one at each end. The shorthand a <-> b is direction: both.",
    }),
  },
  codeOnly: [],
  targets: [],
});

export interface RootInputMarketecture extends Omit<RootInputV2, "legend"> {
  regions?: readonly Record<string, unknown>[];
  arrows?: readonly (string | Record<string, unknown>)[];
  items?: MkItemStyle;
  sheet?: MkSheet;
  // DG-417: the architecture modes and parts, or a map of fill names and outlines to labels.
  legend?: RootInputV2["legend"] | Record<string, unknown>;
  density?: MkDensity;
}

export const ROOT_DEF_MARKETECTURE = defineComponent<RootInputMarketecture>()({
  id: "arch-diagram",
  version: 0,
  label: "Diagram",
  description: "brand-ui marketecture diagram, dialect v2.",
  groups: [],
  fields: {
    ...ROOT_FIELDS_V2,
    regions: field.array({
      max: 200,
      of: OPEN_ENTRY,
      description:
        "The slide's regions, top to bottom; each has a type and nests regions, tiles, captions and badges in its children.",
    }),
    arrows: field.array({
      max: 500,
      of: field.union({ of: [field.string(), OPEN_ENTRY] }),
      description:
        "Optional connectors between regions and tiles: a -> b, a -> b: label, or a mapping.",
    }),
    items: field.enum({
      values: MK_ITEM_STYLES,
      default: DEFAULT_MK_ITEM_STYLE,
      description:
        "Item presentation: classic (compact framed tiles), icon-top (unboxed icon above the label), icon-badge (unboxed icon beside the label), or feature (prominent icon above a bold label, the default). Dense groups use side-by-side icons and text. Content and order stay unchanged; spacing and sizes adapt.",
    }),
    sheet: field.enum({
      values: MK_SHEETS,
      default: DEFAULT_MK_SHEET,
      description:
        "The sheet the slide fills, in every lens: 16:9 (the default) or 4:3 lay the regions out at that aspect and give the spare space to the bands and pillars instead of an empty margin; free keeps the content's own size. Regions with a written weight or justify keep their space.",
    }),
    // DG-417 (RS-36 A7): the shared modes, plus a map; the map's keys are checked by
    // normalize-marketecture.ts (not-in-enum), as a definition cannot list an object's keys.
    legend: field.union({
      of: [
        field.enum({ values: LEGEND_MODES }),
        field.array({ of: field.enum({ values: LEGEND_PARTS }) }),
        OPEN_ENTRY,
      ],
      default: "none",
      description:
        "A key of fills and outlines drawn in the sheet under the regions. none (the default, or omitted): no key in the sheet; auto: one entry per fill and outline the file uses, in first-use order, with the theme role's label; a map of fill names and outline values (solid, dashed) to labels: exactly those entries, in written order. none also hides the canvas legend panel.",
    }),
    // DG-416 (RS-36 A5).
    density: field.enum({
      values: MK_DENSITIES,
      default: DEFAULT_MK_DENSITY,
      description:
        "Text size for the room: standard (the default) keeps the item style's sizes; presentation draws bold 26 px tile labels, 18 px captions and 18 px bold uppercase region titles, in framed tiles that fill their cells (icons left of the label); pillar tiles share their column's height. Bullet items stay left-aligned 18 px list lines with their dot, wrapped and never cut, and free text draws at 18 px. The layout measures the larger text, so labels never overflow.",
    }),
  },
  codeOnly: [],
  targets: [],
});
// end DG-93

// DG-94 — the process vocabulary (docs/dialect-v2.md §9). A `diagram: "2"`, `kind: process` file
// is checked with ROOT_DEF_PROCESS: the v2 root plus `lanes`, `phases`, `steps` and `next`, with
// `direction` defaulting to TB. The keys NOT_FOR_KIND.process rejects stay in the definition
// (their shape is still checked) and are reported `not-for-kind` by normalize. List items are
// open here and checked entry by entry, so one bad entry does not hide the others.
const PROC_ID = (what: string) =>
  field.string({
    min: 1,
    description: `Names this ${what} for steps, next edges, notes and stories. Omitted: derived from its ref or title (docs/dialect-v2.md §9.5).`,
  });
const PROC_ICON = field.string({
  nullable: true,
  description: "Icon name vendor/name; overrides the reference's icon.",
});

export interface LaneInput {
  id?: string;
  title?: string | null;
  ref?: string;
  icon?: string | null;
}

export const LANE_DEF = defineComponent<LaneInput>()({
  id: "proc-lane",
  version: 0,
  label: "Lane",
  groups: [],
  fields: {
    id: PROC_ID("lane"),
    ref: field.string({
      min: 1,
      tier: "essential",
      description:
        "Who works in this lane: catalog/<vendor>/<folder>/…/<entry> for a persona or role (catalog/generic/data-engineer), or ws/<path> for a diagram the lane opens read-only. Keys written beside it override what it supplies.",
    }),
    title: field.string({
      nullable: true,
      tier: "essential",
      description: "Lane header; a catalog ref supplies its name.",
    }),
    icon: PROC_ICON,
  },
  codeOnly: [],
  targets: [],
});

export interface PhaseInput {
  id?: string;
  title?: string;
}

export const PHASE_DEF = defineComponent<PhaseInput>()({
  id: "proc-phase",
  version: 0,
  label: "Phase",
  groups: [],
  fields: {
    id: PROC_ID("phase"),
    title: field.string({
      tier: "essential",
      description: "Band header, e.g. Qualify, Propose, Close.",
    }),
  },
  codeOnly: [],
  targets: [],
});

export interface StepInput extends ProtocolFields {
  id?: string;
  type?: StepType;
  title?: string | null;
  lane?: string;
  phase?: string;
  description?: string;
  icon?: string | null;
  ref?: string;
  expand?: boolean;
  gateway?: GatewayKind;
  at?: string | readonly string[];
  position?: { x?: number; y?: number };
}

export const STEP_DEF = defineComponent<StepInput>()({
  id: "proc-step",
  version: 0,
  label: "Step",
  groups: [],
  fields: {
    ...PROTOCOL_FIELDS,
    id: PROC_ID("step"),
    type: field.enum({
      values: STEP_TYPES,
      default: DEFAULT_STEP_TYPE,
      tier: "essential",
      description:
        "start, end, task (default), decision, gateway, document, data, event, annotation or subprocess.",
    }),
    title: field.string({
      nullable: true,
      tier: "essential",
      description:
        "Text in the shape; a catalog ref supplies its name. A start, end or gateway without one draws no text.",
    }),
    lane: field.string({
      min: 1,
      tier: "essential",
      description:
        "The lane id this step sits in; required when the file declares lanes.",
    }),
    phase: field.string({
      min: 1,
      description:
        "The phase id this step sits in; required when the file declares phases.",
    }),
    description: field.string({
      description: "A sentence about this step (details card, tooltip).",
    }),
    icon: PROC_ICON,
    ref: field.string({
      min: 1,
      description:
        "What this step is: catalog/<vendor>/<folder>/…/<entry> on any step, or ws/<folder>/<file name> on a subprocess (opens that diagram; with expand: true, it draws inline).",
    }),
    expand: field.boolean({
      default: false,
      description:
        "subprocess only, with a ws/ ref: true draws another process's steps inline, and a diagram of any other kind in a frame inside the step.",
    }),
    gateway: field.enum({
      values: GATEWAY_KINDS,
      default: DEFAULT_GATEWAY_KIND,
      description:
        "gateway only: exclusive (one branch, the default) or parallel (every branch).",
    }),
    at: field.union({
      of: [
        field.string({ min: 1 }),
        field.array({ min: 1, max: 20, of: field.string({ min: 1 }) }),
      ],
      description:
        "annotation only: the step id (or ids) this annotation explains; drawn as a dotted line.",
    }),
    // DG-94 P4c: written by dragging a step under layout: manual.
    position: field.object({
      fields: { x: field.number(), y: field.number() },
      description:
        "Where the step was dragged, in px from its cell's top-left (its lane and phase); only under layout: manual. Across the flow it moves the step; along the flow the step keeps its row.",
    }),
  },
  codeOnly: [],
  targets: [],
});

export interface NextInput extends ProtocolFields {
  id?: string;
  from: string;
  to: string;
  label?: string;
  condition?: string;
  default?: boolean;
  step?: number;
}

export const NEXT_DEF = defineComponent<NextInput>()({
  id: "proc-next",
  version: 0,
  label: "Next",
  groups: [],
  fields: {
    ...PROTOCOL_FIELDS,
    id: field.string({
      min: 1,
      description: "Names this edge for stories. Omitted: <from>-><to>.",
    }),
    from: field.string({ required: true, min: 1 }),
    to: field.string({ required: true, min: 1 }),
    label: field.string({
      tier: "essential",
      description: "Text at the branch origin, e.g. Yes or No.",
    }),
    condition: field.string({
      description: "The guard this branch is taken under, e.g. amount > 10k.",
    }),
    default: field.boolean({
      description: "true: the branch taken when no other holds (one per step).",
    }),
    step: field.integer({ min: 1 }),
  },
  codeOnly: [],
  targets: [],
});

export interface RootInputProcess extends RootInputV2 {
  lanes?: readonly Record<string, unknown>[];
  phases?: readonly Record<string, unknown>[];
  steps?: readonly Record<string, unknown>[];
  next?: readonly (string | Record<string, unknown>)[];
}

export const ROOT_DEF_PROCESS = defineComponent<RootInputProcess>()({
  id: "arch-diagram",
  version: 0,
  label: "Diagram",
  description: "brand-ui process diagram, dialect v2.",
  groups: [],
  fields: {
    ...ROOT_FIELDS_V2,
    direction: field.enum({
      values: DIRECTIONS,
      default: DEFAULT_PROCESS_DIRECTION,
      description:
        "Flow axis: TB (top to bottom, the default for a process) or LR (left to right).",
    }),
    lanes: field.array({
      max: 50,
      of: OPEN_ENTRY,
      description:
        "Swimlanes (a role, team or persona each), in order across the flow.",
    }),
    phases: field.array({
      max: 50,
      of: OPEN_ENTRY,
      description: "Optional phases: bands across the lanes, in flow order.",
    }),
    steps: field.array({
      max: 1000,
      of: OPEN_ENTRY,
      description:
        "The steps: start, end, task, decision, gateway, document, data, event, annotation or subprocess.",
    }),
    next: field.array({
      max: 2000,
      of: field.union({ of: [field.string(), OPEN_ENTRY] }),
      description:
        "What follows what: a -> b, a -> b: Yes (a label), or a mapping with condition and default.",
    }),
  },
  codeOnly: [],
  targets: [],
});
// end DG-94

// DG-96 — the tree vocabulary. A `diagram: "2"`, `kind: tree` file is checked with ROOT_DEF_TREE:
// the v2 root with `nodes` in the tree shape (a title string or a node mapping, nesting through
// `children`), plus `cross`, `variant` and a `direction` defaulting to TB. The keys
// NOT_FOR_KIND.tree rejects stay in the definition (their shape is still checked) and are
// reported `not-for-kind` by normalize. Node entries are open here and checked entry by entry
// (normalize-tree.ts walks the nesting), so one bad entry does not hide the others.
/**
 * A `nodes` or `children` entry: a node's title (a string, or a number or boolean read as written,
 * as the edge-label sugar reads them), or a node mapping.
 */
const TREE_NODE_ITEM = field.union({
  of: [field.string({ min: 1 }), field.number(), field.boolean(), OPEN_ENTRY],
});
const TREE_NODE_LIST = (description: string) =>
  field.array({ max: 1000, of: TREE_NODE_ITEM, description });

export interface TreeNodeInput extends ProtocolFields {
  id?: string;
  title?: string | number | boolean | null;
  description?: string;
  details?: TreeNodeDetail[];
  linkLabel?: string;
  icon?: string | null;
  ref?: string;
  expand?: boolean;
  children?: readonly TreeNodeEntry[];
}
/** A `nodes` or `children` entry as written. */
type TreeNodeEntry = string | number | boolean | Record<string, unknown>;

export const TREE_NODE_DEF = defineComponent<TreeNodeInput>()({
  id: "tree-node",
  version: 0,
  label: "Tree node",
  groups: [],
  fields: {
    ...PROTOCOL_FIELDS,
    id: field.string({
      min: 1,
      description:
        "Names this node for cross links, notes and stories. Omitted: derived from its ref or title.",
    }),
    title: field.union({
      of: [field.string(), field.number(), field.boolean()],
      nullable: true,
      tier: "essential",
      description:
        "Card text (a number such as 2024 is read as written); a catalog ref supplies its name.",
    }),
    description: field.string({
      description:
        "Optional description below the title (at most two visible lines; full text on hover or focus).",
    }),
    linkLabel: field.string({
      min: 1,
      description:
        "Optional text or symbol on this child's incoming parent connection. Not allowed on a root; never evaluated as an expression.",
    }),
    details: field.array({
      max: MAX_TREE_DETAILS,
      description:
        "Optional plain-text label/value rows below the description, in order (at most 8).",
      of: field.object({
        fields: {
          label: field.string({ required: true, min: 1 }),
          value: field.string({ required: true, min: 1 }),
        },
      }),
    }),
    icon: field.string({
      nullable: true,
      description: "Icon name vendor/name; overrides the reference's icon.",
    }),
    ref: field.string({
      min: 1,
      tier: "essential",
      description:
        "What this node is: catalog/<vendor>/<folder>/…/<entry> for a catalog item (title and icon), or ws/<folder>/<file name> for another diagram (a drill-in, or with expand: true a frame drawing it).",
    }),
    expand: FRAME_EXPAND,
    children: TREE_NODE_LIST(
      "The nodes below this one, in order: a title string or a node mapping each.",
    ),
  },
  codeOnly: [],
  targets: [],
});

export interface CrossInput extends ProtocolFields {
  id?: string;
  from: string;
  to: string;
  label?: string;
}

export const CROSS_DEF = defineComponent<CrossInput>()({
  id: "tree-cross",
  version: 0,
  label: "Cross link",
  groups: [],
  fields: {
    ...PROTOCOL_FIELDS,
    id: field.string({
      min: 1,
      description: "Names this link for stories. Omitted: <from>-><to>.",
    }),
    from: field.string({ required: true, min: 1 }),
    to: field.string({ required: true, min: 1 }),
    label: field.string({
      tier: "essential",
      description: "Text on the dashed link, e.g. feeds.",
    }),
  },
  codeOnly: [],
  targets: [],
});

export interface RootInputTree extends Omit<RootInputV2, "nodes"> {
  nodes?: readonly TreeNodeEntry[];
  cross?: readonly (string | Record<string, unknown>)[];
  variant?: TreeVariant;
}

export const ROOT_DEF_TREE = defineComponent<RootInputTree>()({
  id: "arch-diagram",
  version: 0,
  label: "Diagram",
  description: "brand-ui tree diagram, dialect v2.",
  groups: [],
  fields: {
    ...ROOT_FIELDS_V2,
    direction: field.enum({
      values: DIRECTIONS,
      default: DEFAULT_TREE_DIRECTION,
      description:
        "Depth axis of a tidy tree: TB (top to bottom, the default for a tree) or LR (left to right). A radial tree ignores it.",
    }),
    variant: field.enum({
      values: TREE_VARIANTS,
      default: DEFAULT_TREE_VARIANT,
      tier: "essential",
      description:
        "tidy (layered by depth along direction, the default) or radial (a mind map around the root).",
    }),
    nodes: TREE_NODE_LIST(
      "The top-level nodes (one root, or several for a forest): a title string or a node mapping with children.",
    ),
    cross: field.array({
      max: 500,
      of: field.union({ of: [field.string(), OPEN_ENTRY] }),
      description:
        "Optional dashed links between any two nodes: a -> b, a -> b: label, or a mapping. They never move a node.",
    }),
  },
  codeOnly: [],
  targets: [],
});
// end DG-96

// DG-95 — the ERD vocabulary (docs/dialect-v2.md §10). A `diagram: "2"`, `kind: erd` file is
// checked with ROOT_DEF_ERD: the v2 root plus `schemas`, `entities`, `views`, `relations`,
// `detail`, `arrangement` and `center`. The keys NOT_FOR_KIND.erd rejects stay in the definition
// (their shape is still checked) and are reported `not-for-kind` by normalize. List entries are
// open here and checked entry by entry (normalize-erd.ts), so one bad entry does not hide the
// others. `hints` (or a pack spelling of it, aliases.ts) is read on an entity or view only; on a schema, column or relation it is
// `not-for-element` (normalize-erd.ts strips it before the entry's check).
const ERD_NAME = (what: string) =>
  field.string({
    required: true,
    min: 1,
    tier: "essential",
    description: `The ${what}'s name as the source spells it; its id is derived from it unless id is written.`,
  });
const ERD_ID = (what: string) =>
  field.string({
    min: 1,
    description: `Names this ${what} for relations, notes and stories. Omitted: derived from name.`,
  });

export interface ErdSchemaInput {
  id?: string;
  name: string;
  title?: string;
  description?: string;
}

export const ERD_SCHEMA_DEF = defineComponent<ErdSchemaInput>()({
  id: "erd-schema",
  version: 0,
  label: "Schema",
  groups: [],
  fields: {
    id: ERD_ID("schema"),
    name: ERD_NAME("schema"),
    title: field.string({ description: "Header text; omitted: the name." }),
    description: field.string({
      description: "A sentence about this schema (tooltip).",
    }),
  },
  codeOnly: [],
  targets: [],
});

export interface ErdColumnInput {
  name: string;
  type?: string;
  pk?: boolean;
  fk?: boolean;
  nullable?: boolean;
  pii?: boolean;
  description?: string;
}

export const ERD_COLUMN_DEF = defineComponent<ErdColumnInput>()({
  id: "erd-column",
  version: 0,
  label: "Column",
  groups: [],
  fields: {
    name: field.string({
      required: true,
      min: 1,
      tier: "essential",
      description:
        "The column's name; relation ends name it after a dot (orders.customer_id).",
    }),
    type: field.string({
      min: 1,
      tier: "essential",
      description:
        "The type as the source spells it: uuid, text, numeric(12,2).",
    }),
    pk: field.boolean({
      description:
        "Part of the primary key (several pk columns: a composite key).",
    }),
    fk: field.boolean({ description: "A foreign key column." }),
    nullable: field.boolean({ description: "May be empty (drawn with ?)." }),
    pii: field.boolean({
      description: "Personal data (drawn with a glyph and a word).",
    }),
    description: field.string({
      description: "A sentence about this column (tooltip).",
    }),
  },
  codeOnly: [],
  targets: [],
});

export interface ErdHintsInput {
  role?: ErdHintRole;
  source?: string;
  "synthetic-key"?: boolean;
  "link-table"?: boolean;
  "data-island"?: boolean;
}

export const ERD_HINTS_DEF = defineComponent<ErdHintsInput>()({
  id: "erd-hints",
  version: 0,
  label: "Model hints",
  groups: [],
  fields: {
    role: field.enum({
      values: ERD_HINT_ROLES,
      // DG-354: schema help in the pack's words (aliases.ts DESCRIPTION_LABELS, spellSchema).
      description: DEFAULT_LABELS["hints-role"],
    }),
    source: field.string({
      min: 1,
      description: DEFAULT_LABELS["hints-source"],
    }),
    "synthetic-key": field.boolean({
      description: DEFAULT_LABELS["hints-synthetic-key"],
    }),
    "link-table": field.boolean({
      description: "A link table resolving several fact tables' shared keys.",
    }),
    "data-island": field.boolean({
      description: "A table associated with no other table.",
    }),
  },
  codeOnly: [],
  targets: [],
});

export interface ErdEntityInput {
  id?: string;
  name: string;
  ref?: string;
  expand?: boolean;
  schema?: string;
  title?: string;
  description?: string;
  rows?: number;
  hints?: Record<string, unknown>;
  columns?: readonly (string | Record<string, unknown>)[];
}

export const ERD_ENTITY_DEF = defineComponent<ErdEntityInput>()({
  id: "erd-entity",
  version: 0,
  label: "Entity",
  groups: [],
  fields: {
    id: ERD_ID("entity"),
    name: ERD_NAME("table"),
    // DG-115 (owner 2026-10-27): what the table stands for. Card and drill-in only: the columns
    // stay authored and the header draws as before.
    ref: field.string({
      min: 1,
      description:
        "What this table stands for: catalog/<vendor>/…/<entry> (its card; its name as the header when title is omitted) or ws/<path> (a diagram it opens read-only, or with expand: true draws in a frame below its columns).",
    }),
    expand: FRAME_EXPAND,
    schema: field.string({
      min: 1,
      tier: "essential",
      description:
        "The schema this entity belongs to, by id or name; omitted: top level.",
    }),
    title: field.string({ description: "Header text; omitted: the name." }),
    description: field.string({
      description: "A sentence about this entity (details card, tooltip).",
    }),
    rows: field.number({
      min: 0,
      description: "Approximate row count, for scale.",
    }),
    hints: field.object({
      fields: {},
      open: true,
      description:
        "Model hints: role (fact | dimension), source, synthetic-key, link-table, data-island.",
    }),
    columns: field.array({
      max: 1000,
      of: field.union({ of: [field.string(), OPEN_ENTRY] }),
      tier: "essential",
      description:
        'The columns in order: "<name> [<type>] [pk] [fk] [nullable] [pii]", or a mapping (a name with spaces).',
    }),
  },
  codeOnly: [],
  targets: [],
});

/** A relation end in the map form: `{ entity, column? }` (an entity id or name). */
const ERD_END_OBJECT = field.object({
  fields: {
    entity: field.string({
      required: true,
      min: 1,
      description: "An entity id or name.",
    }),
    column: field.string({ min: 1, description: "A column name." }),
  },
});
const ERD_END = (description: string) =>
  field.union({
    of: [field.string({ min: 1 }), ERD_END_OBJECT],
    required: true,
    description,
  });

export interface ErdRelationInput extends ProtocolFields {
  id?: string;
  from: string | { entity: string; column?: string };
  to: string | { entity: string; column?: string };
  cardinality?: string;
  identifying?: boolean;
  label?: string;
  description?: string;
}

export const ERD_RELATION_DEF = defineComponent<ErdRelationInput>()({
  id: "erd-relation",
  version: 0,
  label: "Relation",
  groups: [],
  fields: {
    ...PROTOCOL_FIELDS,
    id: field.string({
      min: 1,
      description: "Names this relation for stories. Omitted: <from>-><to>.",
    }),
    from: ERD_END(
      "The foreign-key end: entity.column, an entity alone (its header), or { entity, column }.",
    ),
    to: ERD_END(
      "The referenced end: entity.column, an entity alone (its header), or { entity, column }.",
    ),
    // Checked by normalize-erd.ts (`bad-relation`, with the nearest pair as a quick fix); the
    // schema lists the sixteen pairs (schema.ts).
    cardinality: field.string({
      tier: "essential",
      description:
        "<from>-<to>, each one, many, zero-one or zero-many; omitted: many-one.",
    }),
    identifying: field.boolean({
      description:
        "The child cannot exist without the parent (a heavier line).",
    }),
    label: field.string({ description: "Text at the middle of the line." }),
    description: field.string({
      description: "A sentence about this relation (tooltip).",
    }),
  },
  codeOnly: [],
  targets: [],
});

export interface RootInputErd extends RootInputV2 {
  schemas?: readonly Record<string, unknown>[];
  entities?: readonly Record<string, unknown>[];
  views?: readonly Record<string, unknown>[];
  relations?: readonly (string | Record<string, unknown>)[];
  detail?: ErdDetail;
  arrangement?: ErdArrangement;
  center?: string;
}

export const ROOT_DEF_ERD = defineComponent<RootInputErd>()({
  id: "arch-diagram",
  version: 0,
  label: "Diagram",
  description: "brand-ui entity-relationship diagram, dialect v2.",
  groups: [],
  fields: {
    ...ROOT_FIELDS_V2,
    direction: field.enum({
      values: DIRECTIONS,
      default: "LR",
      description:
        "The layered axis: LR (left to right, the default) or TB (top to bottom).",
    }),
    detail: field.enum({
      values: ERD_DETAILS,
      default: DEFAULT_ERD_DETAIL,
      tier: "essential",
      description:
        "What each entity shows: columns (all, the default), keys (pk, fk and related columns) or names (headers only).",
    }),
    arrangement: field.enum({
      values: ERD_ARRANGEMENTS,
      default: DEFAULT_ERD_ARRANGEMENT,
      tier: "essential",
      description:
        "layered (the default), stress (large schemas) or star (around center).",
    }),
    center: field.string({
      min: 1,
      description:
        "arrangement: star only: the entity at the centre, by id or name; omitted: the first fact table.",
    }),
    schemas: field.array({
      max: 200,
      of: OPEN_ENTRY,
      description: "Optional groups of entities (drawn as frames).",
    }),
    entities: field.array({
      max: 1000,
      of: OPEN_ENTRY,
      tier: "essential",
      description: DEFAULT_LABELS["erd-entities"],
    }),
    views: field.array({
      max: 1000,
      of: OPEN_ENTRY,
      description: "Views: the same keys as entities, drawn with a view icon.",
    }),
    relations: field.array({
      max: 5000,
      of: field.union({ of: [field.string(), OPEN_ENTRY] }),
      tier: "essential",
      description:
        "orders.customer_id -> customers.id: many-one (the cardinality is optional), or a mapping.",
    }),
  },
  codeOnly: [],
  targets: [],
});
// end DG-95

export interface ZoneInput extends HeaderGroupProps, LayoutIntent {
  arrangement?: "sequence" | "parallel";
  align?: "start" | "center";
  notes?: ZoneNotes;
  peers?: ZonePeers;
  stages?: ZoneStages;
  stage?: NodeStage; // DG-233
  crosscut?: CrosscutPlacement; // DG-232
  id: string;
  kind?: ZoneKind;
  owner?: ZoneOwner;
  badge?: string;
  provider?: string;
  role?: VisualRole;
  icon?: string;
  class?: readonly string[];
  collapsed?: boolean;
  direction?: Direction;
  flow?: ZoneFlow;
  emphasis?: Emphasis;
  parent?: string;
  position?: Point;
  size?: Size;
  children?: readonly Record<string, unknown>[];
  docs?: string;
  links?: readonly (string | { to: string; title?: string })[];
  status?: NodeStatus;
  audience?: NodeAudience;
  fill?: FillName; // DG-415
  outline?: Outline; // DG-415
}

export const ZONE_DEF = defineComponent<ZoneInput>()({
  id: "arch-zone",
  version: 0,
  label: "Zone",
  groups: [headerGroup],
  fields: {
    id: field.string({ required: true, min: 1 }),
    ...LAYOUT_INTENT_FIELDS,
    // DG-14: `tier: "essential"` puts a field before the inspector's "Advanced" disclosure.
    kind: field.enum({
      values: ZONE_KINDS,
      default: "generic",
      tier: "essential",
    }),
    owner: field.enum({ values: ZONE_OWNERS, tier: "essential" }),
    // Owner decision 2026-10-21: the header chip is only ever written, never derived from owner.
    badge: field.string({
      description:
        "Optional chip after the zone title, any short text, e.g. Customer managed. Omitted: no chip.",
      tier: "essential",
    }),
    role: field.enum({
      values: VISUAL_ROLES,
      description: "Visual lane role; inherited by nested zones.",
    }),
    provider: field.string({
      description: DEFAULT_LABELS["vendor-key"], // spelled by the pack (spellSchema)
      tier: "essential",
    }),
    icon: field.string({
      description: "Icon name vendor/name.",
      tier: "essential",
    }),
    class: CLASS_LIST,
    arrangement: field.enum({
      values: ["sequence", "parallel"],
      description:
        "How direct children are placed: sequence (one after another along the zone's flow, in authored order) or parallel (branches stacked across the flow). Omitted: inferred from flows between two child zones, else free layout.",
    }),
    align: field.enum({
      values: ["start", "center"],
      description:
        "Where direct children sit across the flow in a written or inferred arrangement: start or center. Has no effect without an arrangement.",
    }),
    // DG-118 C
    notes: field.enum({
      values: ZONE_NOTES,
      default: "inside",
      description:
        "Where notes on this zone's direct children are drawn. inside: in the zone, beside their node, with room reserved in the zone's flow (it can widen the zone). margin: outside the zone's box, beside its leading border (left when the parent flows LR, above when TB), so the zone stays as small as its children. Notes written on the zone itself follow its parent's setting.",
    }),
    peers: ZONE_PEERS_FIELD, // DG-120 C
    stages: ZONE_STAGES_FIELD, // DG-120 C
    stage: ZONE_STAGE_FIELD, // DG-233
    // DG-232
    crosscut: field.enum({
      values: CROSSCUT_PLACEMENTS,
      default: "after",
      description:
        "Only with layoutRole: crosscut. Which side of its parent's content the bar sits on, across the parent's flow: before (above in LR, left in TB; orchestration) or after (below in LR, right in TB; identity, logging).",
    }),
    collapsed: field.boolean({
      default: false,
      description:
        "Draw the zone as one folded box; its children are hidden and it takes no part in peer sizing.",
    }),
    // DG-122
    flow: field.enum({
      values: ZONE_FLOWS,
      description:
        "Flow axis inside this zone, relative to its parent's: along (the same axis, the default) or across (the other one). Turns with the diagram's direction. Use it instead of a zone direction.",
    }),
    direction: field.enum({
      values: DIRECTIONS,
      description:
        "Legacy absolute flow axis inside this zone, LR or TB; it does not turn with the diagram's direction. Prefer flow. Ignored when flow is written. Omitted: the parent's flow.",
    }),
    parent: field.string({
      description: "Parent zone id (alternative to nesting).",
    }),
    position: POSITION,
    size: SIZE,
    children: field.array({ of: OPEN_ENTRY }),
    docs: DOCS, // DG-26
    links: LINKS, // DG-286
    status: STATUS, // DG-26
    audience: AUDIENCE, // DG-138
    emphasis: EMPHASIS_FIELD, // DG-231
    fill: FILL_FIELD, // DG-415
    outline: OUTLINE_FIELD, // DG-415
  },
  codeOnly: [],
  targets: [],
});

export interface NodeInput extends HeaderGroupProps, LayoutIntent {
  id: string;
  type?: ArchNodeType;
  variant?: NodeStyle;
  icon?: string;
  /** DG-172: `design/<slug>` or `ws/<id>`, drawn in place of the icon. */
  art?: string;
  badges?: readonly string[];
  artifacts?: readonly { name: string; version: string }[];
  replicas?: number;
  class?: readonly string[];
  tone?: Tone;
  href?: string;
  text?: string;
  parent?: string;
  position?: Point;
  docs?: string;
  links?: readonly (string | { to: string; title?: string })[];
  status?: NodeStatus;
  audience?: NodeAudience;
  /** `catalog/<vendor>/<folder>/…/<entry>` or `ws/<folder>/…/<file name>`, as written. */
  ref?: string;
  /** Only when `ref` is a diagram path: false = one node, true = inline (Part 3). */
  expand?: boolean;
  stage?: NodeStage;
  emphasis?: Emphasis;
  fill?: FillName; // DG-415
  outline?: Outline; // DG-415
}

export const NODE_DEF = defineComponent<NodeInput>()({
  id: "arch-node",
  version: 0,
  label: "Node",
  groups: [headerGroup],
  fields: {
    id: field.string({ required: true, min: 1 }),
    ...LAYOUT_INTENT_FIELDS,
    // DG-26 — there is no separate "reference" entity: a node is a node, and every node
    // key is allowed on it. `ref` names what it is; every written key overrides what it
    // supplies (maintainer ruling 2026-09-27). Placed right after `id`: under reference-first
    // nodes, `ref` is the node's identity, so it leads the essential group in the inspector.
    ref: REF,
    type: field.enum({
      values: NODE_TYPES,
      default: "service",
      tier: "essential",
    }),
    variant: field.enum({ values: NODE_STYLES }),
    icon: field.string({
      description: "Icon name vendor/name.",
      tier: "essential",
    }),
    art: field.string({
      description:
        "Drawing reference: design/<slug> (a bundled illustration), catalog/illustration-primitives/<slug> (a drawing of the catalog's Illustration Primitives) or ws/<id> (an uploaded Image asset). Drawn in place of the icon; the icon stays as the fallback.",
    }),
    badges: field.array({ of: field.string() }),
    // DG-236 — deployment facts of an architecture node.
    artifacts: field.array({
      max: 8,
      description:
        "What is installed on this node: a list of { name, version } drawn as chips inside the node (name left, version in mono on the right). Not for a note.",
      of: field.object({
        fields: {
          name: field.string({ required: true, min: 1 }),
          version: field.string({ required: true, min: 1 }),
        },
      }),
    }),
    replicas: field.integer({
      min: 1,
      max: 999,
      description:
        "How many replicas run: drawn as an xN badge in the node's top-right corner. Omitted: no badge. Not for a note.",
    }),
    class: CLASS_LIST,
    tone: field.enum({ values: TONES, tier: "essential" }),
    href: field.string(),
    text: field.string({
      description: "Body text of a note node.",
      tier: "essential",
      appliesWhen: { field: "type", equals: "note" },
    }),
    parent: field.string({
      description: "Parent zone id (alternative to nesting).",
    }),
    position: POSITION,
    expand: EXPAND,
    docs: DOCS,
    links: LINKS, // DG-286
    status: STATUS,
    audience: AUDIENCE, // DG-138
    // end DG-26
    stage: NODE_STAGE_FIELD, // DG-120 C
    emphasis: EMPHASIS_FIELD, // DG-231
    fill: FILL_FIELD, // DG-415
    outline: OUTLINE_FIELD, // DG-415
  },
  codeOnly: [],
  targets: [],
});

// DG-243: a flow's motion. Kept beside the flow fields so the root keys stay untouched.
const FLOW_ANIMATION_FIELD = field.enum({
  values: FLOW_ANIMATIONS,
  description:
    "How the flow moves: none (still), pulse (one short beam now and then) or continuous (a steady, softly pulsing stream). Omitted: a data flow pulses and every other kind stays still. Architecture diagrams only: any other kind reports not-for-kind.",
});
const FLOW_FREQUENCY_FIELD = field.enum({
  values: FLOW_FREQUENCIES,
  description:
    "How often the beam travels: slow, medium or fast. Omitted: read from schedule (real-time or stream fast, hourly medium, nightly, daily or batch slow, anything else medium). Architecture diagrams only: any other kind reports not-for-kind.",
});

export interface FlowInput {
  layoutRole?: "primary" | "secondary";
  labelMode?: LabelMode;
  labelPlacement?: LabelPlacement;
  shareLabel?: boolean; // DG-316
  from: string;
  to: string;
  direction?: FlowDirection;
  label?: string;
  kind?: FlowKind;
  style?: FlowStyle;
  animated?: boolean;
  animation?: FlowAnimation; // DG-243
  frequency?: FlowFrequency; // DG-243
  secure?: FlowSecure;
  protocol?: string;
  protocolRef?: string;
  schedule?: string;
  step?: number;
  class?: readonly string[];
  emphasis?: Emphasis;
}

export const FLOW_DEF = defineComponent<FlowInput>()({
  id: "arch-flow",
  version: 0,
  label: "Flow",
  groups: [],
  fields: {
    from: field.string({ required: true, min: 1 }),
    to: field.string({ required: true, min: 1 }),
    direction: field.enum({
      values: FLOW_DIRECTIONS,
      default: "forward",
      description:
        "forward (the default): the layout follows from to to; back: the layout treats it as running from the `to` side to the `from` side; both: a two-way relationship.",
    }),
    label: field.string({ tier: "essential" }),
    kind: field.enum({
      values: FLOW_KINDS,
      default: "data",
      tier: "essential",
    }),
    style: field.enum({ values: FLOW_STYLES }),
    layoutRole: field.enum({
      values: ["primary", "secondary"],
      description:
        "primary keeps the strongest pull along the flow; secondary gives way to the main flow when a cycle is broken (the relationship still renders); omitted: normal pull.",
    }),
    labelMode: FLOW_LABEL_MODE, // DG-119 B
    labelPlacement: FLOW_LABEL_PLACEMENT, // DG-119 D
    // DG-316: opts one flow out of a shared "label ×N" caption.
    shareLabel: field.boolean({
      default: true,
      description:
        "true (the default): flows with the same label that meet a common box on the same side share one 'label ×N' caption. false: this flow always keeps its own label.",
    }),
    animated: field.boolean({
      default: false,
      description:
        "Older alias of animation: true is animation: continuous, false is animation: none; animation wins when both are written.",
    }),
    animation: FLOW_ANIMATION_FIELD, // DG-243
    frequency: FLOW_FREQUENCY_FIELD, // DG-243
    secure: field.enum({ values: FLOW_SECURE, tier: "essential" }),
    protocolRef: field.string({
      min: 1,
      tier: "essential",
      description:
        "catalog/<vendor>/<entry> for any catalog item, or ws/<folder>/…/<diagram> for a workspace diagram of any kind; the chip shows its icon and name; an explicit protocol label wins.",
    }),
    protocol: field.string({
      description: "Mono badge, e.g. HTTPS 443, JDBC, Kafka.",
      tier: "essential",
    }),
    schedule: field.string({
      description: "e.g. real-time, hourly, nightly batch.",
      appliesWhen: { field: "kind", equals: "data" },
    }),
    step: field.integer({ min: 1 }),
    class: CLASS_LIST,
    emphasis: EMPHASIS_FIELD, // DG-231
  },
  codeOnly: [],
  targets: [],
});

export interface StyleInput {
  tone?: Tone;
  badge?: string;
}

export const STYLE_DEF = defineComponent<StyleInput>()({
  id: "arch-style",
  version: 0,
  label: "Style",
  groups: [],
  fields: {
    tone: field.enum({ values: TONES }),
    badge: field.string(),
  },
  codeOnly: [],
  targets: [],
});
