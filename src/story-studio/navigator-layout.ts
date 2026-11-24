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
  /** A detour's title: under its frame (the navigator) or beside it (the Flow tab). */
  detourCaption: "below",
} as const;

/** The sizes a route is drawn at: the navigator's (`NAVIGATOR`) or the Flow tab's (`FLOW`). */
export interface StationGeometry {
  readonly frame: { readonly width: number; readonly height: number };
  readonly detourFrame: { readonly width: number; readonly height: number };
  readonly pitch: number;
  readonly station: {
    readonly size: number;
    readonly gap: number;
    readonly inset: number;
  };
  /** The room under the station: one title line (navigator) or title and kind (Flow). */
  readonly title: number;
  readonly detour: {
    readonly indent: number;
    readonly gap: number;
    readonly pitch: number;
  };
  readonly linkRoom: number;
  readonly margin: number;
  readonly zoom: number;
  readonly detourCaption: "below" | "beside";
}

/**
 * DG-413 milestone 7: the Flow tab's route (RS-32 v2 `flow-tab.html`, target-13 to target-17).
 * The same line grammar as the navigator at the picture's size: a 176 px cell, 40 px between
 * cells, a 20 px station 10 px under the frame, a caption of two title lines and a kind line, and
 * detours with their title beside their frame. Drawn at zoom 1 (the picture's 100 %).
 */
export const FLOW: StationGeometry = {
  frame: { width: 176, height: 99 },
  detourFrame: { width: 88, height: 50 },
  pitch: 216,
  station: { size: 20, gap: 10, inset: 10 },
  // 8 above the title, two title lines of 20, 2 and a kind line of 16, 4 below.
  title: 70,
  detour: { indent: 28, gap: 12, pitch: 66 },
  linkRoom: 50,
  margin: 40,
  zoom: 1,
  detourCaption: "beside",
};

/** The Flow tab's readable zooms: it opens no smaller than `open`, the picture's 70 %. */
export const FLOW_ZOOM = { open: 0.7, max: 1, min: 0.2, step: 1.2 } as const;

/** A stop's box at `g`: frame, station, caption. */
export function stopBox(g: StationGeometry): { width: number; height: number } {
  return {
    width: g.frame.width,
    height: g.frame.height + g.station.gap + g.station.size + g.title,
  };
}

/** A detour's box at `g`: its frame and title, below (navigator) or beside (Flow) the frame. */
export function detourBox(g: StationGeometry): {
  width: number;
  height: number;
} {
  if (g.detourCaption === "below")
    return {
      width: g.detourFrame.width,
      height: g.detourFrame.height + g.title,
    };
  // Beside: up to the next cell's frame, less a margin (the picture's `.det` margin).
  return {
    width: g.pitch - g.detour.indent - 8,
    height: Math.max(g.detourFrame.height, g.detour.pitch - g.detour.gap),
  };
}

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
  /** The route's own stop that draws this scene: the scene, or the section it is part of. */
  readonly stop: string;
  /** Whether the route marks that stop optional (a hollow station). */
  readonly optional: boolean;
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

/**
 * Stops as scenes: a section stands for its scenes, in order, each scene once. Each scene keeps
 * the route's stop that drew it (itself, or the outermost section it is part of).
 */
function sceneStops(
  model: StudioModel,
  stops: readonly string[],
): { id: string; stop: string }[] {
  const story = model.story;
  if (!story) return [];
  const scenes = new Set(story.scenes.flatMap((s) => (s.id ? [s.id] : [])));
  const out: { id: string; stop: string }[] = [];
  const seen = new Set<string>();
  const visit = (id: string, inside: ReadonlySet<string>, stop: string) => {
    if (seen.has(id) || inside.has(id)) return;
    if (scenes.has(id)) {
      seen.add(id);
      out.push({ id, stop });
      return;
    }
    const section = story.sections.find((s) => s.id === id);
    if (!section) return;
    const deeper = new Set(inside).add(id);
    for (const member of section.scenes) visit(member, deeper, stop);
  };
  for (const stop of stops) visit(stop, new Set(), stop);
  return out;
}

/** Stops as scenes: a section stands for its scenes, in order, each scene once. */
function asScenes(model: StudioModel, stops: readonly string[]): string[] {
  return sceneStops(model, stops).map((s) => s.id);
}

