/**
 * DG-413 milestone 7: building one route on the Flow tab's canvas (RS-32 v2 `flow-tab.html`,
 * target-14 to target-17). Pure: what a gesture on the route's line means as story operations,
 * said as a `MapDecision` the map makes at once (one undoable step) or refuses in words.
 *
 * Every operation names the route it changes (`route`), never only the default one, and nothing
 * here writes `layoutMove`: the author's layout of the edit map stays untouched.
 */
import type { StoryRoute } from "../../server/managed/story-envelope.mjs";
import {
  applyStoryOperations,
  type StoryOperation,
} from "../spec/story-ops/story-ops";
import {
  connectDrop,
  followMainLine,
  RESTRICTED_NAME,
  type IsRestricted,
  type MapDecision,
} from "./map-drop";
import {
  FLOW,
  flowSlotAt,
  navigatorLayout,
  navigatorRoute,
  stopBox,
  type NavigatorLayout,
  type StationGeometry,
} from "./navigator-layout";
import { quoted, routeName, titleOf, type StudioModel } from "./studio-model";

/**
 * The drag payload of a scene dragged onto the Flow canvas from outside it (the shelf of scenes
 * not on the route): `dataTransfer.setData(FLOW_SCENE_MIME, sceneId)`.
 */
export const FLOW_SCENE_MIME = "application/x-atlas-flow-scene";

const NONE_RESTRICTED: IsRestricted = () => false;

const nameOf = (model: StudioModel, id: string, isRestricted: IsRestricted) =>
  quoted(isRestricted(id) ? RESTRICTED_NAME : titleOf(model, id));

/**
 * The shelf under the canvas: the story's scenes that are neither on route `routeId` (a section
 * on it stands for its scenes) nor hung under one of its stops as a detour, in story order.
 */
export function flowShelf(
  model: StudioModel,
  routeId: string | null | undefined,
): string[] {
  const layout = navigatorLayout(model, routeId);
  const drawn = new Set([
    ...layout.stops.map((s) => s.id),
    ...layout.detours.map((d) => d.id),
  ]);
  return (model.story?.scenes ?? []).flatMap((s) =>
    s.id && !drawn.has(s.id) ? [s.id] : [],
  );
}

/** Where a drop on the canvas lands: on the line before stop `at`, or under stop `under`. */
export type FlowDropTarget =
  { kind: "line"; at: number } | { kind: "detour"; under: string };

/**
 * The target under a point on the canvas (canvas units, the line's frames at y 0). Over the
 * frames, stations and the line itself (down to the station's foot and a little below): a place
 * on the line, before the first stop whose centre is right of the point. Lower, in a stop's
 * column: a detour under that stop. Past the last column, lower: nothing.
 */
export function flowDropTarget(
  layout: NavigatorLayout,
  point: { x: number; y: number },
  geometry: StationGeometry = FLOW,
): FlowDropTarget | null {
  const { frame, station, pitch } = geometry;
  const lineFoot = frame.height + station.gap + station.size + 12;
  if (point.y <= lineFoot)
    return { kind: "line", at: flowSlotAt(layout, point.x, geometry) };
  const half = (pitch - frame.width) / 2;
  const column = layout.stops.find(
    (s) => point.x >= s.x - half && point.x < s.x + frame.width + half,
  );
  if (!column || point.y > stopBox(geometry).height + 400) return null;
  return { kind: "detour", under: column.id };
}

/** The route's index a new or moved stop goes before, for line slot `at` of the drawing. */
function routeIndexAt(
  layout: NavigatorLayout,
  route: StoryRoute,
  at: number,
): number {
  const before = layout.stops[at];
  return before ? route.stops.indexOf(before.stop) : route.stops.length;
}

function routeAndLayout(model: StudioModel, routeId: string | null) {
  const route = navigatorRoute(model, routeId);
  return route ? { route, layout: navigatorLayout(model, route.id) } : null;
}

const NO_ROUTE: MapDecision = {
  kind: "refuse",
  reason: "The story has no route to change here.",
  moveTo: null,
};

/** A dry-run check: the decision when the operations apply, the refusal's sentence otherwise. */
function proposed(
  text: string,
  operations: StoryOperation[],
  label: string,
  done: string,
): MapDecision {
  const dry = applyStoryOperations(text, operations);
  if (!dry.ok)
    return { kind: "refuse", reason: dry.message ?? label, moveTo: null };
  return { kind: "propose", operations, label, preview: `${label}.`, done };
}

/** `route` on an operation: the route's id (an implicit route has none and is the only one). */
const onRoute = (route: StoryRoute) => (route.id ? { route: route.id } : {});

/**
 * A stop of route `routeId` dragged along the line to slot `at` of the drawing (0: before the
 * first stop, the stop count: after the last): one `moveStop` on that route. A scene drawn on
 * the line as part of a section is moved with its section, inside it; it is refused here.
 */
