/**
 * DG-93 D4b — "Promote lens to marketecture diagram": an architecture's visual lens written as a
 * new marketecture file whose tiles drill into the source (RS-08 section 5, docs/dialect-v2.md
 * section 8.10). The structure is the lens's own lane-grid document (`lensLaneGridDocument`, D3):
 *
 * - the control-plane band (if any) becomes a `band` region on top;
 * - the lanes become a `row` of `column` regions, one per lane, titled as the lens titles them;
 * - each box becomes a `card` tile with its member rows (the lens's own choice of rows), its
 *   slot when the lens has one, and `ref: ws/<source>`, so every tile opens the architecture;
 * - the lens flows between two promoted tiles become `arrows`. The lens document itself keeps only
 *   the skip-lane channels (its own router draws the rest); here every flow is a candidate, in
 *   lens order, and one is kept only when the drawing stays free of geometry issues at natural
 *   size and on a 16:9 sheet (the marketecture router is simpler than the lens's). A flow left
 *   out is named in a comment at the top of the file, never silently dropped.
 *
 * Ids are the lens's ids made valid and unique (`lane:edge` → `lane-edge`). The file is written in
 * the dialect v2 shape (`diagram: "2"`, `kind: marketecture`, `regions` with mixed `children`).
 * Pure and deterministic: the same lens and source give the same text. Where the text is written
 * is the caller's `PromoteTarget` (DG-111 step 4).
 */
import { stringify } from "yaml";
import { checkText } from "../spec/check-text";
import { marketectureDocument } from "../spec/compile/compile-marketecture";
import { ID_RE } from "../spec/dialect/ids";
import {
  checkLaneGridGeometry,
  layoutLaneGrid,
  type LaneGridArrow,
  type LaneGridDocument,
  type LaneGridRegion,
  type LaneGridTile,
} from "../layout/families/lane-grid";
import {
  CONTROL_PLANE_LANE,
  laneRegionId,
  lensLaneGridDocument,
} from "./lens-lane-grid";
import type { VisualLens } from "./visual-model";

/** The Slide lens's sheet (`MARKETECTURE_SLIDE_SHEET`): what "on a 16:9 sheet" means here. */
const SLIDE_SHEET = { aspect: 16 / 9, maxScale: 1.5 } as const;

export const PROMOTE_UI = {
  action: "Promote lens to marketecture diagram",
  short: "Promote to marketecture",
  title: (source: string) => `${source} — overview`,
  description: (source: string) =>
    `An overview of ${source}, promoted from its visual lens. Every tile opens the architecture.`,
  header: (path: string) =>
    `# Promoted from the visual lens of ${path}. Every tile opens it read-only (ref: ws/…).`,
  omitted: (flows: readonly string[]) =>
    `# Flows not drawn as arrows (they would cross a tile or another arrow): ${flows.join(", ")}.`,
  unavailable: "The visual lens has nothing to promote.",
};

export interface PromoteInput {
  lens: VisualLens;
  /** The source architecture's workspace path, `examples/lakehouse-aws.yaml`. */
  sourcePath: string;
  /** The source's `title`; the file name when it has none. */
  title?: string;
  description?: string;
}

export interface PromoteResult {
  text: string;
  /** The suggested file stem, `<source stem>-overview`. */
  stem: string;
  /** The folder of the source: the promoted file is written next to it. */
  folder: string;
  tiles: number;
  arrows: number;
  /** Lens flows not drawn as arrows, `from -> to`. */
  omitted: string[];
}

/** What a target wrote: the path to open, and the name the confirmation shows. */
export interface PromoteWritten {
  path: string;
  label: string;
}

/**
 * DG-111 step 4: where a promoted file goes, the one seam between local and hosted Atlas. Local
 * mode writes a workspace file next to the source (`promote-lens-control.tsx`); hosted mode
 * creates a new document pinned to the source (`managed/promote-target.ts`). Everything above
 * the write, `promoteLens` included, is shared.
 */
export interface PromoteTarget {
  /** `PromoteInput.sourcePath`: the path every tile's `ref: ws/…` names. */
  sourcePath: string;
  /** `PromoteInput.title`: the source's name for the promoted title. */
  title?: string;
  /** Store `result.text` exactly as given, as a NEW file or document (never an overwrite). */
  write(result: PromoteResult): Promise<PromoteWritten>;
}

/** `ws/examples/lakehouse-aws` for `examples/lakehouse-aws.yaml`. */
export const sourceRef = (path: string) =>
  `ws/${path.replace(/\.ya?ml$/i, "")}`;

/** A valid id from a lens id, unique among `taken`. */
function idFrom(raw: string, taken: Set<string>): string {
  let base = raw
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-0-9]+|[-]+$/g, "");
  if (!base || !ID_RE.test(base)) base = `tile-${base}`.replace(/-+$/g, "");
  if (!ID_RE.test(base)) base = "tile";
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  taken.add(id);
  return id;
}

type Out = Record<string, unknown>;

/** The written form of a lens card: label, size, members, slot and the drill-in ref. */
function tileOut(tile: LaneGridTile, id: string, ref: string): Out {
  return {
    id,
    label: tile.label,
    size: "card",
    ref,
    ...(tile.members?.length
      ? {
          members: tile.members.map((member) =>
            member.icon
              ? { label: member.label, icon: member.icon }
              : { label: member.label },
          ),
        }
      : {}),
    ...(tile.slot !== undefined ? { slot: tile.slot } : {}),
  };
}

