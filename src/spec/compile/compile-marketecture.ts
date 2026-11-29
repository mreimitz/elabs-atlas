import { planKindFrames } from "../compose/frames";
import type { FrameInputs } from "../compose/frame-types";
import type { ComponentTable } from "../compose/resolver";
import { protocolData, PROTOCOL_FLOW_FIELDS } from "../dialect/protocol";
/**
 * DG-93 — `compileMarketecture(ast)`: a `kind: marketecture` AST → the marketecture scene
 * (FlowSpec v1 with `mk/*` nodes and edges; contract in src/spec/flow-spec/marketecture.ts),
 * which the `lane-grid` family reads unchanged. `marketectureDocument(ast)` is the same
 * content as D1's `LaneGridDocument`; the scene encodes exactly that document. Total: never
 * throws, and skips what the dialect stage already reported (a second entry with an authored
 * id already used, arrows with an unknown, caption/badge, nested or repeated end, or an
 * authored id already used), so one mistake is reported once. React-free.
 *
 * The canvas uses it only once `IMPLEMENTED_KINDS` includes "marketecture" (the switch is
 * `compilesAsMarketecture` in src/spec/check-text.ts); until then a marketecture file compiles
 * through `compileArch` from its shared keys.
 */
import type {
  LaneGridArrow,
  LaneGridChild,
  LaneGridDocument,
  LaneGridDensity,
  LaneGridItemStyle,
  LaneGridRegion,
  LaneGridTile,
} from "../../layout/families/lane-grid-model";
import { effectiveTileStyle } from "../../layout/families/lane-grid-items";
import {
  LEGEND_BAND,
  legendRowWidth,
} from "../../layout/families/lane-grid-legend";
import type { ArchIssue } from "../dialect/issues";
import {
  DEFAULT_MK_ITEM_STYLE,
  DEFAULT_MK_TITLE_FILL,
  type ArchDiagram,
  type MarketectureSpec,
  type MkChildSpec,
} from "../dialect/types";
import { marketectureChildren } from "../dialect/validate-marketecture";
import { joinPath } from "../dialect/source-map";
import {
  MARKETECTURE_TYPE_KEYS,
  MK_ARROW_TYPE,
  MK_PORTS,
  MK_REGION_TYPE,
  MK_ROOT_ID,
  type MarketectureCompileView,
} from "../flow-spec/marketecture";
import {
  FLOW_SPEC_VERSION,
  type FlowFieldDefinition,
  type FlowSpec,
  type FlowSpecDefinition,
  type FlowSpecDefinitions,
  type FlowSpecEdge,
  type FlowSpecNode,
} from "../flow-spec/types";

export interface MarketectureCompileResult {
  issues: readonly ArchIssue[];
  spec: FlowSpec;
  view: MarketectureCompileView;
  /** FlowSpec path prefix (`nodes[3]`, `edges[0]`) → dialect path (`regions[0].children[1]`, `arrows[0]`). */
  origin: Record<string, string>;
}

const EMPTY: MarketectureSpec = { regions: [], arrows: [] };

/** Drops keys whose value is `undefined`, so `data` holds only what the text said. */
function compact<T extends Record<string, unknown>>(value: T): T {
  for (const key of Object.keys(value))
    if (value[key] === undefined) delete value[key];
  return value;
}

/** A tile with neither an authored nor a supplied label shows its ref's last segment, else its id. */
const fallbackLabel = (ref: string | undefined, id: string) =>
  ref
    ?.split("/")
    .at(-1)
    ?.replace(/\.ya?ml$/i, "") || id;

/**
 * DG-417: the id of a region's title cell. A dialect id never holds a ".", so it cannot meet an
 * authored or derived id; no arrow, story step or edit can name it.
 */
export const titleCellId = (regionId: string) => `${regionId}.title`;

