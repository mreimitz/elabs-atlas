/**
 * DG-292 Explore: the React-free view models of the opening, the scene's reading panel, the map
 * and the route ending. Every value is read from the session manifest (DG-288), the navigation
 * controller (DG-289) and the author's reading texts (`ExploreStoryInfo`); nothing here compiles
 * or resolves a story, and nothing reads presenter notes.
 *
 * - Opening: title, promise, audience, the main route's scene count (owner 2026-11-19: stories
 *   carry no per-scene time, so the page counts scenes and shows no minutes), one entrance per
 *   named route and per readable top-level section; no route: the empty state.
 * - Position: "3 of 8 on this route" on a route stop; off the route (a detour, a scene reached
 *   only by Explore or Go to) "Optional detail", never a count of the whole graph (concept §9).
 * - Map: the current route's stops in order, a shared section as a group (collapsed by
 *   default), each scene's Explore and Go to connections with a glyph, then every other scene.
 *   Visited, current and not visited are marked by icon and text, never colour alone; an
 *   unreadable scene is listed as "Content unavailable", never by title.
 * - Ending: at the end of a route, the route's takeaway and next action, and the optional topics
 *   of the route the reader has not opened.
 */
import { plainSlideText } from "../../../server/managed/story-slide-name.mjs";
import type {
  ManifestConnection,
  ManifestRoute,
  PlaceholderStatus,
  ReadableSection,
  SceneKey,
  SceneType,
  StoryManifest,
} from "../manifest";
import { isPlaceholder } from "../manifest";
import {
  MAX_INSTANCE_DEPTH,
  UNAVAILABLE_TITLE,
  type NavState,
  type Navigator,
} from "../navigation";

/** The author's reading texts the manifest does not carry (see the item's open data gap). */
export interface ExploreRouteInfo {
  /** Who the route is for (the envelope's route `audience`). */
  readonly audience?: string;
  /** DG-411: the stops a presenter may skip (the envelope's route `optional`). */
  readonly optional?: readonly SceneKey[];
  /** What the reader should remember at the end of this route. */
  readonly takeaway?: string;
  /** The next action the author offers at the end of this route. */
  readonly nextAction?: ExploreNextAction;
}

export interface ExploreNextAction {
  readonly label: string;
  /** An `https:` address or a same-origin path; anything else is shown as text only. */
  readonly href?: string;
}

/** DG-411: the title block's facts, read from the document record (never from the story text). */
export interface StoryByline {
  /** The owner's display name. */
  readonly owner?: string;
  /** When the shown revision was saved (ISO 8601). */
  readonly updated?: string;
  /** The document's name: the title a story whose title is still a template token falls back to. */
  readonly documentName?: string;
}

/** DG-411: one of the story's own sections, in authored order, for the Scenes tab. */
export interface SceneGroupInfo {
  /** The section's id, when the page edits: two sections may share a title. */
  readonly id?: string;
  readonly title: string;
  readonly scenes: readonly SceneKey[];
}

/** A section of the authored story, as far as the Scenes tab reads it. */
interface AuthoredSection {
  readonly kind: string;
  readonly id?: string | null;
  readonly title?: string | null;
  readonly scenes?: readonly SceneKey[];
  readonly details?: readonly SceneKey[];
}

/**
 * DG-411: the story's own (owned, titled) sections as the Scenes tab groups them, in reading and
 * in Edit alike. Each keeps its id, so two sections that share a title stay two groups.
 */
export function ownSceneGroups(
  sections: readonly AuthoredSection[],
): SceneGroupInfo[] {
  return sections.flatMap((section) =>
    section.kind === "owned" && section.title
      ? [
          {
            ...(section.id ? { id: section.id } : {}),
            title: section.title,
            scenes: [...(section.scenes ?? []), ...(section.details ?? [])],
          },
        ]
      : [],
  );
}

