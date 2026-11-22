/**
 * DG-363 (RS-32 D2, D4, D5, D8, sections 3.2, 3.6, 3.7): the story page's storyline strip,
 * React-free.
 *
 * - One column per scene: the route map's columns (every route's top-level stops in the merged
 *   story order), then the backup scenes (on no route and reached by no detour, motion contract
 *   section 7). A scene's number is its position on the chosen route, everywhere on the page.
 * - Two lines only: the chosen route and one comparison route (D2: never all routes). Each cell
 *   says whether the route stops there (or marks it optional), and whether its line runs past.
 * - Detours stack under the scene they leave from (3.2).
 * - Links (DG-370, 3.8): a slide's links to scenes sit under it too, apart from its detours
 *   (`StripColumn.links`), each with the number its target has on the chosen route.
 * - The route picker's search, the comparison default, the eye control's next state, the moves a
 *   drag writes (`moveStop` per route shown) and the grid's range select live here too, so the
 *   components only draw.
 */
import type { SceneKey, SceneType } from "../manifest";
import { EXPLORE_LABELS } from "./explore-model";
import type {
  Detour,
  RouteLine,
  RouteMapModel,
  SceneLink,
} from "./route-map-model";

/** The type ladder of the page (RS-32 design README): 32, 20, 16, 14, 13, 12 px and nothing else. */
export const TYPE_LADDER = {
  /** 32 px: the story title. */
  display: "text-kpi",
  /** 20 px: section headings (Storyline). */
  heading: "text-title",
  /** 16 px: the description, the picked scene's title, the route picker. */
  lead: "text-subtitle",
  /** 14 px: body text and route names in the picker. */
  body: "text-body",
  /** 13 px: controls, scene titles in the strip. */
  control: "text-caption",
  /** 12 px: eyebrows, numbers, meta lines, legends. */
  caption: "text-meta",
} as const;

/** Every size utility the page may use (the eyebrow token is the 12 px meta size). */
export const LADDER_CLASSES: ReadonlySet<string> = new Set([
  ...Object.values(TYPE_LADDER),
  "text-eyebrow",
]);

/** How a route treats a scene: the eye control's three states (contract-operations). */
export type Visibility = "stop" | "optional" | "off";

export interface StripCell {
  readonly state: Visibility;
  /** 1-based place on the route, null off it. */
  readonly position: number | null;
  /** The route's line runs through this column (between its first and last stop). */
  readonly line: boolean;
  readonly first: boolean;
  readonly last: boolean;
}

export interface StripColumn {
  readonly key: SceneKey;
  /** 0-based place in the strip. */
  readonly index: number;
  readonly kind: "scene" | "linked-section";
  /** Null when the reader may not read it. */
  readonly title: string | null;
  readonly type: SceneType | null;
  readonly restricted: boolean;
  readonly sceneCount: number;
  /** The number the page shows: the position on the chosen route, null off it. */
  readonly number: number | null;
  readonly chosen: StripCell;
  readonly compare: StripCell | null;
  /** Detours that leave from this scene, stacked under it. */
  readonly detours: readonly Detour[];
  /** DG-370: the scenes this slide links to (a go-to with Return), under its detours. */
  readonly links: readonly StripLink[];
  /** On no route and reached by no detour. */
  readonly backup: boolean;
  /** The section a scene belongs to (the grid groups by it). */
  readonly section: string | null;
}

/** DG-370: one link under a strip column. */
export interface StripLink extends SceneLink {
  /** The target's number on the chosen route, null off it. */
  readonly number: number | null;
}

export interface Storyline {
  readonly chosen: RouteLine | null;
  readonly compare: RouteLine | null;
  readonly columns: readonly StripColumn[];
  /** The backup scenes, in strip order (listed, never counted as a problem). */
  readonly backup: readonly StripColumn[];
}

export interface StorylineScene {
  readonly key: SceneKey;
  readonly title: string | null;
  readonly type: SceneType | null;
  readonly sectionTitle?: string | null;
}

/** Optional stops per route id, when the host knows them (the reader's manifest does not). */
export type OptionalStops = (routeId: string) => ReadonlySet<SceneKey>;