/** One child, with its kept children; `keep` decides which children are drawn (first id wins). */
function toLaneGrid(
  child: MkChildSpec,
  keep: (child: MkChildSpec) => boolean,
  itemStyle: LaneGridItemStyle | undefined,
  siblings = 0,
  density?: LaneGridDensity,
): LaneGridChild {
  const base = {
    id: child.id,
    weight: child.weight,
    slot: child.slot,
    span: child.span, // DG-121
  };
  switch (child.item) {
    case "region": {
      const children = child.children.filter(keep);
      // DG-417 (RS-36 A6): `titlePlacement: cell` draws the title as a filled first cell, laid
      // out as a tile of the row (so a layer's equal cells include it), and no header band.
      const cellTitle =
        child.titlePlacement === "cell" ? child.title : undefined;
      const cells = children.length + (cellTitle !== undefined ? 1 : 0);
      const titleTile: LaneGridTile | undefined =
        cellTitle !== undefined
          ? compact({
              item: "tile" as const,
              id: titleCellId(child.id),
              label: cellTitle,
              icon: child.icon,
              itemStyle: effectiveTileStyle(itemStyle, cells),
              itemSiblings:
                (itemStyle && itemStyle !== "classic") || density
                  ? cells
                  : undefined,
              density, // DG-416
              fill: child.titleFill ?? DEFAULT_MK_TITLE_FILL,
              titleCell: true,
            })
          : undefined;
      const drawnChildren = children.map((c) =>
        toLaneGrid(c, keep, itemStyle, cells, density),
      );
      // `slot` lines rows up across sibling columns only when their region aligns slots (D1).
      const alignSlots = children.some(
        (c) =>
          c.item === "region" &&
          c.children.some((inner) => inner.slot !== undefined),
      );
      return compact({
        item: "region" as const,
        ...base,
        type: child.type,
        role: child.role, // DG-121: defaults only (the plan pre-pass, lane-grid-roles.ts)
        title: cellTitle === undefined ? child.title : undefined,
        icon: cellTitle === undefined ? child.icon : undefined,
        cellTitle, // DG-417
        ref: child.ref,
        direction: child.direction,
        gap: child.gap,
        padding: child.padding,
        align: child.align,
        justify: child.justify,
        columns: child.columns,
        connector: child.connector,
        fill: child.fill, // DG-415
        outline: child.outline,
        alignSlots: alignSlots || undefined,
        itemStyle,
        density,
        children: titleTile ? [titleTile, ...drawnChildren] : drawnChildren,
      });
    }
    case "tile":
      return compact({
        item: "tile" as const,
        ...base,
        label: child.label ?? fallbackLabel(child.ref, child.id),
        caption: child.caption,
        // DG-172: an authored `art` is drawn in place of the icon; a glyph holds the icon's room
        // (and is the fallback) when no icon is named.
        icon: child.icon ?? (child.art ? "lucide/image" : undefined),
        art: child.art,
        itemStyle:
          child.size === "card"
            ? itemStyle
            : effectiveTileStyle(itemStyle, siblings),
        itemSiblings:
          (itemStyle && itemStyle !== "classic") || density
            ? siblings
            : undefined,
        // DG-416 (RS-36 A5): presentation density draws every item style at the room's size.
        density,
        // DG-121: a size that comes from the emphasis is left to the engine's emphasis pass
        // (hero card, muted bullet), so its plan trace names the emphasis; `child.size` is
        // already that size, so the item style above treats a hero as the card it becomes.
        size: child.sizeFrom === "emphasis" ? undefined : child.size,
        emphasis: child.emphasis,
        ref: child.ref,
        badges: child.badges ? [...child.badges] : undefined,
        members: child.members?.map((m, i) =>
          compact({
            id: `${child.id}.m${i + 1}`,
            label: m.label,
            icon: m.icon,
          }),
        ),
        fill: child.fill, // DG-415
        outline: child.outline,
      });
    case "caption":
      // DG-463: presentation density draws free text at slide size too.
      return compact({
        item: "caption" as const,
        ...base,
        text: child.text,
        density,
      });
    case "badge":
      return compact({ item: "badge" as const, ...base, label: child.label });
  }
}

/**
 * The drawn children and the arrows the scene keeps. Of two entries with one authored id the
 * first is drawn and the second (with everything inside it) is not; the dialect reported it.
 */