export interface ExploreStoryInfo extends StoryByline {
  /** DG-411: the story's own (owned) sections; linked sections come from the manifest. */
  readonly groups?: readonly SceneGroupInfo[];
  /** The one-paragraph promise of the opening. */
  readonly promise?: string;
  /** Per route id. */
  readonly routes?: Readonly<Record<string, ExploreRouteInfo>>;
  /** DG-360: the authored cover scene; unknown or unreadable falls back to the main route's first. */
  readonly cover?: SceneKey;
}

export const EXPLORE_LABELS = {
  start: "Start",
  routes: "Routes",
  sections: "Sections",
  mainRoute: "Main route",
  startRoute: "Start this route",
  openSection: "Open this section",
  sceneCount: (n: number) => (n === 1 ? "1 scene" : `${n} scenes`),
  moreScenes: (n: number) => (n === 1 ? "and 1 more" : `and ${n} more`),
  coverOf: (title: string) => `Opening scene: ${title}`,
  restricted: "Content unavailable",
  empty: "This story has no route yet",
  emptyHint: "A route gives this story its reading order.",
  openInStudio: "Edit story",
  optionalDetail: "Optional detail",
  section: "Section",
  map: "Story map",
  mapHelp:
    "Presenter notes are not shown while you explore. Anyone who can read this story can see them in Present; leaving them out here is a reading mode, not a secret.",
  otherScenes: "Other scenes",
  current: "Current",
  visited: "Visited",
  notVisited: "Not visited",
  overview: "Storyline",
  endOfRoute: "End of this route",
  takeaway: "Takeaway",
  nextAction: "Next",
  notVisitedTopics: "Detours you have not opened",
  backToOpening: "Back to Storyline",
  backToStory: "Back to story",
  scenes: "Scenes",
  storyEyebrow: "Story",
  routeCardHelp: "Open the story map of this route",
  showExplanation: "Show explanation",
  hideExplanation: "Hide explanation",
  explanation: "Explanation",
  fullScreen: "Full screen",
  closeFullScreen: "Close full screen",
  connection: { continue: "Continues to", explore: "Explore", goto: "Go to" },
} as const;

/** The map glyph of each connection meaning (shown beside its text, never alone). */
export const MEANING_GLYPH: Readonly<
  Record<ManifestConnection["meaning"], string>
> = {
  continue: "→",
  explore: "↳",
  goto: "⇢",
};

/**
 * What an unreadable scene is called wherever its title would stand: the controller's
 * "Content unavailable" for every status, as everywhere else in Atlas (owner decision
 * 2026-11-06). No surface names the status.
 */
export function placeholderLabel(_status?: PlaceholderStatus | string): string {
  return UNAVAILABLE_TITLE;
}

export function routeOf(
  manifest: StoryManifest,
  id: string | null | undefined,
): ManifestRoute | null {
  return manifest.routes.find((r) => r.id === id) ?? null;
}

export function defaultRouteOf(manifest: StoryManifest): ManifestRoute | null {
  return manifest.routes.find((r) => r.default) ?? manifest.routes[0] ?? null;
}

function readableSections(manifest: StoryManifest) {
  const map = new Map<SceneKey, ReadableSection>();
  for (const s of manifest.sections)
    if (!isPlaceholder(s) && s.scenes.length) map.set(s.id, s);
  return map;
}

/*
 * `entryKey` and `routeOrder` deliberately duplicate the controller's private `entryOf` and
 * `defaultRouteOrder` (navigation.ts): Explore needs the order of any route, not only the
 * default one, and navigation.ts is not Explore's to edit. Remove both once navigation exports
 * `entryOf` and a route-parameterised `routeOrder(manifest, route)`.
 */

/** The scene a key opens at: a linked instance opens at its first scene (DG-289 `entryOf`). */
export function entryKey(manifest: StoryManifest, key: SceneKey): SceneKey {
  const sections = readableSections(manifest);
  let at = key;
  for (let n = 0; n < 64; n++) {
    const first = sections.get(at)?.scenes[0];
    if (first === undefined) return at;
    at = first;
  }
  return at;
}

