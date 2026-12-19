/**
 * DG-360 (owner decision 2026-11-19, "On the story page"): the story page in Edit. The same
 * `ExploreOpening` the reader sees, drawn from the text this page holds rather than a saved
 * revision, with its `edit` callbacks turned into story operations. Every change goes through the
 * studio's `apply`, so it lands on the same undo stack as the story map's and a refusal says why.
 *
 * What the page changes: the title (front matter, and the story's name in the library) and
 * description (front matter), and the story's own scenes (add a slide, rename, delete).
 *
 * DG-361 package 4: the route map is edited too. Routes (New, Blank or a Copy; Duplicate,
 * Rename, audience, Make main route, Delete; the main route cannot be deleted), stops (added on an
 * empty position of the chosen route's line, removed by clicking; a route's only stop stays), a
 * new scene through "+" between columns (the studio chooser, at that position on the route), and
 * the scene picked on the map (Earlier and Later story-wide, cover, detours, delete). Each change
 * is one studio apply, so one Undo; the plans live in `page-plans.ts`. Dragging stays on the
 * story map ("Arrange in map").
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import {
  effectiveStops,
  type Story,
} from "../../server/managed/story-envelope.mjs";
import type { AnyStoryOperation } from "../spec/story-ops/dispatch";
import { storyEditorActions } from "../story-editor/store";
import type { StoryTemplateState } from "../story-editor/template-load";
import {
  openingModel,
  ownSceneGroups,
} from "../story-player/explore/explore-model";
import { routeMapModel } from "../story-player/explore/route-map-model";
import {
  ExploreOpening,
  type ScenePicture,
} from "../story-player/explore/opening";
import type { StorylinePageEdit } from "../story-player/explore/storyline-page";
import type { OpeningTab } from "../story-player/explore/explore-session";
import type { BoardFlow } from "../story-player/explore/story-board-flow";
import { WHOLE_STORY } from "../story-player/explore/story-board-flow-model";
import { Dialog } from "@elabs-ai/components-ui";
import { MakeSectionDialog } from "../story-studio/section-studio";
import { StudioMap } from "../story-studio/studio-map";
import { studioUndoToast } from "../story-studio/studio-toast";
import {
  NOT_A_PROBLEM,
  type PageCheck,
  type Visibility,
} from "../story-player/explore/storyline-model";
import type {
  ManifestConnection,
  ManifestScene,
  ManifestSection,
  StoryManifest,
} from "../story-player/manifest";
import { hostedScenePicture } from "../story-player/page/scene-picture";
import {
  dropEditPlay,
  peekEditReturn,
  playFromEdit,
  takeEditReturn,
  type EditPlace,
} from "../story-player/page/story-edit-play";
import { currentMode, modeActions } from "../shell/mode-store";
import type { StudioContext } from "../story-studio/extensions";
import { followMainLine } from "../story-studio/map-drop";
import {
  addStopAtPlan,
  audiencePlan,
  blankRoutePlan,
  canStop,
  copyRoutePlan,
  PAGE_PLAN_LABELS,
  detourPlan,
  gapInsertPoint,
  onlyStopOf,
  removeStopAtPlan,
  storyWidePlan,
  topLevelOf,
} from "../story-studio/page-plans";
import type { Plan } from "../story-studio/route-model";
import {
  StudioChooser,
  useStudioChooser,
  type ChooserAsset,
} from "../story-studio/studio-chooser";
import {
  diagnosticFix,
  freshId,
  plainDiagnostic,
  readStudio,
  titleOf,
} from "../story-studio/studio-model";
import { studioActions, useStudioState } from "../story-studio/studio-store";
import { studioRefusedToast } from "../story-studio/studio-toast";
import { offeredTransitions } from "../design/transition-model";
import { managedPath } from "../state/managed-path";
import { fillPlaceholder } from "./document-placeholders";
import {
  managedEditing,
  useManagedEditing,
} from "./editing/use-managed-editing";
import { applyManagedDocumentRename } from "./rename-effects";
import { managedClient, managedNavActions } from "./store";
import { renameStoryInLibrary } from "./story-library-title";
import {
  createHostedSectionLibrary,
  documentHref,
  findStudioAssets,
} from "./story-section-library";
import {
  chooserLayouts,
  hostedCardExtensions,
  HostedStudio,
  unfinishedSlidesOf,
  useHeadManifest,
} from "./story-studio-extensions";
import { liveScenePicture, useLiveSlides } from "./studio-scene-render";

export const STORY_PAGE_LABELS = {
  newRouteTitle: "New route",
  newSlideTitle: "New slide",
  rename: "Rename the story",
  libraryRenameFailed:
    "The story's name in the library could not be changed; rename it there.",
  describe: "Change the description",
  undescribe: "Remove the description",
  cover: "Change the cover",
  addRoute: "Add a route",
  renameRoute: "Rename a route",
  mainRoute: "Make a route main",
  deleteRoute: "Delete a route",
  addScene: "Add a scene",
  addSceneToSection: "Add a scene to a section",
  newSection: "Add a section",
  newSectionTitle: "New section",
  renameScene: "Rename a scene",
  deleteScene: "Delete a scene",
  addStop: "Add a stop",
  removeStop: "Remove a stop",
  audience: "Change a route's audience",
  moveScene: "Move a scene",
  addDetour: "Add a detour",
  relabelDetour: "Rename a detour",
  removeDetour: "Remove a detour",
  visibility: "Change where a scene plays",
  explanation: "Change what readers are told",
  duplicate: "Duplicate a scene",
  addDetail: "Add a detail scene",
  storyTransition: "Change the story's transition",
  sceneTransition: "Change a scene's transition",
  // DG-411: a station that is one scene of an owned section the route stops at.
  inSection: (scene: string, section: string) =>
    `${scene} belongs to the section ${section} on this route, so it moves with that section.`,
} as const;

const assetHref = (asset: ChooserAsset) => documentHref(asset.id);

/** A string front-matter value, or null. */
function frontString(data: unknown, key: string): string | null {
  if (!data || typeof data !== "object") return null;
  const value = (data as Record<string, unknown>)[key];
  return typeof value === "string" && value.trim() ? value : null;
}

