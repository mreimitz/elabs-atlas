import type { ProtocolFields } from "./protocol";
import type { StyleSelection } from "../../style/types";
import type { IllustrationSpec } from "./illustration-types";
/**
 * Dialect v2 vocabulary (v1 plus the root `kind`; v1 is a superset of v0) and the normalized
 * AST. React-free, dependency-free.
 */

/** The dialect this app writes: new files, the upgrader's target. */
export const DIALECT_VERSION = "1";
/** Every dialect this app reads (N3: an older major still opens). */
export const READ_VERSIONS = ["0", "1"] as const;
export type DialectVersion = (typeof READ_VERSIONS)[number];

// DG-91 — dialect v2 is v1 plus the root `kind` key. `READ_VERSIONS` above stays the profile the
// managed platform engine re-exports (server/managed/content-engine-entry.ts), so a v2 file
// remains "unsupported" there; local authoring reads v2 through `AUTHORING_READ_VERSIONS`.
// New files are still written as `DIALECT_VERSION`; only `dialect:upgrade --kind` writes "2".
/** The dialect that adds `kind`; written only on request (`pnpm dialect:upgrade --kind`). */
export const KIND_DIALECT_VERSION = "2";
/** Every dialect local authoring reads: the platform profile plus v2. */
export const AUTHORING_READ_VERSIONS = [
  ...READ_VERSIONS,
  KIND_DIALECT_VERSION,
] as const;
export type AuthoringDialectVersion = (typeof AUTHORING_READ_VERSIONS)[number];

/** What a diagram is (RS-08 owner decision 1). One kind per file. */
export const DIAGRAM_KINDS = [
  "architecture",
  "marketecture",
  "process",
  "sequence",
  "erd",
  "tree",
  "illustration", // DG-174
] as const;
export type DiagramKind = (typeof DIAGRAM_KINDS)[number];
/** The kind of a file that writes no `kind`, and of every v0/v1 file (they never read it). */
export const DEFAULT_DIAGRAM_KIND: DiagramKind = "architecture";
/** The kinds that draw with their own vocabulary and layout today. */
export const IMPLEMENTED_KINDS: readonly DiagramKind[] = [
  "architecture",
  "sequence", // DG-92
  "marketecture", // DG-93
  "process", // DG-94
  "erd", // DG-95
  "tree", // DG-96
  "illustration", // DG-174
];
/** The `diagram:` values of a v2 file and their help text. */
export const KIND_DIALECT_VALUES = ["2", 2] as const;
export const KIND_DIALECT_DESCRIPTION =
  'Dialect version: "2" is v1 plus kind. Files that say "1" or "0" never read kind.';
export const KIND_DESCRIPTION =
  "What this diagram is: architecture (the default), marketecture, process, sequence, erd, tree or illustration.";
/**
 * Root keys a kind rejects with `not-for-kind` (on the key; the value is not read). The single
 * table behind normalize, the v2 JSON Schema branches and the editor's completions. A key a kind
 * does not list keeps its architecture meaning until that kind's item defines its vocabulary.
 */
export const NOT_FOR_KIND: Readonly<Record<DiagramKind, readonly string[]>> = {
  architecture: [],
  // DG-93: a marketecture file draws regions, tiles and arrows, never zones, nodes or flows.
  marketecture: [
    "zones",
    "nodes",
    "flows",
    "direction",
    "nodeStyle",
    "visual",
    "labelMode",
    "labelPlacement",
    "acts", // DG-122 C
    "stages", // DG-233
    "overview", // DG-234
  ],
  // `items` and `density` (DG-416) are marketecture root keys (how its items are drawn); every
  // other kind that has a vocabulary of its own rejects them.
  // DG-94: a process file draws lanes, phases, steps and next edges; `direction` keeps its
  // meaning (the flow axis, TB by default).
  process: [
    "zones",
    "nodes",
    "flows",
    "nodeStyle",
    "visual",
    "items",
    "density", // DG-416
    "labelMode",
    "labelPlacement",
    "acts", // DG-122 C
    "stages", // DG-233
    "overview", // DG-234
  ],
  // DG-92: a sequence file draws participants and messages, never zones, nodes or flows.
  sequence: [
    "zones",
    "nodes",
    "flows",
    "direction",
    "nodeStyle",
    "visual",
    "items",
    "density", // DG-416
    "labelMode",
    "labelPlacement",
    "acts", // DG-122 C
    "stages", // DG-233
    "overview", // DG-234
  ],
  // DG-95: an erd file draws schemas, entities, views and relations; `direction` keeps its
  // meaning (the layered axis, LR by default).
  erd: [
    "zones",
    "nodes",
    "flows",
    "nodeStyle",
    "visual",
    "items",
    "density", // DG-416
    "labelMode",
    "labelPlacement",
    "acts", // DG-122 C
    "stages", // DG-233
    "overview", // DG-234
  ],
  // DG-96: a tree file draws nested nodes and cross links; `nodes` is its own key there (tree
  // nodes, never architecture nodes) and `direction` keeps its meaning (the depth axis).
  tree: [
    "zones",
    "flows",
    "nodeStyle",
    "visual",
    "items",
    "density", // DG-416
    "labelMode",
    "labelPlacement",
    "acts", // DG-122 C
    "stages", // DG-233
    "overview", // DG-234
  ],
  // DG-174: an illustration file draws placed elements and arrows on a sheet, never zones,
  // nodes or flows; it has no layout direction (every element carries `at`).
  illustration: [
    "zones",
    "nodes",
    "flows",
    "direction",
    "nodeStyle",
    "visual",
    "items",
    "density", // DG-416
    "labelMode",
    "labelPlacement",
    "acts",
    "stages", // DG-233
    "overview", // DG-234
  ],
};
/**
 * Root keys a kind reads in its own shape instead of the architecture one (the value is that
 * kind's vocabulary there). The single table behind normalize (the architecture reader leaves
 * them alone), the v2 JSON Schema branches (the architecture schema of the key is left out, and
 * with it the position rule), the editor's completions (the kind's schema wins at that key) and
 * its entry snippets (the architecture ones are not offered there).
 *
 * `direction` is not listed for process or tree although their vocabularies re-declare it: it keeps
 * its architecture meaning and values (the flow or depth axis, LR | TB); only its default and help
 * text differ, so it is not read in another shape.
 */
export const OWN_KEYS: Readonly<Record<DiagramKind, readonly string[]>> = {
  architecture: [],
  // DG-417: `legend` also takes a map of fill names and outlines to labels.
  marketecture: ["legend"],
  process: [],
  // DG-92: a sequence note names participants, sides and a message.
  sequence: ["notes"],
  // DG-95: none. No erd root key (`schemas`, `entities`, `views`, `relations`, `detail`,
  // `arrangement`, `center`) exists at the architecture root, so there is no architecture shape
  // to take over; `direction`, `notes` (`at` an entity or schema id) and `story` keep their
  // architecture shape and meaning.
  erd: [],
  // DG-96: a tree's nodes nest through `children` and are never architecture nodes.
  tree: ["nodes"],
  // DG-174: none. `projection`, `elements` and `arrows` exist at no other root; `notes` (`at` an
  // element id) and `story` keep their architecture shape.
  illustration: [],
};

export function isDiagramKind(value: unknown): value is DiagramKind {
  return (
    typeof value === "string" &&
    (DIAGRAM_KINDS as readonly string[]).includes(value)
  );
}

