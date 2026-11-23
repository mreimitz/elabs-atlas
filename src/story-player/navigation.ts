/**
 * The story navigation controller (DG-289): one React-free model shared by Present and Explore.
 * No DOM, no fetch, no storage: every operation takes a state and returns a new one, and the
 * input state is never written to.
 *
 * Ported from the RS-26 study 2 prototype (scripts/spikes/story-nav/navigation.mjs, model A):
 *
 * - The state carries the current scene (runtime key: instance path plus element id), the beat,
 *   the active route and its position, an explicit return stack of visit frames
 *   `{ origin, beat, capture, routeIndex, via }`, the actual history (snapshots) and how the
 *   session was entered.
 * - Explore pushes one frame (refused at 8 frames, owner decision 2026-11-06). Return, and
 *   Continue at a branch end, pop one and hand its capture back as `restore`. Go to, Map (jump)
 *   and a route switch clear the stack. Back restores the snapshot it had, stack included.
 * - Continue inside a reused section follows the section's own scene list. A section that ends
 *   as a stop of the active route or of its enclosing section continues that sequence; its
 *   completion exit applies only when it was reached off the sequence (owner decision
 *   2026-11-06, "sequence first").
 * - A scene link on a slide (DG-370, RS-32 linkElement) is a go-to with Return: `followLink`
 *   pushes one frame, as Explore does (refused at 8 frames), so Return and Continue at the
 *   target's end come back to the slide and beat it left. Its derived connection
 *   (`derived: "link"`) is never offered as a strip go-to: the slide itself carries it.
 * - A deep link `#story/<id>/<scene-id>[/<beat>]` opens with an empty stack and history and
 *   offers only "Story overview" and "Start the main route" (concept §4).
 * - Two directions (DG-412, RS-32 v2 "Navigation: two directions"): `directions` and `move`
 *   give the pad's five moves over the same state. Next and Back run along the route, builds
 *   first; Down enters the scene's first detour (an Explore connection) and, inside one, goes on
 *   to the scene's next detour; Up goes back to the previous detour or the scene; Link follows
 *   the scene's first authored go-to and does not return. Next at a detour's end returns to the
 *   scene it hangs from, as Continue always has. With no history (a deep link), Back still runs
 *   along the route: the previous press at its last build, or out of a detour to its scene.
 *
 * Captures are opaque here: the scene adapter decides what one holds, and the controller passes
 * the object through unchanged.
 */
import type {
  ManifestConnection,
  ManifestRoute,
  ManifestScene,
  ManifestSection,
  PlaceholderEntry,
  ReadableSection,
  SceneKey,
  StoryManifest,
} from "./manifest";
import { isPlaceholder } from "./manifest";

/** Return-stack bound (study 2; owner decision 2026-11-06: the ninth side trip is refused). */
export const MAX_FRAMES = 8;
/**
 * History bound. Study 2 left the cap unmeasured; 100 snapshots is this item's choice (the
 * oldest is dropped). A snapshot holds at most 8 frames, so the tab entry stays small.
 */
export const MAX_HISTORY = 100;
/** The document include budget DG-294 keeps (study 2): instance paths at most 3 levels deep. */
export const MAX_INSTANCE_DEPTH = 3;
/**
 * Owner decision U3 (2026-11-06): an open tab replaces a scene the reader may no longer read at
 * the reader's next step and at the latest at the existing 10-minute browser recheck.
 */
export const MANIFEST_RECHECK_MS = 10 * 60 * 1000;

/** Neutral text for every placeholder (DG-288: identical for restricted, withdrawn, missing). */
export const UNAVAILABLE_TITLE = "Content unavailable";
export const DETOUR_LIMIT_MESSAGE =
  "You are 8 side trips deep. Return, or jump to a scene, before taking another.";

/** The deep-link prefix; distinct from the diagram walkthrough's `#present` and `&step=`. */
export const DEEP_LINK_PREFIX = "#story/";

export type Capture = unknown;

export interface Frame {
  readonly origin: SceneKey;
  readonly beat: number;
  readonly capture: Capture;
  readonly routeIndex: number | null;
  /** The Explore connection taken; for a slide link (DG-370) the derived go-to's id. */
  readonly via: string;
}

export interface Snapshot {
  readonly node: SceneKey;
  readonly beat: number;
  readonly route: string | null;
  readonly routeIndex: number | null;
  readonly stack: readonly Frame[];
  /** The capture taken when this scene was left; Back hands it back as `restore`. */
  readonly capture: Capture;
}

export type EntryKind = "start" | "deep-link";

export interface Notice {
  readonly code: "detour-limit" | "session-discarded";
  readonly message: string;
}

export interface NavState {
  readonly node: SceneKey;
  readonly beat: number;
  readonly route: string | null;
  readonly routeIndex: number | null;
  readonly stack: readonly Frame[];
  readonly history: readonly Snapshot[];
  readonly entry: EntryKind;
  /** The capture to hand back to the scene just entered (Return, Back), unchanged. */
  readonly restore?: Capture;
  readonly notice?: Notice;
}

export type SuccessorKind = "beat" | "scene" | "finish" | "return" | "end";

/** What Continue will do, with the label the chrome shows before acting. */
export interface Successor {
  readonly kind: SuccessorKind;
  readonly to?: SceneKey;
  readonly routeIndex?: number | null;
  readonly label: string;
  /**
   * DG-442: the step leaves the detour it is taken in, onto the route (a detour whose own
   * continue leads to a stop of the route): its frames are dropped.
   */
  readonly rejoins?: boolean;
}

export type OperationId =
  | "continue"
  | "explore"
  | "goto"
  | "return"
  | "back"
  | "continue-main"
  | "section-entry"
  | "overview"
  | "start-main-route";

export interface ExploreChoice {
  readonly edgeId: string;
  readonly label: string;
  /** True when the destination is a placeholder: listed, its title withheld. */
  readonly unavailable: boolean;
}

export interface Operation {
  readonly op: OperationId;
  readonly label: string;
  readonly to?: SceneKey;
  readonly edgeId?: string;
  readonly choices?: readonly ExploreChoice[];
}

export interface DeepLinkTarget {
  readonly node: SceneKey;
  readonly beat: number;
}

