/**
 * DG-413 milestones 1 to 3: the story map as a navigator (RS-32 v2 target-21, target-24 to
 * target-26). Outside edit the map draws one route as a line of compact scenes (thumbnail,
 * station number, title), each scene's detours hanging under it on a dashed branch and its links
 * as dotted arcs over the line. The route drawn is the one being played or selected, not the
 * story's default; numbering, visited and current follow that route.
 *
 * Pure: the same model, route and current scene always give the same layout (no layout writes,
 * the author's layout stays the edit view's). Sizes are in canvas units drawn at zoom 1, the
 * navigator's readable size.
 */
import type {
  StoryConnection,
  StoryRoute,
} from "../../server/managed/story-envelope.mjs";
import type { MapCard, MapGraph, StudioModel } from "./studio-model";

export const NAVIGATOR = {
  /** A stop's frame (16:9). */
  frame: { width: 118, height: 66 },
  /** A detour's smaller frame (16:9). */
  detourFrame: { width: 84, height: 47 },
  /** From one stop's left edge to the next. */
  pitch: 136,
  /** The station circle under a stop's frame, its gap to the frame, its centre from the left. */
  station: { size: 18, gap: 8, inset: 9 },
  /** One title line under a frame or station, with its gap. */
  title: 20,
  /** A detour's left edge from its stop's, the gap above the first, one detour to the next. */
  detour: { indent: 24, gap: 6, pitch: 72 },
  /** The room a link's arc and its label take over the line. */
  linkRoom: 30,
  /** The pane's edge to the first frame, and the room left at the top without links. */
  margin: 16,
  /**
   * The presenter's room from the pane's sides to its frames: its frames line up with the scene's
   * left edge (target-24), with room for the current frame's ring.
   */
  flush: 2,
  /** The readable zoom the navigator opens at and keeps (never a fit-all). */
  zoom: 1,
} as const;

/** A stop's box: frame, station, title. */
export const STOP_BOX = {
  width: NAVIGATOR.frame.width,
  height:
    NAVIGATOR.frame.height +
    NAVIGATOR.station.gap +
    NAVIGATOR.station.size +
    NAVIGATOR.title,
} as const;
/** A detour's box: frame, title. */
export const DETOUR_BOX = {
  width: NAVIGATOR.detourFrame.width,
  height: NAVIGATOR.detourFrame.height + NAVIGATOR.title,
} as const;

/** A station's place on the route drawn: passed, the current one, or still ahead. */
export type StationState = "visited" | "current" | "ahead";

export interface NavigatorStop {
  readonly id: string;
  /** 0-based place on the route drawn; the station shows `index + 1`. */
  readonly index: number;
  readonly x: number;
  readonly y: number;
  readonly state: StationState;
  /** The detours hanging under this stop, top to bottom. */
  readonly detours: readonly string[];
}

export interface NavigatorDetour {
  readonly id: string;
  /** The stop it hangs from. */
  readonly from: string;
  readonly x: number;
  readonly y: number;
}

export interface NavigatorLink {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly label: string | null;
}

export interface NavigatorLayout {
  /** The route drawn, or null when the story has none. */
  readonly route: string | null;
  readonly stops: readonly NavigatorStop[];
  readonly detours: readonly NavigatorDetour[];
  /** Links between two stops of the route drawn, as dotted arcs over the line. */
  readonly links: readonly NavigatorLink[];
  /** The scene ringed: the current scene when the navigator draws it, else null. */
  readonly current: string | null;
  /** The current station's index: the current stop, or the stop the current detour hangs from. */
  readonly currentStop: number;
}

/** The route drawn: `routeId` when the story has it, else the model's (default) route. */
export function navigatorRoute(
  model: StudioModel,
  routeId?: string | null,
): StoryRoute | null {
  const routes = model.story?.routes ?? [];
  return (
    (routeId ? routes.find((r) => r.id === routeId) : undefined) ??
    model.route ??
    null
  );
}

/** Stops as scenes: a section stands for its scenes, in order, each scene once. */
function asScenes(model: StudioModel, stops: readonly string[]): string[] {
  const story = model.story;
  if (!story) return [];
  const scenes = new Set(story.scenes.flatMap((s) => (s.id ? [s.id] : [])));
  const out: string[] = [];
  const seen = new Set<string>();
  const visit = (id: string, inside: ReadonlySet<string>) => {
    if (seen.has(id) || inside.has(id)) return;
    if (scenes.has(id)) {
      seen.add(id);
      out.push(id);
      return;
    }
    const section = story.sections.find((s) => s.id === id);
    if (!section) return;
    const deeper = new Set(inside).add(id);
    for (const member of section.scenes) visit(member, deeper);
  };
  for (const stop of stops) visit(stop, new Set());
  return out;
}

/** A connection's end as a scene: a section's first scene. */
const sceneEnd = (model: StudioModel, id: string | null): string | null =>
  id ? (asScenes(model, [id])[0] ?? null) : null;