/**
 * The eye control's state for one scene on one route. An optional stop is always in the route's
 * `stops` too (L-411), so `optional` is read first: on the route and optional is "optional", on
 * the route only is "stop", anything else is "off".
 */
export function sceneVisibility(
  story: Story | null | undefined,
  effective: Record<string, readonly string[]>,
  route: string,
  key: string,
): Visibility {
  if (!(effective[route] ?? []).includes(key)) return "off";
  const optional =
    story?.routes.find((candidate) => candidate.id === route)?.optional ?? [];
  return optional.includes(key) ? "optional" : "stop";
}

/**
 * The page's manifest, from the compiled text: the story's own scenes and sections are readable;
 * a shared section shows as the head revision's session read it (what this person may see), or
 * as a placeholder while that read is missing.
 */
export function editManifest(
  storyId: string,
  title: string,
  story: Story | null,
  slideNames: ReadonlyMap<string, string>,
  parent: Readonly<Record<string, string>>,
  head: StoryManifest | null,
): StoryManifest {
  const scenes: ManifestScene[] = [];
  const sections: ManifestSection[] = [];
  const connections: ManifestConnection[] = [];
  const linked = new Set<string>();
  // RS-32 motion contract 7: a routed story's retired `hidden` slide is off every route.
  const effective = effectiveStops(story);
  for (const scene of story?.scenes ?? []) {
    if (!scene.id) continue;
    // A scene's steps are counted by the compiler; Edit reads them from the head's manifest, so a
    // frame's caption says "Slide · 3 steps" in Edit as in reading (visual review 2026-11-22).
    const read = head?.scenes.find((entry) => entry.id === scene.id);
    const beats = read && "beats" in read ? read.beats : undefined;
    scenes.push({
      id: scene.id,
      status: "ok",
      type: scene.type,
      title: scene.title ?? slideNames.get(scene.id) ?? scene.id,
      capabilities: [],
      documentId: storyId,
      revisionId: "",
      ...(beats !== undefined ? { beats } : {}),
    });
  }
  for (const section of story?.sections ?? []) {
    if (!section.id) continue;
    if (section.kind === "linked") {
      linked.add(section.id);
      const read = head?.sections.find((entry) => entry.id === section.id);
      sections.push(
        read ?? {
          id: section.id,
          status: "restricted",
          fallback: section.title ?? "",
        },
      );
      continue;
    }
    sections.push({
      id: section.id,
      status: "ok",
      title: section.title ?? section.id,
      parent: parent[section.id] ?? null,
      scenes: section.scenes,
      details: section.details,
      complete: null,
      documentId: storyId,
      revisionId: "",
    });
  }
  // What sits inside a shared section comes from the head's read: instance keys are prefixed.
  const inside = (key: string) =>
    [...linked].some((id) => key.startsWith(`${id}/`));
  if (head) {
    scenes.push(...head.scenes.filter((scene) => inside(scene.id)));
    sections.push(...head.sections.filter((section) => inside(section.id)));
    connections.push(
      ...head.connections.filter((connection) => inside(connection.from)),
    );
  }
  for (const connection of story?.connections ?? [])
    if (connection.id && connection.from && connection.to)
      connections.push({
        id: connection.id,
        from: connection.from,
        to: connection.to,
        meaning: connection.meaning ?? "continue",
        label: connection.label ?? "",
      });
  return {
    story: storyId,
    title,
    resolvedAt: "",
    scenes,
    sections,
    routes: (story?.routes ?? []).flatMap((route) =>
      route.id
        ? [
            {
              id: route.id,
              title: route.title ?? "",
              default: route.id === story?.defaultRoute,
              // DG-411: as the reader's manifest (story-resolution `members`), so Edit shows the
              // same stations, groups and route counts as reading.
              stops: readingStops(story, effective[route.id] ?? route.stops),
            },
          ]
        : [],
    ),
    connections,
    diagnostics: [],
  };
}

const ownedSections = (story: Story | null) =>
  new Map(
    (story?.sections ?? []).flatMap((section) =>
      section.id && section.kind === "owned"
        ? [[section.id, section] as const]
        : [],
    ),
  );

/**
 * DG-411: a route's stops as the reader's manifest holds them (story-resolution `members`): an
 * owned section, nested ones too, gives way to its scenes in order (its details stay detours); a
 * shared section stays one stop. A section met twice on one route is expanded once.
 */
