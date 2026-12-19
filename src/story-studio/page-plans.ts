/**
 * DG-361: the story page's edits on its route map, React free. Each function turns one page
 * gesture into a plan (the story operations to run, as one studio apply and so one Undo, and the
 * sentence announced afterwards) or a plain-words reason it cannot be done. Every operation is an
 * existing story operation (src/spec/story-ops), so the page and `story` (verb write) write the same bytes.
 *
 * The page's columns are the routes' top-level stops in the merged order (`route-order.ts`): a
 * position on a route is "after the route's stops that sit in earlier columns". A change to the
 * main route's stops runs through `followMainLine`, so its continues follow as on the story map.
 */
import type {
  StoryRoute,
  StorySceneType,
} from "../../server/managed/story-envelope.mjs";
import type { AnyStoryOperation } from "../spec/story-ops/dispatch";
import {
  mergeRouteOrder,
  storyWideMove,
  type OrderRoute,
} from "../story-player/explore/route-order";
import { followMainLine } from "./map-drop";
import { ROUTE_LABELS, type Plan } from "./route-model";
import { freshId, routeName, titleOf, type StudioModel } from "./studio-model";

export const PAGE_PLAN_LABELS = {
  newRoute: "New route",
  copyOf: (title: string) => `${title} copy`,
  numbered: (title: string, n: number) => `${title} ${n}`,
  createdBlank: (route: string) => `Created the route ${route}.`,
  copied: (route: string, from: string) =>
    `Created the route ${route}, a copy of ${from}.`,
  noScene: "Add a scene first: a route needs at least one scene.",
  notAStop: "Only a scene of this story's own can be a stop here.",
  onRoute: (title: string, route: string) => `${title} is already on ${route}.`,
  onlyStop: (title: string, route: string) =>
    `${title} is the only stop of ${route}. A route keeps at least one stop.`,
  movedEarlier: (title: string, neighbour: string) =>
    `Moved ${title} before ${neighbour}.`,
  movedLater: (title: string, neighbour: string) =>
    `Moved ${title} after ${neighbour}.`,
  detourAdded: (from: string, to: string) =>
    `Added a detour from ${from} to ${to}.`,
  detourSelf: "A detour leads to another scene.",
  audienceSet: (route: string, audience: string) =>
    `${route} is now for ${audience}.`,
  audienceCleared: (route: string) => `${route} no longer names an audience.`,
} as const;

const routeOf = (model: StudioModel, id: string): StoryRoute | null =>
  model.story?.routes.find((r) => r.id === id) ?? null;

/** The routes as the merge reads them: the default flagged. */
export function orderRoutes(model: StudioModel): OrderRoute[] {
  const story = model.story;
  if (!story) return [];
  return story.routes.flatMap((r) =>
    r.id
      ? [{ id: r.id, default: r.id === story.defaultRoute, stops: r.stops }]
      : [],
  );
}

/** The top-level place a scene or section belongs to: itself, or its outermost owned section. */
export function topLevelOf(model: StudioModel, key: string): string {
  let at = key;
  const seen = new Set<string>();
  while (model.parent[at] && !seen.has(at)) {
    seen.add(at);
    at = model.parent[at]!;
  }
  return at;
}

/** Whether a column may be a stop: a top-level scene or section the story itself names. */
export function canStop(model: StudioModel, key: string): boolean {
  const story = model.story;
  if (!story || model.parent[key]) return false;
  return (
    story.scenes.some((s) => s.id === key) ||
    story.sections.some((s) => s.id === key)
  );
}

/** Whether a route only exists implicitly (a slides-only story): its stops are the slides. */
const implicit = (route: StoryRoute) => Boolean(route.implicit);

/** Runs the plan's operations through `followMainLine` when the story text is known. */
const following = (text: string, operations: AnyStoryOperation[]) =>
  followMainLine(text, operations);

/**
 * Adds `key` to `routeId` at the position of its column: after the route's stops in `before`
 * (the top-level places of the columns left of it).
 */
export function addStopAtPlan(
  text: string,
  model: StudioModel,
  routeId: string,
  key: string,
  before: ReadonlySet<string>,
): Plan | string | null {
  const route = routeOf(model, routeId);
  if (!route || implicit(route)) return null;
  if (!canStop(model, key)) return PAGE_PLAN_LABELS.notAStop;
  if (route.stops.includes(key))
    return PAGE_PLAN_LABELS.onRoute(
      titleOf(model, key),
      routeName(model, route),
    );
  const at = route.stops.filter((stop) => before.has(stop)).length;
  return {
    operations: following(text, [
      { op: "addStop", route: routeId, stop: key, at },
    ]),
    done: ROUTE_LABELS.addedStop(titleOf(model, key), routeName(model, route)),
  };
}

