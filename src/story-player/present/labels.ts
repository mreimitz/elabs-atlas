/**
 * Present's strings (DG-291 "UI states and recovery") and the next-action label. The label is
 * built from the controller's `successor` (its kind, its destination and its own label); the
 * controller has no `nextAction()` yet (see the DG-291 report), so this one function stands in
 * for it and the view never decides what Continue does.
 */
import type { NavState, Navigator } from "../navigation";

export const PRESENT_LABELS = {
  presenterRegion: "Presenter view",
  audienceRegion: "Audience view",
  openAudience: "Open audience window",
  audienceOpen: (stop: number | null) =>
    stop ? `Audience window open · scene ${stop}` : "Audience window open",
  noAudience: "No audience window",
  /** DG-412: the audience icon's tooltip while no audience window is open (the dot's meaning). */
  audienceClosed: "Audience window is closed. Open it",
  rehearsing: "Rehearsing: no audience window",
  audienceBlank: "Audience is seeing the waiting screen.",
  waitingWithoutAudience: "Waiting screen enabled. No audience window is open.",
  waitingHint: "Navigate privately. Press B to resume.",
  blank: "Show waiting screen",
  unblank: "Resume presentation",
  // DG-412 (RS-32 v2 target-24): the top bar's names.
  search: "Find a scene",
  searchTitle: "Find a scene",
  searchDescription:
    "Only you see this. The audience moves when you choose Show to audience.",
  searchField: "Scene title",
  searchEmpty: "No scene matches.",
  showToAudience: "Show to audience",
  prepareSlide: "Prepare slide",
  searchWaitingDescription:
    "Only you see this. Choose a slide to prepare; the audience keeps seeing the waiting screen until you resume.",
  showHere: "Go to scene",
  end: "End story",
  endRehearsal: "End rehearsal",
  close: "Close",
  next: "Next",
  notes: "Notes",
  noNotes: "No notes for this scene.",
  unfinishedTitle: "This scene is not finished",
  unfinishedWhy: "Only you see this. The audience sees the area blank.",
  explore: "Detours from here",
  returnsHere: "returns here",
  minutes: (n: number) => `${n} min`,
  position: "Where the route stands",
  elapsed: "Elapsed",
  /** DG-412: the word after the clock in the top bar. */
  elapsedWord: "elapsed",
  /** DG-412: the position line under the scene ("Detour from scene 2 · Title"). */
  detourFrom: (n: number | null) => (n ? `Detour from scene ${n}` : "Detour"),
  buildOf: (b: number, n: number) => `build ${b} of ${n}`,
  sceneOf: (i: number, k: number) => `Scene ${i} of ${k}`,
  offRoute: "Off the route",
  beatOf: (b: number, n: number) => `Beat ${b} of ${n}`,
  sectionOf: (n: number, m: number) => `Section ${n} of ${m}`,
  thisDeviceOnly: "Opens on this device only",
  displaced: "This story is now presented from another tab.",
  storyUnavailable: "This story is no longer available to you",
  contentUnavailable: "Content unavailable",
  reconnecting: "Reconnecting…",
  waiting: "Waiting for the presenter…",
  endedTitle: "End of story",
  blankRegion: "Waiting screen",
  // DG-364: presenter view is a layout of the one player.
  readerView: "Reader view",
  upcoming: "Coming up",
  nextBuild: (label: string) => `Next build: ${label}`,
  nextScene: (title: string) => `Next scene: ${title}`,
  noNextScene: "Next scene: none, the story ends here",
} as const;

/**
 * DG-364: what comes next, both of it: the next build of this scene (a reveal or beat still to
 * show) and the next scene. Null for a build when the next press changes scene.
 */
export function upcoming(
  nav: Navigator,
  state: NavState,
  nextScene: string | null,
): { readonly build: string | null; readonly scene: string } {
  const next = nav.successor(state);
  const beats = nav.beatsOf(state.node);
  const build =
    next.kind === "beat"
      ? PRESENT_LABELS.nextBuild(
          beats > 1
            ? PRESENT_LABELS.beatOf(Math.min(beats, state.beat + 2), beats)
            : next.label,
        )
      : null;
  return {
    build,
    scene: nextScene
      ? PRESENT_LABELS.nextScene(nav.title(nextScene))
      : PRESENT_LABELS.noNextScene,
  };
}

/** "Continue: Evidence", "Next reveal", "Return to Platform overview", "Finish …", "End of story". */
export function nextActionLabel(nav: Navigator, state: NavState): string {
  const next = nav.successor(state);
  switch (next.kind) {
    case "scene":
      return next.to ? `Continue: ${nav.title(next.to)}` : next.label;
    case "end":
      return PRESENT_LABELS.endedTitle;
    default:
      return next.label;
  }
}

export interface RoutePosition {
  /** "Scene 3 of 6" on the route, else "Off the route". */
  readonly scene: string;
  /** "Section 2 of 4" when the scene sits in a shared section of the route. */
  readonly section: string | null;
  /** "Beat 2 of 3" for a scene with more than one beat. */
  readonly beat: string | null;
}

export function routePosition(nav: Navigator, state: NavState): RoutePosition {
  const route = nav.manifest.routes.find((r) => r.id === state.route);
  const stops = route?.stops ?? [];
  const index = state.routeIndex;
  const onRoute = index !== null && index >= 0 && index < stops.length;
  const beats = nav.beatsOf(state.node);
  const stop = onRoute ? stops[index] : undefined;
  const inSection = Boolean(
    stop && stop !== state.node && state.node.startsWith(`${stop}/`),
  );
  const sections = stops.filter((key) =>
    nav.manifest.sections.some((s) => s.id === key),
  );
  return {
    scene: onRoute
      ? PRESENT_LABELS.sceneOf(index + 1, stops.length)
      : PRESENT_LABELS.offRoute,
    section:
      inSection && stop
        ? PRESENT_LABELS.sectionOf(sections.indexOf(stop) + 1, sections.length)
        : null,
    beat: beats > 1 ? PRESENT_LABELS.beatOf(state.beat + 1, beats) : null,
  };
}