/**
 * The kind of an AST or a compiled FlowSpec: the authored `kind`, else `architecture`. Read the
 * kind only through this; a file without `kind` carries no `kind` property at all.
 */
export function diagramKind(
  source: { readonly kind?: string } | null | undefined,
): DiagramKind {
  const kind = source?.kind;
  return isDiagramKind(kind) ? kind : DEFAULT_DIAGRAM_KIND;
}
// end DG-91

// DG-92 — the sequence vocabulary (docs/dialect-v2.md §7). Read only under `diagram: "2"` with
// `kind: sequence`; every other file ignores these keys exactly as before.
/** Root keys only a sequence file reads (`notes` is shared but takes the sequence shape there). */
export const SEQUENCE_KEYS = ["participants", "messages", "fragments"] as const;
export const PARTICIPANT_TYPES = [
  "actor",
  "system",
  "service",
  "boundary",
  "control",
  "database",
] as const;
export type ParticipantType = (typeof PARTICIPANT_TYPES)[number];
export const DEFAULT_PARTICIPANT_TYPE: ParticipantType = "service";
export const MESSAGE_KINDS = [
  "sync",
  "async",
  "return",
  "self",
  "create",
  "destroy",
] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];
/**
 * The message sugar's arrows and the kind each writes, longest first (the pattern tries them in
 * this order). `->` with both ends equal writes `self`.
 */
export const MESSAGE_ARROWS = {
  "->>": "async",
  "-->": "return",
  "->": "sync",
} as const satisfies Record<string, MessageKind>;
export type MessageArrow = keyof typeof MESSAGE_ARROWS;
export const FRAGMENT_TYPES = [
  "alt",
  "opt",
  "loop",
  "par",
  "break",
  "critical",
] as const;
export type FragmentType = (typeof FRAGMENT_TYPES)[number];
/** The keys that list a fragment's further operands (owner decision 2026-10-04, Mermaid style). */
export const OPERAND_KEYS = ["else", "and"] as const;
export type OperandKey = (typeof OPERAND_KEYS)[number];
/**
 * Fragment keys that belong to one fragment type (one of the type-owned key tables, see
 * `TYPE_OWNED_KEYS`): `else` lists an alt's alternatives, `and` a par's parallel branches.
 */
export const FRAGMENT_TYPE_KEYS = {
  else: "alt",
  and: "par",
} as const satisfies Record<OperandKey, FragmentType>;
/** The fragment types split into operands, and the key each uses (`FRAGMENT_TYPE_KEYS` inverted). */
export const OPERAND_KEY: Readonly<Partial<Record<FragmentType, OperandKey>>> =
  Object.fromEntries(
    Object.entries(FRAGMENT_TYPE_KEYS).map(([key, type]) => [type, key]),
  );
export const NOTE_SIDES = ["over", "left", "right"] as const;
export type NoteSide = (typeof NOTE_SIDES)[number];
/**
 * A message as `from`/`to`/`at`/`after` name it: a message id (string) or its 1-based position
 * in `messages` (integer; the first message is 1).
 */
export type MessageRef = string | number;

export interface SeqParticipantSpec {
  /** `participants[i]`, or, when inferred, the message end that named it first (`messages[2].to`). */
  path: string;
  id: string;
  title: string;
  type: ParticipantType;
  icon?: string;
  /** `catalog/<vendor>/…/<entry>` or `ws/<folder>/…/<file name>`, as written. */
  ref?: string;
  /** Only with `ref`: which of `title`, `icon`, `type` the participant does not write. */
  unwritten?: readonly ("title" | "icon" | "type")[];
  /** DG-116: as written; with a `ws/` ref, true draws that diagram read-only in a frame inside. */
  expand?: boolean;
  /** The catalog entry name once a catalog reference resolved. */
  catalogEntry?: string;
  /** True when `participants` is omitted and this one came from `messages`. */
  inferred?: true;
}

export interface SeqMessageSpec {
  path: string;
  /** `- a -> b`, `- a -> b: …`, or `- { from, to }`. */
  form: "string" | "shorthand" | "object";
  id?: string;
  from: string;
  to: string;
  /** Resolved: the arrow's kind, else `kind:`, else `self` when `from == to`, else `sync`. */
  kind: MessageKind;
  label?: string;
  protocol?: string;
  protocolRef?: string;
  /** Resolved from the supplied catalog snapshot; never authored in YAML. */
  protocolCatalog?: import("./catalog-refs").CatalogRefEntry;
  protocolComponent?: import("./protocol").ProtocolComponent;
  security?: FlowSecure;
  step?: number;
}

export interface SeqBranchSpec {
  path: string;
  /** The message the operand starts at (a separator is drawn above it). */
  at: MessageRef;
  title?: string;
}

export interface SeqFragmentSpec {
  path: string;
  type: FragmentType;
  title?: string;
  from: MessageRef;
  /** As written; defaults to `from` (a fragment around one message). */
  to: MessageRef;
  /** Operands after the first: `else:` on an alt, `and:` on a par; empty otherwise. */
  branches: readonly SeqBranchSpec[];
  fragments: readonly SeqFragmentSpec[];
}

export interface SeqNoteSpec {
  path: string;
  /** One participant, or two for a span drawn `over` both. */
  at: readonly string[];
  side: NoteSide;
  text: string;
  /** The message the note follows; absent = above the first message. */
  after?: MessageRef;
}

export interface SequenceSpec {
  /** Column order: authored, else first appearance in `messages`. */
  participants: SeqParticipantSpec[];
  /** False when the file omits `participants` (every participant is inferred). */
  authoredParticipants: boolean;
  messages: SeqMessageSpec[];
  fragments: SeqFragmentSpec[];
  notes: SeqNoteSpec[];
}
// end DG-92

// DG-93 — the marketecture vocabulary (docs/dialect-v2.md §8). Read only under `diagram: "2"`
// with `kind: marketecture`; every other file ignores these keys exactly as before. The values
// are the lane-grid engine's own (src/layout/families/lane-grid-model.ts), one to one.
/** Root keys only a marketecture file reads. */
export const MARKETECTURE_KEYS = [
  "regions",
  "arrows",
  "items",
  "sheet",
  "density", // DG-416
] as const;
/**
 * How a marketecture draws its items and headings (root key `items`). `classic` is the original
 * look (small icon left of the label, chips, tiles); the others are larger, icon-led treatments
 * that keep every colour and the region structure.
 */
export const MK_ITEM_STYLES = [
  "classic",
  "icon-top",
  "icon-badge",
  "feature",
] as const;
export type MkItemStyle = (typeof MK_ITEM_STYLES)[number];
/** What a file without `items` draws (owner decision 2026-10-07). */
export const DEFAULT_MK_ITEM_STYLE: MkItemStyle = "feature";
export const REGION_TYPES = [
  "panel",
  "band",
  "column",
  "row",
  "grid",
  "stack",
  "hub",
] as const;
export type RegionType = (typeof REGION_TYPES)[number];
export const REGION_DIRECTIONS = ["row", "column"] as const;
export type RegionDirection = (typeof REGION_DIRECTIONS)[number];
export const REGION_ALIGNS = ["start", "center", "end", "stretch"] as const;
export type RegionAlign = (typeof REGION_ALIGNS)[number];
export const REGION_JUSTIFIES = ["start", "center", "end", "between"] as const;
export type RegionJustify = (typeof REGION_JUSTIFIES)[number];
export const REGION_CONNECTORS = ["chevron"] as const;
export type RegionConnector = (typeof REGION_CONNECTORS)[number];
export const TILE_SIZES = ["chip", "tile", "card", "bullet"] as const;
export type TileSize = (typeof TILE_SIZES)[number];
export const DEFAULT_TILE_SIZE: TileSize = "tile";
/** Sizes whose caption a catalog entry's `tile.caption` fills (a chip or tile shows the label only). */
export const CAPTIONED_TILE_SIZES: readonly TileSize[] = ["card", "bullet"];
/**
 * DG-121: what a region means on a slide (RS-09 section 4.1). A role only sets defaults (equal
 * pillars, spread layer tiles, aligned slots, equal layer gutters); it never changes the region's
 * type, and a written `weight`, `justify`, `slot` or `direction` always wins.
 */
