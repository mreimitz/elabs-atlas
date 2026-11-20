/**
 * DG-361: the reader of the story page, React-free. The chosen route's line as a progress rail,
 * the words of the reader's controls and the ending's other routes.
 *
 * - The rail has one stop per scene of the route in reading order (linked sections expanded),
 *   each marked current, visited or not visited; the mark is in the stop's name, never only in
 *   its colour. On a detour the stop the reader left from is the current one.
 * - Explore relabels the controller's operations by what they do, not by their text: Continue
 *   names its destination ("Next: Architecture"), Continue main story becomes "Continue route:"
 *   and its destination. Present keeps the controller's own labels.
 * - A restricted scene (any placeholder status) has no title here: the rail, the controls and the
 *   ending call it "Content unavailable".
 */
import type { SceneKey, StoryManifest } from "../manifest";
import type { NavState, Navigator, Operation } from "../navigation";
import {
  EXPLORE_LABELS,
  defaultRouteOf,
  readerTitle,
  routeOrder,
} from "./explore-model";
import { ROUTE_MAP_LABELS } from "./route-map-model";
import { rankedRoutes } from "./route-order";
import { plainSlideText } from "../../../server/managed/story-slide-name.mjs";

export const READER_LABELS = {
  rail: "Your place on this route",
  current: "current",
  visited: "visited",
  notVisited: "not visited",
  railStop: (n: number, total: number, title: string, mark: string) =>
    `Go to stop ${n} of ${total}: ${title}, ${mark}`,
  next: (title: string) => `Next: ${title}`,
  continueRoute: (title: string) => `Continue route: ${title}`,
  leftAt: (title: string) => `Detour from ${title}`,
  otherRoutes: "Other routes",
  unseen: (n: number, names: string) =>
    `${EXPLORE_LABELS.sceneCount(n)} you have not seen: ${names}`,
  allSeen: "You have seen every scene on this route",
  start: "Start",
  replay: "Replay",
  startRoute: (title: string) => `Start ${title}`,
  replayRoute: (title: string) => `Replay ${title}`,
  detours: "Detours you have not opened",
} as const;

export type RailMark = "current" | "visited" | "not-visited";

export interface RailStop {
  readonly key: SceneKey;
  /** 1-based place on the route. */
  readonly position: number;
  /** Null for a restricted scene. */
  readonly title: string | null;
  readonly mark: RailMark;
  /** The stop's accessible name: where it is, its title (or the placeholder) and its mark. */
  readonly label: string;
}

export interface RailModel {
  readonly route: string;
  readonly stops: readonly RailStop[];
  /** Index of the current stop (on a detour, the stop the reader left from); null off the route. */
  readonly at: number | null;
  /** The title of the stop a detour left from, or null on the route. */
  readonly detourFrom: string | null;
}

const MARK_WORD: Readonly<Record<RailMark, string>> = {
  current: READER_LABELS.current,
  visited: READER_LABELS.visited,
  "not-visited": READER_LABELS.notVisited,
};

/** The progress rail of the reader's route, or null when the route has no stops. */
export function railModel(
  manifest: StoryManifest,
  nav: Navigator,
  state: NavState,
  visited: ReadonlySet<SceneKey>,
): RailModel | null {
  const route = manifest.routes.find((r) => r.id === state.route);
  const order = routeOrder(manifest, route ?? null);
  if (!route || !order.length) return null;
  const origin = state.stack[0]?.origin ?? null;
  const here = origin ?? state.node;
  const index = order.indexOf(here);
  const at = index >= 0 ? index : null;
  const stops = order.map((key, n): RailStop => {
    const restricted = nav.isPlaceholder(key);
    const shown = readerTitle(manifest, nav, key);
    const mark: RailMark =
      n === at ? "current" : visited.has(key) ? "visited" : "not-visited";
    return {
      key,
      position: n + 1,
      title: restricted ? null : shown,
      mark,
      label: READER_LABELS.railStop(
        n + 1,
        order.length,
        shown,
        MARK_WORD[mark],
      ),
    };
  });
  return {
    route: route.id,
    stops,
    at,
    detourFrom:
      origin && at != null ? readerTitle(manifest, nav, origin) : null,
  };
}

/**
 * The reader's controls with Explore's words: Continue to a scene names it ("Next: …"), and
 * Continue main story names where it leads ("Continue route: …"). Every other operation, a
 * reveal, a section finish and a Return keep the controller's label (they already say where).
 */
export function readerOperations(
  manifest: StoryManifest,
  nav: Navigator,
  state: NavState,
): readonly Operation[] {
  const step = nav.successor(state);
  return nav.available(state).map((op) => {
    if (op.op === "continue" && step.kind === "scene" && step.to)
      return {
        ...op,
        label: READER_LABELS.next(readerTitle(manifest, nav, step.to)),
      };
    if (op.op === "continue-main") {
      const to = continueRouteTarget(nav, state);
      return to
        ? {
            ...op,
            label: READER_LABELS.continueRoute(readerTitle(manifest, nav, to)),
          }
        : op;
    }
    return op;
  });
}

/** Where Continue route leads from a detour: the scene after the stop the reader left from. */
export function continueRouteTarget(
  nav: Navigator,
  state: NavState,
): SceneKey | null {
  const outer = state.stack[0];
  if (!outer) return null;
  const step = nav.successor(
    {
      ...state,
      node: outer.origin,
      beat: outer.beat,
      routeIndex: outer.routeIndex,
      stack: [],
    },
    { skipBeats: true },
  );
  return step.kind === "end" ? outer.origin : (step.to ?? outer.origin);
}

export interface OtherRoute {
  readonly id: string;
  readonly title: string;
  readonly scenes: number;
  /** Scenes of the route not seen in this tab, in reading order. */
  readonly unseen: readonly SceneKey[];
  /** "2 scenes you have not seen: A and B", or that every scene was seen. */
  readonly summary: string;
  readonly action: "start" | "replay";
}

const NAMED = 3;

/** The routes other than the reader's, each with the scenes not seen yet in this tab. */
export function otherRoutes(
  manifest: StoryManifest,
  nav: Navigator,
  route: string | null,
  visited: ReadonlySet<SceneKey>,
): readonly OtherRoute[] {
  const main = defaultRouteOf(manifest);
  return rankedRoutes(
    manifest.routes
      .filter((r) => r.stops.length && r.id !== route)
      .map((r) => ({ ...r, default: r.id === main?.id })),
  ).map((r) => {
    const order = routeOrder(
      manifest,
      manifest.routes.find((x) => x.id === r.id) ?? null,
    );
    const unseen = order.filter((key) => !visited.has(key));
    const names = unseen.map((key) => readerTitle(manifest, nav, key));
    const listed =
      names.length > NAMED
        ? `${names.slice(0, NAMED).join(", ")} ${EXPLORE_LABELS.moreScenes(names.length - NAMED)}`
        : names.length > 1
          ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
          : (names[0] ?? "");
    return {
      id: r.id,
      title: plainSlideText(r.title) || ROUTE_MAP_LABELS.untitledRoute,
      scenes: order.length,
      unseen,
      summary: unseen.length
        ? READER_LABELS.unseen(unseen.length, listed)
        : READER_LABELS.allSeen,
      action: unseen.length ? "start" : "replay",
    };
  });
}
