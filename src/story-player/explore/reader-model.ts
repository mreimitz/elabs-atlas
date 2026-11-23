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
import type { Detour, NavState, Navigator, Operation } from "../navigation";
import { detourName } from "../chrome/pad-model";
import {
  EXPLORE_LABELS,
  defaultRouteOf,
  placeholderPanel,
  positionModel,
  readerTitle,
  routeOf,
  routeOrder,
  safeHref,
  type ExploreNextAction,
  type ExploreStoryInfo,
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
  /** DG-412 (target-20, -22): the stop's detours, one dot each under its station. */
  readonly detours: number;
  /** The index of the detour open now among this stop's detours, or -1 (its dot is filled). */
  readonly openDetour: number;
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
  const open = origin !== null ? nav.directions(state).detour : -1;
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
      detours: detourCount(manifest, key),
      openDetour: n === at && origin !== null ? open : -1,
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

/** DG-412: the reader's words (RS-32 v2 `player.html`, target-20, -22, -23). */
export const READER_LINE_LABELS = {
  place: (route: string, n: number, of: number) => `${route} · ${n} of ${of}`,
  placeInDetour: (route: string, from: number) =>
    `${route} · detour from ${from}`,
  position: (n: number, of: number) => `${n} of ${of}`,
  detourFrom: (n: number) => `detour from ${n}`,
  thisRoute: "this route",
  detoursHere: (n: number) =>
    n === 1 ? "Detour from here" : "Detours from here",
  endOf: (route: string) => `End of ${route}.`,
  endRest: "The other routes are on the story page.",
  inDetour: (n: number) => `Detour from scene ${n}.`,
} as const;

/** A scene's detours: its `explore` connections, one dot each on the route line. */
export function detourCount(manifest: StoryManifest, key: SceneKey): number {
  let n = 0;
  for (const c of manifest.connections)
    if (c.from === key && c.meaning === "explore") n++;
  return n;
}

/** The reader's place in the bar: the section (when the scene sits in one), the route, where. */
export interface ReaderPlace {
  /** The section holding the scene shown, or null outside one. */
  readonly section: string | null;
  readonly route: string;
  readonly position: string;
}

/**
 * The section that holds `key`: the innermost shared (linked) section, else the story's own
 * section (`info.groups`, DG-411) that lists it; null outside any.
 */
export function sectionTitleOf(
  manifest: StoryManifest,
  state: NavState,
  info: ExploreStoryInfo = {},
): string | null {
  const shared = positionModel(manifest, state).sectionTitle;
  if (shared) return shared;
  const own = info.groups?.find((group) => group.scenes.includes(state.node));
  return (own && plainSlideText(own.title)) || null;
}

/**
 * The reader's place, in the document bar after the title: the section the scene sits in (owner
 * ruling 2026-11-22: named in the place, no line of its own), the route and the position on it
 * ("Full walkthrough", "4 of 9"), or the stop a detour left from ("detour from 4"). Null for a
 * scene opened on its own (no route).
 */
export function readerPlace(
  manifest: StoryManifest,
  state: NavState,
  alone: boolean,
  info: ExploreStoryInfo = {},
): ReaderPlace | null {
  if (alone) return null;
  const route = routeOf(manifest, state.route);
  const order = routeOrder(manifest, route);
  const origin = state.stack[0]?.origin ?? null;
  const index = order.indexOf(origin ?? state.node);
  const title =
    positionModel(manifest, state).routeTitle ?? READER_LINE_LABELS.thisRoute;
  return {
    section: sectionTitleOf(manifest, state, info),
    route: title,
    position:
      index < 0
        ? EXPLORE_LABELS.optionalDetail
        : origin !== null
          ? READER_LINE_LABELS.detourFrom(index + 1)
          : READER_LINE_LABELS.position(index + 1, order.length),
  };
}

export type ToldKind =
  "notice" | "end" | "detour" | "unavailable" | "explanation";

/** What readers are told about the place: one line under the scene, a bold lead first. */
export interface ToldLine {
  readonly kind: ToldKind;
  readonly lead: string | null;
  readonly text: string;
  /**
   * The route's end only (owner ruling 2026-11-22, target-23): the route's authored takeaway and
   * next action, told in the same line between its lead and its text; no card of their own.
   */
  readonly takeaway?: string | null;
  readonly nextAction?: ExploreNextAction | null;
}

/**
 * The one line under the scene (README "Reading" 4): a notice of the last move first, then the
 * route's end (target-23, with the route's takeaway and next action when the author wrote them),
 * the detour shown (target-22), an unreadable scene's fallback, else the scene's explanation;
 * null when there is nothing to say.
 */
export function toldLine(
  manifest: StoryManifest,
  nav: Navigator,
  state: NavState,
  alone: boolean,
  info: ExploreStoryInfo = {},
): ToldLine | null {
  const notice = state.notice?.message?.trim();
  if (notice) return { kind: "notice", lead: null, text: notice };
  const d = alone ? null : nav.directions(state);
  if (d && d.next.kind === "end") {
    const route = positionModel(manifest, state).routeTitle;
    const authored = (state.route && info.routes?.[state.route]) || {};
    const action = authored.nextAction;
    const label = action?.label.trim();
    const href = safeHref(action?.href);
    return {
      kind: "end",
      lead: READER_LINE_LABELS.endOf(route ?? READER_LINE_LABELS.thisRoute),
      text: READER_LINE_LABELS.endRest,
      takeaway: authored.takeaway?.trim() || null,
      nextAction: label ? { label, ...(href ? { href } : {}) } : null,
    };
  }
  if (d && d.detour >= 0) {
    const shown = d.detours[d.detour];
    const order = routeOrder(manifest, routeOf(manifest, state.route));
    const from = order.indexOf(d.anchor);
    return {
      kind: "detour",
      lead: from >= 0 ? READER_LINE_LABELS.inDetour(from + 1) : null,
      text: shown ? detourName(shown) : readerTitle(manifest, nav, state.node),
    };
  }
  if (nav.isPlaceholder(state.node)) {
    const fallback = placeholderPanel(manifest, state.node)?.fallback;
    return fallback
      ? { kind: "unavailable", lead: null, text: fallback }
      : null;
  }
  const scene = manifest.scenes.find((s) => s.id === state.node);
  const explanation =
    scene && "explanation" in scene ? scene.explanation?.trim() : "";
  return explanation
    ? { kind: "explanation", lead: null, text: explanation }
    : null;
}

/** The detours of the scene shown, for the line under it; none inside a detour or alone. */
export function detoursHere(
  nav: Navigator,
  state: NavState,
  alone: boolean,
): readonly Detour[] {
  if (alone) return [];
  const d = nav.directions(state);
  return d.detour >= 0 ? [] : d.detours;
}