/** What the reader sees about a scene: never presenter notes (concept §14). */
export interface SceneDescription {
  readonly title: string;
  readonly explanation: string;
  readonly unavailable: boolean;
}

export interface Progress {
  /** Distinct stops of the active route visited; revisits never count twice (concept §4). */
  readonly visited: number;
  readonly total: number;
}

export interface CaptureOption {
  readonly capture?: Capture;
}

/** DG-412: the pad's five moves; the arrow keys and `J` press them. */
export type StoryDirection = "back" | "up" | "down" | "next" | "link";

/** DG-412: one detour of a scene (an Explore connection), as the pad and the detour line name it. */
export interface Detour {
  readonly edgeId: string;
  /** The scene the detour opens (a section's first scene). */
  readonly to: SceneKey;
  /** The authored connection label; may be empty. */
  readonly label: string;
  /** The opened scene's title ({@link UNAVAILABLE_TITLE} for a placeholder). */
  readonly title: string;
  readonly unavailable: boolean;
}

/** DG-412: the scene's link: an authored go-to that leaves the line and does not return. */
export interface SceneLink {
  readonly edgeId: string;
  readonly to: SceneKey;
  readonly label: string;
  readonly title: string;
  /** The target's stop on the active route, or null when it is not on it. */
  readonly routeIndex: number | null;
}

/** DG-412: where each pad direction leads from here; null where it does not exist. */
export interface Directions {
  /** Right: what the next press shows (`kind: "end"` after the last press). */
  readonly next: Successor;
  /**
   * Left: the previous build of this scene, else the place seen before this one; with no
   * history, the scene a detour hangs from, else the previous press along the route.
   */
  readonly back:
    | { readonly kind: "beat"; readonly beat: number }
    | { readonly kind: "scene"; readonly to: SceneKey; readonly beat: number }
    | null;
  /** Down: the detour waiting here (inside a detour, the scene's next one). */
  readonly down: Detour | null;
  /** Up: the previous detour of the scene, or the scene this place hangs from. */
  readonly up:
    | { readonly kind: "detour"; readonly detour: Detour }
    | { readonly kind: "scene"; readonly to: SceneKey }
    | null;
  readonly link: SceneLink | null;
  /** The scene this place hangs from: the detour's origin, else the current scene. */
  readonly anchor: SceneKey;
  /** The detours of `anchor`, in authored order. */
  readonly detours: readonly Detour[];
  /** The index in `detours` of the detour shown now, or -1 when not in one. */
  readonly detour: number;
}

interface NodeInfo {
  readonly key: SceneKey;
  readonly title: string;
  readonly beats: number;
  readonly beatIds: readonly string[];
  readonly placeholder: boolean;
  readonly explanation: string;
}

const SEP = "/";

/** A percent-encoded deep-link segment, decoded; null when its encoding is broken. */
function decodeSegment(part: string): string | null {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
}

/** Enclosing keys of a runtime key, innermost first: `a/b/c` → `a/b`, `a`. */
function containers(key: SceneKey): SceneKey[] {
  const parts = key.split(SEP);
  const out: SceneKey[] = [];
  for (let n = parts.length - 1; n > 0; n--)
    out.push(parts.slice(0, n).join(SEP));
  return out;
}

const within = (key: SceneKey, instance: SceneKey) =>
  key === instance || key.startsWith(`${instance}${SEP}`);

function placeholderNode(key: SceneKey, entry?: PlaceholderEntry): NodeInfo {
  return {
    key,
    title: UNAVAILABLE_TITLE,
    beats: 1,
    beatIds: [],
    placeholder: true,
    explanation: entry?.fallback ?? "",
  };
}

function nodeFromScene(scene: ManifestScene): NodeInfo {
  if (isPlaceholder(scene)) return placeholderNode(scene.id, scene);
  return {
    key: scene.id,
    title: scene.title,
    beats: Math.max(1, Math.floor(scene.beats ?? 1)),
    beatIds: scene.beatIds ?? [],
    placeholder: false,
    explanation: scene.explanation ?? "",
  };
}

const isReadableSection = (s: ManifestSection): s is ReadableSection =>
  !isPlaceholder(s);

export interface Navigator {
  readonly manifest: StoryManifest;
  readonly defaultRoute: string | null;
  /** Starts the main (or a named) route at its first scene; null for a story without routes. */
  start(routeId?: string): NavState | null;
  successor(s: NavState, options?: { skipBeats?: boolean }): Successor;
  next(s: NavState, options?: CaptureOption): NavState;
  exploreChoices(s: NavState): readonly ExploreChoice[];
  explore(
    s: NavState,
    edgeId?: string | null,
    options?: CaptureOption,
  ): NavState;
  return(s: NavState, options?: CaptureOption): NavState;
  goTo(s: NavState, edgeId: string, options?: CaptureOption): NavState;
  /**
   * DG-370: the runtime key a scene link on scene `from` names (`scene` the authored id, read in
   * `from`'s instance), or null when the session has no such scene.
   */
  linkTarget(from: SceneKey, scene: string): SceneKey | null;
  /**
   * DG-370: follow a slide's scene link to `key` (from `linkTarget`) as a go-to with Return: one
   * frame pushed, the detour limit as Explore's. Throws for an unknown key.
   */
  followLink(s: NavState, key: SceneKey, options?: CaptureOption): NavState;
  /** Jump from the map: leaves the detour, clears the stack; Back still works. */
  jump(s: NavState, key: SceneKey, options?: CaptureOption): NavState;
  back(s: NavState): NavState;
  continueMain(s: NavState, options?: CaptureOption): NavState;
  switchRoute(s: NavState, routeId: string, options?: CaptureOption): NavState;
  /** Opens the first scene of the instance the current (unavailable) scene belongs to. */
  sectionEntry(s: NavState, options?: CaptureOption): NavState;
  available(s: NavState): readonly Operation[];
  parseDeepLink(hash: string): DeepLinkTarget | null;
  enterDeepLink(
    hash: string,
    options?: { deferBeatValidation?: boolean },
  ): NavState | null;
  hashFor(s: NavState): string;
  describe(key: SceneKey): SceneDescription;
  title(key: SceneKey): string;
  isPlaceholder(key: SceneKey): boolean;
  beatsOf(key: SceneKey): number;
  progress(s: NavState): Progress;
  /** Scenes one step away (Back, Return, Continue, Explore, Go to): the adjacent-cache candidates. */
  adjacent(s: NavState): readonly SceneKey[];
  /** DG-412: where each pad direction leads from `s`. */
  directions(s: NavState): Directions;
  /**
   * DG-412: one press of a pad direction. Returns `s` unchanged when the direction does not
   * exist here (see `directions`); Down past the detour limit returns `s` with its notice.
   */
  move(
    s: NavState,
    direction: StoryDirection,
    options?: CaptureOption,
  ): NavState;
}