export function readingStops(
  story: Story | null,
  stops: readonly string[],
): string[] {
  const owned = ownedSections(story);
  const out: string[] = [];
  const seen = new Set<string>();
  const expand = (id: string) => {
    const section = owned.get(id);
    if (!section) return void out.push(id);
    if (seen.has(id)) return;
    seen.add(id);
    for (const member of section.scenes) expand(member);
  };
  for (const stop of stops) expand(stop);
  return out;
}

/** The stop on `stops`, an owned section, whose scenes hold `key`; null when there is none. */
export function sectionStopOf(
  story: Story | null,
  stops: readonly string[],
  key: string,
): string | null {
  for (const stop of stops)
    if (stop !== key && readingStops(story, [stop]).includes(key)) return stop;
  return null;
}

/**
 * DG-411: where a place on the page's line (`at`, counted over the reading stops of `stops`) falls
 * on the authored stops: the index of the authored stop it lands before. A place inside an owned
 * section's run lands after that section when `later`, else before it.
 */
function authoredIndex(
  story: Story | null,
  stops: readonly string[],
  at: number,
  later: boolean,
): number {
  let start = 0;
  for (let index = 0; index < stops.length; index++) {
    if (at <= start) return index;
    const length = readingStops(story, [stops[index]!]).length;
    if (at < start + length) return later ? index + 1 : index;
    start += length;
  }
  return stops.length;
}

/**
 * DG-411: a move along the page's line, which shows an owned section's scenes as stations, as the
 * authored route's `moveStop`. `to` is the place among the line's stations without the moved one
 * (the board's `dropPlan` and `nudgePlan`). A station that is one scene of an owned section the
 * route stops at moves with that section: `{ section }`, for the refusal. A stop that lands inside
 * a section's run goes before the section when it moved earlier, after it when it moved later.
 * Null: nothing changes; a key the route does not reach is passed on for `moveStop` to refuse.
 */
export function authoredMove(
  story: Story | null,
  routeId: string,
  stop: string,
  to: number,
): { readonly to: number } | { readonly section: string } | null {
  const route = story?.routes.find((r) => r.id === routeId);
  if (!route) return { to };
  const shown = effectiveStops(story)[routeId] ?? route.stops;
  if (!shown.includes(stop)) {
    const section = sectionStopOf(story, shown, stop);
    return section ? { section } : { to };
  }
  const now = readingStops(story, shown).indexOf(stop);
  const rest = shown.filter((s) => s !== stop);
  const target = rest[authoredIndex(story, rest, to, to > now)];
  const others = route.stops.filter((s) => s !== stop);
  const index = target === undefined ? others.length : others.indexOf(target);
  return index === route.stops.indexOf(stop) ? null : { to: index };
}

/**
 * DG-411: a place on another route's line (a frame dropped there; `at` counts its stations) as
 * the index on that route's authored stops (`setSceneVisibility`'s `at`). Inside an owned
 * section's run it lands after the section.
 */
export function authoredAt(
  story: Story | null,
  routeId: string,
  at: number,
): number {
  const route = story?.routes.find((r) => r.id === routeId);
  if (!route) return at;
  const shown = effectiveStops(story)[routeId] ?? route.stops;
  const target = shown[authoredIndex(story, shown, at, true)];
  return target === undefined
    ? route.stops.length
    : route.stops.indexOf(target);
}

/**
 * The places left of a map column, for `gapInsertPoint` and `addStopAtPlan`: each column's key and
 * its top-level place, so a route that stops at a section's scene and one that stops at the
 * section both find their stop among them.
 */
export function placesLeftOf(
  model: ReturnType<typeof readStudio>,
  columns: readonly { readonly key: string }[],
  column: number,
): Set<string> {
  return new Set(
    columns
      .slice(0, Math.max(0, column))
      .flatMap((c) => [c.key, topLevelOf(model, c.key)]),
  );
}

/**
 * The owned section a Scenes-tab group shows, matched by the section's id (two sections may share
 * a title); null for a shared section, the unsectioned group and the off-route group.
 */
export function ownedSectionOfGroup(
  story: Story | null,
  group: { readonly id: string | null },
): string | null {
  if (group.id === null) return null;
  return (
    story?.sections.find(
      (section) => section.kind === "owned" && section.id === group.id,
    )?.id ?? null
  );
}

/** The scenes the story holds itself (not a shared section's): the page may rename or delete them. */
function ownKeys(story: Story | null): Set<string> {
  return new Set(
    (story?.scenes ?? []).flatMap((scene) => (scene.id ? [scene.id] : [])),
  );
}