const NO_STOPS: readonly SceneKey[] = Object.freeze([]);
/** Route orders per manifest and route object; a new manifest (a recheck) starts afresh. */
const routeOrders = new WeakMap<
  StoryManifest,
  WeakMap<ManifestRoute, readonly SceneKey[]>
>();

/** A route's scene keys in reading order, every linked instance expanded (as the handout does). */
export function routeOrder(
  manifest: StoryManifest,
  route: ManifestRoute | null,
): readonly SceneKey[] {
  if (!route) return NO_STOPS;
  let byRoute = routeOrders.get(manifest);
  if (!byRoute) routeOrders.set(manifest, (byRoute = new WeakMap()));
  const cached = byRoute.get(route);
  if (cached) return cached;
  const sections = readableSections(manifest);
  const out: SceneKey[] = [];
  const expand = (key: SceneKey, depth: number) => {
    const inst = sections.get(key);
    if (inst && depth <= MAX_INSTANCE_DEPTH)
      for (const member of inst.scenes) expand(member, depth + 1);
    else out.push(key);
  };
  for (const stop of route.stops) expand(stop, 1);
  const order = Object.freeze(out);
  byRoute.set(route, order);
  return order;
}

/** Status of an unreadable key (scene or section), or null when it is readable. */
export function placeholderStatus(
  manifest: StoryManifest,
  key: SceneKey,
): PlaceholderStatus | null {
  const entry =
    manifest.scenes.find((s) => s.id === key) ??
    manifest.sections.find((s) => s.id === key);
  if (!entry) return "missing";
  return isPlaceholder(entry) ? entry.status : null;
}

/**
 * The reading panel of an unreadable scene: "Content unavailable" and the author's fallback,
 * identical for every status (DG-288; the same as the stage's placeholder card). Null for a
 * readable key.
 */
export function placeholderPanel(
  manifest: StoryManifest,
  key: SceneKey,
): { readonly title: string; readonly fallback: string | null } | null {
  const scene = manifest.scenes.find((s) => s.id === key);
  if (scene && !isPlaceholder(scene)) return null;
  const fallback = scene && isPlaceholder(scene) ? scene.fallback.trim() : "";
  return { title: UNAVAILABLE_TITLE, fallback: fallback || null };
}

/** The title a reader may see for a key, or the placeholder label. */
export function readerTitle(
  manifest: StoryManifest,
  nav: Navigator,
  key: SceneKey,
): string {
  const section = manifest.sections.find((s) => s.id === key);
  if (section && !isPlaceholder(section) && section.scenes.length)
    return plainSlideText(section.title);
  const status = nav.isPlaceholder(key)
    ? (placeholderStatus(manifest, key) ?? "missing")
    : null;
  return status ? placeholderLabel(status) : plainSlideText(nav.title(key));
}

/**
 * The scene an entrance's picture shows (its first scene). `title` is null for a scene the
 * reader may not read: the picture then is the service's placeholder and the plain card names
 * no title.
 */
export interface EntrancePreview {
  readonly key: SceneKey;
  readonly title: string | null;
  /** The scene's type (its glyph on the band's designed face); null with `title`. */
  readonly type: SceneType | null;
}

/** How many of a route's first scenes its outline face names. */
export const OUTLINE_STOPS = 3;

export interface StorylineScene extends EntrancePreview {
  readonly sectionTitle: string | null;
  /** DG-411: the scene's beat positions, only when it has more than one. */
  readonly steps?: number;
  readonly branches: readonly {
    id: string;
    key: SceneKey;
    label: string;
    meaning: "explore" | "goto";
  }[];
}