const tilesOf = (region: LaneGridRegion) =>
  region.children.filter(
    (child): child is LaneGridTile => child.item === "tile",
  );

/** Every geometry issue of `doc` at natural size and on the Slide sheet. */
function geometryIssues(doc: LaneGridDocument): number {
  const natural = checkLaneGridGeometry(layoutLaneGrid(doc)).length;
  const sheeted = checkLaneGridGeometry(
    layoutLaneGrid({ ...doc, sheet: SLIDE_SHEET }),
  ).length;
  return natural + sheeted;
}

function render(header: readonly string[], body: Out): string {
  return `${header.join("\n")}\n${stringify(body, { lineWidth: 0 })}`;
}

/**
 * The promoted file for `input`, or null when the lens draws no box. `iconNames` are the icons
 * the app can draw (member icons are checked against them by the compile this runs).
 */
export function promoteLens(
  input: PromoteInput,
  iconNames: ReadonlySet<string>,
): PromoteResult | null {
  const lensDoc = lensLaneGridDocument(input.lens);
  const ref = sourceRef(input.sourcePath);
  const name =
    input.title?.trim() ||
    (input.sourcePath.split("/").at(-1) ?? input.sourcePath).replace(
      /\.ya?ml$/i,
      "",
    );
  const taken = new Set<string>();
  const idOf = new Map<string, string>();
  const tileId = (lensId: string) => {
    const id = idFrom(lensId, taken);
    idOf.set(lensId, id);
    return id;
  };
  const regions: Out[] = [];
  let tiles = 0;
  for (const child of lensDoc.root.children) {
    if (child.item !== "region") continue;
    if (child.id === laneRegionId(CONTROL_PLANE_LANE)) {
      const cards = tilesOf(child);
      if (!cards.length) continue;
      tiles += cards.length;
      regions.push({
        id: idFrom("control-plane", taken),
        type: "band",
        title: child.title ?? "Control plane",
        children: cards.map((tile) => tileOut(tile, tileId(tile.id), ref)),
      });
      continue;
    }
    const columns = child.children
      .filter((column): column is LaneGridRegion => column.item === "region")
      .map((column) => {
        const cards = tilesOf(column);
        tiles += cards.length;
        return {
          id: idFrom(column.id.replace(/^lane:/, "lane-"), taken),
          type: "column",
          ...(column.title ? { title: column.title } : {}),
          children: cards.map((tile) => tileOut(tile, tileId(tile.id), ref)),
        };
      })
      .filter((column) => column.children.length > 0);
    if (columns.length)
      regions.push({
        id: idFrom("lanes", taken),
        type: "row",
        children: columns,
      });
  }
  if (!tiles) return null;

  // Candidate arrows: every lens flow between two promoted tiles, one per pair, in lens order.
  const pairs = new Map<
    string,
    { from: string; to: string; label?: string; name: string }
  >();
  for (const flow of input.lens.flows) {
    const from = idOf.get(flow.from);
    const to = idOf.get(flow.to);
    if (!from || !to || from === to) continue;
    const key = `${from}->${to}`;
    if (pairs.has(key)) continue;
    const label = [flow.process, flow.label].filter(Boolean).join(": ");
    pairs.set(key, {
      from,
      to,
      ...(label ? { label } : {}),
      name: `${from} -> ${to}`,
    });
  }
  const candidates = [...pairs.values()];
  const head = {
    diagram: "2",
    kind: "marketecture",
    title: PROMOTE_UI.title(name),
    description: input.description?.trim() || PROMOTE_UI.description(name),
  };
  const header = [PROMOTE_UI.header(input.sourcePath)];
  const arrowOut = (arrow: (typeof candidates)[number]) => ({
    from: arrow.from,
    to: arrow.to,
    ...(arrow.label ? { label: arrow.label } : {}),
  });
  // Compile once with every candidate: the scene's own arrows, in the same order.
  const all = checkText(
    render(header, { ...head, regions, arrows: candidates.map(arrowOut) }),
    iconNames,
  );
  const doc = all.ast ? marketectureDocument(all.ast) : null;
  const kept: typeof candidates = [];
  const omitted: string[] = [];
  if (doc) {
    const base: LaneGridDocument = { ...doc, arrows: [] };
    const keptArrows: LaneGridArrow[] = [];
    candidates.forEach((candidate) => {
      const arrow = doc.arrows?.find(
        (drawn) => drawn.id === `${candidate.from}->${candidate.to}`,
      );
      const trial = arrow ? [...keptArrows, arrow] : null;
      if (trial && geometryIssues({ ...base, arrows: trial }) === 0) {
        keptArrows.push(arrow!);
        kept.push(candidate);
      } else omitted.push(candidate.name);
    });
  } else omitted.push(...candidates.map((c) => c.name));
  if (omitted.length) header.push(PROMOTE_UI.omitted(omitted));
  const text = render(header, {
    ...head,
    regions,
    ...(kept.length ? { arrows: kept.map(arrowOut) } : {}),
  });
  const parts = input.sourcePath.split("/");
  const file = parts.pop() ?? input.sourcePath;
  return {
    text,
    stem: `${file.replace(/\.ya?ml$/i, "")}-overview`,
    folder: parts.join("/"),
    tiles,
    arrows: kept.length,
    omitted,
  };
}