/** A scene or section of this story the Add stop dialog offers to put on a route (DG-612). */
export interface ExistingStop {
  readonly id: string;
  readonly title: string;
  /** The scene's type, or "section" for a section, for its picture's fallback mark. */
  readonly type: StorySceneType | "section";
  /** The names of the routes it is already on, in the story's order. */
  readonly routes: readonly string[];
}

/** The route the Add stop dialog adds to: the named one, else the story's default. */
const insertRouteOf = (
  model: StudioModel,
  routeId: string | null,
): StoryRoute | null =>
  (routeId ? routeOf(model, routeId) : null) ?? model.route ?? null;

/**
 * DG-612: the story's own top-level scenes and sections that are not on the route yet, in story
 * order, each with the routes it is already on. Reuse is the point of routes: the same scene told
 * again in another order. An implicit route (a slides-only story) takes every slide already.
 */
export function existingStops(
  model: StudioModel,
  routeId: string | null,
): ExistingStop[] {
  const story = model.story;
  const route = insertRouteOf(model, routeId);
  if (!story || !route?.id || implicit(route)) return [];
  const taken = new Set(route.stops);
  const named = story.routes.filter((r) => r.id && !implicit(r));
  const onRoutes = (id: string) =>
    named.filter((r) => r.stops.includes(id)).map((r) => routeName(model, r));
  const entries: ExistingStop[] = [
    ...story.scenes.flatMap((s) => (s.id ? [{ id: s.id, type: s.type }] : [])),
    ...story.sections.flatMap((s) =>
      s.id ? [{ id: s.id, type: "section" as const }] : [],
    ),
  ]
    .filter(({ id }) => !taken.has(id) && canStop(model, id))
    .map(({ id, type }) => ({
      id,
      type,
      title: titleOf(model, id),
      routes: onRoutes(id),
    }));
  return entries;
}

/**
 * DG-612: the plan that puts an existing scene on the route at the dialog's insertion point: right
 * after `at.after` (or its top-level section) when the route holds it, first when `after` is null,
 * else at the route's end. The main route's continues follow, as for every stop change.
 */
export function existingStopPlan(
  text: string,
  model: StudioModel,
  at: { after: string | null; route: string | null },
  key: string,
): Plan | string | null {
  const route = insertRouteOf(model, at.route);
  if (!route?.id || implicit(route)) return null;
  if (!canStop(model, key)) return PAGE_PLAN_LABELS.notAStop;
  if (route.stops.includes(key))
    return PAGE_PLAN_LABELS.onRoute(
      titleOf(model, key),
      routeName(model, route),
    );
  const after =
    at.after === null ? -1 : route.stops.indexOf(topLevelOf(model, at.after));
  const position =
    at.after === null ? { at: 0 } : after >= 0 ? { at: after + 1 } : {};
  return {
    operations: following(text, [
      { op: "addStop", route: route.id, stop: key, ...position },
    ]),
    done: ROUTE_LABELS.addedStop(titleOf(model, key), routeName(model, route)),
  };
}

/** Takes `key` off `routeId`; a route's only stop stays. */
export function removeStopAtPlan(
  text: string,
  model: StudioModel,
  routeId: string,
  key: string,
): Plan | string | null {
  const route = routeOf(model, routeId);
  if (!route || implicit(route) || !route.stops.includes(key)) return null;
  if (route.stops.length <= 1)
    return PAGE_PLAN_LABELS.onlyStop(
      titleOf(model, key),
      routeName(model, route),
    );
  return {
    operations: following(text, [
      { op: "removeStop", route: routeId, stop: key },
    ]),
    done: ROUTE_LABELS.removedStop(
      titleOf(model, key),
      routeName(model, route),
    ),
  };
}

/** `base`, or `base 2`, `base 3` … : the first title no route has (compared case-blind). */
export function uniqueRouteTitle(model: StudioModel, base: string): string {
  const taken = new Set(
    (model.story?.routes ?? []).map((r) =>
      routeName(model, r).trim().toLowerCase(),
    ),
  );
  for (const r of model.story?.routes ?? [])
    if (r.title) taken.add(r.title.trim().toLowerCase());
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n += 1) {
    const title = PAGE_PLAN_LABELS.numbered(base, n);
    if (!taken.has(title.toLowerCase())) return title;
  }
}

/**
 * New route, Blank (owner decision 2026-11-19): one stop, the main route's first. The id is
 * returned so the page can open the new route's name field.
 */
export function blankRoutePlan(
  text: string,
  model: StudioModel,
): (Plan & { route: string }) | string {
  const first = model.route?.stops[0];
  if (!first) return PAGE_PLAN_LABELS.noScene;
  const id = freshId(text, "rt-");
  const title = uniqueRouteTitle(model, PAGE_PLAN_LABELS.newRoute);
  return {
    route: id,
    operations: [{ op: "createRoute", id, title, stops: [first] }],
    done: PAGE_PLAN_LABELS.createdBlank(title),
  };
}

