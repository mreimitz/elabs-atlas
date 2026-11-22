/**
 * DG-361: the story page's route map, React-free. Every route is one line over shared columns,
 * so a reader compares routes without leaving the page.
 *
 * - Columns are the routes' top-level stops in the merged order (`route-order.ts`): a scene, or a
 *   linked (shared) section as one column with its scene count. The manifest flattens owned
 *   sections, so their scenes are columns of their own.
 * - A line has one cell per column: a stop (its place on the route), a pass-through (the line
 *   runs past a column the route skips) or nothing (before its first or after its last stop).
 * - A route whose order the merge could not honour is drawn over the merged columns with its
 *   out-of-order stops marked; its own order (`stops`) still drives its cards and its reader.
 * - Detours are the Explore connections, each on a row so overlapping detours stack. Go to
 *   connections are not drawn on the map.
 * - Links (DG-370) are the go-tos the manifest derives from slides' scene links
 *   (`derived: "link"`), listed apart from detours with the column they leave from; the
 *   storyline draws them (`storyline-model.ts`). They do not place a scene: a scene only a link
 *   reaches is still unplaced (a backup scene, motion contract section 7).
 * - A restricted scene (any placeholder status) has no title and no type anywhere here, and a
 *   detour to one is labelled "Content unavailable", never by its authored label.
 */
import { plainSlideText } from "../../../server/managed/story-slide-name.mjs";
import type {
  ManifestRoute,
  SceneKey,
  SceneType,
  StoryManifest,
} from "../manifest";
import { isPlaceholder } from "../manifest";
import {
  defaultRouteOf,
  entryKey,
  EXPLORE_LABELS,
  routeOrder,
  type ExploreStoryInfo,
} from "./explore-model";
import { mergeRouteOrder, rankedRoutes } from "./route-order";

export interface MapColumn {
  readonly key: SceneKey;
  readonly index: number;
  readonly kind: "scene" | "linked-section";
  /** Null when the reader may not read it. */
  readonly title: string | null;
  /** The scene's type; null for a section or a restricted scene. */
  readonly type: SceneType | null;
  readonly restricted: boolean;
  /** The scenes reading this column takes (a linked section expanded; 1 for a scene). */
  readonly sceneCount: number;
  /** The routes that stop here, main route first. */
  readonly routes: readonly string[];
  readonly hasExplanation: boolean;
}

export type LineCell =
  | {
      readonly kind: "stop";
      /** 1-based place on the route. */
      readonly position: number;
      /** Drawn left of the route's previous stop (a conflicting route). */
      readonly outOfOrder: boolean;
    }
  | { readonly kind: "pass" }
  | { readonly kind: "none" };

export interface RouteDifference {
  /** Stops not on the main route, in this route's order. */
  readonly adds: readonly SceneKey[];
  /** Main route stops this route leaves out, in the main route's order. */
  readonly skips: readonly SceneKey[];
}

export interface RouteLine {
  readonly id: string;
  readonly title: string;
  readonly audience: string | null;
  readonly main: boolean;
  /** One cell per column. */
  readonly cells: readonly LineCell[];
  /** The route's own stop order. */
  readonly stops: readonly SceneKey[];
  /** Scenes the route takes, linked sections expanded (the count the page shows). */
  readonly scenes: number;
  /** The scene Start opens. */
  readonly first: SceneKey | null;
  /** Null for the main route. */
  readonly difference: RouteDifference | null;
  readonly conflicted: boolean;
}

export interface Detour {
  readonly connection: string;
  readonly from: SceneKey;
  readonly fromColumn: number;
  readonly to: SceneKey;
  /** The target's column when a route stops there, else null. */
  readonly toColumn: number | null;
  readonly label: string;
  readonly restricted: boolean;
  /** 0-based row; detours that overlap never share one. */
  readonly row: number;
}

/** DG-370: a slide's link to a scene, drawn under the column it leaves from. */
export interface SceneLink {
  readonly connection: string;
  readonly from: SceneKey;
  readonly fromColumn: number;
  readonly to: SceneKey;
  /** The target's column when it has one, else null. */
  readonly toColumn: number | null;
  /** The target's title; the restricted wording when the reader may not read it. */
  readonly label: string;
  readonly restricted: boolean;
}