const NONE: ReadonlySet<SceneKey> = new Set();

export const STORYLINE_LABELS = {
  heading: "Storyline",
  route: "Route",
  findRoute: "Find a route",
  findRoutePlaceholder: "Find a route or an audience",
  noRoute: "No route matches.",
  mainRoute: "Main route",
  compare: "Compare with another route",
  versus: "vs",
  detours: "Detours",
  /** DG-370: the row's label when the story's slides link to scenes. */
  detoursAndLinks: "Detours and links",
  moreDetours: (n: number) => `${n} more detours`,
  legendStop: "Stops here",
  legendPass: "Passes by",
  legendDetour: "Optional detour",
  legendLink: "Linked from a slide",
  linkTo: (title: string, number: number | null) =>
    number === null ? `Links to ${title}` : `Links to ${number} ${title}`,
  editHelp: "Drag a scene to reorder. Click a dot to add or remove a stop.",
  backup: "Backup",
  backupScenes: "Backup scenes",
  backupHelp: "On no route. Readers do not see them until a route stops there.",
  offRoute: "–",
  sceneOf: (n: number, total: number) => `Scene ${n} of ${total}`,
  notOnRoute: "Not on this route",
  playFrom: "Play from here",
  routeSummary: (audience: string | null, on: number, total: number) =>
    [
      audience ? `For ${audience}` : null,
      `${on} of ${EXPLORE_LABELS.sceneCount(total)}`,
    ]
      .filter(Boolean)
      .join(" · "),
  routeOption: (audience: string | null, scenes: number, main: boolean) =>
    [
      audience ? `For ${audience}` : null,
      EXPLORE_LABELS.sceneCount(scenes),
      main ? "Main route" : null,
    ]
      .filter(Boolean)
      .join(" · "),
  addStop: (scene: string, route: string) => `Add ${scene} to ${route}`,
  removeStop: (scene: string, route: string) => `Take ${scene} off ${route}`,
  onlyStop: (scene: string, route: string) =>
    `${scene} is the only stop of ${route}, so it stays. Add another stop there first.`,
  stopOn: (scene: string, route: string, n: number) =>
    `${scene}: scene ${n} of ${route}`,
  passes: (scene: string, route: string) => `${route} passes ${scene}`,
} as const;

/** The words of a scene's one-click editor action (design: Edit slide, Edit steps, Edit demo). */
export function editActionLabel(type: SceneType | null): string {
  if (type === "slide") return "Edit slide";
  if (type === "diagram") return "Edit steps";
  if (type === "demo") return "Edit demo";
  return "Edit scene";
}

/** Routes whose title or audience holds every word of `query` (any case); all when empty. */
export function filterRoutes(
  lines: readonly RouteLine[],
  query: string,
): RouteLine[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...lines];
  return lines.filter((line) => {
    const hay = `${line.title} ${line.audience ?? ""}`.toLowerCase();
    return words.every((word) => hay.includes(word));
  });
}

/**
 * The comparison route: the one asked for when it exists and is not the chosen route, else the
 * main route, else the first other route; null for a story of one route.
 */
export function comparisonRoute(
  lines: readonly RouteLine[],
  chosen: string | null,
  wanted: string | null,
): RouteLine | null {
  const others = lines.filter((line) => line.id !== chosen);
  return (
    others.find((line) => line.id === wanted) ??
    others.find((line) => line.main) ??
    others[0] ??
    null
  );
}

function cellsOf(
  map: RouteMapModel,
  line: RouteLine | null,
  optional: ReadonlySet<SceneKey>,
): StripCell[] {
  if (!line) return [];
  const stopsAt = map.columns.flatMap((_, i) =>
    line.cells[i]?.kind === "stop" ? [i] : [],
  );
  const first = stopsAt[0] ?? -1;
  const last = stopsAt.at(-1) ?? -1;
  return map.columns.map((column, i) => {
    const cell = line.cells[i];
    const stop = cell?.kind === "stop";
    return {
      state: stop ? (optional.has(column.key) ? "optional" : "stop") : "off",
      position: stop ? cell.position : null,
      line: cell !== undefined && cell.kind !== "none",
      first: i === first,
      last: i === last,
    };
  });
}