/** A connection's end as a scene: a section's first scene. */
const sceneEnd = (model: StudioModel, id: string | null): string | null =>
  id ? (asScenes(model, [id])[0] ?? null) : null;

/**
 * The route drawn as a line. `geometry` sets the sizes: the navigator's (default) or the Flow
 * tab's (`FLOW`); the order, numbering, detours and links are the same at both.
 */
export function navigatorLayout(
  model: StudioModel,
  routeId?: string | null,
  current?: string | null,
  geometry: StationGeometry = NAVIGATOR,
): NavigatorLayout {
  const route = navigatorRoute(model, routeId);
  const drawn = sceneStops(model, route?.stops ?? []);
  const ids = drawn.map((s) => s.id);
  const optional = new Set(route?.optional ?? []);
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
    x: index * geometry.pitch,
    y: 0,
    state:
      currentStop < 0 || index > currentStop
        ? "ahead"
        : index === currentStop
          ? "current"
          : "visited",
    detours: hung.get(id) ?? [],
    stop: drawn[index]!.stop,
    optional: optional.has(drawn[index]!.stop),
  }));
  const top = stopBox(geometry).height + geometry.detour.gap;
  const detours: NavigatorDetour[] = stops.flatMap((stop) =>
    stop.detours.map((id, n) => ({
      id,
      from: stop.id,
      x: stop.x + geometry.detour.indent,
      y: top + n * geometry.detour.pitch,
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
  geometry: StationGeometry = NAVIGATOR,
): MapGraph {
  const stopAt = stopBox(geometry);
  const detourAt = detourBox(geometry);
  const scenes = new Map(
    (model.story?.scenes ?? []).flatMap((s) => (s.id ? [[s.id, s]] : [])),
  );
  const card = (
    id: string,
    x: number,
    y: number,
    box: { width: number; height: number },
    stop: number | null,
    optional = false,
  ): MapCard => ({
    id,
    kind: "scene",
    x,
    y,
    width: box.width,
    height: box.height,
    scene: scenes.get(id),
    stop,
    optional,
  });
  return {
    cards: [
      ...layout.stops.map((s) =>
        card(s.id, s.x, s.y, stopAt, s.index, s.optional),
      ),
      ...layout.detours.map((d) => card(d.id, d.x, d.y, detourAt, null)),
    ],
    frames: [],
    edges: [],
  };
}

/**
 * DG-413 milestone 7: where the Flow tab looks. The route from its start, at the largest zoom
 * that shows it whole in a `width` x `height` pane, never above 100 % and never below `floor`:
 * the picture's 70 % when it opens (a long route opens readable and pans, never fitted to an
 * unreadable size), `FLOW_ZOOM.min` for the zoom controls' Fit the route. `extra` cells are drawn
 * after the last stop (edit's Add scene tile). The line sits under its links' arcs and labels.
 */
export function flowViewport(
  layout: NavigatorLayout,
  width: number,
  height: number,
  floor: number = FLOW_ZOOM.open,
  extra = 0,
  geometry: StationGeometry = FLOW,
): NavigatorViewport {
  const box = stopBox(geometry);
  const top = layout.links.length ? geometry.linkRoom + 16 : geometry.margin;
  const cells = layout.stops.length + extra;
  const right = cells ? (cells - 1) * geometry.pitch + box.width : box.width;
  const detour = detourBox(geometry);
  const bottom = Math.max(
    box.height,
    ...layout.detours.map((d) => d.y + detour.height),
  );
  const contentW = right + 2 * geometry.margin;
  const contentH = top + bottom + geometry.margin;
  const fit =
    width > 0 && height > 0
      ? Math.min(width / contentW, height / contentH)
      : FLOW_ZOOM.max;
  const zoom = Math.min(FLOW_ZOOM.max, Math.max(floor, fit));
  return { x: geometry.margin * zoom, y: top * zoom, zoom };
}

/**
 * The stop a point on the Flow line falls before: the number of stops whose frame's centre is
 * left of `x` (0: before the first, the stop count: after the last). In canvas units.
 */
export function flowSlotAt(
  layout: NavigatorLayout,
  x: number,
  geometry: StationGeometry = FLOW,
): number {
  return layout.stops.filter((s) => s.x + geometry.frame.width / 2 < x).length;
}