export function createNavigator(
  manifest: StoryManifest,
  options: { resolvedBeats?: (key: SceneKey) => number | undefined } = {},
): Navigator {
  const nodes = new Map<SceneKey, NodeInfo>();
  for (const scene of manifest.scenes)
    nodes.set(scene.id, nodeFromScene(scene));
  const instances = new Map<SceneKey, ReadableSection>();
  for (const section of manifest.sections) {
    if (isReadableSection(section) && section.scenes.length)
      instances.set(section.id, section);
    // A placeholder section (or an empty one) is one unavailable scene at its key.
    else if (!nodes.has(section.id))
      nodes.set(
        section.id,
        placeholderNode(
          section.id,
          isPlaceholder(section) ? section : undefined,
        ),
      );
  }
  const routes = manifest.routes;
  const defaultRoute = (routes.find((r) => r.default) ?? routes[0])?.id ?? null;

  const routeById = (id: string | null): ManifestRoute | null =>
    routes.find((r) => r.id === id) ?? null;

  const nodeOf = (key: SceneKey): NodeInfo => {
    const node = nodes.get(key) ?? placeholderNode(key);
    const count = node.placeholder ? undefined : options.resolvedBeats?.(key);
    return typeof count === "number" &&
      Number.isSafeInteger(count) &&
      count >= 1
      ? { ...node, beats: count }
      : node;
  };

  const titleOf = (key: SceneKey) => nodeOf(key).title;

  const entryOf = (key: SceneKey, seen = 0): SceneKey => {
    const instance = instances.get(key);
    const first = instance?.scenes[0];
    return first !== undefined && seen < 64 ? entryOf(first, seen + 1) : key;
  };

  const outgoing = (key: SceneKey, meaning: ManifestConnection["meaning"]) =>
    manifest.connections.filter((c) => c.from === key && c.meaning === meaning);

  const routeIndexFor = (
    routeId: string | null,
    key: SceneKey,
    from = 0,
  ): number | null => {
    const route = routeById(routeId);
    if (!route) return null;
    const matches: number[] = [];
    route.stops.forEach((stop, index) => {
      if (within(key, stop)) matches.push(index);
    });
    const after = matches.find((index) => index >= from);
    return after ?? matches[0] ?? null;
  };

  const instanceTitle = (key: SceneKey) => instances.get(key)?.title ?? key;

  const returnLabel = (origin: SceneKey) => `Return to ${titleOf(origin)}`;

  function successor(
    s: NavState,
    { skipBeats = false }: { skipBeats?: boolean } = {},
  ): Successor {
    const scene = nodeOf(s.node);
    if (!skipBeats && s.beat < scene.beats - 1)
      return { kind: "beat", label: "Next reveal" };
    const detour = s.stack.length > 0;
    const top = s.stack.at(-1) ?? null;
    let child = s.node;
    let finishing: SceneKey | null = null;
    let detached = false;
    for (const instKey of containers(s.node)) {
      const inst = instances.get(instKey);
      if (!inst) break;
      const index = inst.scenes.indexOf(child);
      if (index === -1) {
        detached = true; // a detail member: only its own connections lead on
        break;
      }
      const following = inst.scenes[index + 1];
      if (following !== undefined) {
        const to = entryOf(following);
        return finishing
          ? { kind: "finish", to, label: `Finish ${instanceTitle(finishing)}` }
          : { kind: "scene", to, label: "Next scene" };
      }
      // The section completes here.
      if (detour && top && !within(top.origin, instKey))
        return {
          kind: "return",
          to: top.origin,
          label: returnLabel(top.origin),
        };
      const parent = inst.parent ? instances.get(inst.parent) : undefined;
      const onSequence = parent
        ? parent.scenes.includes(instKey)
        : !detour &&
          s.routeIndex != null &&
          routeById(s.route)?.stops[s.routeIndex] === instKey;
      if (inst.complete && !onSequence) {
        const to = entryOf(inst.complete);
        return {
          kind: "finish",
          to,
          routeIndex: routeIndexFor(s.route, to, s.routeIndex ?? 0),
          label: `Finish ${inst.title}`,
        };
      }
      finishing = instKey;
      child = instKey;
    }
    const finish = (to: SceneKey, routeIndex: number | null): Successor =>
      finishing
        ? {
            kind: "finish",
            to,
            routeIndex,
            label: `Finish ${instanceTitle(finishing)}`,
          }
        : { kind: "scene", to, routeIndex, label: "Next scene" };
    const ownContinue = () =>
      child === s.node ? outgoing(s.node, "continue")[0] : undefined;
    if (detached || detour) {
      const next = ownContinue();
      if (next) {
        const to = entryOf(next.to);
        // DG-442: a detour that continues onto a stop of the route rejoins it there; one that
        // continues to another scene of its own stays a detour.
        const rejoined = detour
          ? routeIndexFor(s.route, to, s.routeIndex ?? 0)
          : null;
        return rejoined == null
          ? finish(to, s.routeIndex)
          : { ...finish(to, rejoined), rejoins: true };
      }
      if (top)
        return {
          kind: "return",
          to: top.origin,
          label: returnLabel(top.origin),
        };
      return { kind: "end", label: "End" };
    }
    const route = routeById(s.route);
    if (route && s.routeIndex != null && route.stops[s.routeIndex] === child) {
      const next = route.stops[s.routeIndex + 1];
      return next !== undefined
        ? finish(entryOf(next), s.routeIndex + 1)
        : { kind: "end", label: "End" };
    }
    const next = ownContinue();
    if (next) {
      const to = entryOf(next.to);
      return finish(to, routeIndexFor(s.route, to));
    }
    return { kind: "end", label: "End" };
  }

  const snapshot = (s: NavState, capture: Capture): Snapshot => ({
    node: s.node,
    beat: s.beat,
    route: s.route,
    routeIndex: s.routeIndex,
    stack: s.stack,
    capture,
  });

  const pushHistory = (s: NavState, capture: Capture) =>
    [...s.history, snapshot(s, capture)].slice(-MAX_HISTORY);

  const visit = (
    s: NavState,
    to: SceneKey,
    extra: Partial<NavState>,
    capture: Capture,
  ): NavState => ({
    node: to,
    beat: 0,
    route: s.route,
    routeIndex: s.routeIndex,
    stack: s.stack,
    history: pushHistory(s, capture),
    entry: s.entry,
    ...extra,
  });

  const exploreChoices = (s: NavState): ExploreChoice[] =>
    outgoing(s.node, "explore").map((c) => ({
      edgeId: c.id,
      label: c.label,
      unavailable: nodeOf(entryOf(c.to)).placeholder,
    }));

  const parseDeepLink = (
    hash: string,
    deferBeatValidation = false,
  ): DeepLinkTarget | null => {
    if (!hash.startsWith(DEEP_LINK_PREFIX)) return null;
    // DG-296: a link may percent-encode a key segment (the follow-up writes every key that way).
    const segments = hash
      .slice(DEEP_LINK_PREFIX.length)
      .split(SEP)
      .map(decodeSegment);
    if (segments.some((part) => !part)) return null;
    const [story, ...rest] = segments;
    if (story !== manifest.story || !rest.length) return null;
    const whole = rest.join(SEP);
    if (isKnown(whole)) return { node: entryOf(whole), beat: 0 };
    const last = rest.at(-1) ?? "";
    const key = rest.slice(0, -1).join(SEP);
    // A beat follows a scene key only; under a section key the last segment names a scene.
    if (key && nodes.has(key)) {
      const node = nodeOf(key);
      const beat = /^\d+$/.test(last)
        ? Number(last)
        : node.beatIds.indexOf(last);
      return Number.isSafeInteger(beat) &&
        beat >= 0 &&
        (beat < node.beats || (deferBeatValidation && !node.placeholder))
        ? { node: key, beat }
        : null;
    }
    // An unknown scene: show the unavailable scene, never a guess by position (authoring §7),
    // but only when an enclosing instance or placeholder is known; otherwise refuse.
    for (const prefix of containers(whole)) {
      if (instances.has(prefix)) return { node: whole, beat: 0 };
      if (nodes.has(prefix)) return { node: prefix, beat: 0 };
    }
    return null;
  };

  function isKnown(key: SceneKey) {
    return nodes.has(key) || instances.has(key);
  }

  const missingSection = (key: SceneKey): ReadableSection | null => {
    if (nodes.has(key)) return null;
    const owner = containers(key)[0];
    return owner !== undefined ? (instances.get(owner) ?? null) : null;
  };

  // DG-412, two directions. A detour is an Explore connection of the scene it hangs from; the
  // frame it pushed names it (`via`), so the place knows which detour it is in.
  const detourOf = (c: ManifestConnection): Detour => {
    const to = entryOf(c.to);
    const node = nodeOf(to);
    return {
      edgeId: c.id,
      to,
      label: c.label,
      title: node.title,
      unavailable: node.placeholder,
    };
  };

  /** The detour `s` is in: its frame, its scene's detours and its index; null off a detour. */
  const detourAt = (s: NavState) => {
    const frame = s.stack.at(-1);
    if (!frame) return null;
    const edges = outgoing(frame.origin, "explore");
    const index = edges.findIndex((c) => c.id === frame.via);
    return index === -1 ? null : { frame, edges, index };
  };

  /**
   * DG-442, owner decision 2026-11-23 ("Down goes deeper"): inside a detour, Down enters the
   * scene's own first detour when it has one (and the detour limit allows another), otherwise the
   * next detour of the scene the detour hangs from.
   */
  const deeper = (s: NavState): ManifestConnection | undefined =>
    s.stack.length < MAX_FRAMES ? outgoing(s.node, "explore")[0] : undefined;

  /**
   * DG-442, owner decision 2026-11-23 ("previous route scene"): the history Left reads. After
   * coming up from a detour (the place seen last is deeper than this one), the detour is not
   * entered again: the places inside it, and this scene as seen before it, are passed over, so
   * Left goes on back to what came before this scene.
   */
  const backHistory = (s: NavState): NavState["history"] => {
    const depth = s.stack.length;
    const last = s.history.at(-1);
    if (!last || last.stack.length <= depth) return s.history;
    let end = s.history.length;
    while (end > 0) {
      const seen = s.history[end - 1];
      if (seen && (seen.stack.length > depth || seen.node === s.node)) end--;
      else break;
    }
    return s.history.slice(0, end);
  };

  /** From inside one detour to another of the same scene: the frame is kept, renamed. */
  const sibling = (
    s: NavState,
    frame: Frame,
    edge: ManifestConnection,
    capture: Capture,
  ): NavState =>
    visit(
      s,
      entryOf(edge.to),
      {
        routeIndex: frame.routeIndex,
        stack: [...s.stack.slice(0, -1), { ...frame, via: edge.id }],
      },
      capture,
    );

  /** The scene's link: its first authored go-to (a slide's derived link returns, so is not one). */
  const linkOf = (s: NavState): ManifestConnection | undefined =>
    outgoing(s.node, "goto").find((c) => c.derived !== "link");

  /** The last scene of `key`: a section's last scene, nested sections followed. */
  const exitOf = (key: SceneKey, seen = 0): SceneKey => {
    const last = instances.get(key)?.scenes.at(-1);
    return last !== undefined && seen < 64 ? exitOf(last, seen + 1) : key;
  };

  /**
   * DG-412, Left along the route when no history says where the reader came from (a deep link,
   * a session opened mid-route): the scene before this one in its section, else the previous
   * stop of the route. Null off the route, in a detail member or at the route's first stop.
   */
  function routePredecessor(
    s: NavState,
  ): { readonly to: SceneKey; readonly routeIndex: number | null } | null {
    if (s.stack.length) return null;
    let child = s.node;
    for (const instKey of containers(s.node)) {
      const inst = instances.get(instKey);
      if (!inst) break;
      const index = inst.scenes.indexOf(child);
      if (index === -1) return null; // a detail member: not on a sequence
      const previous = inst.scenes[index - 1];
      if (previous !== undefined)
        return { to: exitOf(previous), routeIndex: s.routeIndex };
      child = instKey;
    }
    const route = routeById(s.route);
    if (!route || s.routeIndex == null || route.stops[s.routeIndex] !== child)
      return null;
    const previous = route.stops[s.routeIndex - 1];
    return previous !== undefined
      ? { to: exitOf(previous), routeIndex: s.routeIndex - 1 }
      : null;
  }

  function directions(s: NavState): Directions {
    const inDetour = detourAt(s);
    const anchor = inDetour ? inDetour.frame.origin : s.node;
    const edges = inDetour ? inDetour.edges : outgoing(s.node, "explore");
    const detours = edges.map(detourOf);
    const index = inDetour ? inDetour.index : -1;
    const inner = inDetour ? deeper(s) : undefined;
    const down = inner
      ? detourOf(inner)
      : inDetour
        ? (detours[index + 1] ?? null)
        : s.stack.length < MAX_FRAMES
          ? (detours[0] ?? null)
          : null;
    const previous = inDetour ? detours[index - 1] : undefined;
    const top = s.stack.at(-1);
    const up: Directions["up"] = previous
      ? { kind: "detour", detour: previous }
      : top
        ? { kind: "scene", to: top.origin }
        : null;
    // Left: the previous build, else the place seen before (passing over a detour just come up
    // from); with no history, the scene a detour hangs from (as Up), else the previous press
    // along the route at its last build.
    const last = backHistory(s).at(-1);
    const before = last || top ? null : routePredecessor(s);
    const back: Directions["back"] =
      s.beat > 0
        ? { kind: "beat", beat: s.beat - 1 }
        : last
          ? { kind: "scene", to: last.node, beat: last.beat }
          : top
            ? { kind: "scene", to: top.origin, beat: top.beat }
            : before
              ? {
                  kind: "scene",
                  to: before.to,
                  beat: nodeOf(before.to).beats - 1,
                }
              : null;
    const edge = linkOf(s);
    const linkTo = edge ? entryOf(edge.to) : null;
    const link: SceneLink | null =
      edge && linkTo !== null
        ? {
            edgeId: edge.id,
            to: linkTo,
            label: edge.label,
            title: titleOf(linkTo),
            routeIndex: routeIndexFor(s.route, linkTo),
          }
        : null;
    return {
      next: successor(s),
      back,
      down,
      up,
      link,
      anchor,
      detours,
      detour: index,
    };
  }

  const api: Navigator = {
    manifest,
    defaultRoute,

    start(routeId = defaultRoute ?? undefined) {
      const route = routeById(routeId ?? null);
      const first = route?.stops[0];
      if (!route || first === undefined) return null;
      return {
        node: entryOf(first),
        beat: 0,
        route: route.id,
        routeIndex: 0,
        stack: [],
        history: [],
        entry: "start",
      };
    },

    successor,

    next(s, { capture } = {}) {
      const step = successor(s);
      if (step.kind === "beat")
        return {
          ...s,
          beat: s.beat + 1,
          restore: undefined,
          notice: undefined,
        };
      if (step.kind === "end") return s;
      if (step.kind === "return") return api.return(s, { capture });
      return visit(
        s,
        step.to as SceneKey,
        {
          routeIndex: step.routeIndex ?? s.routeIndex,
          ...(step.rejoins ? { stack: [] } : {}),
        },
        capture,
      );
    },

    exploreChoices,

    explore(s, edgeId, { capture } = {}) {
      const choices = outgoing(s.node, "explore");
      const edge = edgeId
        ? choices.find((c) => c.id === edgeId)
        : choices.length === 1
          ? choices[0]
          : undefined;
      if (!edge)
        throw new Error(
          `explore: choose one of ${choices.map((c) => c.id).join(", ")}`,
        );
      if (s.stack.length >= MAX_FRAMES)
        return {
          ...s,
          notice: { code: "detour-limit", message: DETOUR_LIMIT_MESSAGE },
        };
      const frame: Frame = {
        origin: s.node,
        beat: s.beat,
        capture,
        routeIndex: s.routeIndex,
        via: edge.id,
      };
      return visit(
        s,
        entryOf(edge.to),
        { stack: [...s.stack, frame] },
        capture,
      );
    },

    return(s, { capture } = {}) {
      const frame = s.stack.at(-1);
      if (!frame) return s;
      return {
        node: frame.origin,
        beat: frame.beat,
        route: s.route,
        routeIndex: frame.routeIndex,
        stack: s.stack.slice(0, -1),
        history: pushHistory(s, capture),
        entry: s.entry,
        restore: frame.capture,
      };
    },

    goTo(s, edgeId, { capture } = {}) {
      const edge = outgoing(s.node, "goto").find((c) => c.id === edgeId);
      if (!edge) throw new Error(`goTo: no go-to connection ${edgeId} here`);
      const to = entryOf(edge.to);
      return visit(
        s,
        to,
        { stack: [], routeIndex: routeIndexFor(s.route, to) },
        capture,
      );
    },

    linkTarget(from, scene) {
      if (!scene || scene.includes("/")) return null;
      const cut = from.lastIndexOf("/");
      const key = cut === -1 ? scene : `${from.slice(0, cut)}/${scene}`;
      return isKnown(key) ? key : null;
    },

    followLink(s, key, { capture } = {}) {
      if (!isKnown(key)) throw new Error(`followLink: unknown scene ${key}`);
      if (s.stack.length >= MAX_FRAMES)
        return {
          ...s,
          notice: { code: "detour-limit", message: DETOUR_LIMIT_MESSAGE },
        };
      const derived = outgoing(s.node, "goto").find(
        (c) => c.derived === "link" && c.to === key,
      );
      const frame: Frame = {
        origin: s.node,
        beat: s.beat,
        capture,
        routeIndex: s.routeIndex,
        via: derived?.id ?? `link:${s.node}:${key}`,
      };
      return visit(s, entryOf(key), { stack: [...s.stack, frame] }, capture);
    },

    jump(s, key, { capture } = {}) {
      if (!isKnown(key)) throw new Error(`jump: unknown scene ${key}`);
      const to = entryOf(key);
      return visit(
        s,
        to,
        { stack: [], routeIndex: routeIndexFor(s.route, to) },
        capture,
      );
    },

    back(s) {
      const entry = s.history.at(-1);
      if (!entry) return s;
      return {
        node: entry.node,
        beat: entry.beat,
        route: entry.route,
        routeIndex: entry.routeIndex,
        stack: entry.stack,
        history: s.history.slice(0, -1),
        entry: s.entry,
        restore: entry.capture,
      };
    },

    continueMain(s, { capture } = {}) {
      const outer = s.stack[0];
      if (!outer) return api.next(s, { capture });
      const base: NavState = {
        ...s,
        node: outer.origin,
        beat: outer.beat,
        routeIndex: outer.routeIndex,
        stack: [],
      };
      const step = successor(base, { skipBeats: true });
      const to = step.kind === "end" ? outer.origin : (step.to ?? outer.origin);
      return visit(
        s,
        to,
        { stack: [], routeIndex: step.routeIndex ?? outer.routeIndex },
        capture,
      );
    },

    switchRoute(s, routeId, { capture } = {}) {
      const route = routeById(routeId);
      if (!route) throw new Error(`switchRoute: unknown route ${routeId}`);
      const index = routeIndexFor(routeId, s.node);
      if (index != null)
        return { ...s, route: routeId, routeIndex: index, stack: [] };
      const first = route.stops[0];
      if (first === undefined) return s;
      return visit(
        s,
        entryOf(first),
        { route: routeId, routeIndex: 0, stack: [] },
        capture,
      );
    },

    sectionEntry(s, { capture } = {}) {
      const section = missingSection(s.node);
      const first = section?.scenes[0];
      if (!section || first === undefined) return s;
      return visit(
        s,
        entryOf(first),
        { stack: [], routeIndex: routeIndexFor(s.route, section.id) },
        capture,
      );
    },

    available(s) {
      const ops: Operation[] = [];
      const step = successor(s);
      if (step.kind !== "end")
        ops.push({ op: "continue", label: step.label, to: step.to });
      const choices = exploreChoices(s);
      if (choices.length && s.stack.length < MAX_FRAMES)
        ops.push({
          op: "explore",
          label: choices.length === 1 ? (choices[0]?.label ?? "") : "Explore",
          choices,
        });
      for (const c of outgoing(s.node, "goto"))
        if (c.derived !== "link")
          ops.push({
            op: "goto",
            label: c.label,
            edgeId: c.id,
            to: entryOf(c.to),
          });
      const top = s.stack.at(-1);
      if (top)
        ops.push({
          op: "return",
          label: returnLabel(top.origin),
          to: top.origin,
        });
      if (s.history.length) ops.push({ op: "back", label: "Back" });
      if (s.stack.length)
        ops.push({ op: "continue-main", label: "Continue main story" });
      const section = missingSection(s.node);
      if (section)
        ops.push({
          op: "section-entry",
          label: `Start ${section.title}`,
          to: entryOf(section.id),
        });
      if (!s.history.length && s.entry === "deep-link") {
        ops.push({ op: "overview", label: "Story overview" });
        ops.push({ op: "start-main-route", label: "Start the main route" });
      }
      return ops;
    },

    parseDeepLink,

    enterDeepLink(hash, { deferBeatValidation = false } = {}) {
      // Session opening may identify the scene before its adapter has resolved local beats.
      // Every normal parser and the final restore still validate the resolved range.
      const target = parseDeepLink(hash, deferBeatValidation);
      if (!target) return null;
      return {
        node: target.node,
        beat: target.beat,
        route: defaultRoute,
        routeIndex: routeIndexFor(defaultRoute, target.node),
        stack: [],
        history: [],
        entry: "deep-link",
      };
    },

    hashFor(s) {
      return `${DEEP_LINK_PREFIX}${manifest.story}/${s.node}${s.beat ? `/${s.beat}` : ""}`;
    },

    describe(key) {
      const node = nodeOf(key);
      return {
        title: node.title,
        explanation: node.explanation,
        unavailable: node.placeholder,
      };
    },

    title: titleOf,
    isPlaceholder: (key) => nodeOf(key).placeholder,
    beatsOf: (key) => nodeOf(key).beats,

    progress(s) {
      const route = routeById(s.route);
      if (!route) return { visited: 0, total: 0 };
      const seen = [s.node, ...s.history.map((h) => h.node)];
      const visited = new Set(
        route.stops.filter((stop) => seen.some((key) => within(key, stop))),
      );
      return { visited: visited.size, total: new Set(route.stops).size };
    },

    adjacent(s) {
      const keys: SceneKey[] = [];
      const add = (key: SceneKey | undefined) => {
        if (key !== undefined && key !== s.node && !keys.includes(key))
          keys.push(key);
      };
      add(s.history.at(-1)?.node);
      add(s.stack.at(-1)?.origin);
      add(successor(s, { skipBeats: true }).to);
      for (const c of outgoing(s.node, "explore")) add(entryOf(c.to));
      for (const c of outgoing(s.node, "goto")) add(entryOf(c.to));
      return keys;
    },

    directions,

    move(s, direction, { capture } = {}) {
      switch (direction) {
        case "next":
          return api.next(s, { capture });
        case "back": {
          if (s.beat > 0)
            return {
              ...s,
              beat: s.beat - 1,
              restore: undefined,
              notice: undefined,
            };
          const history = backHistory(s);
          if (history.length) return api.back({ ...s, history });
          if (s.stack.length) return api.return(s, { capture });
          // No history (or only the detour just come up from): along the route, leaving none
          // behind (Left again goes on back).
          const before = routePredecessor(s);
          return before
            ? {
                node: before.to,
                beat: nodeOf(before.to).beats - 1,
                route: s.route,
                routeIndex: before.routeIndex,
                stack: [],
                history: [],
                entry: s.entry,
              }
            : s;
        }
        case "down": {
          const inDetour = detourAt(s);
          if (!inDetour) {
            const first = outgoing(s.node, "explore")[0];
            return first ? api.explore(s, first.id, { capture }) : s;
          }
          const inner = deeper(s);
          if (inner) return api.explore(s, inner.id, { capture });
          const edge = inDetour.edges[inDetour.index + 1];
          return edge ? sibling(s, inDetour.frame, edge, capture) : s;
        }
        case "up": {
          const inDetour = detourAt(s);
          const edge = inDetour?.edges[inDetour.index - 1];
          if (inDetour && edge)
            return sibling(s, inDetour.frame, edge, capture);
          return api.return(s, { capture });
        }
        case "link": {
          const edge = linkOf(s);
          return edge ? api.goTo(s, edge.id, { capture }) : s;
        }
      }
    },
  };
  return api;
}

