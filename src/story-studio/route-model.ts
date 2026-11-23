/**
 * DG-293 S5: the view model of the route editor and the connection panel, React free. It turns the
 * studio model into what the panels list (routes by name, stops by title, the scenes a route can
 * still take) and a plain-words plan for each edit: the story operations to run and the sentence
 * announced afterwards. Every change is an existing story operation (src/spec/story-ops), so a
 * panel edit and an MCP edit write the same bytes. Ids never reach the text an author reads.
 */
import type {
  StoryConnection,
  StoryMeaning,
  StoryRoute,
} from "../../server/managed/story-envelope.mjs";
import type { StoryOperation } from "../spec/story-ops/story-ops";
import type { AnyStoryOperation } from "../spec/story-ops/dispatch";
import { followMainLine } from "./map-drop";
import { freshId, routeName, titleOf, type StudioModel } from "./studio-model";

export const ROUTE_LABELS = {
  region: "Routes",
  heading: "Routes in this story",
  mainPath: "Default route",
  stops: (n: number) => (n === 1 ? "1 stop" : `${n} stops`),
  stopList: (route: string) => `Stops of ${route}`,
  stopsEmpty: "This route has no stops.",
  select: (route: string) => `Edit ${route}`,
  optional: "Optional",
  skippable: (title: string) => `${title} may be skipped`,
  removeStop: (title: string) => `Remove ${title} from this route`,
  addStop: "Add a stop",
  addStopField: "Stop to add",
  addStopChoose: "Choose a stop",
  addStopButton: "Add stop",
  noMoreScenes: "Every stop is already on this route.",
  makeMain: "Make default route",
  makeMainFor: (route: string) => `Make ${route} the default route`,
  isMain: "This route is the default route of the story.",
  newRoute: "New route",
  newRouteName: "Route name",
  newRouteHint:
    "A new route starts with the stops of the default route. Remove the ones it should skip.",
  createRoute: "Create route",
  cancel: "Cancel",
  nameNeeded: "Give the route a name.",
  nameOneLine: "A route name is one line of text.",
  nameTaken: "Another route already has this name. Choose a different one.",
  noStopsToCopy: "Add a stop to the story before creating another route.",
  slidesOnly:
    "This story has one route, its slides in order. Create a named route to choose its stops.",
  noStory: "The story cannot be read, so its routes are not shown.",
  readOnly: "You can view this story but not change it.",
  created: (route: string) => `Created the route ${route}.`,
  addedStop: (title: string, route: string) => `Added ${title} to ${route}.`,
  removedStop: (title: string, route: string) =>
    `Removed ${title} from ${route}.`,
  markedOptional: (title: string) => `${title} is now optional.`,
  markedEssential: (title: string) => `${title} is now essential.`,
  madeMain: (route: string) => `${route} is now the default route.`,
  lastStop: "A route keeps at least one stop.",
  moveEarlier: (title: string) => `Move ${title} earlier on this route`,
  moveLater: (title: string) => `Move ${title} later on this route`,
  moved: (title: string, to: number, of: number) =>
    `Moved ${title} to stop ${to} of ${of}.`,
  routeStep: "Route step, no connection on the map",
  refused: (message: string) => message,
} as const;

export const CONNECTION_LABELS = {
  region: "Connection",
  kind: "Kind of connection",
  label: "Label",
  continue: "Continue",
  explore: "Explore",
  goto: "Go to",
  continueHint: "The next stop on the default route.",
  exploreHint: "A detour the audience may take and return from.",
  gotoHint: "A jump that does not return.",
  fromTo: (from: string, to: string) => `From ${from} to ${to}`,
  fromExit: (from: string) => `From ${from} to the section’s exit`,
  exploreNeedsLabel:
    "An Explore connection needs a label, so the audience knows what the detour offers. Add one to make it Explore.",
  labelOneLine: "A label is one line of text.",
  routeTransition:
    "This line shows the order of the route, not a connection. Move a stop to change it.",
  readOnly: "You can view this story but not change it.",
  none: "Select a connection on the map to edit it.",
  changedKind: (kind: string) => `The connection is now ${kind}.`,
  changedLabel: (label: string) => `The label is now ${label}.`,
  clearedLabel: "The label is removed.",
  remove: "Delete connection",
  removed: "Connection deleted.",
} as const;

// ---------------------------------------------------------------------------------------------
// Routes

export interface RouteRow {
  id: string;
  /** The route as an author reads it: its title; the default route without one is "Main". */
  name: string;
  main: boolean;
  /** A slides-only story's route, made by the compiler: its stops cannot be edited. */
  implicit: boolean;
  stops: number;
  audience: string | null;
}