const OFF: StripCell = {
  state: "off",
  position: null,
  line: false,
  first: false,
  last: false,
};

export function storylineModel(
  map: RouteMapModel,
  scenes: readonly StorylineScene[],
  chosenId: string | null,
  compareId: string | null,
  optional: OptionalStops = () => NONE,
): Storyline {
  const chosen =
    map.routes.find((line) => line.id === chosenId) ?? map.routes[0] ?? null;
  const compare = comparisonRoute(map.routes, chosen?.id ?? null, compareId);
  const a = cellsOf(map, chosen, chosen ? optional(chosen.id) : NONE);
  const b = cellsOf(map, compare, compare ? optional(compare.id) : NONE);
  const sceneOf = new Map(scenes.map((scene) => [scene.key, scene]));
  const linksFrom = (i: number): StripLink[] =>
    (map.links ?? [])
      .filter((link) => link.fromColumn === i)
      .map((link) => ({
        ...link,
        number:
          link.toColumn === null ? null : (a[link.toColumn]?.position ?? null),
      }));
  const columns: StripColumn[] = map.columns.map((column, i) => ({
    key: column.key,
    index: i,
    kind: column.kind,
    title: column.title,
    type: column.type,
    restricted: column.restricted,
    sceneCount: column.sceneCount,
    number: a[i]?.position ?? null,
    chosen: a[i] ?? OFF,
    compare: compare ? (b[i] ?? OFF) : null,
    detours: map.detours.filter((d) => d.fromColumn === i),
    links: linksFrom(i),
    backup: false,
    section: sceneOf.get(column.key)?.sectionTitle ?? null,
  }));
  for (const key of map.unplaced) {
    const scene = sceneOf.get(key);
    columns.push({
      key,
      index: columns.length,
      kind: "scene",
      title: scene?.title ?? null,
      type: scene?.title === null ? null : (scene?.type ?? null),
      restricted: scene?.title === null,
      sceneCount: 1,
      number: null,
      chosen: OFF,
      compare: compare ? OFF : null,
      detours: [],
      links: [],
      backup: true,
      section: scene?.sectionTitle ?? null,
    });
  }
  return {
    chosen,
    compare,
    columns,
    backup: columns.filter((column) => column.backup),
  };
}

/** The eye control's state after a click on a route's dot: a stop goes off, off becomes a stop. */
export function nextVisibility(state: Visibility): Visibility {
  return state === "off" ? "stop" : "off";
}

/** Where a stop added by a dot goes on its route: after the route's stops left of the column. */
export function stopIndexAt(storyline: Storyline, column: number): number {
  return storyline.columns
    .slice(0, column)
    .filter((c) => c.chosen.state !== "off").length;
}

export interface StopMove {
  readonly route: string;
  readonly stop: SceneKey;
  /** The 0-based index the stop takes (`moveStop`'s `to`). */
  readonly to: number;
}

/**
 * Whether a column can be dragged: a scene that a shown route stops at. A drop writes `moveStop`
 * on each shown route that has it; a backup scene (on no route) or a scene only other routes
 * stop at has no stop to move, and `moveSlide` cannot place it either (it moves a stop of the
 * default route), so it is not draggable. Its place in the strip follows the routes.
 */
export function canDrag(storyline: Storyline, column: StripColumn): boolean {
  return (
    column.kind === "scene" &&
    [storyline.chosen, storyline.compare].some(
      (line) => line?.stops.includes(column.key) ?? false,
    )
  );
}

/**
 * The moves a drag writes (contract-operations: "Drag a scene: moveStop per route shown"): on
 * every shown route that stops at `key`, the stop goes before the first of its other stops that
 * sits at or after `before` in the strip (the end when `before` is null or past them all).
 * A route whose order would not change gets no move.
 */