/**
 * The handout order (concept §14 "handout"): the default route with every linked instance
 * expanded into its own scene list, in order.
 */
export function defaultRouteOrder(manifest: StoryManifest): SceneKey[] {
  const instances = new Map<SceneKey, ReadableSection>();
  for (const s of manifest.sections)
    if (isReadableSection(s) && s.scenes.length) instances.set(s.id, s);
  const route =
    manifest.routes.find((r) => r.default) ?? manifest.routes[0] ?? null;
  const out: SceneKey[] = [];
  const expand = (key: SceneKey, depth: number) => {
    const inst = instances.get(key);
    if (inst && depth <= MAX_INSTANCE_DEPTH)
      for (const member of inst.scenes) expand(member, depth + 1);
    else out.push(key);
  };
  for (const stop of route?.stops ?? []) expand(stop, 1);
  return out;
}

export interface ManifestProblem {
  readonly code:
    | "unknown-key"
    | "two-continues"
    | "empty-section"
    | "depth"
    | "no-route"
    | "duplicate-id"
    | "explanation-missing";
  readonly key: string;
}

/**
 * Structural checks the controller relies on. The producer (DG-288) and the compiler (DG-287,
 * DG-294) refuse these at save; the controller reports them for a stale manifest instead of
 * walking a broken graph.
 */