export function routeRows(model: StudioModel): RouteRow[] {
  const story = model.story;
  if (!story) return [];
  return story.routes
    .filter((r): r is StoryRoute & { id: string } => Boolean(r.id))
    .map((route) => ({
      id: route.id,
      name: routeName(model, route),
      main: route.id === story.defaultRoute,
      implicit: Boolean(route.implicit),
      stops: route.stops.length,
      audience: route.audience ?? null,
    }));
}

export interface StopRow {
  id: string;
  title: string;
  optional: boolean;
}

export function stopRows(model: StudioModel, routeId: string): StopRow[] {
  const route = model.story?.routes.find((r) => r.id === routeId);
  if (!route) return [];
  const optional = new Set(route.optional);
  return route.stops.map((id) => ({
    id,
    title: titleOf(model, id),
    optional: optional.has(id),
  }));
}

export interface AddableScene {
  id: string;
  title: string;
}

/**
 * The places a route can still take as a stop: top-level scenes and sections not yet on it. A
 * scene that lives inside an owned section is reached through the section.
 */
export function addableStops(
  model: StudioModel,
  routeId: string,
): AddableScene[] {
  const story = model.story;
  const route = story?.routes.find((r) => r.id === routeId);
  if (!story || !route) return [];
  const taken = new Set(route.stops);
  const ids = [
    ...story.scenes.map((s) => s.id),
    ...story.sections.map((s) => s.id),
  ];
  return ids
    .filter((id): id is string => Boolean(id) && !taken.has(id!))
    .filter((id) => !model.parent[id])
    .map((id) => ({ id, title: titleOf(model, id) }));
}

export interface Plan {
  operations: (StoryOperation | AnyStoryOperation)[];
  /** The sentence announced after the change. */
  done: string;
}

/** A route name problem in plain words, or null when the name is usable. */
export function routeNameProblem(
  model: StudioModel,
  name: string,
): string | null {
  if (/[\r\n]/.test(name)) return ROUTE_LABELS.nameOneLine;
  const wanted = name.trim().toLowerCase();
  if (!wanted) return ROUTE_LABELS.nameNeeded;
  const taken = routeRows(model).some(
    (r) => r.name.trim().toLowerCase() === wanted,
  );
  return taken ? ROUTE_LABELS.nameTaken : null;
}

/** Creates a named route that starts with the main path's stops. */
export function newRoutePlan(
  text: string,
  model: StudioModel,
  name: string,
): Plan | string {
  const problem = routeNameProblem(model, name);
  if (problem) return problem;
  const stops = model.route?.stops ?? [];
  if (!stops.length) return ROUTE_LABELS.noStopsToCopy;
  const title = name.trim();
  return {
    operations: [
      { op: "createRoute", id: freshId(text, "rt-"), title, stops: [...stops] },
    ],
    done: ROUTE_LABELS.created(title),
  };
}

export function addStopPlan(
  model: StudioModel,
  routeId: string,
  stopId: string,
): Plan | null {
  const route = model.story?.routes.find((r) => r.id === routeId);
  if (!route) return null;
  return {
    operations: [{ op: "addStop", route: routeId, stop: stopId }],
    done: ROUTE_LABELS.addedStop(
      titleOf(model, stopId),
      routeName(model, route),
    ),
  };
}

export function removeStopPlan(
  model: StudioModel,
  routeId: string,
  stopId: string,
): Plan | string | null {
  const route = model.story?.routes.find((r) => r.id === routeId);
  if (!route) return null;
  if (route.stops.length <= 1) return ROUTE_LABELS.lastStop;
  return {
    operations: [{ op: "removeStop", route: routeId, stop: stopId }],
    done: ROUTE_LABELS.removedStop(
      titleOf(model, stopId),
      routeName(model, route),
    ),
  };
}

export function optionalPlan(
  model: StudioModel,
  routeId: string,
  stopId: string,
  optional: boolean,
): Plan {
  const title = titleOf(model, stopId);
  return {
    operations: [
      {
        op: optional ? "markStopOptional" : "markStopEssential",
        route: routeId,
        stop: stopId,
      },
    ],
    done: optional
      ? ROUTE_LABELS.markedOptional(title)
      : ROUTE_LABELS.markedEssential(title),
  };
}

export function mainPathPlan(model: StudioModel, routeId: string): Plan | null {
  const route = model.story?.routes.find((r) => r.id === routeId);
  if (!route) return null;
  return {
    operations: [{ op: "setDefaultRoute", route: routeId }],
    done: ROUTE_LABELS.madeMain(routeName(model, route)),
  };
}