export interface RouteMapModel {
  readonly columns: readonly MapColumn[];
  /** Main route first, then the authored order. */
  readonly routes: readonly RouteLine[];
  readonly detours: readonly Detour[];
  readonly detourRows: number;
  /** Scenes no route stops at and no detour reaches. */
  readonly unplaced: readonly SceneKey[];
  /** DG-370: the slides' scene links, in manifest order (absent from older callers' models). */
  readonly links?: readonly SceneLink[];
}

export const ROUTE_MAP_LABELS = {
  outOfOrder: "out of story order",
  conflicted:
    "This route's order differs from the story's; the map shows it in story order.",
  untitledRoute: "Untitled route",
} as const;

/** DG-361: the words of the story page's chooser, map, stage and cards. */
export const ROUTE_PAGE_LABELS = {
  chooseRoute: "Choose a route",
  start: (route: string) => `Start ${route}`,
  continue: (route: string) => `Continue ${route}`,
  routeMeta: (scenes: number, audience: string | null) =>
    audience
      ? `${EXPLORE_LABELS.sceneCount(scenes)} · for ${audience}`
      : EXPLORE_LABELS.sceneCount(scenes),
  seen: (n: number, total: number) =>
    `${n} of ${total} scenes seen in this tab`,
  forAudience: (audience: string) => `For ${audience}`,
  sameAsMain: "Same scenes as the main route",
  map: "Route map",
  mapHelp:
    "Every route through this story. Point at a stop to look ahead, click to start there.",
  legendStop: "Stop",
  legendPass: "Passes without stopping",
  legendDetour: "Optional detour",
  detours: "Optional detours",
  detoursHelp: "Open from a scene, then return",
  thisRoute: "This route",
  allScenes: "All scenes",
  inOrder: (route: string) => `${route}, in order`,
  allScenesHelp: "Every scene in the story, on a route or reached by a detour.",
  storyCover: "Story cover",
  leftOff: "Where you left off",
  onRoute: (route: string) => `On ${route}`,
  notOnRoute: (route: string) => `Not on ${route}`,
  offRoute: "Off route",
  seenBadge: "Seen",
  visited: "visited",
  detour: (label: string) => `Detour: ${label}`,
  detourOnly: "Detour only",
  onRoutes: (names: string) => `On ${names}`,
  routeStoryMap: "Story map of this route",
  section: (scenes: number) => `Section · ${EXPLORE_LABELS.sceneCount(scenes)}`,
} as const;

/** A route's short mark on the map and the cards: A, B, C … then numbers. */
export function routeMark(index: number): string {
  return index < 26 ? String.fromCharCode(65 + index) : String(index + 1);
}

/**
 * The chooser's one line about a route: its audience, then how it differs from the main route
 * (what it adds by name, how many scenes it skips), or that it holds the same scenes.
 */
export function routeSummary(line: RouteLine, map: RouteMapModel): string {
  const columnOf = new Map(map.columns.map((c) => [c.key, c]));
  const parts: string[] = [];
  if (line.audience) parts.push(ROUTE_PAGE_LABELS.forAudience(line.audience));
  const difference = line.difference;
  if (difference) {
    const names = difference.adds.map(
      (key) => columnOf.get(key)?.title ?? EXPLORE_LABELS.restricted,
    );
    const added =
      names.length > 2
        ? `${names.slice(0, 2).join(", ")} ${EXPLORE_LABELS.moreScenes(names.length - 2)}`
        : names.join(" and ");
    const skipped = difference.skips.reduce(
      (n, key) => n + (columnOf.get(key)?.sceneCount ?? 1),
      0,
    );
    const skips = EXPLORE_LABELS.sceneCount(skipped);
    parts.push(
      names.length && skipped
        ? `Adds ${added}, skips ${skips}`
        : names.length
          ? `Adds ${added}`
          : skipped
            ? `Shorter: skips ${skips}`
            : ROUTE_PAGE_LABELS.sameAsMain,
    );
  }
  return parts.join(" · ");
}

/** One scene a detour from the picked scene may lead to; `index` is its map column, else null. */
export interface DetourTarget {
  readonly key: SceneKey;
  readonly title: string;
  readonly index: number | null;
}