export function validateManifest(manifest: StoryManifest): ManifestProblem[] {
  const problems: ManifestProblem[] = [];
  const keys = new Set<SceneKey>();
  for (const entry of [...manifest.scenes, ...manifest.sections]) {
    if (keys.has(entry.id))
      problems.push({ code: "duplicate-id", key: entry.id });
    keys.add(entry.id);
  }
  const known = (key: SceneKey) => keys.has(key);
  for (const scene of manifest.scenes) {
    if (scene.id.split(SEP).length - 1 > MAX_INSTANCE_DEPTH)
      problems.push({ code: "depth", key: scene.id });
    if (!isPlaceholder(scene) && !scene.explanation?.trim())
      problems.push({ code: "explanation-missing", key: scene.id });
  }
  for (const section of manifest.sections) {
    // A placeholder section is never entered, so its key may sit one level below the bound:
    // the producer's `too-deep` (and `cycle`) placeholder is the instance it refused there.
    // Nothing deeper is ever produced, so a placeholder below that is still `depth`.
    const segments = section.id.split(SEP).length;
    if (!isReadableSection(section)) {
      if (segments > MAX_INSTANCE_DEPTH + 1)
        problems.push({ code: "depth", key: section.id });
      continue;
    }
    if (segments > MAX_INSTANCE_DEPTH)
      problems.push({ code: "depth", key: section.id });
    if (!section.scenes.length)
      problems.push({ code: "empty-section", key: section.id });
    for (const key of [
      ...section.scenes,
      ...section.details,
      ...(section.complete ? [section.complete] : []),
    ])
      if (!known(key)) problems.push({ code: "unknown-key", key });
  }
  for (const route of manifest.routes)
    for (const stop of route.stops)
      if (!known(stop)) problems.push({ code: "unknown-key", key: stop });
  if (!manifest.routes.length) problems.push({ code: "no-route", key: "" });
  const continues = new Map<SceneKey, number>();
  for (const c of manifest.connections) {
    for (const key of [c.from, c.to])
      if (!known(key)) problems.push({ code: "unknown-key", key });
    if (c.meaning === "continue")
      continues.set(c.from, (continues.get(c.from) ?? 0) + 1);
  }
  for (const [key, count] of continues)
    if (count > 1) problems.push({ code: "two-continues", key });
  return problems;
}