export function dropMoves(
  storyline: Storyline,
  key: SceneKey,
  before: SceneKey | null,
): StopMove[] {
  const at = new Map(storyline.columns.map((c) => [c.key, c.index]));
  const target =
    before === null ? Number.POSITIVE_INFINITY : (at.get(before) ?? -1);
  if (target < 0 || before === key) return [];
  const moves: StopMove[] = [];
  for (const line of [storyline.chosen, storyline.compare]) {
    if (!line || !line.stops.includes(key)) continue;
    const rest = line.stops.filter((stop) => stop !== key);
    const insert = rest.findIndex(
      (stop) => (at.get(stop) ?? Number.POSITIVE_INFINITY) >= target,
    );
    const to = insert < 0 ? rest.length : insert;
    if (to !== line.stops.indexOf(key))
      moves.push({ route: line.id, stop: key, to });
  }
  return moves;
}

/** The keys from `anchor` to `key` in strip order, both included (Shift range select). */
export function rangeKeys(
  order: readonly SceneKey[],
  anchor: SceneKey | null,
  key: SceneKey,
): SceneKey[] {
  const from = anchor === null ? -1 : order.indexOf(anchor);
  const to = order.indexOf(key);
  if (to < 0) return [];
  if (from < 0) return [key];
  const [lo, hi] = from < to ? [from, to] : [to, from];
  return order.slice(lo, hi + 1);
}

/**
 * The grid's selection after a click: plain picks one, Shift extends from the anchor, Ctrl or
 * Cmd toggles one.
 */
export function nextSelection(
  order: readonly SceneKey[],
  selected: ReadonlySet<SceneKey>,
  anchor: SceneKey | null,
  key: SceneKey,
  mods: { shift?: boolean; toggle?: boolean },
): { selected: Set<SceneKey>; anchor: SceneKey } {
  if (mods.shift)
    return {
      selected: new Set([...selected, ...rangeKeys(order, anchor, key)]),
      anchor: anchor ?? key,
    };
  if (mods.toggle) {
    const next = new Set(selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return { selected: next, anchor: key };
  }
  return { selected: new Set([key]), anchor: key };
}

export type BulkAction = "off" | "stop" | "delete";

/** A story operation the bulk actions run (the dispatch shapes, written structurally). */
export type BulkOperation =
  | {
      readonly op: "setSceneVisibility";
      readonly id: string;
      readonly route: string;
      readonly state: Visibility;
    }
  | { readonly op: "removeScene"; readonly id: string };

/**
 * The grid's bulk actions as one list of operations (one apply, one Undo): take the scenes off
 * the chosen route, put them on it (in strip order, at its end), or delete them. Scenes the
 * action would not change are left out.
 */
export function bulkOperations(
  storyline: Storyline,
  action: BulkAction,
  keys: Iterable<SceneKey>,
): BulkOperation[] {
  const wanted = new Set(keys);
  const route = storyline.chosen?.id ?? null;
  const picked = storyline.columns.filter(
    (c) => wanted.has(c.key) && !c.restricted,
  );
  if (action === "delete")
    return picked
      .filter((c) => c.kind === "scene")
      .map((c) => ({ op: "removeScene" as const, id: c.key }));
  if (route === null) return [];
  return picked
    .filter((c) => (action === "off") === (c.chosen.state !== "off"))
    .map((c) => ({
      op: "setSceneVisibility" as const,
      id: c.key,
      route,
      state: action,
    }));
}

/** One sentence the page's validation says, with what fixes or shows it (D8). */
export interface PageCheck {
  readonly id: string;
  /** Kept as data for Source and tests; never shown as text. */
  readonly code: string;
  readonly sentence: string;
  readonly sceneId: string | null;
  /** DG-411: Done's sign and list tell errors from warnings; a warning when not given. */
  readonly severity?: "error" | "warning";
  /** The fix it offers in place (L-413's eye control); else the page offers to show the scene. */
  readonly fix: { readonly label: string; run(): void } | null;
}

/** Diagnostics that are not problems on the page: L-405 is a backup scene, listed by name. */
export const NOT_A_PROBLEM: ReadonlySet<string> = new Set(["L-405"]);
