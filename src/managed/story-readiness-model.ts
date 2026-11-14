/**
 * DG-295: what the readiness list shows, without React: the class names, the route order
 * (default route first, then as the report lists them), the row order (by the route's stops, a
 * scene with two problems listed twice), each row's place ("Stop 4"), and the sentences for a clean route and for what the check cannot prove.
 *
 * Wording rule (the item's "Honest readiness"): a clean report says "Ready on this device",
 * never "Ready everywhere" or "everything works": the server cannot see the audience's network,
 * a second screen or the devices in the room, and the list says so.
 */
import type { Story } from "../../server/managed/story-envelope.mjs";
import { routeStops } from "../spec/story-reachability.mjs";
import type {
  ReadinessProblem,
  ReadinessRoute,
  StoryReadiness,
} from "./story-readiness-client";

/** The classes in the item's words, and the owner's for an unfinished slide. */
export const READINESS_CLASS_LABELS: Readonly<Record<string, string>> = {
  unavailable: "Unavailable",
  restricted: "Restricted",
  "demo-unframeable": "Demo cannot be framed",
  "media-missing": "Media missing",
  unreachable: "Unreachable stop",
  "source-changed": "Source changed",
  "over-budget": "Over budget",
  unfinished: "Needs content",
};

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

export const READINESS_LABELS = {
  tab: "Readiness",
  region: "Story readiness",
  check: "Check readiness",
  intro:
    "Checks every route for what will not work when you present: stops, demos, videos and shared sections.",
  checking: "Checking readiness…",
  failed: "Readiness could not be checked",
  failedWhy: "The story stays openable. Try again in a moment.",
  retry: "Try again",
  mainPath: "Default route",
  problems: (n: number) => plural(n, "problem", "problems"),
  openStop: "Open stop",
  openStopFor: (place: string) => `Open ${place.toLowerCase()}`,
  fixRoute: "Fix the route",
  newTab: "Switch to a new tab",
  openSource: "Open source",
  preview: "Preview my story",
  informational: "Informational",
  /** A class the list has no name for yet (added on the server later). */
  otherClass: "Problem",
  /** `scenes` null: the surface cannot count them, so the sentence names the routes only. */
  ready: "Ready on this device",
  readyDetail: (scenes: number | null, routes: number, when: string) =>
    `${scenes === null ? "" : `${plural(scenes, "stop", "stops")} on `}${plural(routes, "route", "routes")}, checked ${when}`,
  notChecked: (what: string) => `Not checked: ${what}.`,
  sheetTitle: "Readiness",
  sheetDescription: "What will not work when you present this story.",
} as const;

const NOT_CHECKED: Readonly<Record<string, string>> = {
  "network-reach": "network reach",
  "second-screen": "a second screen",
  "audience-devices": "the audience's devices",
  "demo-framing": "whether every demo can be shown inside the story",
};

export function classLabel(name: string): string {
  return READINESS_CLASS_LABELS[name] ?? READINESS_LABELS.otherClass;
}

/** The routes in the list's order: the default route first, then as the report lists them. */
export function orderedRoutes(report: StoryReadiness): ReadinessRoute[] {
  return [
    ...report.routes.filter((route) => route.default),
    ...report.routes.filter((route) => !route.default),
  ];
}

/**
 * A route's rows in route order: by stop, and inside one stop as the report lists them (the
 * played order, a section's scenes after its instance row). Every problem is its own row.
 */
export function orderedProblems(route: ReadinessRoute): ReadinessProblem[] {
  return route.problems
    .map((problem, at) => ({ problem, at }))
    .sort((a, b) => a.problem.stop - b.problem.stop || a.at - b.at)
    .map(({ problem }) => problem);
}

/**
 * A row's place, in the map's own number: the route's stop it sits at. A section's inner scene has
 * no stop of its own on the map; its row says the section's stop.
 */
export function placeLabel(problem: ReadinessProblem): string {
  return `Stop ${problem.stop}`;
}

/** "just now" within a minute of the check, else the time it ran. */
export function checkedWhen(checkedAt: string, now = Date.now()): string {
  const at = Date.parse(checkedAt);
  if (Number.isNaN(at) || Math.abs(now - at) < 60_000) return "just now";
  return `at ${new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
}

/** The sentence under a report: the checks the server cannot run. */
export function notCheckedSentence(notChecked: readonly string[]): string {
  const parts = notChecked.map((name) => NOT_CHECKED[name] ?? name);
  if (!parts.length) return "";
  const last = parts[parts.length - 1] ?? "";
  const text =
    parts.length === 1 ? last : `${parts.slice(0, -1).join(", ")} and ${last}`;
  return READINESS_LABELS.notChecked(text);
}

export interface SceneCounts {
  /** Distinct scenes and section instances on every route together. */
  total: number;
  byRoute: ReadonlyMap<string, number>;
}

/**
 * How many scenes the check covered, from the authored envelope (src/spec/story-reachability.mjs
 * `routeStops`, the same flattening the server walks): owned sections are expanded; a linked
 * section instance counts as one, since what its source holds is the server's to read.
 */
export function sceneCounts(story: Story | null | undefined): SceneCounts {
  const byRoute = new Map<string, number>();
  const all = new Set<string>();
  for (const route of routeStops(story)) {
    const keys = new Set(route.stops.flatMap((stop) => stop.keys));
    byRoute.set(route.route, keys.size);
    for (const key of keys) all.add(key);
  }
  return { total: all.size, byRoute };
}

/** Whether no route has a problem (informational rows included: a clean report has none). */
export function isClean(report: StoryReadiness): boolean {
  return report.routes.every((route) => route.problems.length === 0);
}