/**
 * Applies a manifest re-fetched mid-session (owner decision U3). Revisions are fixed per
 * session (S14), so only access is taken from the re-fetch: a scene or section the session can
 * read that the re-fetch answers as a placeholder becomes that placeholder; everything else
 * (revision ids, titles, structure) stays as the session opened it. A scene that becomes
 * readable again stays a placeholder until a new session.
 *
 * A section turned placeholder keeps its structure in the session (the re-fetch drops it, but
 * the reader's position needs it); its title is withheld and every scene inside it becomes a
 * placeholder with the section's fallback. Returns the keys of every revoked scene.
 */
export function applyRefetchedManifest(
  session: StoryManifest,
  refetched: StoryManifest,
): { manifest: StoryManifest; revoked: SceneKey[] } {
  const fresh = new Map<SceneKey, ManifestScene | ManifestSection>();
  for (const entry of [...refetched.scenes, ...refetched.sections])
    fresh.set(entry.id, entry);
  const lostSections = session.sections.filter((section) => {
    const now = fresh.get(section.id);
    return !isPlaceholder(section) && now !== undefined && isPlaceholder(now);
  });
  const lostIn = (key: SceneKey) =>
    lostSections.find((section) => within(key, section.id));
  const revoked: SceneKey[] = [];
  const scenes = session.scenes.map((scene): ManifestScene => {
    if (isPlaceholder(scene)) return scene;
    const now = fresh.get(scene.id);
    if (now && isPlaceholder(now)) {
      revoked.push(scene.id);
      return { id: scene.id, status: now.status, fallback: now.fallback };
    }
    const section = lostIn(scene.id);
    if (section) {
      const placeholder = fresh.get(section.id) as PlaceholderEntry;
      revoked.push(scene.id);
      return {
        id: scene.id,
        status: placeholder.status,
        fallback: placeholder.fallback,
      };
    }
    return scene;
  });
  const sections = session.sections.map((section): ManifestSection =>
    lostSections.includes(section) && !isPlaceholder(section)
      ? { ...section, title: UNAVAILABLE_TITLE }
      : section,
  );
  return { manifest: { ...session, scenes, sections }, revoked };
}