function drawn(mk: MarketectureSpec) {
  const first = new Map<string, MkChildSpec>();
  const parent = new Map<string, string | null>();
  const visit = (child: MkChildSpec, p: string | null) => {
    if (first.has(child.id)) return;
    first.set(child.id, child);
    parent.set(child.id, p);
    if (child.item === "region")
      for (const inner of child.children) visit(inner, child.id);
  };
  for (const region of mk.regions) visit(region, null);
  const keep = (child: MkChildSpec) => first.get(child.id) === child;
  const inside = (id: string, outer: string) => {
    for (
      let at = parent.get(id) ?? null;
      at !== null;
      at = parent.get(at) ?? null
    )
      if (at === outer) return true;
    return false;
  };
  const connectable = (id: string) => {
    const item = first.get(id)?.item;
    return item === "region" || item === "tile";
  };
  const arrows = mk.arrows.filter(
    (a, i) =>
      connectable(a.from) &&
      connectable(a.to) &&
      a.from !== a.to &&
      !inside(a.from, a.to) &&
      !inside(a.to, a.from) &&
      mk.arrows.findIndex((b) => b.id === a.id) === i &&
      // An authored arrow id that repeats an entry id was reported duplicate-id; drawing it
      // would give a node and an edge one id.
      !first.has(a.id),
  );
  return { keep, arrows };
}

/** The `LaneGridDocument` a marketecture AST describes (root: `MK_ROOT_ID`, a vertical stack). */
export function marketectureDocument(ast: ArchDiagram): LaneGridDocument {
  const mk = ast.marketecture ?? EMPTY;
  const { keep, arrows } = drawn(mk);
  // A file without `items` draws the default. `classic` writes no `itemStyle` at all, so its
  // scene and layout are the original's.
  const style = mk.itemStyle ?? DEFAULT_MK_ITEM_STYLE;
  const itemStyle = style !== "classic" ? style : undefined;
  // DG-416: `density: standard` (the default) writes nothing, so its scene is today's.
  const density: LaneGridDensity | undefined =
    mk.density === "presentation" ? "presentation" : undefined;
  const root: LaneGridRegion = {
    item: "region",
    type: "stack",
    id: MK_ROOT_ID,
    ...(itemStyle && { itemStyle }),
    ...legendRoom(mk),
    ...(density && { density }),
    children: mk.regions
      .filter(keep)
      .map((r) => toLaneGrid(r, keep, itemStyle, 0, density)),
  };
  return {
    root,
    // DG-121: the authored sheet; absent, `planLaneGrid` applies LANE_GRID_DEFAULT_SHEET (16:9).
    ...(mk.sheet !== undefined && { sheetIntent: mk.sheet }),
    arrows: arrows.map((a): LaneGridArrow =>
      compact({
        id: a.id,
        from: a.from,
        to: a.to,
        ...protocolData(a),
        label: a.label,
        route: a.route,
        direction: a.direction, // DG-417
      }),
    ),
  };
}

/**
 * DG-417 (RS-36 A7): what the root stack carries for the sheet key: the entries, the band under
 * the regions (bottom padding) and the row's width (a floor on the root's width). Nothing without
 * a key, so a file without one lays out exactly as before.
 */
function legendRoom(
  mk: MarketectureSpec,
): Pick<LaneGridRegion, "legend" | "padding" | "minWidth"> {
  if (!mk.legend?.length) return {};
  return {
    legend: mk.legend.map((entry) => ({ ...entry })),
    padding: { top: 0, right: 0, bottom: LEGEND_BAND, left: 0 },
    minWidth: legendRowWidth(mk.legend),
  };
}

