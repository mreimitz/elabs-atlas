/**
 * DG-411 (RS-32 v2, `scripts/spikes/rs32/design/v2/README.md`): the story page in reading, React
 * free. Two tabs over one story: Routes (every route one row, its scenes one sideways line) and
 * Scenes (every scene once, grouped by section, the ones no reader reaches last). Nothing here
 * writes; the page only reads what `openingModel` and `routeMapModel` already derived.
 */
import type { SceneKey, SceneType } from "../manifest";
import { EXPLORE_LABELS, type OpeningModel } from "./explore-model";
import type { Detour, RouteMapModel } from "./route-map-model";
import type { PageCheck } from "./storyline-model";
import type { DiagramIssue } from "../../state/compile-text";

export const BOARD_LABELS = {
  routes: "Routes",
  scenes: "Scenes",
  views: "Views of this story",
  by: "By",
  updated: "Updated",
  mainRoute: "Main route",
  main: "Main",
  findRoute: "Find a route",
  findScene: "Find a scene",
  play: (route: string) => `Play ${route}`,
  playFrom: "Play from here",
  earlier: "Earlier scenes",
  later: "Later scenes",
  earlierOf: (route: string) => `Earlier scenes of ${route}`,
  laterOf: (route: string) => `Later scenes of ${route}`,
  more: "More",
  moreFor: (route: string) => `More for ${route}`,
  presenter: "Play with presenter view",
  rehearse: "Rehearse",
  frame: (route: string, n: number, of: number, title: string) =>
    `${route}, scene ${n} of ${of}: ${title}`,
  detours: (n: number) => plural(n, "detour"),
  detourFrame: (title: string) => `Detour: ${title}`,
  range: (from: number, to: number, of: number) => `${from}–${to} of ${of}`,
  noRoute: (query: string) => `No route matches “${query}”.`,
  noScene: (query: string) => `No scene matches “${query}”.`,
  allRoutes: "Show all routes",
  allScenes: "Show all scenes",
  notOnRoute: "Not on any route",
  neverReached: (n: number) =>
    n > 1 ? "readers never reach them" : "readers never reach it",
  ungrouped: "Scenes",
  detourOf: (title: string) => `Detour of “${title}”`,
  onRoutes: (on: number, of: number) =>
    on === 0
      ? "On no route"
      : on === of
        ? `On all ${of} routes`
        : `On ${on} of ${of} routes`,
  untitledStory: "Untitled story",
  untitledRoute: "Untitled route",
  optional: "optional",
} as const;

export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** The kind names the page shows; the same words as `TYPE_FACES` (scene-preview.tsx). */
const KIND_NAMES: Record<SceneType, string> = {
  slide: "Slide",
  diagram: "Diagram",
  illustration: "Illustration",
  chart: "Chart",
  whiteboard: "Whiteboard",
  "document-excerpt": "Document excerpt",
  image: "Image",
  demo: "Web demo",
  video: "Video",
};

/** Above these counts the tab's find field shows (README, reading rule 9). */
export const FIND_ABOVE = { routes: 5, scenes: 8 } as const;

const TOKEN = /\{\{[^{}]*\}\}/;

/** True when a text still holds a raw template token such as `{{ title }}`. */
export function hasTemplateToken(value: string | null | undefined): boolean {
  return typeof value === "string" && TOKEN.test(value);
}

const clean = (value: string | null | undefined): string | null =>
  value && value.trim() && !hasTemplateToken(value) ? value.trim() : null;

export function kindName(type: SceneType | null): string | null {
  return type ? (KIND_NAMES[type] ?? null) : null;
}

/** "Slide · 3 steps"; a linked section reads "Section · n scenes". */
export function kindLine(
  type: SceneType | null,
  steps: number | undefined,
  optional = false,
): string {
  const parts = [kindName(type) ?? ""];
  if (steps && steps > 1) parts.push(plural(steps, "step"));
  if (optional) parts.push(BOARD_LABELS.optional);
  return parts.filter(Boolean).join(" · ");
}

/** A title the reader can see: never a template token, never empty. */
export function sceneTitle(
  title: string | null,
  type: SceneType | null,
): string {
  return clean(title) ?? kindName(type) ?? EXPLORE_LABELS.restricted;
}

