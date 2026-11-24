/**
 * DG-360: the story page. A header with the story's title, promise, audience, length (the main route's scene count) and its
 * cover picture; then two tabs. Routes: one card per route, opening that route's visual story
 * map. Scenes: every scene, each opening on its own (no route steps, only Back to story). A
 * restricted scene shows neither its title nor a picture.
 *
 * DG-360 (owner decision 2026-11-19, "On the story page"): in Edit the same page is editable.
 * With `edit`, the title and description are changed in place, the Scenes tab ends with an Add
 * scene card and each of the story's own scenes has a menu (Rename, Delete); the cover picture has
 * a Change cover menu (the main route's first scene, or any readable scene of the story's own).
 *
 * DG-361 package 4: the routes are edited on the route map. The chosen route's tools sit under the
 * route chooser (`RouteTools`), the map adds and removes its stops and "+" adds a scene between
 * two columns, a column picked on the map opens the scene inspector (`SceneInspector`), and the
 * edit bar has Undo, Redo and Arrange in map. Deletes are immediate (Undo brings them back). The
 * host turns each callback into one studio apply, so one Undo.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Button,
  Card,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  StatePanel,
} from "@elabs-ai/components-ui";
import {
  ArrowRight,
  Ellipsis,
  FileDown,
  Image as ImageIcon,
  Pencil,
  Plus,
  Trash2,
  Users,
} from "lucide-react";
import type { SceneKey } from "../manifest";
import {
  EXPLORE_LABELS,
  type EntrancePreview,
  type OpeningModel,
  type RouteEntrance,
} from "./explore-model";
import type { OpeningTab } from "./explore-session";
import type { BoardFlow } from "./story-board-flow";
import { InlineField } from "./inline-field";
import { LineMap, type LineMapEdit } from "./line-map";
import {
  PAGE_EDIT_LABELS,
  PageEditBar,
  RouteTools,
  SceneInspector,
  type PageEditActions,
} from "./page-edit-tools";
import { STORY_PDF_LABELS } from "../export/story-pdf";
import { RouteChooser } from "./route-chooser";
import { RouteStops } from "./route-stops";
import {
  ROUTE_PAGE_LABELS,
  type Detour,
  type RouteMapModel,
} from "./route-map-model";
import { SceneFilm } from "./scene-film";
import { StoryBoard } from "./story-board";
import { StorylinePage, type StorylinePageEdit } from "./storyline-page";
import { ScenePreview, TYPE_FACES, type ScenePicture } from "./scene-preview";

export type { ScenePicture } from "./scene-preview";

/** DG-360: the words of the editable story page. */
export const STORY_PAGE_EDIT_LABELS = {
  title: "Story title",
  editTitle: "Edit the story title",
  description: "Story description",
  editDescription: "Edit the story description",
  addDescription: "Add a description",
  descriptionHelp: "One short paragraph, shown under the title and in search.",
  addScene: "Add scene",
  addSceneHelp: "A new slide at the end of the main route.",
  sceneMenu: (title: string) => `Scene actions: ${title}`,
  rename: "Rename",
  delete: "Delete",
  sceneName: (title: string) => `Name of scene ${title}`,
  cover: "Change cover",
  coverHelp: "The picture at the top of the story page",
  coverDefault: "Main route's first scene",
} as const;

/** DG-360 and DG-361: what the editable story page asks its host to change. */
export interface StoryPageEdit extends PageEditActions {
  /** The story's own description, as written (the header shows the model's promise). */
  readonly description: string | null;
  onTitle(title: string): void;
  /** A null or empty description removes it. */
  onDescription(description: string | null): void;
  onAddScene(): void;
  /** The authored cover scene, or null for the default (the main route's first scene). */
  readonly cover: SceneKey | null;
  /** Whether `routeId` may take the map column `key` as a stop. */
  canStop(key: SceneKey, routeId: string): boolean;
  onAddStop(key: SceneKey, routeId: string, column: number): void;
  onRemoveStop(key: SceneKey, routeId: string): void;
  /** "+" between columns: a new scene there on `routeId` (0 before the first column). */
  onInsert(boundary: number, routeId: string): void;
}