export function compileMarketecture(
  ast: ArchDiagram,
  components?: ComponentTable,
  inputs?: FrameInputs, // DG-116
): MarketectureCompileResult {
  const plan = planKindFrames(ast, components, inputs);
  const mk = ast.marketecture ?? EMPTY;
  const doc = marketectureDocument(ast);
  const origin: Record<string, string> = {};
  const nodes: FlowSpecNode[] = [
    {
      id: MK_ROOT_ID,
      type: MK_REGION_TYPE,
      data: {
        laneGrid: compact({
          item: "region" as const,
          type: "stack" as const,
          itemStyle: doc.root.itemStyle,
          density: doc.root.density,
          // The root item carries the document's sheet intent (lane-grid.ts scene contract).
          sheetIntent: doc.sheetIntent,
          // DG-417: the sheet key and the room kept for it.
          legend: doc.root.legend,
          padding: doc.root.padding,
          minWidth: doc.root.minWidth,
        }),
      },
    },
  ];
  const specs = new Map<string, MkChildSpec>();
  for (const { child } of marketectureChildren(mk.regions))
    if (!specs.has(child.id)) specs.set(child.id, child);
  // Every drawn child is the first with its id, so `specs` maps each scene node to its entry.
  const visit = (child: LaneGridChild, parent: string) => {
    const spec = specs.get(child.id);
    const { id, ...rest } = child;
    const laneGrid =
      rest.item === "region"
        ? (({ children: _children, ...region }) => region)(rest)
        : rest;
    const catalogEntry =
      spec && (spec.item === "region" || spec.item === "tile")
        ? spec.catalogEntry
        : undefined;
    if (spec) origin[`nodes[${nodes.length}]`] = spec.path;
    // DG-417: a title cell is its region's `title`.
    else if (rest.item === "tile" && rest.titleCell) {
      const region = specs.get(parent);
      if (region)
        origin[`nodes[${nodes.length}]`] = joinPath(region.path, "title");
    }
    nodes.push({
      id,
      type: MARKETECTURE_TYPE_KEYS[child.item],
      parent,
      data: compact({ laneGrid, catalogEntry, frame: plan.frames.get(id) }),
    });
    if (child.item === "region")
      for (const inner of child.children) visit(inner, child.id);
  };
  for (const child of doc.root.children) visit(child, MK_ROOT_ID);

  const edges: FlowSpecEdge[] = [];
  const paths = new Map(mk.arrows.map((a) => [a.id, a.path]));
  const authoredArrows = new Map(mk.arrows.map((arrow) => [arrow.id, arrow]));
  for (const arrow of doc.arrows ?? []) {
    origin[`edges[${edges.length}]`] = paths.get(arrow.id) ?? "arrows";
    edges.push({
      id: arrow.id,
      source: arrow.from,
      target: arrow.to,
      sourcePort: "out",
      targetPort: "in",
      type: MK_ARROW_TYPE,
      data: {
        ...protocolData(authoredArrows.get(arrow.id) ?? {}),
        laneGrid: compact({
          label: arrow.label,
          route: arrow.route,
          direction: arrow.direction, // DG-417
        }),
      },
    });
  }

  const view: MarketectureCompileView = compact({
    layout: ast.layout,
    theme: ast.theme,
  });
  const spec: FlowSpec = compact({
    flow: FLOW_SPEC_VERSION as typeof FLOW_SPEC_VERSION,
    kind: ast.kind,
    title: ast.title,
    description: ast.description,
    documentation: ast.documentation,
    // Each region has its own direction; the family reads the scene, not this. `elk` here means
    // "laid out by the app": a marketecture node never carries a position (no free xy).
    layout: { engine: "elk" as const, direction: "TB" as const },
    nodes,
    edges,
  });
  return { issues: plan.issues, spec, view, origin };
}

// ── FlowSpec definitions (the pure half of a future marketecture registry) ─────────────

const fields = (
  entries: Record<string, FlowFieldDefinition>,
): Readonly<Record<string, FlowFieldDefinition>> => entries;

const DEFINITIONS: FlowSpecDefinition[] = [
  {
    id: MARKETECTURE_TYPE_KEYS.region,
    kind: "node",
    label: "Region",
    fields: fields({
      laneGrid: { kind: "object", required: true },
      catalogEntry: { kind: "string" },
      frame: { kind: "object" }, // DG-116
    }),
    targets: MK_PORTS,
    capabilities: { container: true },
  },
  {
    id: MARKETECTURE_TYPE_KEYS.tile,
    kind: "node",
    label: "Tile",
    fields: fields({
      laneGrid: { kind: "object", required: true },
      catalogEntry: { kind: "string" },
      frame: { kind: "object" }, // DG-116
    }),
    targets: MK_PORTS,
  },
  {
    id: MARKETECTURE_TYPE_KEYS.caption,
    kind: "node",
    label: "Caption",
    fields: fields({ laneGrid: { kind: "object", required: true } }),
  },
  {
    id: MARKETECTURE_TYPE_KEYS.badge,
    kind: "node",
    label: "Badge",
    fields: fields({ laneGrid: { kind: "object", required: true } }),
  },
  {
    id: MARKETECTURE_TYPE_KEYS.arrow,
    kind: "edge",
    label: "Arrow",
    fields: fields({
      ...PROTOCOL_FLOW_FIELDS,
      laneGrid: { kind: "object", required: true },
    }),
  },
];

/** For `validateFlowSpec` / `toReactFlow` on a marketecture scene. */
export const MARKETECTURE_DEFINITIONS: FlowSpecDefinitions = new Map(
  DEFINITIONS.map((d) => [d.id, d]),
);