export const MK_REGION_ROLES = [
  "layer",
  "pillar",
  "platform",
  "foundation",
  "hub",
  "aside",
] as const;
export type MkRegionRole = (typeof MK_REGION_ROLES)[number];
/** DG-121: a tile's weight on the slide; `hero` defaults its size to card, `muted` to bullet. */
export const MK_TILE_EMPHASES = ["hero", "normal", "muted"] as const;
export type MkTileEmphasis = (typeof MK_TILE_EMPHASES)[number];
/**
 * DG-121: the sheet a marketecture is drawn for (root key `sheet`). `16:9` and `4:3` fill that
 * aspect and give the spare space to the bands and pillars; `free` keeps the content's own size.
 */
export const MK_SHEETS = ["16:9", "4:3", "free"] as const;
export type MkSheet = (typeof MK_SHEETS)[number];
/** What a marketecture without `sheet` fills (owner decision 2026-10-10). */
export const DEFAULT_MK_SHEET: MkSheet = "16:9";
/**
 * DG-416 (RS-36 A5): how large a marketecture's text is drawn (root key `density`). `standard` is
 * the item style's own sizes; `presentation` draws slide-size bold labels in tiles that fill their
 * cells, and the lane-grid family measures that text.
 */
export const MK_DENSITIES = ["standard", "presentation"] as const;
export type MkDensity = (typeof MK_DENSITIES)[number];
/** What a marketecture without `density` draws. */
export const DEFAULT_MK_DENSITY: MkDensity = "standard";
/** DG-121: the most cells one entry may span (a grid has at most 12 columns). */
export const MK_SPAN_MAX = 12;
/** DG-417 (RS-36 A6): where a region draws its title; `header` (the default) is today's band. */
export const MK_TITLE_PLACEMENTS = ["header", "cell"] as const;
export type MkTitlePlacement = (typeof MK_TITLE_PLACEMENTS)[number];
/** DG-417 (RS-36 A6): the fill of a title cell without `titleFill`. */
export const DEFAULT_MK_TITLE_FILL = "infra";
/** DG-417 (RS-36 A4): one arrowhead (at `to`) or one at each end. */
export const MK_ARROW_DIRECTIONS = ["forward", "both"] as const;
export type MkArrowDirection = (typeof MK_ARROW_DIRECTIONS)[number];
export const ARROW_ROUTES = ["auto", "straight", "elbow"] as const;
export type ArrowRoute = (typeof ARROW_ROUTES)[number];
/** The four things a region's `children` list holds (the lane-grid `item`). */
export const MK_ITEMS = ["region", "tile", "caption", "badge"] as const;
export type MkItem = (typeof MK_ITEMS)[number];
export type MkPadding =
  number | { top?: number; right?: number; bottom?: number; left?: number };

interface MkItemBase {
  /** `regions[0].children[2]`, as the source map and issues address it. */
  path: string;
  /** Authored, else derived (docs/dialect-v2.md §8.5); unique unless two authored ids clash. */
  id: string;
  /** False when the id was derived from the entry's ref, label, title or kind. */
  idWritten: boolean;
  weight?: number;
  slot?: number;
  /** DG-121: how many cells of its band or grid the entry takes (absent: one). */
  span?: number;
}

export interface MkRegionSpec extends MkItemBase {
  item: "region";
  type: RegionType;
  /** DG-121: the region's slide role; defaults only, never its type. */
  role?: MkRegionRole;
  title?: string;
  icon?: string;
  /** `catalog/…` or `ws/…`, as written. */
  ref?: string;
  /** Only with `ref`: which of `title`, `icon` the region does not write. */
  unwritten?: readonly ("title" | "icon")[];
  /** DG-116: as written; with a `ws/` ref, true draws that diagram read-only in a frame inside. */
  expand?: boolean;
  catalogEntry?: string;
  direction?: RegionDirection;
  gap?: number;
  padding?: MkPadding;
  align?: RegionAlign;
  justify?: RegionJustify;
  columns?: number;
  connector?: RegionConnector;
  /** DG-415: a theme fill name, only when written (fill-names.ts). */
  fill?: string;
  /** DG-415: only when written. */
  outline?: "solid" | "dashed";
  /**
   * DG-417: only `cell`, and only when it applies (a horizontal region with a title): the title
   * is drawn as the region's first cell, filled with `titleFill` (DEFAULT_MK_TITLE_FILL).
   */
  titlePlacement?: "cell";
  /** DG-417: only with `titlePlacement: cell`, and only when written. */
  titleFill?: string;
  children: MkChildSpec[];
}

export interface MkMemberSpec {
  label: string;
  icon?: string;
}

export interface MkTileSpec extends MkItemBase {
  item: "tile";
  /** `- Label` (a bare string) or a mapping. */
  form: "string" | "object";
  /** Authored, else supplied by a catalog ref; absent when neither (the compiler falls back). */
  label?: string;
  caption?: string;
  icon?: string;
  /** DG-172: `design/<slug>` or `ws/<id>`, as written; drawn in place of the icon. */
  art?: string;
  /** As written, else the emphasis's size (`sizeFrom: "emphasis"`), else `tile`. */
  size: TileSize;
  /** DG-121: set when `size` is not written and comes from `emphasis` (hero card, muted bullet). */
  sizeFrom?: "emphasis";
  /** DG-121: `hero`, `normal` or `muted`. */
  emphasis?: MkTileEmphasis;
  ref?: string;
  /** Only with `ref`: which of `label`, `caption`, `icon` the tile does not write. */
  unwritten?: readonly ("label" | "caption" | "icon")[];
  /** DG-116: as written; with a `ws/` ref, true draws that diagram read-only in a frame inside. */
  expand?: boolean;
  catalogEntry?: string;
  badges?: readonly string[];
  members?: readonly MkMemberSpec[];
  /** DG-415: a theme fill name, only when written (fill-names.ts). */
  fill?: string;
  /** DG-415: only when written. */
  outline?: "solid" | "dashed";
}

export interface MkCaptionSpec extends MkItemBase {
  item: "caption";
  text: string;
}

export interface MkBadgeSpec extends MkItemBase {
  item: "badge";
  label: string;
}

export type MkChildSpec =
  MkRegionSpec | MkTileSpec | MkCaptionSpec | MkBadgeSpec;

export interface MkArrowSpec extends ProtocolFields {
  path: string;
  /** `- a -> b`, `- a -> b: …`, or `- { from, to }`. */
  form: "string" | "shorthand" | "object";
  /** Authored, else `<from>-><to>` (`#2`, `#3` for repeats). */
  id: string;
  idWritten: boolean;
  from: string;
  to: string;
  label?: string;
  route?: ArrowRoute;
  /** DG-417: `both` from `a <-> b` or a written `direction: both`; absent means forward. */
  direction?: "both";
}