export interface BoardHead {
  readonly title: string;
  readonly promise: string | null;
  readonly owner: string | null;
  readonly updated: string | null;
  readonly mainRoute: string | null;
}

/** "21 Nov 2026" from an ISO date; null when it does not parse. */
export function formatUpdated(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

export function boardHead(
  model: OpeningModel,
  rows: readonly RouteRow[],
): BoardHead {
  const raw = model.title;
  const title =
    clean(raw) ??
    clean(model.byline?.documentName) ??
    BOARD_LABELS.untitledStory;
  return {
    title,
    promise: clean(model.promise),
    owner: clean(model.byline?.owner),
    updated: formatUpdated(model.byline?.updated),
    mainRoute: rows.find((row) => row.main)?.title ?? null,
  };
}

export interface DetourItem {
  readonly detour: Detour;
  readonly key: SceneKey;
  readonly title: string;
  readonly kind: string;
  readonly type: SceneType | null;
  readonly restricted: boolean;
}

export interface RouteFrame {
  readonly key: SceneKey;
  /** 1-based station number on this route. */
  readonly number: number;
  readonly title: string;
  readonly type: SceneType | null;
  readonly kind: string;
  readonly restricted: boolean;
  /** A stop the presenter may skip (the route's `optional`). */
  readonly optional: boolean;
  readonly detours: readonly DetourItem[];
  /** Its column on the route map (`onInsert`'s boundaries count these). */
  readonly column: number;
  /** A shared (linked) section, not one scene. */
  readonly linked: boolean;
}

export interface RouteRow {
  readonly id: string;
  readonly title: string;
  /** False: the route has no name yet (or a raw template token); edit shows a prompt. */
  readonly named: boolean;
  readonly audience: string | null;
  readonly main: boolean;
  /** Scenes the route takes, linked sections expanded. */
  readonly scenes: number;
  readonly detours: number;
  readonly frames: readonly RouteFrame[];
}

/**
 * "For steering committee": an audience as a route's line reads it (its first letter lowered),
 * unless it starts with an acronym ("CFO", "IT team"): its second letter is a capital too.
 */
export function audienceLine(audience: string): string {
  const [first = "", second = ""] = audience;
  const acronym = second !== "" && second !== second.toLowerCase();
  return `For ${acronym ? first : first.toLowerCase()}${audience.slice(first.length)}`;
}

/** "For steering committee · 5 scenes · 1 detour" (the audience's first letter lowered). */
export function routeMeta(row: RouteRow): string {
  const parts: string[] = [];
  if (row.audience) parts.push(audienceLine(row.audience));
  parts.push(plural(row.scenes, "scene"));
  if (row.detours) parts.push(plural(row.detours, "detour"));
  return parts.join(" · ");
}

export function routeRows(model: OpeningModel, map: RouteMapModel): RouteRow[] {
  const scenes = new Map(model.scenes.map((scene) => [scene.key, scene]));
  return map.routes.map((line) => {
    const optional = new Set(model.optional?.[line.id] ?? []);
    const frames = line.stops.flatMap((key, index): RouteFrame[] => {
      const column = map.columns.find((c) => c.key === key);
      if (!column) return [];
      const scene = scenes.get(key);
      const linked = column.kind === "linked-section";
      const detours = map.detours
        .filter((d) => d.fromColumn === column.index)
        .map((detour): DetourItem => {
          const target = scenes.get(detour.to);
          const restricted =
            detour.restricted || !target || target.title === null;
          return {
            detour,
            key: detour.to,
            restricted,
            type: target?.type ?? null,
            title: restricted
              ? EXPLORE_LABELS.restricted
              : sceneTitle(target.title, target.type),
            kind: restricted ? "" : kindLine(target.type, target.steps),
          };
        });
      const isOptional = optional.has(key);
      return [
        {
          key,
          number: index + 1,
          optional: isOptional,
          restricted: column.restricted,
          type: column.type,
          title: column.restricted
            ? EXPLORE_LABELS.restricted
            : sceneTitle(column.title, column.type),
          kind: linked
            ? `Section · ${plural(column.sceneCount, "scene")}`
            : kindLine(column.type, scene?.steps, isOptional),
          detours,
          column: column.index,
          linked,
        },
      ];
    });
    return {
      id: line.id,
      title: clean(line.title) ?? BOARD_LABELS.untitledRoute,
      named: clean(line.title) !== null,
      audience: clean(line.audience),
      main: line.main,
      scenes: line.scenes,
      detours: frames.reduce((sum, frame) => sum + frame.detours.length, 0),
      frames,
    };
  });
}

/** Every word of the query in the route's name or audience (the v2 page's find field). */
export function filterRows(
  rows: readonly RouteRow[],
  query: string,
): RouteRow[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...rows];
  return rows.filter((row) => {
    const text = `${row.title} ${row.audience ?? ""}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

export interface SceneCard {
  readonly key: SceneKey;
  readonly title: string;
  readonly type: SceneType | null;
  readonly kind: string;
  readonly restricted: boolean;
  /** The title of the scene this one is a detour of, when no route stops on it. */
  readonly detourOf: string | null;
  readonly use: string;
}

export interface SceneGroup {
  /** The owned section's id when the page knows it; null for Scenes, linked and unused groups. */
  readonly id: string | null;
  readonly title: string;
  /** "Not on any route": last, dimmed. */
  readonly unused: boolean;
  readonly cards: readonly SceneCard[];
}

/**
 * The Scenes tab: each scene once, in the story's order, grouped by the story's own section, else
 * its linked section, else one "Scenes" group. Scenes no route stops on and no detour reaches go
 * to "Not on any route", last.
 */
export function sceneGroups(
  model: OpeningModel,
  map: RouteMapModel,
): SceneGroup[] {
  const routes = map.routes;
  const titleOf = new Map(
    model.scenes.map((s) => [
      s.key,
      s.title === null
        ? EXPLORE_LABELS.restricted
        : sceneTitle(s.title, s.type),
    ]),
  );
  const parentOf = new Map<SceneKey, SceneKey>();
  for (const detour of map.detours) {
    if (!parentOf.has(detour.to)) parentOf.set(detour.to, detour.from);
  }
  const ownGroup = new Map<SceneKey, { id: string | null; title: string }>();
  for (const group of model.groups ?? []) {
    for (const key of group.scenes)
      if (!ownGroup.has(key))
        ownGroup.set(key, { id: group.id ?? null, title: group.title });
  }
  const onRoutes = (key: SceneKey) =>
    routes.filter((line) =>
      line.stops.some((stop) => stop === key || key.startsWith(`${stop}/`)),
    ).length;
  const order: string[] = [];
  const groups = new Map<string, SceneCard[]>();
  const heads = new Map<string, { id: string | null; title: string }>();
  const unused: SceneCard[] = [];
  for (const scene of model.scenes) {
    const restricted = scene.title === null;
    const on = onRoutes(scene.key);
    const parent = on === 0 ? parentOf.get(scene.key) : undefined;
    const detourOf =
      parent !== undefined ? (titleOf.get(parent) ?? null) : null;
    const card: SceneCard = {
      key: scene.key,
      title: restricted
        ? EXPLORE_LABELS.restricted
        : sceneTitle(scene.title, scene.type),
      type: scene.type,
      kind: restricted ? "" : kindLine(scene.type, scene.steps),
      restricted,
      detourOf,
      use:
        detourOf !== null
          ? BOARD_LABELS.detourOf(detourOf)
          : BOARD_LABELS.onRoutes(on, routes.length),
    };
    if (on === 0 && detourOf === null) {
      unused.push(card);
      continue;
    }
    const own = ownGroup.get(scene.key);
    const head = {
      id: own?.id ?? null,
      title:
        clean(own?.title) ??
        clean(scene.sectionTitle) ??
        BOARD_LABELS.ungrouped,
    };
    // A section's id keeps two sections with one title apart; the rest group by title.
    const slot = head.id !== null ? `id:${head.id}` : `title:${head.title}`;
    if (!groups.has(slot)) {
      groups.set(slot, []);
      heads.set(slot, head);
      order.push(slot);
    }
    groups.get(slot)!.push(card);
  }
  // Story order (visual review 2026-11-22, target-05): the map's columns are the story's order;
  // a detour follows the scene it leaves from, in the authored detour order; ties keep the
  // manifest order.
  const columnOf = (key: SceneKey): number => {
    const column = map.columns.find(
      (c) => c.key === key || key.startsWith(`${c.key}/`),
    );
    return column ? column.index : Number.POSITIVE_INFINITY;
  };
  const manifestAt = new Map(model.scenes.map((s, i) => [s.key, i]));
  const detourAt = new Map<SceneKey, number>();
  map.detours.forEach((d, i) => {
    if (!detourAt.has(d.to)) detourAt.set(d.to, i);
  });
  const rankOf = (key: SceneKey): [number, number, number, number] => {
    let at = key;
    let depth = 0;
    const seen = new Set<SceneKey>();
    while (columnOf(at) === Number.POSITIVE_INFINITY && parentOf.has(at)) {
      if (seen.has(at)) break;
      seen.add(at);
      at = parentOf.get(at)!;
      depth += 1;
    }
    return [
      columnOf(at),
      depth,
      depth > 0 ? (detourAt.get(key) ?? 0) : 0,
      manifestAt.get(key) ?? 0,
    ];
  };
  const before = (a: SceneKey, b: SceneKey) => {
    const [x, y] = [rankOf(a), rankOf(b)];
    for (let i = 0; i < 4; i += 1)
      if (x[i] !== y[i]) return x[i]! < y[i]! ? -1 : 1;
    return 0;
  };
  for (const cards of groups.values())
    cards.sort((a, b) => before(a.key, b.key));
  const firstOf = (slot: string) => groups.get(slot)![0]!.key;
  order.sort((a, b) => before(firstOf(a), firstOf(b)));
  const result: SceneGroup[] = order.map((slot) => ({
    id: heads.get(slot)!.id,
    title: heads.get(slot)!.title,
    unused: false,
    cards: groups.get(slot)!,
  }));
  if (unused.length)
    result.push({
      id: null,
      title: BOARD_LABELS.notOnRoute,
      unused: true,
      cards: unused,
    });
  return result;
}

/** Every word of the query in the scene's title or kind; empty groups drop out. */
export function filterGroups(
  groups: readonly SceneGroup[],
  query: string,
): SceneGroup[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...groups];
  return groups
    .map((group) => ({
      ...group,
      cards: group.cards.filter((card) => {
        const text = `${card.title} ${card.kind}`.toLowerCase();
        return words.every((word) => text.includes(word));
      }),
    }))
    .filter((group) => group.cards.length > 0);
}

export function sceneTotal(groups: readonly SceneGroup[]): number {
  return groups.reduce((sum, group) => sum + group.cards.length, 0);
}

/** Frames one view of a line holds at a container width (README, measured values). */
export function framesPerView(width: number): number {
  if (width > 1000) return 4.2;
  if (width > 700) return 3.2;
  if (width > 440) return 2.2;
  return 1.25;
}

/**
 * The pager over one line: which frames are fully seen and where Earlier/Later scroll to. A page
 * is the number of fully seen frames, so a move never skips a frame.
 */
export function linePager(input: {
  readonly scrollLeft: number;
  readonly clientWidth: number;
  readonly scrollWidth: number;
  /** Frame width plus the gap. */
  readonly pitch: number;
  readonly count: number;
}): {
  readonly fits: boolean;
  readonly first: number;
  readonly last: number;
  readonly atStart: boolean;
  readonly atEnd: boolean;
  readonly label: string;
  readonly step: number;
} {
  const { scrollLeft, clientWidth, scrollWidth, pitch, count } = input;
  const fits = scrollWidth <= clientWidth + 1 || pitch <= 0;
  const first =
    pitch > 0 ? Math.min(count, Math.round(scrollLeft / pitch) + 1) : 1;
  const seen =
    pitch > 0 ? Math.max(1, Math.floor((clientWidth + 1) / pitch)) : count;
  const last = Math.min(count, first + seen - 1);
  return {
    fits,
    first,
    last,
    atStart: scrollLeft <= 1,
    atEnd: scrollLeft + clientWidth >= scrollWidth - 1,
    label: BOARD_LABELS.range(first, last, count),
    step: seen * pitch,
  };
}

// ---------------------------------------------------------------------------------------------
// Edit (README, editing rules 1 to 6): the same page with an inspector. Pure helpers; the board
// turns each into one call of the story-editing paths the DG-363 page uses (StorylinePageEdit).

export const BOARD_EDIT_LABELS = {
  story: "Story",
  routesHeading: "Routes",
  mainCount: (n: number) => `main · ${n}`,
  storyTransition: "Transition between scenes",
  sceneTransition: "Transition into this scene",
  storyDefault: (name: string) => `Story default (${name.toLowerCase()})`,
  builtIn: (name: string) => `Default (${name.toLowerCase()})`,
  tipRoutes:
    "Select a scene to change it. Drag a scene along its line to move it, or onto another route to add it there. Double-click opens its editor.",
  tipScenes:
    "Select a scene to change it and to choose the routes it is on. Double-click opens its editor.",
  scene: (n: number | null) => (n === null ? "Scene" : `Scene ${n}`),
  detour: "Detour",
  addDetour: "Add a detour",
  duplicate: "Duplicate",
  deleteScene: "Delete scene",
  close: "Close",
  title: "Title",
  told: "What readers are told first",
  toldPrompt: "One sentence that sets up this scene",
  titlePrompt: "Name this scene",
  shared: (n: number) =>
    `One scene, used by ${n} routes. A change to its content shows in all of them.`,
  onRoute: (route: string) => `On ${route}`,
  stop: "Stop",
  optional: "Optional",
  off: "Off",
  onRoutes: "On routes",
  onRoutesCount: (on: number, of: number) => `${on} of ${of}`,
  position: (n: number) => `scene ${n}`,
  detourNote: (title: string) =>
    `A detour of “${title}”. Readers can open it on every route that stops there.`,
  newRoute: "New route",
  addScene: "Add scene",
  addSceneTo: (route: string) => `Add a scene to ${route}`,
  // DG-411: the Scenes tab in Edit (target-07): a tile per section group, a bar after the last.
  addSceneToGroup: (group: string) => `Add a scene to ${group}`,
  newSection: "New section",
  addAfter: (title: string) => `Add a scene after ${title}`,
  editRouteName: (route: string) => `Rename route ${route}`,
  editAudience: (route: string) => `Who ${route} is for`,
  audiencePrompt: "Who is it for?",
  routeName: "Route name",
  audience: "Audience",
  storyTitle: "Story title",
  storyPromise: "Story description",
  titlePromptStory: "Name this story",
  promisePrompt: "Say in one sentence what this story is about",
  routePrompt: "Name this route",
  more: "More",
  onlyStop: (route: string) => `The only scene on ${route}`,
} as const;

/** "Edit slide", "Edit diagram", "Edit demo", "Edit excerpt" (README, editing rule 2). */
export function editSceneLabel(type: SceneType | null, linked = false): string {
  if (linked) return "Edit section";
  switch (type) {
    case "slide":
      return "Edit slide";
    case "diagram":
      return "Edit diagram";
    case "demo":
      return "Edit demo";
    case "document-excerpt":
      return "Edit excerpt";
    case "illustration":
      return "Edit illustration";
    case "chart":
      return "Edit chart";
    case "whiteboard":
      return "Edit whiteboard";
    case "image":
      return "Edit image";
    case "video":
      return "Edit video";
    default:
      return "Edit scene";
  }
}

/** A text the author still has to write: empty, or a raw template token (reading rule 11). */
export function needsPrompt(value: string | null | undefined): boolean {
  return !clean(value);
}

/** What a drop of a frame does: a move along its own line, or an add onto another route. */
export type DropPlan =
  | {
      readonly kind: "move";
      readonly route: string;
      readonly stop: SceneKey;
      /** The 0-based index the stop takes (`moveStop`'s `to`). */
      readonly to: number;
    }
  | {
      readonly kind: "add";
      readonly route: string;
      readonly key: SceneKey;
      /** The 0-based place on the route (`setSceneVisibility`'s `at`). */
      readonly at: number;
    };

/**
 * A frame dragged from `from` and dropped before `before` on `onto` (null: at the end, the add
 * tile). Along its own line it moves; onto another route it is added there, unless that route
 * already stops at it. Null: nothing changes.
 */
export function dropPlan(
  rows: readonly RouteRow[],
  from: { readonly route: string; readonly key: SceneKey },
  onto: string,
  before: SceneKey | null,
): DropPlan | null {
  const row = rows.find((r) => r.id === onto);
  if (!row || before === from.key) return null;
  const keys = row.frames.map((f) => f.key);
  if (from.route === onto) {
    const now = keys.indexOf(from.key);
    if (now < 0) return null;
    const rest = keys.filter((k) => k !== from.key);
    const to = before === null ? rest.length : rest.indexOf(before);
    if (to < 0 || to === now) return null;
    return { kind: "move", route: onto, stop: from.key, to };
  }
  if (keys.includes(from.key)) return null;
  const at = before === null ? keys.length : keys.indexOf(before);
  if (at < 0) return null;
  return { kind: "add", route: onto, key: from.key, at };
}

/** Alt with an arrow: the frame one place earlier or later on its own line. */
export function nudgePlan(
  row: RouteRow,
  key: SceneKey,
  by: -1 | 1,
): DropPlan | null {
  const now = row.frames.findIndex((f) => f.key === key);
  const to = now + by;
  if (now < 0 || to < 0 || to >= row.frames.length) return null;
  return { kind: "move", route: row.id, stop: key, to };
}

export interface SceneUse {
  readonly route: string;
  readonly title: string;
  /** 1-based place on the route; null when the route does not stop there. */
  readonly position: number | null;
  /** The route stops only here: it cannot be taken off (a route keeps one stop). */
  readonly only: boolean;
}

/** Every route with the scene's place on it (the Scenes tab's checklist, editing rule 5). */
export function sceneUse(rows: readonly RouteRow[], key: SceneKey): SceneUse[] {
  return rows.map((row) => {
    const at = row.frames.findIndex((f) => f.key === key);
    return {
      route: row.id,
      title: row.title,
      position: at < 0 ? null : at + 1,
      only: at >= 0 && row.frames.length === 1,
    };
  });
}

/** The story compile's own stage (L-4xx), which the page computes from the text being edited. */
const STORY_STAGE = /^L-4\d\d$/;
/** The story's front matter check: the workspace computes its live copy, so the page leaves it. */
const FRONT_MATTER_CODE = "L-001";

export interface PageProblems {
  /** The page's checks as Done lists them: the sentence, never the code (kept as data). */
  readonly issues: readonly DiagramIssue[];
  checkOf(issue: DiagramIssue): PageCheck | undefined;
  /** Another publisher's copy of a problem the page shows from the text being edited. */
  supersedes(issue: DiagramIssue): boolean;
}

/**
 * DG-411 (owner ruling 2026-11-22): the story page's checks join Done's problem list instead of a
 * list on the page. Each check is one issue whose message is its sentence; the saved text's
 * copies of the story stage (L-4xx) and of the codes the page shows are the page's, so they show
 * once and follow the edits.
 */
export function pageProblems(checks: readonly PageCheck[]): PageProblems {
  const own = new Map<DiagramIssue, PageCheck>();
  const codes = new Set<string>();
  const issues = checks
    .filter((check) => check.code !== FRONT_MATTER_CODE)
    .map((check) => {
      const issue: DiagramIssue = {
        stage: "dialect",
        path: "",
        code: check.code,
        message: check.sentence,
        severity: check.severity ?? "warning",
      };
      own.set(issue, check);
      codes.add(check.code);
      return issue;
    });
  return {
    issues,
    checkOf: (issue) => own.get(issue),
    supersedes: (issue) =>
      !own.has(issue) &&
      (STORY_STAGE.test(issue.code) || codes.has(issue.code)),
  };
}

/**
 * Where choosing a check puts the selection: the scene on the main route when it stops there,
 * else on the first route that has it, else its card on the Scenes tab; null when the check
 * names no scene the page shows.
 */
export function checkSelection(
  rows: readonly RouteRow[],
  groups: readonly SceneGroup[],
  sceneId: string | null,
): { tab: "routes" | "scenes"; route: string | null; key: SceneKey } | null {
  if (!sceneId) return null;
  const has = (row: RouteRow) => row.frames.some((f) => f.key === sceneId);
  const row = rows.find((r) => r.main && has(r)) ?? rows.find(has);
  if (row) return { tab: "routes", route: row.id, key: sceneId };
  if (groups.some((g) => g.cards.some((c) => c.key === sceneId)))
    return { tab: "scenes", route: null, key: sceneId };
  return null;
}