export function StoryPageEditor({
  path,
  storyId,
  text,
  onSourceEdit,
  template,
  thumbnails,
  phone = false,
}: {
  path: string;
  storyId: string;
  text: string;
  onSourceEdit: (text: string) => void;
  template: StoryTemplateState;
  thumbnails: { documentId: string; revisionId: string } | null;
  /** A phone-width window: the whole story's map opens in the studio's phone layout. */
  phone?: boolean;
}) {
  const studio = useMemo(() => readStudio(text), [text]);
  const front = useMemo(
    () => parsePresentation(text).frontMatter?.data ?? null,
    [text],
  );
  const documentTitle = useManagedEditing((s) =>
    s.documentId !== null && managedPath(s.documentId) === path
      ? (s.loaded?.document.title ?? null)
      : null,
  );
  const documentId = useManagedEditing((s) =>
    s.documentId !== null && managedPath(s.documentId) === path
      ? s.documentId
      : null,
  );
  const head = useManagedEditing((s) =>
    s.documentId !== null && managedPath(s.documentId) === path
      ? (s.loaded?.head.id ?? null)
      : null,
  );
  // The head's manifest names a linked section's scenes and a figure's document and revision
  // (owner report 2026-11-19: a diagram card stayed blank here), and counts every scene's steps
  // ("Slide · 3 steps", target-06), so Edit reads it for every story.
  const { manifest: headManifest } = useHeadManifest(storyId, head, true);
  const title = frontString(front, "title") ?? documentTitle ?? "";
  const description = frontString(front, "description");
  const cover = frontString(front, "cover");
  const manifest = useMemo(
    () =>
      editManifest(
        storyId,
        title,
        studio.story,
        studio.slideNames,
        studio.parent,
        headManifest,
      ),
    [storyId, title, studio, headManifest],
  );
  const info = useMemo(
    () => ({
      ...(description ? { promise: description } : {}),
      ...(cover ? { cover } : {}),
      routes: Object.fromEntries(
        (studio.story?.routes ?? []).flatMap((route) =>
          route.id && (route.audience || route.optional.length)
            ? [
                [
                  route.id,
                  {
                    ...(route.audience ? { audience: route.audience } : {}),
                    ...(route.optional.length
                      ? { optional: route.optional }
                      : {}),
                  },
                ],
              ]
            : [],
        ),
      ),
      // DG-411: as the reader's page (story-modes.tsx): optional stops draw hollow, and the
      // story's own sections group the Scenes tab, in Edit as in reading.
      groups: ownSceneGroups(studio.story?.sections ?? []),
    }),
    [description, cover, studio],
  );
  const model = useMemo(() => openingModel(manifest, info), [manifest, info]);
  // DG-361: every route as a line over shared columns, as the reader sees it.
  const lines = useMemo(() => routeMapModel(manifest, info), [manifest, info]);

  // Pictures: slides and figures drawn live from this text, else the head's thumbnail.
  const liveSlides = useLiveSlides(text, template);
  const picture = useMemo<ScenePicture>(() => {
    const fallback = thumbnails
      ? hostedScenePicture(thumbnails.documentId, thumbnails.revisionId)
      : undefined;
    const byId = new Map(
      (studio.story?.scenes ?? []).flatMap((scene) =>
        scene.id ? [[scene.id, scene] as const] : [],
      ),
    );
    return (key, width) => {
      const scene = byId.get(key);
      return (
        (scene ? liveScenePicture(scene, liveSlides, headManifest) : null) ??
        fallback?.(key, width) ??
        null
      );
    };
  }, [thumbnails, studio, liveSlides, headManifest]);

  const refuse = useCallback(
    (message: string) =>
      studioRefusedToast(
        { path, announce: (said) => studioActions.announce(path, said) },
        message,
      ),
    [path],
  );
  const apply = useCallback(
    (
      operations: AnyStoryOperation[],
      label: string,
      done?: string,
      refused?: (reason: string) => void,
    ): boolean => {
      const result = studioActions.apply(
        path,
        text,
        operations,
        label,
        onSourceEdit,
        done,
      );
      if (!result.ok) (refused ?? refuse)(result.message);
      return result.ok;
    },
    [path, text, onSourceEdit, refuse],
  );
  /** Runs a page plan as one apply; a plain-words reason is said instead; null does nothing. */
  const run = useCallback(
    (plan: Plan | string | null, label: string): boolean => {
      if (plan === null) return false;
      if (typeof plan === "string") {
        refuse(plan);
        return false;
      }
      return apply(plan.operations, label, plan.done);
    },
    [apply, refuse],
  );
  const { undo, redo, selection: studioSelection } = useStudioState(path);

  // "+" between columns opens the studio's chooser at that position on the route.
  const chooser = useStudioChooser();
  const { onInsert: chooserInsert } = chooser;
  const reads = useRef(managedClient());
  const findAssets = useCallback(
    (query: string, signal: AbortSignal) =>
      findStudioAssets(reads.current, query, signal),
    [],
  );
  // DG-612: the shared sections the person may read, so Add stop offers "Shared section" here as
  // the whole story's map does (DG-294).
  const library = useMemo(
    () =>
      createHostedSectionLibrary({
        storyId,
        reads: reads.current,
        onChange: () => {},
      }),
    [storyId],
  );
  useEffect(
    () => library.update(text, headManifest),
    [library, text, headManifest],
  );

  const [renameRoute, setRenameRoute] = useState<string | null>(null);
  // DG-612: the scene "Make shared section…" was chosen on, from a frame's or a card's More.
  const [makeShared, setMakeShared] = useState<string | null>(null);
  const contract =
    template.status === "ready" ? template.template.contract : null;
  const main = studio.route;
  // DG-413: the story page's own tab, and the Flow tab's route. Every place that once switched to
  // the studio's map surface opens the Flow tab instead: a route's line, or the whole story.
  const [tab, setTab] = useState<OpeningTab>("routes");
  const [flowRoute, setFlowRoute] = useState<string | null>(null);
  const openFlow = useCallback((route: string | null) => {
    if (route) setFlowRoute(route);
    setTab("flow");
  }, []);
  // Owner ruling 2026-11-22 ("Reader, back to edit"): a route's Play saves the story and leaves
  // Edit as Done does, and the reader plays that route (`story-edit-play.ts`). A save that could
  // not finish keeps Edit, and nothing is asked of the reader.
  // The board's selected scene, carried through the reader so Edit selects it again.
  const selected = useRef<EditPlace["selection"]>(null);
  const noteSelection = useCallback((selection: EditPlace["selection"]) => {
    selected.current = selection;
  }, []);
  const [returnedSelection] = useState(
    () => peekEditReturn(storyId)?.selection ?? null,
  );
  const play = useCallback(
    async (routeId?: string) => {
      if (!routeId) return;
      playFromEdit(storyId, { routeId, selection: selected.current });
      await modeActions.finishEditing();
      if (currentMode() === "edit") dropEditPlay(storyId);
    },
    [storyId],
  );
  // Back from the reader: the route that was played is in view, its Play focused. Held in a ref
  // because React StrictMode replays the effect after the record is taken.
  const back = useRef<EditPlace | null | undefined>(undefined);
  useEffect(() => {
    back.current ??= takeEditReturn(storyId);
    const routeId = back.current?.routeId;
    if (!routeId) return;
    const frame = requestAnimationFrame(() => {
      back.current = null;
      const row = document.querySelector<HTMLElement>(
        `[data-board-route="${CSS.escape(routeId)}"]`,
      );
      row?.scrollIntoView({ block: "nearest" });
      row
        ?.querySelector<HTMLElement>('[data-board-action="play"]')
        ?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [storyId]);
  const layouts = useMemo(
    () => chooserLayouts(contract, text),
    [contract, text],
  );
  const restricted = useMemo(
    () => new Set(lines.columns.flatMap((c) => (c.restricted ? [c.key] : []))),
    [lines],
  );
  /** The top-level places of the map's columns left of `column`. */
  const leftOf = useCallback(
    (column: number) => placesLeftOf(studio, lines.columns, column),
    [lines, studio],
  );
  /** The refusal for a station that moves with its owned section. */
  const inSection = useCallback(
    (key: string, section: string) =>
      STORY_PAGE_LABELS.inSection(
        titleOf(studio, key),
        studio.story?.sections.find((s) => s.id === section)?.title?.trim() ||
          section,
      ),
    [studio],
  );

  const effective = useMemo(() => effectiveStops(studio.story), [studio]);
  const routeOf = useCallback(
    (id: string) => studio.story?.routes.find((route) => route.id === id),
    [studio],
  );
  const newSlide = useCallback(
    (id: string, title: string) => {
      const layout = chooserLayouts(contract, text)[0];
      return {
        kind: "slide" as const,
        id,
        layout: layout?.name ?? "title-content",
        ...(layout?.titleRegion === null ? {} : { title }),
        ...(layout?.titleRegion ? { titleSlot: layout.titleRegion } : {}),
      };
    },
    [contract, text],
  );
  const checks = useMemo<PageCheck[]>(
    () =>
      studio.diagnostics
        .filter((d) => !NOT_A_PROBLEM.has(d.code))
        .map((d, i) => {
          const fix = diagnosticFix(d);
          return {
            id: `${d.code}-${d.sceneId ?? d.routeId ?? ""}-${i}`,
            code: d.code,
            sentence: plainDiagnostic(studio, d, restricted),
            sceneId: d.sceneId ?? null,
            severity: d.severity === "error" ? "error" : "warning",
            fix: fix
              ? {
                  label: fix.label,
                  run: () =>
                    void apply(
                      fix.operations as AnyStoryOperation[],
                      STORY_PAGE_LABELS.visibility,
                    ),
                }
              : null,
          };
        }),
    [studio, restricted, apply],
  );

  // DG-367: the transition levels. The design's list is the picker's guard (a name outside it is
  // L-007); the design comes from the head's manifest, so a story whose design cannot be read
  // offers every name the engine draws.
  const design = headManifest?.design ?? null;
  const offered = useMemo(
    () => offeredTransitions(design?.motion.transitions),
    [design],
  );
  const storyTransition = useMemo(() => {
    const defaults = (front as { defaults?: { transition?: unknown } } | null)
      ?.defaults;
    return typeof defaults?.transition === "string"
      ? defaults.transition
      : null;
  }, [front]);
  const sceneTransitions = useMemo(() => {
    const own = new Map<string, string>();
    for (const slide of parsePresentation(text).slides) {
      const id = slide.attributes.id;
      const transition = slide.attributes.attributes.find(
        (attribute) => attribute.key === "transition",
      )?.value;
      if (id && transition) own.set(id, transition);
    }
    for (const scene of studio.story?.scenes ?? [])
      if (scene.id && scene.type !== "slide" && scene.transition)
        own.set(scene.id, scene.transition);
    return own;
  }, [text, studio]);

  const edit = useMemo<StorylinePageEdit>(
    () => ({
      transitionDesign: design,
      offeredTransitions: offered,
      storyTransition,
      onStoryTransition: (next) =>
        void apply(
          [{ op: "setTransition", target: "story", transition: next }],
          STORY_PAGE_LABELS.storyTransition,
        ),
      sceneTransitionOf: (key) => sceneTransitions.get(key) ?? null,
      onSceneTransition: (id, next) =>
        void apply(
          [{ op: "setTransition", target: { scene: id }, transition: next }],
          STORY_PAGE_LABELS.sceneTransition,
        ),
      description,
      onTitle: (next) => {
        // DG-612: a story started without a name keeps its template's `{{title}}` on the cover;
        // naming it fills every one, in the same undo step as the name.
        const named = studioActions.apply(
          path,
          text,
          [{ op: "setFrontmatter", set: { title: next } }],
          STORY_PAGE_LABELS.rename,
          onSourceEdit,
          undefined,
          next.trim()
            ? (after) => fillPlaceholder(after, "title", next.trim())
            : undefined,
        );
        if (!named.ok) {
          refuse(named.message);
          return;
        }
        // Owner decision 2026-11-19: the library shows the same name as the page.
        if (documentId && next.trim() && next.trim() !== documentTitle)
          void renameStoryInLibrary(
            {
              client: managedClient(),
              settle: () => managedEditing().settle(),
              applied: applyManagedDocumentRename,
              refresh: () => managedNavActions.refreshAll(),
            },
            documentId,
            next,
          ).then((renamed) => {
            if (!renamed) refuse(STORY_PAGE_LABELS.libraryRenameFailed);
          });
      },
      onDescription: (next) =>
        apply(
          [
            next
              ? { op: "setFrontmatter", set: { description: next } }
              : { op: "setFrontmatter", unset: ["description"] },
          ],
          next ? STORY_PAGE_LABELS.describe : STORY_PAGE_LABELS.undescribe,
        ),
      cover,
      onCover: (next) =>
        apply(
          [
            next
              ? { op: "setFrontmatter", set: { cover: next } }
              : { op: "setFrontmatter", unset: ["cover"] },
          ],
          STORY_PAGE_LABELS.cover,
        ),
      canUndo: undo.length > 0,
      canRedo: redo.length > 0,
      onUndo: () => void studioActions.undo(path, text, onSourceEdit),
      onRedo: () => void studioActions.redo(path, text, onSourceEdit),
      onArrange: () => openFlow(null),
      canAddRoute: Boolean(main?.stops.length),
      onNewRoute: (copyOf) => {
        const plan = copyOf
          ? copyRoutePlan(text, studio, copyOf)
          : blankRoutePlan(text, studio);
        if (plan === null) return;
        if (typeof plan === "string") return void refuse(plan);
        if (apply(plan.operations, STORY_PAGE_LABELS.addRoute, plan.done))
          setRenameRoute(plan.route);
      },
      onRouteAudience: (route, audience) =>
        void run(
          audiencePlan(studio, route, audience),
          STORY_PAGE_LABELS.audience,
        ),
      onRenameRoute: (route, next) =>
        apply(
          [{ op: "renameRoute", route, title: next }],
          STORY_PAGE_LABELS.renameRoute,
        ),
      onMainRoute: (route) =>
        apply([{ op: "setDefaultRoute", route }], STORY_PAGE_LABELS.mainRoute),
      onDeleteRoute: (route) =>
        apply([{ op: "deleteRoute", route }], STORY_PAGE_LABELS.deleteRoute),
      onAddScene: () => {
        // A slide in the layout a new slide of this story kind takes, as the chooser starts on.
        const layout = chooserLayouts(contract, text)[0];
        const id = freshId(text, "s-");
        const after = main?.stops[main.stops.length - 1] ?? null;
        apply(
          followMainLine(text, [
            {
              op: "insertScene",
              after,
              scene: {
                kind: "slide",
                id,
                layout: layout?.name ?? "title-content",
                ...(layout?.titleRegion === null
                  ? {}
                  : { title: STORY_PAGE_LABELS.newSlideTitle }),
                ...(layout?.titleRegion
                  ? { titleSlot: layout.titleRegion }
                  : {}),
              },
            },
          ]),
          STORY_PAGE_LABELS.addScene,
        );
      },
      // DG-411: the Scenes tab's add tiles. A group is an owned section's by its id, never its
      // title (two sections may share one); a shared section takes no tile.
      sectionOfGroup: (group) => ownedSectionOfGroup(studio.story, group),
      onAddSceneToSection: (id) => {
        const section = studio.story?.sections.find((s) => s.id === id);
        apply(
          [
            {
              op: "insertScene",
              section: id,
              after: section?.scenes[section.scenes.length - 1] ?? null,
              scene: newSlide(
                freshId(text, "s-"),
                STORY_PAGE_LABELS.newSlideTitle,
              ),
            },
          ],
          STORY_PAGE_LABELS.addSceneToSection,
        );
      },
      onNewSection: () => {
        // One new slide in it, so the section is a group with a scene from the start.
        const id = freshId(text, "se-");
        apply(
          followMainLine(text, [
            {
              op: "insertSection",
              id,
              title: STORY_PAGE_LABELS.newSectionTitle,
              after: main?.stops[main.stops.length - 1] ?? null,
            },
            {
              op: "insertScene",
              section: id,
              after: null,
              scene: newSlide(
                freshId(text, "s-"),
                STORY_PAGE_LABELS.newSlideTitle,
              ),
            },
          ]),
          STORY_PAGE_LABELS.newSection,
        );
      },
      ownScenes: ownKeys(studio.story),
      onRenameScene: (id, next) =>
        apply(
          [{ op: "renameScene", id, title: next }],
          STORY_PAGE_LABELS.renameScene,
        ),
      onDeleteScene: (id) => {
        const only = onlyStopOf(studio, id);
        if (only) return void refuse(PAGE_ONLY_STOP(studio, id, only));
        apply(
          followMainLine(text, [{ op: "removeScene", id }]),
          STORY_PAGE_LABELS.deleteScene,
        );
      },
      canMove: (key, by) => storyWidePlan(text, studio, key, by) !== null,
      onMove: (key, by) =>
        void run(
          storyWidePlan(text, studio, key, by),
          STORY_PAGE_LABELS.moveScene,
        ),
      onlyStopOf: (key) => {
        const only = onlyStopOf(studio, key);
        return only ? only.title?.trim() || only.id || "" : null;
      },
      onAddDetour: (from, to) =>
        void run(
          detourPlan(text, studio, from, to),
          STORY_PAGE_LABELS.addDetour,
        ),
      onRelabelDetour: (id, label) =>
        void apply(
          [{ op: "relabelConnection", id, label: label.trim() || null }],
          STORY_PAGE_LABELS.relabelDetour,
        ),
      onRemoveDetour: (id) =>
        void apply(
          [{ op: "deleteConnection", id }],
          STORY_PAGE_LABELS.removeDetour,
        ),
      canStop: (key) => !restricted.has(key) && canStop(studio, key),
      onAddStop: (key, route, column) =>
        void run(
          addStopAtPlan(text, studio, route, key, leftOf(column)),
          STORY_PAGE_LABELS.addStop,
        ),
      onRemoveStop: (key, route) =>
        void run(
          removeStopAtPlan(text, studio, route, topLevelOf(studio, key)),
          STORY_PAGE_LABELS.removeStop,
        ),
      onInsert: (boundary, route) => {
        const at = gapInsertPoint(studio, route, leftOf(boundary));
        if (!at) return;
        const context: StudioContext = {
          path,
          text,
          model: studio,
          editable: true,
          selection: null,
          apply: (operations, label, refused) =>
            apply(operations, label, undefined, refused),
          propose: () => false,
          select: (id) => studioActions.select(path, id, "gentle"),
          open: () => {},
          announce: (message) => studioActions.announce(path, message),
        };
        chooserInsert({ ...at, origin: "edge" }, context);
      },
      renameRoute,
      onRenameShown: () => setRenameRoute(null),
      // DG-363: the storyline page.
      optionalStops: (route) => new Set(routeOf(route)?.optional ?? []),
      // DG-411: a scene the route reaches through its owned section is a stop there; it is
      // taken off or made optional with that section, not on its own.
      visibilityOf: (key, route): Visibility =>
        sectionStopOf(studio.story, effective[route] ?? [], key)
          ? "stop"
          : sceneVisibility(studio.story, effective, route, key),
      onVisibility: (id, route, state, at) => {
        const section = sectionStopOf(studio.story, effective[route] ?? [], id);
        if (section) {
          if (state !== "stop") refuse(inSection(id, section));
          return;
        }
        void apply(
          [
            {
              op: "setSceneVisibility",
              id,
              route,
              state,
              ...(at !== undefined && state !== "off"
                ? { at: authoredAt(studio.story, route, at) }
                : {}),
            },
          ],
          STORY_PAGE_LABELS.visibility,
        );
      },
      explanationOf: (key) =>
        studio.story?.scenes.find((scene) => scene.id === key)?.explanation ??
        null,
      onExplanation: (id, explanation) =>
        void apply(
          [{ op: "setSceneExplanation", id, explanation }],
          STORY_PAGE_LABELS.explanation,
        ),
      onEditScene: (id) => {
        const scene = studio.story?.scenes.find((s) => s.id === id);
        if (scene?.type !== "slide") {
          studioActions.select(path, id, "focus");
          openFlow(WHOLE_STORY);
          return;
        }
        const index = parsePresentation(text).slides.findIndex(
          (slide) => slide.attributes.id === id,
        );
        studioActions.leaveFor(path, id);
        storyEditorActions.present(path, {
          slideId: id,
          index: Math.max(0, index),
        });
        storyEditorActions.setSurface("slides");
      },
      onAddDetailScene: (from, label) =>
        void apply(
          [
            {
              op: "addDetailScene",
              from,
              scene: newSlide(freshId(text, "s-"), label),
              label,
            },
          ],
          STORY_PAGE_LABELS.addDetail,
        ),
      onMakeShared: (id) => setMakeShared(id),
      onDuplicate: (id, autoAnimate) =>
        void apply(
          [
            {
              op: "duplicateScene",
              id,
              ...(autoAnimate ? { autoAnimate } : {}),
            },
          ],
          STORY_PAGE_LABELS.duplicate,
        ),
      // DG-411: the board's places count an owned section's scenes as stations; the route
      // stops at the section, so each move is translated, or refused for a scene inside it.
      onMoves: (moves) => {
        const operations: AnyStoryOperation[] = [];
        for (const m of moves) {
          const move = authoredMove(studio.story, m.route, m.stop, m.to);
          if (move === null) continue;
          if ("section" in move)
            return void refuse(inSection(m.stop, move.section));
          operations.push({
            op: "moveStop",
            route: m.route,
            stop: m.stop,
            to: move.to,
          });
        }
        if (operations.length)
          void apply(operations, STORY_PAGE_LABELS.moveScene);
      },
      onOperations: (operations, label) =>
        void apply(
          followMainLine(text, [...operations] as AnyStoryOperation[]),
          label,
        ),
      checks,
      path,
      initialSelection: returnedSelection,
      onSelectionChange: noteSelection,
    }),
    [
      returnedSelection,
      noteSelection,
      description,
      cover,
      apply,
      run,
      refuse,
      documentId,
      documentTitle,
      main,
      text,
      contract,
      studio,
      renameRoute,
      undo.length,
      redo.length,
      path,
      onSourceEdit,
      openFlow,
      restricted,
      leftOf,
      inSection,
      chooserInsert,
      routeOf,
      effective,
      newSlide,
      checks,
      design,
      offered,
      storyTransition,
      sceneTransitions,
    ],
  );

  // DG-413, the Flow tab's canvas: the one flow component, editing this text through the page's
  // apply (one undo step each), with the studio's cards (pictures, access, unfinished flags).
  const undoStudio = useCallback(
    () => studioActions.undo(path, text, onSourceEdit),
    [path, text, onSourceEdit],
  );
  const editScene = edit.onEditScene;
  const flowContext = useMemo<StudioContext>(
    () => ({
      path,
      text,
      model: studio,
      editable: true,
      selection: studioSelection,
      apply: (operations, label, refused) =>
        apply(operations, label, undefined, refused),
      propose: (operations, label, done) => {
        const ok = apply(operations, label);
        if (ok && done)
          studioUndoToast({ path, message: done, undo: undoStudio });
        return ok;
      },
      select: (id, how) =>
        studioActions.select(path, id, id === null ? false : (how ?? true)),
      // A slide opens in the slide editor; any other scene stays selected on the canvas.
      open: (id) => {
        const scene = studio.story?.scenes.find((s) => s.id === id);
        if (scene?.type === "slide") editScene(id);
        else studioActions.select(path, id, "focus");
      },
      announce: (message) => studioActions.announce(path, message),
      undo: undoStudio,
    }),
    [path, text, studio, studioSelection, apply, undoStudio, editScene],
  );
  const sceneIssues = useMemo(
    () => unfinishedSlidesOf(contract, text).flags,
    [contract, text],
  );
  const flowExtensions = useMemo(
    () => ({
      ...hostedCardExtensions({
        liveSlides,
        manifest: headManifest,
        thumbnails,
        sceneIssues,
      }),
      onInsert: chooserInsert,
    }),
    [liveSlides, headManifest, thumbnails, sceneIssues, chooserInsert],
  );
  const flow = useMemo<BoardFlow>(
    () => ({
      route: flowRoute,
      onRoute: setFlowRoute,
      studio: flowContext,
      canvas: (route) =>
        route === WHOLE_STORY ? (
          // Owner decision 2026-11-24: the whole story is today's free story map, with its own
          // author layout, sections, every scene and its panels.
          <HostedStudio
            path={path}
            storyId={storyId}
            text={text}
            onSourceEdit={onSourceEdit}
            editable
            phone={phone}
            template={template}
            thumbnails={thumbnails}
          />
        ) : (
          <div data-slot="board-flow-map" className="h-full min-h-0 w-full">
            <StudioMap
              key={route}
              path={path}
              context={flowContext}
              extensions={flowExtensions}
              readOnly={false}
              canInsert
              flow
              route={route}
              onInsert={(at) => chooserInsert(at, flowContext)}
              onUndo={() => void undoStudio()}
            />
          </div>
        ),
    }),
    [
      flowRoute,
      flowContext,
      flowExtensions,
      path,
      storyId,
      text,
      onSourceEdit,
      template,
      thumbnails,
      phone,
      chooserInsert,
      undoStudio,
    ],
  );

  return (
    <>
      <ExploreOpening
        layout="storyline"
        model={model}
        map={lines}
        picture={picture}
        edit={edit}
        tab={tab}
        onTab={setTab}
        flow={flow}
        onStart={(routeId) => void play(routeId)}
        onRoute={(routeId) => openFlow(routeId)}
        onScene={(key) => {
          // The scene on the whole story's map, selected and brought into view.
          studioActions.select(path, key, "focus");
          openFlow(WHOLE_STORY);
        }}
      />
      <StudioChooser
        request={chooser.request}
        onClose={chooser.close}
        layouts={layouts}
        findAssets={findAssets}
        assetHref={assetHref}
        sections={library}
        picture={picture}
      />
      <Dialog
        open={makeShared !== null}
        onOpenChange={(open) => {
          if (!open) setMakeShared(null);
        }}
      >
        {makeShared !== null ? (
          <MakeSectionDialog
            context={flowContext}
            initial={[makeShared]}
            onClose={() => setMakeShared(null)}
          />
        ) : null}
      </Dialog>
    </>
  );
}

/** The refusal for deleting a route's only stop, in the plans' words. */
function PAGE_ONLY_STOP(
  model: ReturnType<typeof readStudio>,
  key: string,
  route: { title?: string | null; id?: string | null },
): string {
  return PAGE_PLAN_LABELS.onlyStop(
    titleOf(model, key),
    route.title?.trim() || route.id || "",
  );
}