/** DG-417 (RS-36 A7): one entry of the key drawn in the sheet. */
export interface MkLegendEntry {
  /** A fill name, or `solid` / `dashed`. */
  key: string;
  swatch: "fill" | "outline";
  label: string;
}

export interface MarketectureSpec {
  /** The top-level regions, top to bottom (they stack inside the file's root). */
  regions: MkRegionSpec[];
  arrows: MkArrowSpec[];
  /** The authored `items:` value; absent means `classic`. */
  itemStyle?: MkItemStyle;
  /** DG-121: the authored `sheet:` value; absent means `DEFAULT_MK_SHEET` (16:9). */
  sheet?: MkSheet;
  /**
   * DG-417: the entries of the key drawn in the sheet (`legend: auto` or a map), only when there
   * is at least one. Absent (no `legend`, `none`, a list of parts, or `auto` with no fill or
   * outline in the file): no key in the sheet, today's look.
   */
  legend?: readonly MkLegendEntry[];
  /** DG-416: the authored `density:` value; absent means `standard`. */
  density?: MkDensity;
}
// end DG-93

// DG-94 — the process vocabulary (docs/dialect-v2.md §9). Read only under `diagram: "2"` with
// `kind: process`; every other file ignores these keys exactly as before.
/** Root keys only a process file reads (`direction` is shared; a process defaults it to TB). */
export const PROCESS_KEYS = ["lanes", "phases", "steps", "next"] as const;
/** The flow axis of a process file that writes no `direction`. */
export const DEFAULT_PROCESS_DIRECTION: Direction = "TB";
export const STEP_TYPES = [
  "start",
  "end",
  "task",
  "decision",
  "gateway",
  "document",
  "data",
  "event",
  "annotation",
  "subprocess",
] as const;
export type StepType = (typeof STEP_TYPES)[number];
export const DEFAULT_STEP_TYPE: StepType = "task";
/** Shapes drawn without a text label unless the step writes a `title` (or a catalog ref supplies one). */
export const UNTITLED_STEP_TYPES: readonly StepType[] = [
  "start",
  "end",
  "gateway",
];
export const GATEWAY_KINDS = ["exclusive", "parallel"] as const;
export type GatewayKind = (typeof GATEWAY_KINDS)[number];
export const DEFAULT_GATEWAY_KIND: GatewayKind = "exclusive";
/** Step keys that belong to one step type; on another type they are `bad-step` (on the key). */
export const STEP_TYPE_KEYS = {
  gateway: "gateway",
  expand: "subprocess",
  at: "annotation",
  protocol: "annotation",
  protocolRef: "annotation",
  secure: "annotation",
} as const satisfies Record<string, StepType>;
/** DG-93: region keys that belong to one region type; on another type they are `bad-region`. */
export const REGION_TYPE_KEYS = {
  columns: "grid",
  connector: "row",
} as const satisfies Record<string, RegionType>;
/**
 * The type-owned key tables, by entry: a key that belongs to one value of the entry's `type`.
 * The one source behind normalize's `bad-fragment` / `bad-region` / `bad-step`, the v2 schema's
 * `if`/`then` rules (src/spec/dialect/schema.ts) and the editor, which offers such a key only on
 * an entry of its type (src/editor/yaml-schema.ts).
 */
export const TYPE_OWNED_KEYS = {
  fragment: FRAGMENT_TYPE_KEYS, // DG-92 sequence
  region: REGION_TYPE_KEYS, // DG-93 marketecture
  step: STEP_TYPE_KEYS, // DG-94 process
} as const;

export interface ProcLaneSpec {
  /** `lanes[1]`, as the source map and issues address it. */
  path: string;
  /** Authored, else derived (docs/dialect-v2.md §9.5); unique unless two authored ids clash. */
  id: string;
  idWritten: boolean;
  /** Authored, else supplied by a catalog ref; absent when neither (the compiler shows the id). */
  title?: string;
  icon?: string;
  /** `catalog/…` (a persona or role) or, DG-115, `ws/…` (a diagram it opens), as written. */
  ref?: string;
  /** Only with `ref`: which of `title`, `icon` the lane does not write. */
  unwritten?: readonly ("title" | "icon")[];
  catalogEntry?: string;
}

export interface ProcPhaseSpec {
  path: string;
  id: string;
  idWritten: boolean;
  title?: string;
}

export interface ProcStepSpec extends ProtocolFields {
  path: string;
  id: string;
  idWritten: boolean;
  /** As written, else `task` (a value outside `STEP_TYPES` was reported and reads as `task`). */
  type: StepType;
  /** Authored, else supplied by a catalog ref; absent when neither. */
  title?: string;
  description?: string;
  icon?: string;
  /** A lane id as written (validate-process.ts checks it). */
  lane?: string;
  /** A phase id as written. */
  phase?: string;
  /**
   * `catalog/…` (identity) on any step, `ws/…` (drill-in or inline expansion) on a subprocess
   * only; a `ws/` ref on another type was reported `bad-step` and is not kept.
   */
  ref?: string;
  /** Only with `ref`: which of `title`, `icon` the step does not write. */
  unwritten?: readonly ("title" | "icon")[];
  catalogEntry?: string;
  /**
   * A subprocess with a `ws/` ref and `expand: true`: draw the referenced process inline (P4d),
   * or DG-116 a diagram of another kind in a frame inside the step.
   */
  expand?: true;
  /** A gateway's kind: as written, else `exclusive`. Only on a gateway. */
  gateway?: GatewayKind;
  /**
   * An annotation's targets, as written and in order (repeats kept), each with the path it is
   * written at (`steps[4].at` for one string, `steps[4].at[1]` in a list). Only on an annotation.
   */
  at?: readonly { id: string; path: string }[];
  /**
   * DG-94 P4c: where the step was dragged, as written (`position: { x, y }`, either coordinate
   * may be left out): its shape's top-left in px, relative to its cell (lane content ∩ phase
   * content). Read only under `layout: manual` (validate-process.ts reports it otherwise); kept
   * only when it writes at least one coordinate.
   */
  position?: ProcStepPosition;
}

/** A step's written position (`ProcStepSpec.position`); a missing coordinate keeps the automatic one. */
export interface ProcStepPosition {
  x?: number;
  y?: number;
}

export interface ProcNextSpec extends ProtocolFields {
  path: string;
  /** `- a -> b`, `- a -> b: …`, or `- { from, to }`. */
  form: "string" | "shorthand" | "object";
  /** Authored, else `<from>-><to>` (`#2`, `#3` for repeats). */
  id: string;
  idWritten: boolean;
  from: string;
  to: string;
  label?: string;
  condition?: string;
  /** `default: true` as written: the branch taken when no other condition holds. */
  default?: true;
  step?: number;
}

export interface ProcessSpec {
  /** Swimlanes in authored order (empty: the process has no lanes). */
  lanes: ProcLaneSpec[];
  /** Phases (bands across the lanes) in authored order; empty when the file writes none. */
  phases: ProcPhaseSpec[];
  /** Steps in authored order. */
  steps: ProcStepSpec[];
  /** Next edges in authored order. */
  next: ProcNextSpec[];
}
// end DG-94