export interface RouteEntrance {
  readonly id: string;
  readonly preview: EntrancePreview | null;
  readonly title: string;
  readonly audience: string | null;
  readonly stops: number;
  readonly isDefault: boolean;
  /** Every route scene in order, including expanded linked sections. */
  readonly scenes: readonly StorylineScene[];
  /**
   * The titles of the route's first scenes (up to `OUTLINE_STOPS`; null for one the reader may
   * not read): the main route's band, whose first scene the opening's cover already shows.
   */
  readonly outline: readonly (string | null)[];
}

export interface SectionEntrance {
  readonly id: SceneKey;
  readonly title: string;
  readonly preview: EntrancePreview | null;
  /** The scenes reading the section takes, nested sections expanded. */
  readonly stops: number;
}

export interface OpeningModel {
  readonly title: string;
  readonly promise: string | null;
  readonly audience: string | null;
  /** The main route's scene count (linked sections expanded), 0 without one. */
  readonly stops: number;
  readonly empty: boolean;
  /** The opening's cover: the authored cover scene when readable, else the main route's first scene. */
  readonly cover: EntrancePreview | null;
  readonly routes: readonly RouteEntrance[];
  readonly sections: readonly SectionEntrance[];
  /** Every scene, including optional details and scenes outside all named routes. */
  readonly scenes: readonly StorylineScene[];
  /** DG-411: owner, last saved and the document name, when the host knows them. */
  readonly byline?: StoryByline;
  /** DG-411: the story's own sections, when the host read them. */
  readonly groups?: readonly SceneGroupInfo[];
  /** DG-411: each route's optional stops, by route id, when the host read them. */
  readonly optional?: Readonly<Record<string, readonly SceneKey[]>>;
}

export function openingModel(
  manifest: StoryManifest,
  info: ExploreStoryInfo = {},
): OpeningModel {
  const main = defaultRouteOf(manifest);
  const empty = !main || !main.stops.length;
  const routeInfo = (id: string) => info.routes?.[id] ?? {};
  const text = (value: string | undefined) => value?.trim() || null;
  const preview = (key: SceneKey | undefined): EntrancePreview | null => {
    if (key === undefined) return null;
    const scene = manifest.scenes.find((x) => x.id === key);
    if (!scene) return null;
    return isPlaceholder(scene)
      ? { key, title: null, type: null }
      : { key, title: plainSlideText(scene.title), type: scene.type };
  };
  const coverOf = (): EntrancePreview | null => {
    const chosen = info.cover ? preview(info.cover) : null;
    return chosen?.title != null
      ? chosen
      : preview(routeOrder(manifest, main)[0]);
  };
  const storylineScene = (key: SceneKey): StorylineScene => {
    const scene = preview(key) ?? { key, title: null, type: null };
    const section = sectionOf(manifest, key);
    const found = manifest.scenes.find((x) => x.id === key);
    const beats = found && !isPlaceholder(found) ? found.beats : undefined;
    return {
      ...scene,
      ...(beats !== undefined && beats > 1 ? { steps: beats } : {}),
      sectionTitle:
        scene.title !== null && section ? plainSlideText(section.title) : null,
      branches:
        scene.title === null
          ? []
          : manifest.connections
              .filter(
                (connection) =>
                  connection.from === key && connection.meaning !== "continue",
              )
              .map((connection) => {
                const target = entryKey(manifest, connection.to);
                const destination = preview(target);
                return {
                  id: connection.id,
                  key: target,
                  meaning: connection.meaning as "explore" | "goto",
                  label:
                    destination?.title == null
                      ? EXPLORE_LABELS.restricted
                      : plainSlideText(connection.label) || destination.title,
                };
              }),
    };
  };
  const routes: RouteEntrance[] = manifest.routes
    .filter((r) => r.stops.length)
    .map((r) => ({
      id: r.id,
      preview: preview(routeOrder(manifest, r)[0]),
      title: plainSlideText(r.title) || "Untitled route",
      audience: text(routeInfo(r.id).audience),
      stops: routeOrder(manifest, r).length,
      isDefault: r.id === main?.id,
      scenes: routeOrder(manifest, r).map(storylineScene),
      outline: routeOrder(manifest, r)
        .slice(0, OUTLINE_STOPS)
        .map((key) => preview(key)?.title ?? null),
    }));
  const sections: SectionEntrance[] = manifest.sections
    .filter(
      (s): s is ReadableSection =>
        !isPlaceholder(s) && s.parent === null && s.scenes.length > 0,
    )
    .map((s) => ({
      id: s.id,
      title: plainSlideText(s.title),
      preview: preview(entryKey(manifest, s.id)),
      // A one-stop route through the section counts its scenes as reading it does.
      stops: routeOrder(manifest, {
        id: `section:${s.id}`,
        title: s.title,
        stops: [s.id],
      }).length,
    }));
  return {
    title: plainSlideText(manifest.title) || "Untitled story",
    promise: text(info.promise),
    audience: main ? text(routeInfo(main.id).audience) : null,
    stops: routeOrder(manifest, main).length,
    empty,
    cover: empty ? null : coverOf(),
    routes: empty ? [] : routes,
    sections: empty ? [] : sections,
    scenes: manifest.scenes.map((scene) => storylineScene(scene.id)),
    ...(info.owner || info.updated || info.documentName
      ? {
          byline: {
            ...(text(info.owner) ? { owner: text(info.owner)! } : {}),
            ...(text(info.updated) ? { updated: text(info.updated)! } : {}),
            ...(text(info.documentName)
              ? { documentName: text(info.documentName)! }
              : {}),
          },
        }
      : {}),
    ...(info.groups?.length ? { groups: info.groups } : {}),
    ...(Object.values(info.routes ?? {}).some((r) => r.optional?.length)
      ? {
          optional: Object.fromEntries(
            Object.entries(info.routes ?? {}).flatMap(([id, r]) =>
              r.optional?.length ? [[id, r.optional]] : [],
            ),
          ),
        }
      : {}),
  };
}