export function navigatorLayout(
  model: StudioModel,
  routeId?: string | null,
  current?: string | null,
): NavigatorLayout {
  const route = navigatorRoute(model, routeId);
  const ids = asScenes(model, route?.stops ?? []);
  const onLine = new Set(ids);
  const connections: readonly StoryConnection[] =
    model.story?.connections ?? [];
  // Detours: each stop's explore connections to a scene off the line, under the first stop that
  // leads there.
  const hung = new Map<string, string[]>();
  const placed = new Set<string>();
  for (const c of connections) {
    if (c.meaning !== "explore") continue;
    const from = sceneEnd(model, c.from);
    const to = sceneEnd(model, c.to);
    if (!from || !to || !onLine.has(from) || onLine.has(to) || placed.has(to))
      continue;
    placed.add(to);
    hung.set(from, [...(hung.get(from) ?? []), to]);
  }
  const at = current ? ids.indexOf(current) : -1;
  let currentStop = at;
  if (at < 0 && current && placed.has(current))
    currentStop = ids.findIndex((id) => hung.get(id)?.includes(current));
  const stops: NavigatorStop[] = ids.map((id, index) => ({
    id,
    index,
    x: index * NAVIGATOR.pitch,
    y: 0,
    state:
      currentStop < 0 || index > currentStop
        ? "ahead"
        : index === currentStop
          ? "current"
          : "visited",
    detours: hung.get(id) ?? [],
  }));
  const detours: NavigatorDetour[] = stops.flatMap((stop) =>
    stop.detours.map((id, n) => ({
      id,
      from: stop.id,
      x: stop.x + NAVIGATOR.detour.indent,
      y: STOP_BOX.height + NAVIGATOR.detour.gap + n * NAVIGATOR.detour.pitch,
    })),
  );
  const links: NavigatorLink[] = [];
  for (const c of connections) {
    if (c.meaning !== "goto") continue;
    const from = sceneEnd(model, c.from);
    const to = sceneEnd(model, c.to);
    if (!from || !to || from === to || !onLine.has(from) || !onLine.has(to))
      continue;
    links.push({
      id: c.id ?? `link:${from}>${to}`,
      from,
      to,
      label: c.label ?? null,
    });
  }
  return {
    route: route?.id ?? null,
    stops,
    detours,
    links,
    current:
      current && (onLine.has(current) || placed.has(current)) ? current : null,
    currentStop,
  };
}

/**
 * The height the navigator draws in, at its readable zoom: the room over the line (the links'
 * arcs, or the margin) down to the bottom of its deepest detour's title. A pane at least this
 * high shows every title whole.
 */
export function navigatorHeight(layout: NavigatorLayout): number {
  const top = layout.links.length ? NAVIGATOR.linkRoom : NAVIGATOR.margin;
  const bottom = Math.max(
    layout.stops.length ? STOP_BOX.height : 0,
    ...layout.detours.map((d) => d.y + DETOUR_BOX.height),
  );
  return (top + bottom) * NAVIGATOR.zoom;
}

export interface NavigatorViewport {
  x: number;
  y: number;
  zoom: number;
}

/**
 * Where the navigator looks, at its readable zoom: the whole route from its start when it fits
 * the pane; otherwise the current station `lead` places from the left (presenter: second from the
 * left, `lead` 1), never past the route's end, `inset` from the pane's sides. The line sits at
 * the top, under its links' arcs.
 */
export function navigatorViewport(
  layout: NavigatorLayout,
  width: number,
  lead = 1,
  inset: number = NAVIGATOR.margin,
): NavigatorViewport {
  const zoom = NAVIGATOR.zoom;
  const top = layout.links.length ? NAVIGATOR.linkRoom : NAVIGATOR.margin;
  const y = top * zoom;
  const stops = layout.stops;
  if (!stops.length || width <= 0) return { x: inset, y, zoom };
  const first = stops[0]!.x;
  const last = stops[stops.length - 1]!.x + STOP_BOX.width;
  const start = inset - first * zoom;
  if ((last - first) * zoom + 2 * inset <= width) return { x: start, y, zoom };
  const anchor = stops[Math.max(0, layout.currentStop - lead)] ?? stops[0]!;
  const end = width - inset - last * zoom;
  return {
    x: Math.max(inset - anchor.x * zoom, end),
    y,
    zoom,
  };
}

/**
 * The navigator as the map's graph: one card per stop and per detour at its navigator place and
 * box, no frames, no edges (the line, the branches and the link arcs are the navigator's own).
 */
export function navigatorGraph(
  model: StudioModel,
  layout: NavigatorLayout,
): MapGraph {
  const scenes = new Map(
    (model.story?.scenes ?? []).flatMap((s) => (s.id ? [[s.id, s]] : [])),
  );
  const card = (
    id: string,
    x: number,
    y: number,
    box: { width: number; height: number },
    stop: number | null,
  ): MapCard => ({
    id,
    kind: "scene",
    x,
    y,
    width: box.width,
    height: box.height,
    scene: scenes.get(id),
    stop,
    optional: false,
  });
  return {
    cards: [
      ...layout.stops.map((s) => card(s.id, s.x, s.y, STOP_BOX, s.index)),
      ...layout.detours.map((d) => card(d.id, d.x, d.y, DETOUR_BOX, null)),
    ],
    frames: [],
    edges: [],
  };
}