// ---------------------------------------------------------------------------------------------
// Connections

export const MEANINGS: readonly StoryMeaning[] = [
  "continue",
  "explore",
  "goto",
];

export function meaningName(meaning: StoryMeaning): string {
  return CONNECTION_LABELS[meaning];
}

export interface ConnectionView {
  connection: StoryConnection & { id: string; meaning: StoryMeaning };
  from: string;
  /** The end as an author reads it. */
  sentence: string;
}

/** The connection a selection names, or null (a scene, a route-only transition, nothing). */
export function connectionView(
  model: StudioModel,
  selection: string | null,
): ConnectionView | null {
  const found = selection
    ? model.story?.connections.find((c) => c.id === selection)
    : null;
  if (!found || !found.id || !found.meaning) return null;
  const connection = found as ConnectionView["connection"];
  const from = titleOf(model, connection.from ?? "");
  return {
    connection,
    from,
    sentence: connection.to
      ? CONNECTION_LABELS.fromTo(from, titleOf(model, connection.to))
      : CONNECTION_LABELS.fromExit(from),
  };
}

/** A selection naming a route-only transition (a line of the route that is no connection). */
export const isRouteTransition = (selection: string | null): boolean =>
  Boolean(selection && /^route:.+>.+$/.test(selection));

/** A label problem in plain words for a connection of this kind, or null. */
export function labelProblem(
  meaning: StoryMeaning,
  label: string,
): string | null {
  if (/[\r\n]/.test(label)) return CONNECTION_LABELS.labelOneLine;
  if (meaning === "explore" && !label.trim())
    return CONNECTION_LABELS.exploreNeedsLabel;
  return null;
}

/**
 * The edit that gives a connection a kind and a label, as operations, or the problem in plain
 * words. A change of kind to Explore carries the label, so the story never holds an Explore
 * connection without one.
 */
export function connectionPlan(
  view: ConnectionView,
  next: { meaning: StoryMeaning; label: string },
): Plan | string | null {
  const { connection } = view;
  const label = next.label.trim();
  const problem = labelProblem(next.meaning, label);
  if (problem) return problem;
  const operations: StoryOperation[] = [];
  let done: string = "";
  if (next.meaning !== connection.meaning) {
    operations.push({
      op: "setConnectionMeaning",
      id: connection.id,
      meaning: next.meaning,
    });
    done = CONNECTION_LABELS.changedKind(meaningName(next.meaning));
  }
  if (label !== (connection.label ?? "")) {
    operations.push({
      op: "relabelConnection",
      id: connection.id,
      label: label || null,
    });
    done = label
      ? CONNECTION_LABELS.changedLabel(label)
      : CONNECTION_LABELS.clearedLabel;
  }
  return operations.length ? { operations, done } : null;
}

/**
 * Moves a stop one place earlier (`by` -1) or later (+1) on its route; null at the ends. Given the
 * story's `text`, the move writes what a map drop writes (map round 2, M2): on the default route
 * the main line's continues follow the new order (`followMainLine`), so the line stays labelled
 * and solid whichever control moved the scene; another route changes only its stops.
 */
export function moveStopPlan(
  model: StudioModel,
  routeId: string,
  stopId: string,
  by: -1 | 1,
  text?: string,
): Plan | null {
  const route = model.story?.routes.find((r) => r.id === routeId);
  const from = route?.stops.indexOf(stopId) ?? -1;
  const to = from + by;
  if (!route || from < 0 || to < 0 || to >= route.stops.length) return null;
  const move: AnyStoryOperation[] = [
    { op: "moveStop", route: routeId, stop: stopId, to },
  ];
  return {
    operations: text === undefined ? move : followMainLine(text, move),
    done: ROUTE_LABELS.moved(
      titleOf(model, stopId),
      to + 1,
      route.stops.length,
    ),
  };
}

/**
 * The adjacent stop pairs of a route with no connection between them: the line the map draws
 * for them is a route-only transition. Index i is the step from stop i to stop i + 1.
 */
export function routeOnlySteps(
  model: StudioModel,
  routeId: string,
): ReadonlySet<number> {
  const story = model.story;
  const route = story?.routes.find((r) => r.id === routeId);
  const out = new Set<number>();
  if (!story || !route) return out;
  for (let i = 0; i + 1 < route.stops.length; i += 1) {
    const a = route.stops[i];
    const b = route.stops[i + 1];
    if (!story.connections.some((c) => c.from === a && c.to === b)) out.add(i);
  }
  return out;
}