/** The innermost readable shared section a key sits in, or null. */
export function sectionOf(
  manifest: StoryManifest,
  key: SceneKey,
): ReadableSection | null {
  const sections = readableSections(manifest);
  const parts = key.split("/");
  for (let n = parts.length - 1; n > 0; n--) {
    const inst = sections.get(parts.slice(0, n).join("/"));
    if (inst) return inst;
  }
  return null;
}

export interface PositionModel {
  readonly routeTitle: string | null;
  readonly sectionTitle: string | null;
  /** "3 of 8 on this route", or "Optional detail" off the route. */
  readonly position: string;
  readonly onRoute: boolean;
}

/** Positions per manifest and controller state (both immutable), shared by panel and speech. */
const positions = new WeakMap<
  StoryManifest,
  WeakMap<NavState, PositionModel>
>();

export function positionModel(
  manifest: StoryManifest,
  state: NavState,
): PositionModel {
  let byState = positions.get(manifest);
  if (!byState) positions.set(manifest, (byState = new WeakMap()));
  const cached = byState.get(state);
  if (cached) return cached;
  const model = computePosition(manifest, state);
  byState.set(state, model);
  return model;
}

function computePosition(
  manifest: StoryManifest,
  state: NavState,
): PositionModel {
  const route = routeOf(manifest, state.route);
  const order = routeOrder(manifest, route);
  const index = order.indexOf(state.node);
  const onRoute = state.stack.length === 0 && index >= 0;
  return {
    routeTitle: plainSlideText(route?.title ?? "") || null,
    sectionTitle:
      plainSlideText(sectionOf(manifest, state.node)?.title ?? "") || null,
    position: onRoute
      ? `${index + 1} of ${order.length} on this route`
      : EXPLORE_LABELS.optionalDetail,
    onRoute,
  };
}

export type MapMark = "current" | "visited" | "not-visited";