/**
 * Drops every capture that belongs to a revoked scene: in the return stack, in history and the
 * pending `restore`. Its beat goes back to 0 (a placeholder has one position).
 */
export function dropCaptures(
  s: NavState,
  revoked: readonly SceneKey[],
): NavState {
  if (!revoked.length) return s;
  const gone = new Set(revoked);
  const frame = (f: Frame): Frame =>
    gone.has(f.origin) ? { ...f, capture: undefined, beat: 0 } : f;
  return {
    ...s,
    beat: gone.has(s.node) ? 0 : s.beat,
    restore: gone.has(s.node) ? undefined : s.restore,
    stack: s.stack.map(frame),
    history: s.history.map((h) => ({
      ...h,
      beat: gone.has(h.node) ? 0 : h.beat,
      capture: gone.has(h.node) ? undefined : h.capture,
      stack: h.stack.map(frame),
    })),
  };
}

/** True when the 10-minute browser recheck (U3) is due. */
export function recheckDue(lastCheckedAt: number, now: number): boolean {
  return now - lastCheckedAt >= MANIFEST_RECHECK_MS;
}

/** Who owns keyboard focus when a key arrives (concept §4 "Asset interaction and focus"). */
export type FocusOwner =
  "chrome" | "stage" | "text-field" | "media" | "canvas" | "frame" | "map";