/**
 * A card's menu. Rename opens its field only once the menu has closed: opened from the item, the
 * field took focus while the closing menu still held it and blurred at once (as `FrameMenu`).
 */
function CardMenu({
  label,
  slot,
  onRename,
  children,
}: {
  label: string;
  slot: string;
  onRename(): void;
  children?: ReactNode;
}) {
  const naming = useRef(false);
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="icon-sm"
          variant="secondary"
          data-explore-edit={slot}
          aria-label={label}
          className="absolute top-2 right-2 z-10 shadow-sm"
        >
          <Ellipsis aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          if (!naming.current) return;
          naming.current = false;
          event.preventDefault();
          onRename();
        }}
      >
        <DropdownMenuItem
          data-explore-edit="rename"
          onSelect={() => {
            naming.current = true;
          }}
        >
          <Pencil aria-hidden="true" />
          {STORY_PAGE_EDIT_LABELS.rename}
        </DropdownMenuItem>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const COVER_DEFAULT = "__default";

/** DG-360: the cover's menu in Edit: the default or one of the story's own readable scenes. */
function CoverMenu({
  scenes,
  edit,
}: {
  scenes: OpeningModel["scenes"];
  edit: StoryPageEdit;
}) {
  const choices = scenes.filter(
    (scene) => scene.title !== null && edit.ownScenes.has(scene.key),
  );
  const chosen =
    edit.cover && choices.some((scene) => scene.key === edit.cover)
      ? edit.cover
      : COVER_DEFAULT;
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          data-explore-edit="cover-menu"
          className="absolute top-2 right-2 z-10 shadow-sm"
        >
          <ImageIcon aria-hidden="true" />
          {STORY_PAGE_EDIT_LABELS.cover}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-80 overflow-y-auto">
        <DropdownMenuLabel>
          {STORY_PAGE_EDIT_LABELS.coverHelp}
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={chosen}
          onValueChange={(value) => {
            if (value === chosen) return;
            edit.onCover(value === COVER_DEFAULT ? null : value);
          }}
        >
          <DropdownMenuRadioItem
            value={COVER_DEFAULT}
            data-explore-edit="cover-default"
          >
            {STORY_PAGE_EDIT_LABELS.coverDefault}
          </DropdownMenuRadioItem>
          <DropdownMenuSeparator />
          {choices.map((scene) => (
            <DropdownMenuRadioItem
              key={scene.key}
              value={scene.key}
              data-explore-edit="cover-scene"
              data-scene={scene.key}
            >
              <span className="truncate">{scene.title || scene.key}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A dashed card that adds something: a new route or a new scene. */
function AddCard({
  label,
  help,
  slot,
  disabled = false,
  onAdd,
}: {
  label: string;
  help: string;
  slot: string;
  disabled?: boolean;
  onAdd(): void;
}) {
  return (
    <Card className="h-full min-h-40 min-w-0 gap-0 border-dashed py-0 shadow-none">
      <Button
        type="button"
        variant="ghost"
        data-explore-edit={slot}
        disabled={disabled}
        onClick={onAdd}
        className="h-full w-full min-w-0 flex-col items-center justify-center gap-2 rounded-[inherit] p-6 text-center whitespace-normal"
      >
        <Plus aria-hidden="true" className="size-5" />
        <span className="text-body font-semibold">{label}</span>
        <span className="text-caption font-normal text-muted-foreground">
          {help}
        </span>
      </Button>
    </Card>
  );
}

/** The story title: a heading, or in Edit a heading whose text is a button that renames. */
function StoryTitle({ title, edit }: { title: string; edit?: StoryPageEdit }) {
  const [editing, setEditing] = useState(false);
  if (edit && editing)
    return (
      <InlineField
        value={title}
        label={STORY_PAGE_EDIT_LABELS.title}
        slot="title-field"
        className="h-auto py-1 text-title font-semibold"
        onDone={(next) => {
          setEditing(false);
          if (next && next !== title) edit.onTitle(next);
        }}
      />
    );
  return (
    <h1
      tabIndex={-1}
      className="text-display-lg font-semibold break-words focus-ring"
    >
      {edit ? (
        <button
          type="button"
          data-explore-edit="title"
          aria-label={STORY_PAGE_EDIT_LABELS.editTitle}
          onClick={() => setEditing(true)}
          className="group -mx-1 inline-flex max-w-full cursor-text items-baseline gap-2 rounded-md px-1 text-left break-words hover:bg-muted focus-ring"
        >
          <span className="min-w-0">{title}</span>
          <Pencil
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
          />
        </button>
      ) : (
        title
      )}
    </h1>
  );
}

/** The story description in Edit: its text (or an invitation) as a button that edits it. */
function StoryDescription({ edit }: { edit: StoryPageEdit }) {
  const [editing, setEditing] = useState(false);
  const value = edit.description ?? "";
  if (editing)
    return (
      <div className="flex max-w-prose flex-col gap-1">
        <InlineField
          value={value}
          label={STORY_PAGE_EDIT_LABELS.description}
          slot="description-field"
          multiline
          onDone={(next) => {
            setEditing(false);
            if (next === null || next === value) return;
            edit.onDescription(next || null);
          }}
        />
        <span className="text-caption text-muted-foreground">
          {STORY_PAGE_EDIT_LABELS.descriptionHelp}
        </span>
      </div>
    );
  return (
    <button
      type="button"
      data-explore-edit="description"
      aria-label={STORY_PAGE_EDIT_LABELS.editDescription}
      onClick={() => setEditing(true)}
      className={
        "group -mx-1 inline-flex max-w-prose cursor-text items-baseline gap-2 self-start rounded-md px-1 text-left text-body hover:bg-muted focus-ring " +
        (value ? "text-muted-foreground" : "text-muted-foreground italic")
      }
    >
      <span data-explore="promise" className="min-w-0">
        {value || STORY_PAGE_EDIT_LABELS.addDescription}
      </span>
      <Pencil
        aria-hidden="true"
        className="size-3.5 shrink-0 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
      />
    </button>
  );
}

function SceneCard({
  scene,
  picture,
  onOpen,
  edit,
}: {
  scene: OpeningModel["scenes"][number];
  picture?: ScenePicture;
  onOpen(): void;
  edit?: StoryPageEdit;
}) {
  const title = scene.title ?? EXPLORE_LABELS.restricted;
  const face = scene.type ? TYPE_FACES[scene.type] : null;
  const [renaming, setRenaming] = useState(false);
  const own = edit?.ownScenes.has(scene.key) ?? false;
  const only = own && edit ? edit.onlyStopOf(scene.key) : null;
  if (renaming && edit)
    return (
      <Card
        data-slot="storyline-scene"
        data-scene={scene.key}
        className="min-w-0 gap-0 overflow-hidden py-0"
      >
        <ScenePreview scene={scene} picture={picture} />
        <span className="flex min-w-0 flex-col gap-1 p-4">
          <InlineField
            value={title}
            label={STORY_PAGE_EDIT_LABELS.sceneName(title)}
            slot="scene-name"
            onDone={(next) => {
              setRenaming(false);
              if (next && next !== title) edit.onRenameScene(scene.key, next);
            }}
          />
        </span>
      </Card>
    );
  return (
    <Card
      // The shared hover lift, as on every other clickable card; the open button
      // below drops its own ghost tint so the card, not the button, answers hover.
      interactive
      data-slot="storyline-scene"
      data-scene={scene.key}
      className="relative min-w-0 gap-0 overflow-hidden py-0"
    >
      <Button
        type="button"
        variant="ghost"
        data-explore="scene"
        data-scene={scene.key}
        aria-label={`Open scene: ${title}`}
        onClick={onOpen}
        className="h-auto w-full min-w-0 flex-col items-stretch gap-0 rounded-none p-0 text-left whitespace-normal hover:bg-transparent hover:text-inherit"
      >
        <ScenePreview scene={scene} picture={picture} />
        <span className="flex min-w-0 gap-3 p-4">
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span
              data-explore-title=""
              className="line-clamp-3 text-body font-semibold break-words"
            >
              {title}
            </span>
            <span className="text-caption text-muted-foreground">
              {face?.name ?? EXPLORE_LABELS.restricted}
            </span>
          </span>
          <ArrowRight aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        </span>
      </Button>
      {edit && own ? (
        <>
          <CardMenu
            label={STORY_PAGE_EDIT_LABELS.sceneMenu(title)}
            slot="scene-menu"
            onRename={() => setRenaming(true)}
          >
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-destructive focus:text-destructive"
              data-explore-edit="delete"
              disabled={only !== null}
              title={only ? PAGE_EDIT_LABELS.onlyStop(only) : undefined}
              onSelect={() => edit.onDeleteScene(scene.key)}
            >
              <Trash2 aria-hidden="true" />
              {STORY_PAGE_EDIT_LABELS.delete}
            </DropdownMenuItem>
          </CardMenu>
        </>
      ) : null}
    </Card>
  );
}

export interface ExploreOpeningProps {
  readonly model: OpeningModel;
  /** DG-361: every route as a line over shared columns (`routeMapModel`). */
  readonly map: RouteMapModel;
  readonly studioHref?: string | null;
  /** The cards' tab (the session's, so Back to story returns to it): routes = This route. */
  readonly tab?: OpeningTab;
  onTab?(tab: OpeningTab): void;
  /** DG-361: the chosen route (the session's); the main route without it. */
  readonly selectedRoute?: string | null;
  onSelectRoute?(routeId: string): void;
  /**
   * DG-413: the story page's Flow tab (a route's line or the whole story's map, on the one flow
   * canvas). Without it the page has two tabs (harnesses, the offline viewer).
   */
  readonly flow?: BoardFlow;
  /** Scenes read in this tab (S16). */
  readonly visited?: ReadonlySet<SceneKey>;
  /** Per route, where the reader left off in this tab: Start reads Continue. */
  readonly resumeAt?: ReadonlyMap<string, SceneKey>;
  /** Starts a route at its first scene. */
  onStart(routeId?: string): void;
  /**
   * DG-226 (owner decision 2026-11-20): exports the chosen route as a PDF, no question asked.
   * Without it no download button shows (harnesses, the offline viewer).
   */
  onDownloadPdf?(routeId: string): void;
  /**
   * DG-364: the caret beside Play (storyline layout): play the chosen route with presenter view,
   * or rehearse it. No caret without it.
   */
  onPlayWith?(mode: "present" | "rehearse" | "autoplay", routeId: string): void;
  /** Opens a route's visual story map (DG-360). */
  onRoute(routeId: string): void;
  /** Opens a scene: on `routeId` when given, else on its own (only Back to story). */
  onScene(key: SceneKey, routeId?: string): void;
  /** Follows an Explore detour from a route that stops at its origin; null: from no route. */
  onDetour?(detour: Detour, routeId: string | null): void;
  readonly picture?: ScenePicture;
  /** DG-360: present in Edit; the page then changes the story in place. */
  readonly edit?: StoryPageEdit;
  /** Once the scene film (its cards) is on the page, a frame after the opening mounts. */
  onFilmShown?(): void;
  /** DG-363: the storyline page (route picker, scene panel, storyline strip). Its Edit needs a `StorylinePageEdit`. */
  readonly layout?: "routes" | "storyline";
}

const NO_SCENES: ReadonlySet<SceneKey> = new Set();
const NO_RESUME: ReadonlyMap<string, SceneKey> = new Map();
const pad = (n: number) => String(n).padStart(2, "0");

/**
 * DG-361: the preview stage. It shows the cover, or the scene under the pointer or focus, or
 * where the reader left off, with a caption that says where that scene sits on the chosen
 * route. Thumbnails only; no live media plays here.
 */
function PreviewStage({
  model,
  map,
  route,
  shown,
  kind,
  picture,
  edit,
}: {
  model: OpeningModel;
  map: RouteMapModel;
  route: RouteEntrance;
  shown: SceneKey;
  kind: "cover" | "preview" | "resume";
  picture?: ScenePicture;
  edit?: StoryPageEdit;
}) {
  const column = map.columns.find((c) => c.key === shown);
  const section = column?.kind === "linked-section" ? column : null;
  const entry =
    model.scenes.find((s) => s.key === shown) ??
    (section
      ? model.scenes.find((s) => s.key.startsWith(`${section.key}/`))
      : undefined);
  const scene: EntrancePreview = section
    ? {
        key: entry?.key ?? shown,
        title: section.title,
        type: entry?.type ?? null,
      }
    : (entry ?? { key: shown, title: null, type: null });
  const order = route.scenes.map((s) => s.key);
  const place = section
    ? order.findIndex((key) => key.startsWith(`${section.key}/`))
    : order.indexOf(shown);
  const kindName = section
    ? ROUTE_PAGE_LABELS.section(section.sceneCount)
    : scene.title === null
      ? null
      : scene.type
        ? TYPE_FACES[scene.type].name
        : null;
  const hint =
    kind === "cover"
      ? ROUTE_PAGE_LABELS.storyCover
      : kind === "resume"
        ? ROUTE_PAGE_LABELS.leftOff
        : place >= 0
          ? ROUTE_PAGE_LABELS.onRoute(route.title)
          : ROUTE_PAGE_LABELS.notOnRoute(route.title);
  return (
    <figure
      data-slot="explore-cover"
      data-scene={shown}
      data-stage={kind}
      className="relative m-0 flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-card p-2.5 shadow-sm"
    >
      {edit ? <CoverMenu scenes={model.scenes} edit={edit} /> : null}
      <ScenePreview
        scene={scene}
        picture={picture}
        width={640}
        className="relative flex aspect-video w-full min-w-0 items-center justify-center overflow-hidden rounded-md bg-muted"
      />
      <figcaption
        data-explore="stage-caption"
        className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 px-1 text-caption"
      >
        <span className="font-mono text-muted-foreground tabular-nums">
          {place >= 0
            ? `${pad(place + 1)} / ${pad(order.length)}`
            : ROUTE_PAGE_LABELS.offRoute}
        </span>
        {kindName ? (
          <span className="text-muted-foreground">{kindName}</span>
        ) : null}
        <strong className="min-w-0 font-semibold break-words">
          {scene.title ?? EXPLORE_LABELS.restricted}
        </strong>
        <span className="text-muted-foreground">{hint}</span>
      </figcaption>
    </figure>
  );
}

/**
 * Study 8 (N4): below `md` the phone stop list stands in for the wide map. Only the one that
 * shows is drawn; where the viewport cannot be asked (no `matchMedia`) both are, and CSS picks.
 */
const WIDE_QUERY = "(min-width: 768px)";
function askWide(): boolean | null {
  return typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
    ? null
    : window.matchMedia(WIDE_QUERY).matches;
}
function useWideLayout(): boolean | null {
  const [wide, setWide] = useState(askWide);
  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    )
      return;
    const list = window.matchMedia(WIDE_QUERY);
    const update = () => setWide(list.matches);
    update();
    list.addEventListener?.("change", update);
    return () => list.removeEventListener?.("change", update);
  }, []);
  return wide;
}
/** Study 8 (N4): true from the frame after the first; the scene film below the fold waits for it. */
function useAfterFirstFrame(): boolean {
  const [ready, setReady] = useState(
    () => typeof requestAnimationFrame !== "function",
  );
  useEffect(() => {
    if (ready) return;
    const id = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(id);
  }, [ready]);
  return ready;
}

function RoutesOpening({
  model,
  map,
  studioHref,
  tab,
  onTab,
  selectedRoute,
  onSelectRoute,
  visited = NO_SCENES,
  resumeAt = NO_RESUME,
  onStart,
  onDownloadPdf,
  onRoute,
  onScene,
  onDetour,
  picture,
  edit,
  onFilmShown,
}: ExploreOpeningProps) {
  const [localTab, setLocalTab] = useState<OpeningTab>("routes");
  const wide = useWideLayout();
  const filmReady = useAfterFirstFrame();
  useEffect(() => {
    if (filmReady) onFilmShown?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the film first shows
  }, [filmReady]);
  const current = tab ?? localTab;
  const main =
    model.routes.find((route) => route.isDefault) ?? model.routes[0] ?? null;
  const [localRoute, setLocalRoute] = useState<string | null>(null);
  const wanted = selectedRoute ?? localRoute;
  const route = model.routes.find((r) => r.id === wanted) ?? main;
  const [pointed, setPointed] = useState<SceneKey | null>(null);
  // DG-361: the scene picked on the map in Edit (the inspector's).
  const [picked, setPicked] = useState<SceneKey | null>(null);
  const pickedColumn = edit
    ? (map.columns.find((c) => c.key === picked) ?? null)
    : null;
  const detourTargets = useMemo(
    () =>
      new Set(
        map.detours.flatMap((d) => [
          d.to,
          ...model.scenes
            .filter((s) => s.key.startsWith(`${d.to}/`))
            .map((s) => s.key),
        ]),
      ),
    [map, model.scenes],
  );

  const choose = (next: OpeningTab) => {
    setLocalTab(next);
    onTab?.(next);
  };
  const select = (routeId: string) => {
    setLocalRoute(routeId);
    onSelectRoute?.(routeId);
  };
  // DG-361: a route just made (New route, Duplicate) becomes the chosen one, its name open.
  const made = edit?.renameRoute ?? null;
  const madeKnown = made !== null && model.routes.some((r) => r.id === made);
  useEffect(() => {
    if (made && madeKnown) select(made);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per new route
  }, [made, madeKnown]);

  const order = route?.scenes.map((s) => s.key) ?? [];
  const resume = route ? (resumeAt.get(route.id) ?? null) : null;
  const continuing = resume !== null && resume !== order.at(-1);
  const seenOnRoute = order.filter((key) => visited.has(key)).length;
  const shown = pointed ?? (continuing ? resume : null) ?? model.cover?.key;
  const stageKind = pointed ? "preview" : continuing ? "resume" : "cover";

  const detour = (d: Detour) => {
    const line =
      map.routes.find(
        (l) => l.id === route?.id && l.cells[d.fromColumn]?.kind === "stop",
      ) ?? map.routes.find((l) => l.cells[d.fromColumn]?.kind === "stop");
    onDetour?.(d, line?.id ?? null);
  };
  const column = (key: SceneKey) => {
    if (edit) {
      setPicked((was) => (was === key ? null : key));
      return;
    }
    const line = map.routes.find((l) => l.id === route?.id);
    if (line && line.stops.includes(key)) onScene(key, line.id);
    else onScene(key);
  };

  const mapEdit = useMemo<LineMapEdit | undefined>(
    () =>
      edit && route
        ? {
            canStop: (key) => edit.canStop(key, route.id),
            onAddStop: edit.onAddStop,
            onRemoveStop: edit.onRemoveStop,
            onInsert: (boundary) => edit.onInsert(boundary, route.id),
            scene: picked,
          }
        : undefined,
    [edit, route, picked],
  );

  const routeCount = map.routes.length;
  const eyebrow = [
    EXPLORE_LABELS.storyEyebrow,
    routeCount === 1 ? "1 route" : `${routeCount} routes`,
    EXPLORE_LABELS.sceneCount(model.scenes.length),
  ].join(" · ");

  return (
    <div
      data-slot="explore-opening"
      data-state={model.empty ? "empty" : "ready"}
      className="size-full overflow-y-auto overscroll-contain bg-background"
    >
      <div className="mx-auto flex w-full max-w-7xl min-w-0 flex-col gap-10 px-4 py-8 sm:px-6 lg:px-8">
        <header
          data-slot="story-header"
          className="grid min-w-0 grid-cols-1 items-start gap-8 md:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:grid-cols-[minmax(0,1fr)_minmax(0,32rem)]"
        >
          <div className="flex min-w-0 flex-col gap-4">
            {edit ? <PageEditBar edit={edit} /> : null}
            <span
              data-explore="story-eyebrow"
              className="font-mono text-eyebrow font-semibold text-muted-foreground uppercase"
            >
              {eyebrow}
            </span>
            <StoryTitle title={model.title} edit={edit} />
            {edit ? (
              <StoryDescription edit={edit} />
            ) : model.promise ? (
              <p
                data-explore="promise"
                className="max-w-[52ch] text-body text-muted-foreground"
              >
                {model.promise}
              </p>
            ) : null}
            {route && !model.empty ? (
              <RouteChooser map={map} selected={route.id} onSelect={select} />
            ) : null}
            {edit && route ? (
              <RouteTools route={route} routes={model.routes} edit={edit} />
            ) : null}
            {/* In Edit the bar's Page / Map switch opens the map (owner 2026-11-19): no Start. */}
            {!edit && route && !model.empty ? (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <Button
                  type="button"
                  size="lg"
                  className="w-full sm:w-auto"
                  data-explore="start"
                  data-state={continuing ? "continue" : "start"}
                  data-route={route.id}
                  onClick={() =>
                    continuing && resume
                      ? onScene(resume, route.id)
                      : onStart(route.id)
                  }
                >
                  {continuing
                    ? ROUTE_PAGE_LABELS.continue(route.title)
                    : ROUTE_PAGE_LABELS.start(route.title)}
                  <ArrowRight aria-hidden="true" />
                </Button>
                {onDownloadPdf ? (
                  <Button
                    type="button"
                    size="lg"
                    variant="outline"
                    className="w-full sm:w-auto"
                    data-explore="download-pdf"
                    data-route={route.id}
                    aria-label={STORY_PDF_LABELS.downloadRoute(route.title)}
                    onClick={() => onDownloadPdf(route.id)}
                  >
                    <FileDown aria-hidden="true" />
                    {STORY_PDF_LABELS.download}
                  </Button>
                ) : null}
                <span
                  data-explore="story-length"
                  className="inline-flex items-center gap-2 text-meta text-muted-foreground"
                >
                  {!continuing && route.audience ? (
                    <Users aria-hidden="true" className="size-4" />
                  ) : null}
                  {continuing
                    ? ROUTE_PAGE_LABELS.seen(seenOnRoute, order.length)
                    : ROUTE_PAGE_LABELS.routeMeta(route.stops, route.audience)}
                </span>
              </div>
            ) : null}
          </div>
          {route && shown ? (
            <PreviewStage
              model={model}
              map={map}
              route={route}
              shown={shown}
              kind={stageKind}
              picture={picture}
              edit={edit}
            />
          ) : null}
        </header>

        {model.empty && !edit ? (
          <StatePanel
            kind="empty"
            title={EXPLORE_LABELS.empty}
            description={EXPLORE_LABELS.emptyHint}
            actions={
              studioHref ? (
                <Button asChild variant="outline">
                  <a href={studioHref} data-explore="open-in-studio">
                    {EXPLORE_LABELS.openInStudio}
                  </a>
                </Button>
              ) : undefined
            }
          />
        ) : null}
        {route && map.columns.length && wide !== true ? (
          <RouteStops
            map={map}
            selected={route.id}
            visited={visited}
            resumeAt={resumeAt}
            onStop={(key, routeId) =>
              edit ? column(key) : onScene(key, routeId)
            }
            onDetour={detour}
            picked={edit ? picked : undefined}
          />
        ) : null}
        {/* The wide route map; below md the vertical stop list above stands in for it. */}
        {route && map.columns.length && wide !== false ? (
          <div className="hidden min-w-0 md:block">
            <LineMap
              map={map}
              selected={route.id}
              visited={visited}
              resumeAt={resumeAt}
              onPreview={setPointed}
              onColumn={column}
              onStop={(key, routeId) => onScene(key, routeId)}
              onDetour={detour}
              onSelectRoute={select}
              edit={mapEdit}
            />
          </div>
        ) : null}
        {edit && pickedColumn ? (
          <SceneInspector
            column={pickedColumn}
            map={map}
            scenes={model.scenes}
            edit={edit}
            onClose={() => setPicked(null)}
          />
        ) : null}
        {route && filmReady ? (
          <SceneFilm
            model={model}
            map={map}
            route={route}
            tab={current}
            onTab={choose}
            visited={visited}
            detourTargets={detourTargets}
            picture={picture}
            onOpen={(key, routeId) =>
              routeId ? onScene(key, routeId) : onScene(key)
            }
            onPreview={setPointed}
            onRouteMap={onRoute}
            allScenes={
              edit ? (
                <ul
                  aria-label={EXPLORE_LABELS.scenes}
                  className="m-0 grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2 xl:grid-cols-3"
                >
                  {model.scenes.map((scene) => (
                    <li key={scene.key} className="min-w-0">
                      <SceneCard
                        scene={scene}
                        picture={picture}
                        onOpen={() => onScene(scene.key)}
                        edit={edit}
                      />
                    </li>
                  ))}
                  <li className="min-w-0">
                    <AddCard
                      label={STORY_PAGE_EDIT_LABELS.addScene}
                      help={STORY_PAGE_EDIT_LABELS.addSceneHelp}
                      slot="add-scene"
                      onAdd={edit.onAddScene}
                    />
                  </li>
                </ul>
              ) : undefined
            }
          />
        ) : null}
      </div>
    </div>
  );
}

const isStorylineEdit = (
  edit: StoryPageEdit | undefined,
): edit is StorylinePageEdit =>
  edit !== undefined && "checks" in edit && "onVisibility" in edit;

/**
 * DG-363: the story page. `layout="storyline"` draws the RS-32 page; the DG-361 routes page stays
 * the default until every host and its checks have moved (the switch is one prop).
 */
export function ExploreOpening({ layout, ...props }: ExploreOpeningProps) {
  if (layout === "storyline") {
    const { edit, ...rest } = props;
    // DG-411: reading and Edit are the v2 board (Routes and Scenes tabs; in Edit the inspector
    // takes the title block's column). An empty story is not designed in v2 (README), so reading
    // keeps the DG-363 page's empty state (Open in studio, Play disabled as Nothing to present).
    // DG-413 (owner decision 2026-11-24): the story map is the Flow tab's Whole story, so an empty
    // story in Edit gets the board too, whose Flow tab is the way to its map and Add first scene.
    const storyEdit = isStorylineEdit(edit) ? edit : undefined;
    const boardForEmpty = storyEdit !== undefined && rest.flow !== undefined;
    return rest.model.empty && !boardForEmpty ? (
      <StorylinePage {...rest} {...(storyEdit ? { edit: storyEdit } : {})} />
    ) : (
      <StoryBoard {...rest} {...(storyEdit ? { edit: storyEdit } : {})} />
    );
  }
  return <RoutesOpening {...props} />;
}