export interface MapConnectionRow {
  readonly id: string;
  readonly meaning: ManifestConnection["meaning"];
  readonly glyph: string;
  readonly label: string;
  readonly to: SceneKey;
  readonly toTitle: string;
  readonly toMark: MapMark;
}

export interface MapSceneRow {
  readonly kind: "scene";
  readonly key: SceneKey;
  readonly title: string;
  readonly unavailable: boolean;
  readonly mark: MapMark;
  readonly connections: readonly MapConnectionRow[];
}

export interface MapSectionRow {
  readonly kind: "section";
  readonly key: SceneKey;
  readonly title: string;
  readonly unavailable: boolean;
  /** The section holds the current scene. */
  readonly holdsCurrent: boolean;
  readonly visitedCount: number;
  readonly scenes: readonly MapSceneRow[];
}

export type MapRow = MapSceneRow | MapSectionRow;

export interface MapModel {
  readonly routeTitle: string | null;
  readonly route: readonly MapRow[];
  readonly other: readonly MapSceneRow[];
}

export function mapModel(
  manifest: StoryManifest,
  nav: Navigator,
  state: NavState,
  visited: ReadonlySet<SceneKey>,
): MapModel {
  const sections = readableSections(manifest);
  const route = routeOf(manifest, state.route) ?? defaultRouteOf(manifest);
  const markOf = (key: SceneKey): MapMark =>
    key === state.node
      ? "current"
      : visited.has(key)
        ? "visited"
        : "not-visited";
  const placed = new Set<SceneKey>();
  const sceneRow = (key: SceneKey): MapSceneRow => {
    placed.add(key);
    const connections = manifest.connections
      .filter((c) => c.from === key && c.meaning !== "continue")
      .map((c): MapConnectionRow => {
        const to = entryKey(manifest, c.to);
        const toTitle = readerTitle(manifest, nav, to);
        return {
          id: c.id,
          meaning: c.meaning,
          glyph: MEANING_GLYPH[c.meaning],
          label: nav.isPlaceholder(to) ? toTitle : c.label.trim() || toTitle,
          to,
          toTitle,
          toMark: markOf(to),
        };
      });
    return {
      kind: "scene",
      key,
      title: readerTitle(manifest, nav, key),
      unavailable: nav.isPlaceholder(key),
      mark: markOf(key),
      connections,
    };
  };
  const rowFor = (key: SceneKey, depth: number): MapRow => {
    const inst = sections.get(key);
    if (inst && depth <= MAX_INSTANCE_DEPTH) {
      const scenes: MapSceneRow[] = [];
      const add = (k: SceneKey, d: number) => {
        const nested = sections.get(k);
        if (nested && d <= MAX_INSTANCE_DEPTH)
          for (const m of [...nested.scenes, ...nested.details]) add(m, d + 1);
        else if (!placed.has(k)) scenes.push(sceneRow(k));
      };
      for (const m of [...inst.scenes, ...inst.details]) add(m, depth + 1);
      return {
        kind: "section",
        key,
        title: inst.title,
        unavailable: false,
        holdsCurrent: scenes.some((s) => s.key === state.node),
        visitedCount: scenes.filter((s) => s.mark !== "not-visited").length,
        scenes,
      };
    }
    return sceneRow(key);
  };
  const rows: MapRow[] = [];
  for (const stop of route?.stops ?? []) {
    if (placed.has(stop)) continue;
    rows.push(rowFor(stop, 1));
  }
  const other: MapSceneRow[] = [];
  for (const scene of manifest.scenes)
    if (!placed.has(scene.id)) other.push(sceneRow(scene.id));
  return {
    routeTitle: plainSlideText(route?.title ?? "") || null,
    route: rows,
    other,
  };
}

export interface EndingTopic {
  readonly key: SceneKey;
  readonly label: string;
  readonly unavailable: boolean;
}