// DG-96 — the tree vocabulary (docs/dialect-v2.md, written with the switch-on phase). Read only
// under `diagram: "2"` with `kind: tree`; every other file ignores these keys exactly as before.
// `nodes` keeps its architecture meaning in every other file (OWN_KEYS.tree above).
export const TREE_VARIANTS = ["tidy", "radial"] as const;
/** How a tree is drawn: `tidy` (layered by depth along `direction`) or `radial` (a mind map). */
export type TreeVariant = (typeof TREE_VARIANTS)[number];
export const DEFAULT_TREE_VARIANT: TreeVariant = "tidy";
/** The depth axis of a tree file that writes no `direction`. */
export const DEFAULT_TREE_DIRECTION: Direction = "TB";
/**
 * How many levels a tree draws: a root is level 1. The children of a node at this level are
 * reported once (`bad-node`, on that `children`) and are not drawn; they stay in the AST, so ids
 * do not shift when the file is fixed and references to them are not reported again.
 */
export const MAX_TREE_DEPTH = 32;

/** Ordered, plain-text context displayed below a tree node's description. */
export interface TreeNodeDetail {
  label: string;
  value: string;
}
export const MAX_TREE_DETAILS = 8;

export interface TreeNodeSpec extends ProtocolFields {
  /** `nodes[0].children[2]`, as the source map and issues address it. */
  path: string;
  /** `- Title` (a bare scalar; a number or boolean is its text as written) or a mapping. */
  form: "string" | "object";
  /**
   * Authored, else derived from its ref or title, never taking an authored node id (cross-link
   * ids play no part); unique unless two authored ids clash.
   */
  id: string;
  idWritten: boolean;
  /**
   * Where a derived id came from, recorded by normalize right after the ids are derived
   * (normalize-tree.ts `idSeed`): the ref's last segment, the title, or `fallback` (`node`, when neither has a letter or digit).
   * Absent on an authored id.
   */
  idFrom?: "ref" | "title" | "fallback";
  /**
   * The index in `TreeSpec.nodes` of the node whose `children` list holds this one; absent on a
   * root. Always smaller than this node's own index (preorder).
   */
  parent?: number;
  /**
   * Absent when the node is drawn. Set by normalize (validate-tree.ts `treePlacer`) when it is
   * not: `duplicate` when an earlier drawn node has its authored id (resolveTree reports that),
   * `nested` when its parent is not drawn or it is nested past `MAX_TREE_DEPTH` (its cause is
   * reported once, elsewhere). Travels with the node through every copy.
   */
  hidden?: "duplicate" | "nested";
  /**
   * Authored (a scalar entry is its title; a number or boolean as written), else supplied by a
   * catalog ref; absent when neither. A blank title was reported and is not kept.
   */
  title?: string;
  description?: string;
  details?: TreeNodeDetail[];
  /** Plain-text label on the incoming parent-child connection; absent on roots. */
  linkLabel?: string;
  icon?: string;
  /**
   * `catalog/…` (identity: title and icon) or `ws/…` (a drill-in to another diagram, or with
   * `expand: true` a frame drawing it), as written.
   */
  ref?: string;
  /** Only with `ref`: which of `title`, `icon` the node does not write. */
  unwritten?: readonly ("title" | "icon")[];
  /** DG-116: as written; with a `ws/` ref, true draws that diagram read-only in a frame inside. */
  expand?: boolean;
  catalogEntry?: string;
}

export interface TreeCrossSpec extends ProtocolFields {
  path: string;
  /** `- a -> b`, `- a -> b: …`, or `- { from, to }`. */
  form: "string" | "shorthand" | "object";
  /** Authored, else `<from>-><to>` (`#2`, `#3` for repeats). */
  id: string;
  idWritten: boolean;
  from: string;
  to: string;
  label?: string;
}

export interface TreeSpec {
  /**
   * Every node the file writes, flattened in document preorder: a node, then its children's
   * subtrees in authored order, top-level nodes in authored order. Read without recursion; nodes
   * nested deeper than `MAX_TREE_DEPTH` are here too, and `resolveTree` leaves them undrawn.
   */
  nodes: TreeNodeSpec[];
  /** Cross links in authored order. */
  cross: TreeCrossSpec[];
  /** As written, else `tidy`. */
  variant: TreeVariant;
}
// end DG-96

// DG-95 — the ERD vocabulary (docs/dialect-v2.md §10). Read only under `diagram: "2"` with
// `kind: erd`; every other file ignores these keys exactly as before. The enums are the scene
// contract's (src/spec/flow-spec/erd.ts re-exports them from here; names and values unchanged).
/** Root keys only an erd file reads (`direction` is shared: the layered axis, LR by default). */
export const ERD_KEYS = [
  "schemas",
  "entities",
  "views",
  "relations",
  "detail",
  "arrangement",
  "center",
] as const;
/** One end of a relation: how many rows of that end's entity take part. */
export const ERD_CARDINALITIES = [
  "one",
  "many",
  "zero-one",
  "zero-many",
] as const;
export type ErdCardinality = (typeof ERD_CARDINALITIES)[number];
/**
 * Every `cardinality:` value, `<from>-<to>`, in `ERD_CARDINALITIES` order (from, then to). The
 * split is unique: `zero` alone is not a value.
 */
export const ERD_CARDINALITY_PAIRS: readonly string[] =
  ERD_CARDINALITIES.flatMap((from) =>
    ERD_CARDINALITIES.map((to) => `${from}-${to}`),
  );
/** A relation that writes no cardinality: many rows on the `from` side, one on the `to` side. */
export const DEFAULT_ERD_CARDINALITY = {
  from: "many",
  to: "one",
} as const satisfies Record<"from" | "to", ErdCardinality>;
/** How much of each entity is drawn: every column, key and linked columns only, or none. */
export const ERD_DETAILS = ["columns", "keys", "names"] as const;
export type ErdDetail = (typeof ERD_DETAILS)[number];
export const DEFAULT_ERD_DETAIL: ErdDetail = "columns";
/**
 * How entities are arranged: ELK layered with orthogonal routes (the default), stress for large
 * schemas, or a star around `center` (concentric rings: the centre, then its neighbours).
 */
export const ERD_ARRANGEMENTS = ["layered", "stress", "star"] as const;
export type ErdArrangement = (typeof ERD_ARRANGEMENTS)[number];
export const DEFAULT_ERD_ARRANGEMENT: ErdArrangement = "layered";
/** What an entity is. */
export const ERD_ENTITY_TYPES = ["table", "view"] as const;
export type ErdEntityType = (typeof ERD_ENTITY_TYPES)[number];
/** A table's role in the source model (`hints.role`). */
export const ERD_HINT_ROLES = ["fact", "dimension"] as const;
export type ErdHintRole = (typeof ERD_HINT_ROLES)[number];
/** The keys of an entity's `hints:` mapping (any other key is `bad-hint`). */
export const ERD_HINT_KEYS = [
  "role",
  "source",
  "synthetic-key",
  "link-table",
  "data-island",
] as const;
/** The column sugar's flag words: anywhere after the name, each sets that flag. */
export const ERD_COLUMN_FLAGS = ["pk", "fk", "nullable", "pii"] as const;
export type ErdColumnFlag = (typeof ERD_COLUMN_FLAGS)[number];

export interface ErdSchemaSpec {
  /** `schemas[1]`, as the source map and issues address it. */
  path: string;
  /** Authored, else derived from `name` (docs/dialect-v2.md §10.6). */
  id: string;
  idWritten: boolean;
  /** As written; absent only when the entry was reported (`missing-prop`, `wrong-type`). */
  name?: string;
  title?: string;
  description?: string;
}

export interface ErdColumnSpec {
  /** `entities[0].columns[2]`. */
  path: string;
  /** `- id uuid pk` (the sugar) or a mapping. */
  form: "string" | "object";
  name: string;
  type?: string;
  pk?: true;
  fk?: true;
  nullable?: true;
  pii?: true;
  description?: string;
}