/**
 * New route as a Copy of `sourceId`, and Duplicate: one `createRoute` with the source's stops,
 * optional stops and audience, titled "<source> copy" (numbered when taken).
 */
export function copyRoutePlan(
  text: string,
  model: StudioModel,
  sourceId: string,
): (Plan & { route: string }) | string | null {
  const source = routeOf(model, sourceId);
  if (!source) return null;
  if (!source.stops.length) return PAGE_PLAN_LABELS.noScene;
  const id = freshId(text, "rt-");
  const from = routeName(model, source);
  const title = uniqueRouteTitle(
    model,
    PAGE_PLAN_LABELS.copyOf(source.title?.trim() || from),
  );
  const optional = (source.optional ?? []).filter((s) =>
    source.stops.includes(s),
  );
  return {
    route: id,
    operations: [
      {
        op: "createRoute",
        id,
        title,
        stops: [...source.stops],
        ...(source.audience ? { audience: source.audience } : {}),
        ...(optional.length ? { optional } : {}),
      },
    ],
    done: PAGE_PLAN_LABELS.copied(title, from),
  };
}

/** Sets or removes a route's audience (`setRouteAudience`, contract 3.5.0). */
export function audiencePlan(
  model: StudioModel,
  routeId: string,
  audience: string | null,
): Plan | null {
  const route = routeOf(model, routeId);
  if (!route || implicit(route)) return null;
  const next = audience?.trim() || null;
  if ((route.audience ?? null) === next) return null;
  const name = routeName(model, route);
  return {
    operations: [{ op: "setRouteAudience", route: routeId, audience: next }],
    done: next
      ? PAGE_PLAN_LABELS.audienceSet(name, next)
      : PAGE_PLAN_LABELS.audienceCleared(name),
  };
}

/**
 * Story-wide Earlier (`by` -1) or Later (+1): the scene trades places with its neighbour in the
 * story order on every route that holds both side by side, as one batch of `moveStop`; null when
 * there is nothing to trade with.
 */
export function storyWidePlan(
  text: string,
  model: StudioModel,
  key: string,
  by: -1 | 1,
): Plan | null {
  const move = storyWideMove(orderRoutes(model), key, by);
  if (!move) return null;
  const title = titleOf(model, key);
  const neighbour = titleOf(model, move.neighbour);
  return {
    operations: following(
      text,
      move.moves.map((m) => ({
        op: "moveStop" as const,
        route: m.route,
        stop: m.stop,
        to: m.to,
      })),
    ),
    done:
      by < 0
        ? PAGE_PLAN_LABELS.movedEarlier(title, neighbour)
        : PAGE_PLAN_LABELS.movedLater(title, neighbour),
  };
}

/** The route `key` is the only stop of, which keeps the scene from being deleted; else null. */
export function onlyStopOf(model: StudioModel, key: string): StoryRoute | null {
  return (
    model.story?.routes.find(
      (r) => r.stops.length === 1 && r.stops[0] === key,
    ) ?? null
  );
}

/** A detour (an Explore connection) from `from` to `to`, labelled with the target's title. */
export function detourPlan(
  text: string,
  model: StudioModel,
  from: string,
  to: string,
): Plan | string | null {
  if (!model.story) return null;
  if (from === to) return PAGE_PLAN_LABELS.detourSelf;
  const target = titleOf(model, to);
  return {
    operations: [
      {
        op: "createConnection",
        id: freshId(text, "cn-"),
        from,
        to,
        meaning: "explore",
        label: target,
      },
    ],
    done: PAGE_PLAN_LABELS.detourAdded(titleOf(model, from), target),
  };
}

/**
 * Where "+" between two columns puts a new scene on `routeId`: after the route's stop drawn in the
 * nearest earlier column (`before`, the places left of the "+" in column order), or first on the
 * route. Drawn order, not route order: a route may hold a stop late that the main route draws
 * early, and "+" on the line inserts right after the scene it follows. Other routes pass by.
 */
export function gapInsertPoint(
  model: StudioModel,
  routeId: string,
  before: ReadonlySet<string>,
): { after: string | null; route: string } | null {
  const route = routeOf(model, routeId);
  if (!route) return null;
  const onRoute = new Set(route.stops);
  const nearest = [...before].filter((place) => onRoute.has(place)).at(-1);
  return { after: nearest ?? null, route: routeId };
}

/** The merged story order of the top-level stops (the page's columns, owned sections whole). */
export function storyOrder(model: StudioModel): readonly string[] {
  return mergeRouteOrder(orderRoutes(model)).order;
}