export interface EndingModel {
  readonly routeTitle: string | null;
  readonly takeaway: string | null;
  readonly nextAction: ExploreNextAction | null;
  readonly topics: readonly EndingTopic[];
}

/** Base for resolving an authored path; only its origin is compared, nothing is fetched. */
const PATH_BASE = "https://atlas.invalid";

/**
 * Same-origin paths and `https:` addresses only; anything else is not a link. A path is one
 * slash followed by neither a slash nor a backslash (browsers read "/\" as "//"), with no
 * backslash, whitespace or control character anywhere (browsers drop tab and newline before
 * parsing), and it must still resolve to the page's own origin.
 */
export function safeHref(href: string | undefined): string | null {
  const text = href?.trim() ?? "";
  if (!text) return null;
  if (text.startsWith("/")) {
    // eslint-disable-next-line no-control-regex
    if (/^\/[/\\]/.test(text) || /[\\\u0000-\u0020\u007f]/.test(text))
      return null;
    try {
      return new URL(text, PATH_BASE).origin === PATH_BASE ? text : null;
    } catch {
      return null;
    }
  }
  try {
    return new URL(text).protocol === "https:" ? text : null;
  } catch {
    return null;
  }
}

/** The route ending, or null when Continue still leads somewhere or the reader is on a detour. */
export function endingModel(
  manifest: StoryManifest,
  nav: Navigator,
  state: NavState,
  visited: ReadonlySet<SceneKey>,
  info: ExploreStoryInfo = {},
): EndingModel | null {
  if (state.stack.length) return null;
  if (nav.successor(state).kind !== "end") return null;
  const route = routeOf(manifest, state.route);
  const routeInfo = (route && info.routes?.[route.id]) || {};
  const order = routeOrder(manifest, route);
  const onRoute = new Set(order);
  const seen = new Set<SceneKey>();
  const topics: EndingTopic[] = [];
  for (const c of manifest.connections) {
    if (c.meaning !== "explore" || !onRoute.has(c.from)) continue;
    const to = entryKey(manifest, c.to);
    if (onRoute.has(to) || visited.has(to) || seen.has(to)) continue;
    seen.add(to);
    const unavailable = nav.isPlaceholder(to);
    topics.push({
      key: to,
      label: unavailable
        ? readerTitle(manifest, nav, to)
        : c.label.trim() || nav.title(to),
      unavailable,
    });
  }
  const action = routeInfo.nextAction;
  return {
    routeTitle: plainSlideText(route?.title ?? "") || null,
    takeaway: routeInfo.takeaway?.trim() || null,
    nextAction: action?.label.trim()
      ? {
          label: action.label.trim(),
          href: safeHref(action.href) ?? undefined,
        }
      : null,
    topics,
  };
}

/** The live-region sentence for a scene change: its description, then where the reader is. */
export function announcement(
  description: string,
  position: PositionModel,
): string {
  const where = [
    position.sectionTitle
      ? `${EXPLORE_LABELS.section}: ${position.sectionTitle}`
      : null,
    position.onRoute && position.routeTitle
      ? `${position.routeTitle}, ${position.position}`
      : position.position,
  ].filter(Boolean);
  return [description.trim(), ...where].filter(Boolean).join(". ");
}

/**
 * The manifest Explore works with: presenter notes removed from every scene, so no adapter,
 * view or test hook on the reading side can show them, whatever the server sent (S15: this is a
 * reading mode; the server's `mode=explore` already omits them).
 */
export function withoutNotes(manifest: StoryManifest): StoryManifest {
  let changed = false;
  const scenes = manifest.scenes.map((scene) => {
    if (!("notes" in scene) && !("unfinished" in scene)) return scene;
    changed = true;
    const {
      notes: _notes,
      unfinished: _unfinished,
      ...rest
    } = scene as typeof scene & {
      notes?: string;
      unfinished?: string;
    };
    return rest as typeof scene;
  });
  return changed ? { ...manifest, scenes } : manifest;
}