/** An entity's `hints:` as read (only what is written and valid). */
export interface ErdHintsSpec {
  /** `entities[0].hints`, with the key as written (a pack may spell it otherwise). */
  path: string;
  role?: ErdHintRole;
  source?: string;
  syntheticKey?: true;
  linkTable?: true;
  dataIsland?: true;
}

export interface ErdEntitySpec {
  /** `entities[3]` or `views[0]`. */
  path: string;
  /** Authored, else derived from `name`; tables and views share one id space with schemas. */
  id: string;
  idWritten: boolean;
  /** `table` from `entities`, `view` from `views`. */
  entityType: ErdEntityType;
  /** As written; absent only when the entry was reported (`missing-prop`, `wrong-type`). */
  name?: string;
  title?: string;
  /** DG-115: `catalog/…` or `ws/…`, as written. Never changes the columns or the id. */
  ref?: string;
  /** Only with `ref`: `title` when the entity does not write it. */
  unwritten?: readonly "title"[];
  /** DG-116: as written; with a `ws/` ref, true draws that diagram read-only in a frame inside. */
  expand?: boolean;
  catalogEntry?: string;
  /** A schema id, or a schema's name, as written (validate-erd.ts resolves it). */
  schema?: string;
  description?: string;
  rows?: number;
  hints?: ErdHintsSpec;
  /** In authored order; an entry that was reported and cannot be read is left out. */
  columns: ErdColumnSpec[];
}

/**
 * One end of a relation, split by normalize: an entity and an optional column. Its parts are
 * addressed `<path>.entity` and `<path>.column` (a string end's parts are recorded there too).
 */
export interface ErdEndSpec {
  /** `relations[2].from`. */
  path: string;
  /** An entity id or, when no id matches, an entity's `name` (validate-erd.ts resolves it). */
  entity: string;
  /** Absent: the end names the entity only and anchors on its header. */
  column?: string;
  /** True when written as `{ entity, column? }`. */
  mapped?: true;
}

export interface ErdRelationSpec extends ProtocolFields {
  path: string;
  /** `- a.x -> b.y`, `- a.x -> b.y: many-one | { …keys }`, or `- { from, to }`. */
  form: "string" | "shorthand" | "object";
  /** Authored, else `<from>-><to>` over the written ends (`#2`, `#3` for repeats). */
  id: string;
  idWritten: boolean;
  from: ErdEndSpec;
  to: ErdEndSpec;
  /** As written, else `many` → `one`. */
  fromCardinality: ErdCardinality;
  toCardinality: ErdCardinality;
  identifying?: true;
  label?: string;
  description?: string;
}

export interface ErdSpec {
  /** In authored order (empty: no schemas). */
  schemas: ErdSchemaSpec[];
  /**
   * Tables and views in authored order: the `entities` and `views` lists in the order their root
   * keys are written, each list in its own order.
   */
  entities: ErdEntitySpec[];
  relations: ErdRelationSpec[];
  /** As written, else `columns`. */
  detail: ErdDetail;
  /** As written, else `layered`. */
  arrangement: ErdArrangement;
  /** As written (an entity id or name); meaningful only with `arrangement: star`. */
  center?: string;
}
// end DG-95

export const LAYOUT_ROLES = [
  "auto",
  "source",
  "process",
  "consumer",
  "support",
  "crosscut", // DG-232: zones only
] as const;
export type LayoutRole = (typeof LAYOUT_ROLES)[number];
/**
 * DG-232: where a `layoutRole: crosscut` zone's bar sits beside its parent's content, across
 * the parent's flow: `before` (above in LR, left in TB; orchestration) or `after` (below in
 * LR, right in TB; identity, logging). Omitted: `after`.
 */
export const CROSSCUT_PLACEMENTS = ["before", "after"] as const;
export type CrosscutPlacement = (typeof CROSSCUT_PLACEMENTS)[number];
export interface LayoutIntent {
  layoutRole?: LayoutRole;
  /** Related sibling nodes/zones; placement only, never an invented connection. */
  supports?: readonly string[];
}

/**
 * DG-234: the root `overview` hint. `fold`: zone ids a balanced or simplified detail level folds
 * (instead of its automatic choice); `focal`: the node or zone those levels mark focal (instead
 * of any written `emphasis: focal`).
 */
export interface OverviewHint {
  fold?: readonly string[];
  focal?: string;
}

export const DIRECTIONS = ["LR", "TB"] as const;
export const NODE_STYLES = ["icon", "card"] as const;
export const LAYOUT_MODES = ["auto", "manual"] as const;
export const LEGEND_MODES = ["auto", "none"] as const;
export const LEGEND_PARTS = ["owners", "providers", "edges"] as const;
export const NODE_TYPES = [
  "service",
  "actor",
  "datastore",
  "queue",
  "external",
  "note",
] as const;
export const ZONE_KINDS = [
  "cloud-account",
  "region",
  "vnet",
  "subnet",
  "cluster",
  "on-prem",
  "datacenter",
  "trust-boundary",
  "generic",
] as const;
export const VISUAL_ROLES = [
  "sources",
  "customer-managed",
  "customer-vpc",
  "vendor-cloud",
  "targets",
] as const;
export type VisualRole = (typeof VISUAL_ROLES)[number];
export interface ArchVisualLane {
  id: string;
  role: VisualRole;
  title: string;
  of?: readonly string[];
}
export interface ArchVisualBox {
  boundary?: string;
  summary?: boolean;
  slot?: number;
  id: string;
  lane: string;
  title: string;
  members: readonly string[];
  processes?: readonly string[];
  sub?: readonly string[];
  aside?: boolean;
}
export interface ArchVisualFlow {
  from: string;
  to: string;
  process?: string;
  label?: string;
}
export interface ArchVisualSpec {
  composition?: "deployment" | "process";
  lanes?: readonly ArchVisualLane[];
  boxes?: readonly ArchVisualBox[];
  flows?: readonly ArchVisualFlow[];
  hide?: readonly string[];
  controlPlane?: readonly string[];
}
export const ZONE_OWNERS = ["customer", "saas", "hosted", "partner"] as const;
export const FLOW_KINDS = [
  "data",
  "request",
  "access",
  "control",
  "network",
] as const;
export const FLOW_STYLES = ["solid", "dashed", "dotted"] as const;
/** DG-243: how a flow moves. Absent: a `data` flow pulses, every other kind stays still. */
export const FLOW_ANIMATIONS = ["none", "pulse", "continuous"] as const;
/** DG-243: how often a flow's beam travels. Absent: read from `schedule`. */
export const FLOW_FREQUENCIES = ["slow", "medium", "fast"] as const;
export const FLOW_SECURE = [
  "tls",
  "vpn",
  "private-link",
  "sso",
  "none",
] as const;
export const FLOW_DIRECTIONS = ["forward", "back", "both"] as const;

export type Direction = (typeof DIRECTIONS)[number];
export type NodeStyle = (typeof NODE_STYLES)[number];
export type LayoutMode = (typeof LAYOUT_MODES)[number];
export type LegendPart = (typeof LEGEND_PARTS)[number];
export type LegendSetting =
  (typeof LEGEND_MODES)[number] | readonly LegendPart[];