/**
 * What Add detour offers from scene `from`: the map's columns in order, then the story's scenes
 * that no route stops at (a scene only a detour reaches, or one on no route at all), in story
 * order. Never `from` itself, a scene the reader may not read, a scene inside a linked section,
 * or a scene `from` already has a detour to.
 */
export function detourTargets(
  map: RouteMapModel,
  scenes: readonly { readonly key: SceneKey; readonly title: string | null }[],
  from: SceneKey,
): readonly DetourTarget[] {
  const taken = new Set(
    map.detours.filter((d) => d.from === from).map((d) => d.to),
  );
  const open = (key: SceneKey, title: string | null): title is string =>
    key !== from && title !== null && !taken.has(key);
  const onMap = new Set(map.columns.map((c) => c.key));
  return [
    ...map.columns
      .filter((c) => !c.restricted && open(c.key, c.title))
      .map((c) => ({ key: c.key, title: c.title!, index: c.index })),
    ...scenes
      .filter(
        (s) =>
          !onMap.has(s.key) && !s.key.includes("/") && open(s.key, s.title),
      )
      .map((s) => ({ key: s.key, title: s.title!, index: null })),
  ];
}

const cache = new WeakMap<StoryManifest, WeakMap<object, RouteMapModel>>();
const NO_INFO: ExploreStoryInfo = {};

export function routeMapModel(
  manifest: StoryManifest,
  info: ExploreStoryInfo = NO_INFO,
): RouteMapModel {
  let byInfo = cache.get(manifest);
  if (!byInfo) cache.set(manifest, (byInfo = new WeakMap()));
  const cached = byInfo.get(info);
  if (cached) return cached;
  const model = build(manifest, info);
  byInfo.set(info, model);
  return model;
}