export type KeyOperation =
  | "continue"
  | "explore"
  | "return"
  | "back"
  | "link"
  | "map"
  | "overview"
  | "leave-frame"
  | "close-map";

/** The story keyboard map (DG-289 "Keyboard"). DG-289's docs section lists the same rows. */
export const STORY_KEYS: readonly {
  readonly key: string;
  readonly op: KeyOperation;
}[] = [
  { key: "ArrowRight", op: "continue" },
  { key: " ", op: "continue" },
  { key: "ArrowDown", op: "explore" },
  { key: "ArrowUp", op: "return" },
  { key: "ArrowLeft", op: "back" },
  { key: "j", op: "link" },
  { key: "J", op: "link" },
  { key: "m", op: "map" },
  { key: "M", op: "map" },
  { key: "Home", op: "overview" },
];

/** Focus owners whose keys stay local: a text field, media controls, an active canvas, a frame. */
const LOCAL_OWNERS: ReadonlySet<FocusOwner> = new Set([
  "text-field",
  "media",
  "canvas",
  "frame",
]);

/**
 * The four arrow keys (DG-412, RS-32 v2 reading rule 5): they move the story also while an
 * active canvas (a diagram, an illustration, a document scene) owns focus; every other key stays
 * with it.
 */
const ARROW_KEYS: ReadonlySet<string> = new Set([
  "ArrowRight",
  "ArrowLeft",
  "ArrowUp",
  "ArrowDown",
]);

export interface KeyInput {
  readonly key: string;
  readonly altKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
}

/**
 * Maps a key to a story operation, or null when the key belongs to someone else. Keys never
 * advance the story while a text field, media control or frame owns focus; an active canvas
 * keeps every key but the four arrows, which always move the story (DG-412). Escape
 * leaves a frame or closes the map; a cross-origin frame may swallow it, so the chrome always
 * keeps a visible control outside the frame as well.
 */
export function operationForKey(
  input: KeyInput,
  owner: FocusOwner,
): KeyOperation | null {
  if (input.altKey || input.ctrlKey || input.metaKey) return null;
  if (input.key === "Escape")
    return owner === "frame"
      ? "leave-frame"
      : owner === "map"
        ? "close-map"
        : null;
  // DG-413: the story's map is its navigator, not a dialog: with it open (and focused) the four
  // arrows still move the story, as they do over a diagram.
  if ((owner === "canvas" || owner === "map") && ARROW_KEYS.has(input.key))
    return STORY_KEYS.find((row) => row.key === input.key)?.op ?? null;
  if (LOCAL_OWNERS.has(owner)) return null;
  if (owner === "map")
    return input.key === "m" || input.key === "M" ? "close-map" : null;
  return STORY_KEYS.find((row) => row.key === input.key)?.op ?? null;
}

/** DG-413: what a click on the navigator does, as one step of the controller. */
export interface NavigatorMove {
  readonly state: NavState;
  /** How the scene is entered (the transition's meaning). */
  readonly meaning: "explore" | "goto";
  readonly edgeId: string | null;
}

/**
 * DG-413 milestone 4: a click on the navigator goes there. A detour (the end of an Explore
 * connection that leaves the current scene, or a stop of the current route) is entered from the
 * scene it hangs from, so Up, and Right inside it, return there (the two-direction rule);
 * anything else is a map jump (`nav.jump`: the stack is cleared, Back still works). Null when the
 * key is the current scene or unknown.
 */
export function navigatorMove(
  nav: Navigator,
  s: NavState,
  key: SceneKey,
  options: CaptureOption = {},
): NavigatorMove | null {
  const { manifest } = nav;
  if (key === s.node) return null;
  if (!manifest.scenes.some((scene) => scene.id === key)) return null;
  const explores = manifest.connections.filter(
    (c) => c.meaning === "explore" && c.to === key,
  );
  const here = explores.find((c) => c.from === s.node);
  if (here)
    return {
      state: nav.explore(s, here.id, options),
      meaning: "explore",
      edgeId: here.id,
    };
  const stops =
    manifest.routes.find((route) => route.id === s.route)?.stops ?? [];
  const hung = stops
    .map((stop) => explores.find((c) => c.from === stop))
    .find((c) => c !== undefined);
  if (hung) {
    // The scene it hangs from is passed through, never shown: it has no capture of its own,
    // and Back undoes the click (to `s`), not to the scene passed through.
    const origin = nav.jump(s, hung.from, options);
    const entered = nav.explore(origin, hung.id);
    return {
      state: { ...entered, history: origin.history },
      meaning: "explore",
      edgeId: hung.id,
    };
  }
  return { state: nav.jump(s, key, options), meaning: "goto", edgeId: null };
}