export type ArchNodeType = (typeof NODE_TYPES)[number];
export type ZoneKind = (typeof ZONE_KINDS)[number];
export type ZoneOwner = (typeof ZONE_OWNERS)[number];
/** DG-118 C: where a zone's notes are drawn (`notes:`); `inside` is the default. */
export const ZONE_NOTES = ["inside", "margin"] as const;
export type ZoneNotes = (typeof ZONE_NOTES)[number];
/**
 * DG-119 B: how a flow's label is drawn (`labelMode:` at the root and per flow; the flow's
 * own key wins). `inline` (the default) draws it whole; `short` wraps it to two lines of at
 * most 16 characters with an ellipsis; `numbered` draws a circled index and lists the text in
 * the legend.
 */
export const LABEL_MODES = ["inline", "short", "numbered"] as const;
export type LabelMode = (typeof LABEL_MODES)[number];
/**
 * DG-119 D: where a flow's label sits (`labelPlacement:` at the root and per flow; the flow's
 * own key wins). `center` (the default) leaves it between the ranks as the router puts it;
 * `beside` draws the words next to the line, `turn` at a bend of the line; both fall back to a
 * numbered marker (legend entry) when no free spot exists.
 */
export const LABEL_PLACEMENTS = ["center", "beside", "turn"] as const;
export type LabelPlacement = (typeof LABEL_PLACEMENTS)[number];
/**
 * DG-231: `emphasis: focal` on an architecture node, zone or flow marks what the picture is
 * about. It is drawn in the accent; a flow touching a focal element takes the accent stroke and
 * marker. More than two focal elements is the `emphasis.budget` advisory, never an error.
 */
export const EMPHASES = ["focal"] as const;
export type Emphasis = (typeof EMPHASES)[number];
/**
 * DG-120: how a zone's direct child zones compare (`peers:` on the zone). `equal`: they take
 * one extent along the zone's flow; `compare`: `equal` plus shared stage columns (`stages` on
 * the zone, `stage` on a node of a compared child); `free`: no band at all. Omitted: unconnected
 * children of a zone with no arrangement or `arrangement: parallel` are banded as `equal`.
 */
export const ZONE_PEERS = ["equal", "compare", "free"] as const;
/**
 * DG-122: a zone's flow axis relative to its parent's effective direction (`flow:` on the zone).
 * `along`: the parent's axis; `across`: the other one. Omitted: along, unless the zone writes a
 * legacy absolute `direction`. The one rule is `src/layout/zone-direction.ts`.
 */
export const ZONE_FLOWS = ["along", "across"] as const;
export type ZoneFlow = (typeof ZONE_FLOWS)[number];
export type ZonePeers = (typeof ZONE_PEERS)[number];
/** DG-120: a compare zone's `stages`: its column names in order, or a column count. */
export type ZoneStages = readonly string[] | number;
/** DG-120: a node's `stage` in its compare group: a 1-based column or a name from `stages`. */
export type NodeStage = number | string;
/** Upper bound for `stages` (a count or the number of names) and a numeric `stage`. */
export const MAX_STAGES = 50;
export type FlowKind = (typeof FLOW_KINDS)[number];
export type FlowStyle = (typeof FLOW_STYLES)[number];
export type FlowAnimation = (typeof FLOW_ANIMATIONS)[number]; // DG-243
export type FlowFrequency = (typeof FLOW_FREQUENCIES)[number]; // DG-243
export type FlowSecure = (typeof FLOW_SECURE)[number];
export type FlowDirection = (typeof FLOW_DIRECTIONS)[number];
export type Tone = "neutral" | "info" | "success" | "warning" | "destructive";
/** Plan V13. DG-25 shows it on the card; the canvas look is DG-33's (out of R1). */
export const NODE_STATUS = ["ok", "degraded", "down", "planned"] as const;
export type NodeStatus = (typeof NODE_STATUS)[number];
/** DG-138: `customer` means the same as absent. */
export const NODE_AUDIENCES = ["internal", "customer"] as const;
export type NodeAudience = (typeof NODE_AUDIENCES)[number];
/**
 * Keys a reference supplies when the node does not write them (maintainer ruling
 * 2026-09-27: nodes are reference-first). Part 1b fills them for catalog references;
 * Part 2 reads title and icon for diagram references. `description` and `docs` are
 * applied by the reader (DG-25), not filled.
 */
export const SUPPLIED_KEYS = [
  "title",
  "subtitle",
  "icon",
  "type",
  "badges",
  "layoutRole",
  "artifacts", // DG-240
  "replicas", // DG-240
] as const;
export type SuppliedKey = (typeof SUPPLIED_KEYS)[number];

/**
 * Whether a `SuppliedKey`'s raw value on a node counts as written — the value a reference
 * will not fill in. YAML null (the key present with no value, e.g. `title:`) is always
 * unwritten, same as the key's outright absence. An explicit `""` is a deliberate override
 * that draws nothing, the same as `badges: []`; it never falls back to the reference's value.
 * One check, shared by `normalize.ts` (what `unwritten` lists) and `upgrade.ts` (what the
 * reference-first migration may still need to pin).
 */
export function isSuppliedKeyWritten(
  entry: Record<string, unknown>,
  key: SuppliedKey,
): boolean {
  return key in entry && entry[key] !== null;
}

export interface Point {
  x: number;
  y: number;
}

/** A zone's written size (`size: { width, height }`); only under `layout: manual`. */
export interface Size {
  width: number;
  height: number;
}

// ── Normalized AST ─────────────────────────────────────────────────────────
// `path` is the entry's address in the authoring text ("zones[0].children[1]");
// issues and the source map use the same paths.

export interface ArchZoneSpec extends LayoutIntent {
  arrangement?: "sequence" | "parallel";
  align?: "start" | "center";
  /** DG-118 C: only when written. */
  notes?: ZoneNotes;
  /** DG-120 C: only when written. */
  peers?: ZonePeers;
  /** DG-120 C: only when written. */
  stages?: ZoneStages;
  /** DG-233: only when written; a top-level zone's column in the root `stages`. */
  stage?: NodeStage;
  /** DG-232: only when written. */
  crosscut?: CrosscutPlacement;
  path: string;
  id: string;
  parent?: string;
  kind: ZoneKind;
  owner?: ZoneOwner;
  /** Owner decision 2026-10-21: the header chip text, only when written. */
  badge?: string;
  provider?: string;
  role?: VisualRole;
  title: string;
  subtitle?: string;
  description?: string;
  icon?: string;
  class?: readonly string[];
  collapsed: boolean;
  direction?: Direction;
  /** DG-122: only when written. */
  flow?: ZoneFlow;
  /** DG-231: only when written. */
  emphasis?: Emphasis;
  /** DG-415: a theme fill name, only when written (fill-names.ts). */
  fill?: string;
  /** DG-415: only when written. */
  outline?: "solid" | "dashed";
  position?: Point;
  /** Owner decision 2026-10-10: a zone resized by hand keeps its size in the text. */
  size?: Size;
  docs?: string;
  /** DG-286: only when written. */
  links?: readonly ElementLink[];
  status?: NodeStatus;
  /** DG-138: only when written. */
  audience?: NodeAudience;
}

/** DG-286: one link of a zone or node (`links:`, element-links.ts), always an object here. */
export interface ElementLink {
  to: string;
  title?: string;
}

/** DG-236: one deployed artifact of an architecture node: a name and the version installed. */
export interface NodeArtifact {
  name: string;
  version: string;
}