function build(manifest: StoryManifest, info: ExploreStoryInfo): RouteMapModel {
  const main = defaultRouteOf(manifest);
  const routes = rankedRoutes(
    manifest.routes.filter((r) => r.stops.length),
  ).map((r) => ({ ...r, default: r.id === main?.id }) as ManifestRoute);
  const { order, conflicts } = mergeRouteOrder(routes);
  const sceneOf = new Map(manifest.scenes.map((s) => [s.id, s]));
  const sectionOf = new Map(manifest.sections.map((s) => [s.id, s]));
  const at = new Map(order.map((key, index) => [key, index]));

  const columns: MapColumn[] = order.map((key, index) => {
    const section = sectionOf.get(key);
    const scene = sceneOf.get(key);
    const routesHere = routes
      .filter((r) => r.stops.includes(key))
      .map((r) => r.id);
    if (section) {
      const readable = !isPlaceholder(section) && section.scenes.length > 0;
      return {
        key,
        index,
        kind: "linked-section",
        title: readable ? plainSlideText(section.title) : null,
        type: null,
        restricted: !readable,
        sceneCount: readable
          ? routeOrder(manifest, {
              id: `column:${key}`,
              title: "",
              stops: [key],
            }).length
          : 1,
        routes: routesHere,
        hasExplanation: false,
      };
    }
    const readable = scene !== undefined && !isPlaceholder(scene);
    return {
      key,
      index,
      kind: "scene",
      title: readable ? plainSlideText(scene.title) : null,
      type: readable ? scene.type : null,
      restricted: !readable,
      sceneCount: 1,
      routes: routesHere,
      hasExplanation: readable && Boolean(scene.explanation?.trim()),
    };
  });

  const mainStops = main?.stops ?? [];
  const lines: RouteLine[] = routes.map((route) => {
    const places = route.stops.map((stop) => at.get(stop)!);
    const lo = Math.min(...places);
    const hi = Math.max(...places);
    const cells: LineCell[] = order.map((key, column) => {
      const position = route.stops.indexOf(key);
      if (position >= 0)
        return {
          kind: "stop",
          position: position + 1,
          outOfOrder: position > 0 && places[position - 1]! > column,
        };
      return column > lo && column < hi ? { kind: "pass" } : { kind: "none" };
    });
    const isMain = route.id === main?.id;
    const reading = routeOrder(manifest, route);
    return {
      id: route.id,
      title: plainSlideText(route.title) || ROUTE_MAP_LABELS.untitledRoute,
      audience: info.routes?.[route.id]?.audience?.trim() || null,
      main: isMain,
      cells,
      stops: route.stops,
      scenes: reading.length,
      first: reading[0] ?? null,
      difference: isMain
        ? null
        : {
            adds: route.stops.filter((s) => !mainStops.includes(s)),
            skips: mainStops.filter((s) => !route.stops.includes(s)),
          },
      conflicted: conflicts.some((c) => c.route === route.id),
    };
  });

  // Detours: a connection inside a linked section starts at that section's column; one from a
  // scene only a detour reaches starts where that detour starts.
  const explore = manifest.connections.filter((c) => c.meaning === "explore");
  const startColumn = new Map<SceneKey, number>();
  const columnOf = (key: SceneKey, via: string | null | undefined) =>
    at.get(key) ?? (via ? at.get(via) : undefined) ?? startColumn.get(key);
  const placed: Omit<Detour, "row">[] = [];
  const pending = [...explore];
  for (let progress = true; progress && pending.length;) {
    progress = false;
    for (let i = 0; i < pending.length; i++) {
      const c = pending[i]!;
      const fromColumn = columnOf(c.from, c.via);
      if (fromColumn === undefined) continue;
      pending.splice(i--, 1);
      progress = true;
      const target = entryKey(manifest, c.to);
      const destination = sceneOf.get(target) ?? sectionOf.get(c.to);
      const restricted = !destination || isPlaceholder(destination);
      const toColumn = at.get(c.to) ?? null;
      if (toColumn === null && !startColumn.has(c.to))
        startColumn.set(c.to, fromColumn);
      placed.push({
        connection: c.id,
        from: c.from,
        fromColumn,
        to: c.to,
        toColumn,
        restricted,
        label: restricted
          ? EXPLORE_LABELS.restricted
          : plainSlideText(c.label) ||
            plainSlideText("title" in destination! ? destination.title : c.to),
      });
    }
  }
  const span = (d: Omit<Detour, "row">) =>
    [
      Math.min(d.fromColumn, d.toColumn ?? d.fromColumn),
      Math.max(d.fromColumn, d.toColumn ?? d.fromColumn),
    ] as const;
  const rowEnds: number[] = [];
  const detours: Detour[] = placed
    .map((d, n) => ({ d, n, s: span(d) }))
    .sort((x, y) => x.s[0] - y.s[0] || x.s[1] - y.s[1] || x.n - y.n)
    .map(({ d, s }) => {
      let row = rowEnds.findIndex((end) => end < s[0]);
      if (row < 0) row = rowEnds.push(s[1]) - 1;
      else rowEnds[row] = s[1];
      return { ...d, row };
    });

  const reached = new Set<SceneKey>([
    ...order,
    ...placed.map((d) => d.to),
    ...placed.map((d) => entryKey(manifest, d.to)),
  ]);
  const inColumn = (key: SceneKey) =>
    order.some((col) => key.startsWith(`${col}/`));
  const unplaced = manifest.scenes
    .map((s) => s.id)
    .filter((key) => !reached.has(key) && !inColumn(key));

  // DG-370: a link leaves from its slide's column, or from where a detour to it starts.
  const links: SceneLink[] = [];
  for (const c of manifest.connections) {
    if (c.derived !== "link") continue;
    const fromColumn = columnOf(c.from, c.via);
    if (fromColumn === undefined) continue;
    const target = entryKey(manifest, c.to);
    const destination = sceneOf.get(target) ?? sectionOf.get(c.to);
    const restricted = !destination || isPlaceholder(destination);
    links.push({
      connection: c.id,
      from: c.from,
      fromColumn,
      to: c.to,
      toColumn: at.get(c.to) ?? at.get(target) ?? null,
      restricted,
      label: restricted
        ? EXPLORE_LABELS.restricted
        : plainSlideText("title" in destination! ? destination.title : c.to),
    });
  }

  return {
    columns,
    routes: lines,
    detours: authoredOrder(detours, explore),
    detourRows: rowEnds.length,
    unplaced,
    links,
  };
}

/** The detours in the order their connections are authored. */
function authoredOrder(
  detours: readonly Detour[],
  connections: readonly { id: string }[],
): Detour[] {
  const rank = new Map(connections.map((c, n) => [c.id, n]));
  return [...detours].sort(
    (x, y) => rank.get(x.connection)! - rank.get(y.connection)!,
  );
}