export function flowMove(
  model: StudioModel,
  text: string,
  routeId: string | null,
  scene: string,
  at: number,
  isRestricted: IsRestricted = NONE_RESTRICTED,
): MapDecision {
  const found = routeAndLayout(model, routeId);
  if (!found) return NO_ROUTE;
  const { route, layout } = found;
  const name = nameOf(model, scene, isRestricted);
  const routeTitle = routeName(model, route);
  const drawn = layout.stops.find((s) => s.id === scene);
  if (!drawn)
    return {
      kind: "refuse",
      reason: `${name} is not a stop of ${routeTitle}.`,
      moveTo: null,
    };
  if (drawn.stop !== scene)
    return {
      kind: "refuse",
      reason: `${name} is part of the section ${nameOf(model, drawn.stop, isRestricted)}, so it moves with it. Change the order inside the section.`,
      moveTo: null,
    };
  const from = route.stops.indexOf(scene);
  const before = routeIndexAt(layout, route, at);
  const to = before > from ? before - 1 : before;
  if (to === from)
    return {
      kind: "stay",
      message: `${name} stays at stop ${drawn.index + 1} of ${routeTitle}; nothing changed.`,
    };
  // The default route's main line follows the move, as on the edit map; another route's
  // connections are its own and stay (followMainLine only touches the default route).
  const operations = followMainLine(text, [
    { op: "moveStop", ...onRoute(route), stop: scene, to },
  ]) as StoryOperation[];
  const dry = applyStoryOperations(text, operations);
  if (!dry.ok) return { kind: "refuse", reason: dry.message, moveTo: null };
  return {
    kind: "propose",
    operations,
    label: `Move ${name} on ${routeTitle}`,
    preview: `Move ${name} on ${routeTitle}.`,
    done: `Moved ${isRestricted(scene) ? "the unavailable card" : name} to stop ${to + 1} of ${route.stops.length}.`,
  };
}

/**
 * A scene dropped on the canvas (from the shelf, or a stop dragged there): onto the line, it is
 * added to route `routeId` there (`addStop`), or moved there when it is a stop already; under a
 * stop, it hangs there as a detour (an explore connection from that stop).
 */
export function flowDrop(
  model: StudioModel,
  text: string,
  routeId: string | null,
  scene: string,
  target: FlowDropTarget,
  isRestricted: IsRestricted = NONE_RESTRICTED,
): MapDecision {
  const found = routeAndLayout(model, routeId);
  if (!found) return NO_ROUTE;
  const { route, layout } = found;
  const name = nameOf(model, scene, isRestricted);
  const routeTitle = routeName(model, route);
  const drawn = layout.stops.find((s) => s.id === scene);
  if (target.kind === "detour") {
    if (drawn)
      return {
        kind: "refuse",
        reason: `${name} is a stop of ${routeTitle}. Take it off the route first to make it a detour.`,
        moveTo: null,
      };
    return connectDrop(
      model,
      text,
      target.under,
      scene,
      "bottom",
      isRestricted,
    );
  }
  if (drawn)
    return flowMove(model, text, routeId, scene, target.at, isRestricted);
  if (!route.id)
    return {
      kind: "refuse",
      reason: `${routeTitle} follows the slides' order; add a scene with Add scene.`,
      moveTo: null,
    };
  const at = routeIndexAt(layout, route, target.at);
  const place = layout.stops.slice(0, target.at).length + 1;
  return proposed(
    text,
    [{ op: "addStop", route: route.id, stop: scene, at }],
    `Add ${name} to ${routeTitle}`,
    `Added ${name} to ${routeTitle} at stop ${place}.`,
  );
}

/** A stop's "Remove from route": `removeStop` on route `routeId` (the scene stays in the story). */
export function flowRemoveStop(
  model: StudioModel,
  text: string,
  routeId: string | null,
  scene: string,
  isRestricted: IsRestricted = NONE_RESTRICTED,
): MapDecision {
  const found = routeAndLayout(model, routeId);
  const route = found?.route;
  if (!route?.id) return NO_ROUTE;
  const id = route.id;
  const name = nameOf(model, scene, isRestricted);
  const routeTitle = routeName(model, route);
  if (!route.stops.includes(scene))
    return {
      kind: "refuse",
      reason: `${name} is not a stop of ${routeTitle} on its own.`,
      moveTo: null,
    };
  return proposed(
    text,
    [{ op: "removeStop", route: id, stop: scene }],
    `Remove ${name} from ${routeTitle}`,
    `Removed ${name} from ${routeTitle}.`,
  );
}

/** A stop's "Optional stop" / "Stop": marks it optional on route `routeId`, or essential again. */
export function flowToggleOptional(
  model: StudioModel,
  text: string,
  routeId: string | null,
  scene: string,
  isRestricted: IsRestricted = NONE_RESTRICTED,
): MapDecision {
  const found = routeAndLayout(model, routeId);
  const route = found?.route;
  if (!route?.id) return NO_ROUTE;
  const id = route.id;
  const name = nameOf(model, scene, isRestricted);
  const routeTitle = routeName(model, route);
  if (!route.stops.includes(scene))
    return {
      kind: "refuse",
      reason: `${name} is not a stop of ${routeTitle} on its own.`,
      moveTo: null,
    };
  const optional = route.optional.includes(scene);
  return proposed(
    text,
    [
      {
        op: optional ? "markStopEssential" : "markStopOptional",
        route: id,
        stop: scene,
      },
    ],
    optional
      ? `Make ${name} a stop of ${routeTitle}`
      : `Make ${name} optional on ${routeTitle}`,
    optional
      ? `${name} is a stop of ${routeTitle} again.`
      : `${name} is optional on ${routeTitle}.`,
  );
}

/** The handle on a scene's right edge dropped on another scene: a link (go-to) between them. */
export function flowLink(
  model: StudioModel,
  text: string,
  from: string,
  to: string,
  isRestricted: IsRestricted = NONE_RESTRICTED,
): MapDecision {
  return connectDrop(model, text, from, to, "link", isRestricted);
}