export interface ArchNodeSpec extends LayoutIntent {
  path: string;
  id: string;
  parent?: string;
  type: ArchNodeType;
  variant?: NodeStyle;
  title: string;
  subtitle?: string;
  description?: string;
  icon?: string;
  /** DG-172: `design/<slug>` or `ws/<id>`, as written; drawn in place of the icon. */
  art?: string;
  badges?: readonly string[];
  /** DG-236: only when written. */
  artifacts?: readonly NodeArtifact[];
  /** DG-236: only when written. */
  replicas?: number;
  class?: readonly string[];
  tone?: Tone;
  href?: string;
  text?: string;
  position?: Point;
  docs?: string;
  /** DG-286: only when written. */
  links?: readonly ElementLink[];
  status?: NodeStatus;
  /** DG-138: only when written. */
  audience?: NodeAudience;
  /** `catalog/<vendor>/<folder>/…/<entry>` or `ws/<folder>/…/<file name>`, as written. */
  ref?: string;
  /** Only with `ref`: the SUPPLIED_KEYS this node does not write. */
  unwritten?: readonly SuppliedKey[];
  /** As written. Means something only on a diagram reference: false = one node, true = inline (Part 3). */
  expand?: boolean;
  /** The catalog entry name ("aws/glue") once a catalog reference resolved (Part 1b). */
  catalogEntry?: string;
  /** DG-120 C: only when written. */
  stage?: NodeStage;
  /** DG-231: only when written. */
  emphasis?: Emphasis;
  /** DG-415: a theme fill name, only when written (fill-names.ts). */
  fill?: string;
  /** DG-415: only when written. */
  outline?: "solid" | "dashed";
}

export interface ArchFlowSpec {
  layoutRole?: "primary" | "secondary";
  /** DG-119 B: only when written. */
  labelMode?: LabelMode;
  /** DG-119 D: only when written. */
  labelPlacement?: LabelPlacement;
  /** DG-316: only when written. */
  shareLabel?: boolean;
  path: string;
  /** How it was written: `- a -> b`, `- a -> b: …`, or `- { from, to }`. DG-14 writes back in the same form. */
  form: "string" | "shorthand" | "object";
  from: string;
  to: string;
  direction: FlowDirection;
  kind: FlowKind;
  /** As written (default false). DG-243: an older alias; `animation` carries what it means. */
  animated: boolean;
  /**
   * DG-243: only when written, as `animation` or through the `animated` alias (true:
   * continuous, false: none); `animation` wins when both are written.
   */
  animation?: FlowAnimation;
  /** DG-243: only when written. */
  frequency?: FlowFrequency;
  label?: string;
  style?: FlowStyle;
  secure?: FlowSecure;
  protocol?: string;
  protocolRef?: string;
  /** Resolved from the supplied catalog snapshot; never authored in YAML. */
  protocolCatalog?: import("./catalog-refs").CatalogRefEntry;
  protocolComponent?: import("./protocol").ProtocolComponent;
  schedule?: string;
  step?: number;
  class?: readonly string[];
  /** DG-231: only when written. */
  emphasis?: Emphasis;
}

export interface ArchNoteSpec {
  path: string;
  at: string;
  text: string;
}

export interface ArchStyleSpec {
  tone?: Tone;
  badge?: string;
}

/** `component:` (plan §4.2): marks and describes a diagram meant to be referenced. */
export interface ArchComponentSpec {
  catalog?: string;
  state?: "draft" | "published";
  icon?: string;
  description?: string;
  /** Carried, not checked: the shape and its enforcement are R2's (success-plan :69). */
  extensionPoints?: readonly Record<string, unknown>[];
}

export interface ArchStoryCallout {
  path: string;
  at: string;
  text: string;
}
// DG-137: a story step's optional stable id, the target of a document's step reference
// (`::story{step=st-2m1}`). Unique within the diagram's story; ids.ts holds the other grammars.
export const STORY_STEP_ID_SOURCE = "st-[a-z0-9]{3,8}";
export const STORY_STEP_ID_RE = new RegExp(`^${STORY_STEP_ID_SOURCE}$`);
export interface ArchStoryStep {
  path: string;
  /** DG-137: present only when written. */
  id?: string;
  title: string;
  targets: readonly string[];
  text?: string;
  /** Seconds, normalized to 8 when absent. */
  duration: number;
  callouts: readonly ArchStoryCallout[];
}
export interface ArchStorySpec {
  autoplay?: boolean;
  steps: readonly ArchStoryStep[];
}

export interface ArchDiagram {
  version: typeof DIALECT_VERSION;
  /** What the file said ("0", "1" or "2"); `version` above is always the dialect this app writes. */
  sourceVersion: AuthoringDialectVersion;
  /** DG-91: present only when the file writes a valid `kind`; read it with `diagramKind()`. */
  kind?: DiagramKind;
  title?: string;
  // DG-68: the title block's prose line (title-block.tsx description prop).
  description?: string;
  /** Optional long-form Markdown documentation, distinct from the summary. */
  documentation?: string;
  direction: Direction;
  nodeStyle: NodeStyle;
  theme?: string;
  /** DG-610: present only when the file says `brand: off`, which allows custom fill colours. */
  brand?: "off";
  style?: StyleSelection;
  legend: LegendSetting;
  layout: LayoutMode;
  /** DG-119 B: only when written; a flow's own `labelMode` wins. */
  labelMode?: LabelMode;
  /** DG-119 D: only when written; a flow's own `labelPlacement` wins. */
  labelPlacement?: LabelPlacement;
  /**
   * DG-122 C: root `acts` as written (top-level zone ids per act, in order); only when written.
   * `[]` switches the story inference off; an `acts` value the schema rejects is read as `[]`.
   * The one reader is `resolveActs` (acts.ts).
   */
  acts?: readonly (readonly string[])[];
  /**
   * DG-234: root `overview` as written (architecture only): the zones a balanced or simplified
   * detail level folds and the element it marks focal. Only when written and valid. The one
   * reader is `applyDetailLevel` (compile/detail-level.ts); the faithful level ignores it.
   */
  overview?: OverviewHint;
  /**
   * DG-233: root `stages` as written (architecture only): the phase names in order, or a
   * count. Only when written and valid. The one reader is `resolveRootStages` (stages.ts).
   */
  stages?: ZoneStages;
  /** Every zone, flattened, in document pre-order. */
  zones: ArchZoneSpec[];
  /** Every node, flattened, in document pre-order. */
  nodes: ArchNodeSpec[];
  flows: ArchFlowSpec[];
  styles: Record<string, ArchStyleSpec>;
  notes: ArchNoteSpec[];
  /** Describes this diagram as a reusable reference (plan §4.2). */
  component?: ArchComponentSpec;
  /** Explicit empty steps suppress the numbered-flow shortcut. */
  story?: ArchStorySpec;
  /** Optional authored structure for the visual lens. */
  visual?: ArchVisualSpec;
  /** DG-92: present only on a `diagram: "2"`, `kind: sequence` file. */
  sequence?: SequenceSpec;
  /** DG-93: present only on a `diagram: "2"`, `kind: marketecture` file. */
  marketecture?: MarketectureSpec;
  /** DG-94: present only on a `diagram: "2"`, `kind: process` file. */
  process?: ProcessSpec;
  /** DG-96: present only on a `diagram: "2"`, `kind: tree` file (its nodes are never in `nodes`). */
  tree?: TreeSpec;
  /** DG-95: present only on a `diagram: "2"`, `kind: erd` file. */
  erd?: ErdSpec;
  /** DG-174: present only on a `diagram: "2"`, `kind: illustration` file. */
  illustration?: IllustrationSpec;
}
