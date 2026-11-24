/**
 * DG-363 (RS-32 D2 to D6, D8; 3.2, 3.6, 3.7): the story page in one screen. Left: the story's
 * eyebrow, its title (32), what it is about (16), the route picker with search, and Start. Top
 * right: the picked scene (`ScenePanel`). Below: the storyline strip over the chosen route and one
 * comparison route. A scene's number is its place on the chosen route everywhere.
 *
 * In Edit the same page is editable: title, description, the route's name and audience in place;
 * the strip's dots and the inspector's eye control set a scene on, optional or off a route
 * (setSceneVisibility); drag, Alt with an arrow, the grid's range select and bulk actions; Add
 * scene, Add detail scene, Duplicate. Problems are sentences with an action; backup scenes are
 * listed, never counted as problems. Each change is one operation list, so one Undo (no Confirm,
 * no Discard).
 */
import { useEffect, useMemo, useState } from "react";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  StatePanel,
} from "@elabs-ai/components-ui";
import { ChevronDown, FileDown, Pencil, Play } from "lucide-react";
import type { SceneKey } from "../manifest";
import { STORY_PDF_LABELS } from "../export/story-pdf";
import { EXPLORE_LABELS } from "./explore-model";
import { InlineField } from "./inline-field";
import type { ExploreOpeningProps, StoryPageEdit } from "./opening";
import { PageEditBar, RouteTools } from "./page-edit-tools";
import { RoutePicker } from "./route-picker";
import { ROUTE_PAGE_LABELS, type Detour } from "./route-map-model";
import { ScenePanel, type SceneEditActions } from "./scene-panel";
import {
  bulkOperations,
  dropMoves,
  stopIndexAt,
  storylineModel,
  STORYLINE_LABELS as L,
  type BulkOperation,
  type OptionalStops,
  type PageCheck,
  type StopMove,
} from "./storyline-model";
import { StorylineStrip, type StripEdit } from "./storyline-strip";

export const STORYLINE_PAGE_LABELS = {
  title: "Story title",
  editTitle: "Edit the story title",
  description: "Story description",
  editDescription: "Edit the story description",
  addDescription: "Add a description",
  checks: "To look at",
  noChecks: "Nothing to fix.",
  showScene: "Show scene",
  backupHelp:
    "Off every route: kept for questions, never played. Not a problem.",
  bulk: (n: number) => (n === 1 ? "Change 1 scene" : `Change ${n} scenes`),
  // DG-364 (RS-32 D1): one Play, and a caret for the other ways to play.
  play: "Play",
  playRoute: (route: string) => `Play ${route}`,
  moreWays: "More ways to play: with presenter view, rehearse, automatically",
  withPresenter: "Play with presenter view",
  // DG-291 "Before Present" (P37), kept by the one Play: an empty story shows Play disabled.
  nothingToPresent: "Nothing to present",
  rehearse: "Rehearse",
  // DG-371 (owner 2026-11-24): the story plays by itself; a caret entry, no new button.
  autoplay: "Play automatically",
} as const;

/** What the storyline page asks its host to change beyond the DG-361 page tools. */
export interface StorylinePageEdit extends StoryPageEdit, SceneEditActions {
  readonly optionalStops: OptionalStops;
  /** A drag: moveStop on each route that stops at the dragged scene. */
  onMoves(moves: readonly StopMove[]): void;
  /** The grid's bulk action, as one operation list. */
  onOperations(operations: readonly BulkOperation[], label: string): void;
  /** The page's problems, already in sentences; backup scenes are not among them. */
  readonly checks: readonly PageCheck[];
  /** DG-411: the story's document path; the board lists its checks in Done's problem list. */
  readonly path?: string;
  /**
   * Owner ruling 2026-11-22 ("Reader, back to edit"): the scene selected when the board mounts
   * (back from Play in the reader), and every later selection, so the page can carry it there.
   */
  readonly initialSelection?: {
    readonly route: string | null;
    readonly key: string;
  } | null;
  onSelectionChange?(
    selection: { readonly route: string | null; readonly key: string } | null,
  ): void;
  /**
   * DG-411: the owned section a Scenes-tab group shows, by the group's id; null for a shared
   * section, the unsectioned group and the off-route group (they take no section add tile).
   */
  sectionOfGroup(group: {
    readonly id: string | null;
    readonly title: string;
  }): string | null;
  /** DG-411: a new slide at the end of an owned section's scenes (insertScene with `section`). */
  onAddSceneToSection(section: string): void;
  /** DG-411: a new owned section, holding one new slide, at the end of the main route. */
  onNewSection(): void;
}

const NO_SCENES: ReadonlySet<SceneKey> = new Set();
const NO_RESUME: ReadonlyMap<string, SceneKey> = new Map();

function Title({ title, edit }: { title: string; edit?: StorylinePageEdit }) {
  const [editing, setEditing] = useState(false);
  if (edit && editing)
    return (
      <InlineField
        value={title}
        label={STORYLINE_PAGE_LABELS.title}
        slot="title-field"
        className="h-auto py-1 text-kpi font-semibold"
        onDone={(next) => {
          setEditing(false);
          if (next && next !== title) edit.onTitle(next);
        }}
      />
    );
  return (
    <h1
      tabIndex={-1}
      className="text-kpi leading-tight font-semibold break-words focus-ring"
    >
      {edit ? (
        <button
          type="button"
          data-explore-edit="title"
          aria-label={STORYLINE_PAGE_LABELS.editTitle}
          onClick={() => setEditing(true)}
          className="group -mx-1 inline-flex max-w-full cursor-text items-baseline gap-2 rounded-md border-b border-dashed border-border px-1 text-left break-words hover:bg-muted focus-ring"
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

function Description({ edit }: { edit: StorylinePageEdit }) {
  const [editing, setEditing] = useState(false);
  const value = edit.description ?? "";
  if (editing)
    return (
      <InlineField
        value={value}
        label={STORYLINE_PAGE_LABELS.description}
        slot="description-field"
        multiline
        className="text-subtitle"
        onDone={(next) => {
          setEditing(false);
          if (next === null || next === value) return;
          edit.onDescription(next || null);
        }}
      />
    );
  return (
    <button
      type="button"
      data-explore-edit="description"
      aria-label={STORYLINE_PAGE_LABELS.editDescription}
      onClick={() => setEditing(true)}
      className={
        "group -mx-1 inline-flex max-w-prose cursor-text items-baseline gap-2 self-start rounded-md border-b border-dashed border-border px-1 text-left text-subtitle text-muted-foreground hover:bg-muted focus-ring" +
        (value ? "" : " italic")
      }
    >
      <span data-explore="promise" className="min-w-0">
        {value || STORYLINE_PAGE_LABELS.addDescription}
      </span>
      <Pencil
        aria-hidden="true"
        className="size-3.5 shrink-0 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
      />
    </button>
  );
}

function Checks({
  checks,
  backup,
  onShow,
}: {
  checks: readonly PageCheck[];
  backup: readonly { key: SceneKey; title: string }[];
  onShow(key: SceneKey): void;
}) {
  return (
    <section
      data-slot="page-checks"
      data-count={checks.length}
      aria-label={STORYLINE_PAGE_LABELS.checks}
      className="flex min-w-0 flex-col gap-2"
    >
      {checks.length ? (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {checks.map((check) => (
            <li
              key={check.id}
              data-explore-edit="check"
              data-code={check.code}
              data-scene={check.sceneId ?? undefined}
              className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border bg-card px-3 py-2"
            >
              <span className="min-w-0 flex-1 text-caption">
                {check.sentence}
              </span>
              {check.fix ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-explore-edit="check-fix"
                  onClick={() => check.fix?.run()}
                  className="text-caption"
                >
                  {check.fix.label}
                </Button>
              ) : check.sceneId ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  data-explore-edit="check-show"
                  onClick={() => check.sceneId && onShow(check.sceneId)}
                  className="text-caption"
                >
                  {STORYLINE_PAGE_LABELS.showScene}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {backup.length ? (
        <div data-explore="backup-list" className="flex min-w-0 flex-col gap-1">
          <span className="text-meta font-semibold text-muted-foreground uppercase">
            {L.backupScenes}
          </span>
          <ul className="m-0 flex list-none flex-wrap gap-x-3 gap-y-1 p-0 text-caption">
            {backup.map((scene) => (
              <li key={scene.key} data-scene={scene.key}>
                {scene.title}
              </li>
            ))}
          </ul>
          <span className="text-meta text-muted-foreground">
            {STORYLINE_PAGE_LABELS.backupHelp}
          </span>
        </div>
      ) : null}
    </section>
  );
}

export interface StorylinePageProps extends Omit<
  ExploreOpeningProps,
  "edit" | "layout"
> {
  readonly edit?: StorylinePageEdit;
}

export function StorylinePage({
  model,
  map,
  studioHref,
  selectedRoute,
  onSelectRoute,
  visited = NO_SCENES,
  resumeAt = NO_RESUME,
  onStart,
  onDownloadPdf,
  onPlayWith,
  onScene,
  onDetour,
  picture,
  edit,
}: StorylinePageProps) {
  const main =
    model.routes.find((route) => route.isDefault) ?? model.routes[0] ?? null;
  const [localRoute, setLocalRoute] = useState<string | null>(null);
  const wanted = selectedRoute ?? localRoute;
  const route = model.routes.find((r) => r.id === wanted) ?? main;
  const [compareId, setCompareId] = useState<string | null>(null);
  const select = (routeId: string) => {
    setLocalRoute(routeId);
    onSelectRoute?.(routeId);
  };
  const made = edit?.renameRoute ?? null;
  const madeKnown = made !== null && model.routes.some((r) => r.id === made);
  useEffect(() => {
    if (made && madeKnown) select(made);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per new route
  }, [made, madeKnown]);

  const storyline = useMemo(
    () =>
      storylineModel(
        map,
        model.scenes,
        route?.id ?? null,
        compareId,
        edit?.optionalStops,
      ),
    [map, model.scenes, route?.id, compareId, edit?.optionalStops],
  );
  const line = storyline.chosen;

  const order = route?.scenes.map((s) => s.key) ?? [];
  const resume = route ? (resumeAt.get(route.id) ?? null) : null;
  const continuing = resume !== null && resume !== order.at(-1);
  const [picked, setPicked] = useState<SceneKey | null>(null);
  const fallback =
    (continuing ? resume : null) ??
    model.cover?.key ??
    storyline.columns[0]?.key ??
    null;
  const shownKey =
    picked && storyline.columns.some((c) => c.key === picked)
      ? picked
      : storyline.columns.some((c) => c.key === fallback)
        ? fallback
        : (storyline.columns.find((c) => fallback?.startsWith(`${c.key}/`))
            ?.key ??
          storyline.columns[0]?.key ??
          null);
  const column = storyline.columns.find((c) => c.key === shownKey) ?? null;

  const detour = (d: Detour) => {
    const from =
      map.routes.find(
        (l) => l.id === route?.id && l.cells[d.fromColumn]?.kind === "stop",
      ) ?? map.routes.find((l) => l.cells[d.fromColumn]?.kind === "stop");
    onDetour?.(d, from?.id ?? null);
  };
  const playFrom = (key: SceneKey) => {
    if (line && line.stops.includes(key)) onScene(key, line.id);
    else onScene(key);
  };

  const stripEdit = useMemo<StripEdit | undefined>(
    () =>
      edit && route
        ? {
            onDot: (key, routeId, state, at) =>
              edit.onVisibility(
                key,
                routeId,
                state,
                state === "off" ? undefined : stopIndexAt(storyline, at),
              ),
            onInsertAfter: (at) => edit.onInsert(at + 1, route.id),
            onAddScene: edit.onAddScene,
            onMoveBy: edit.onMove,
            onArrangeInMap: edit.onArrange,
            onDrop: (key, before) => {
              const moves = dropMoves(storyline, key, before);
              if (moves.length) edit.onMoves(moves);
            },
            onBulk: (action, keys) => {
              const ops = bulkOperations(storyline, action, keys);
              if (ops.length)
                edit.onOperations(ops, STORYLINE_PAGE_LABELS.bulk(keys.length));
            },
          }
        : undefined,
    [edit, route, storyline],
  );

  const routeCount = map.routes.length;
  const eyebrow = [
    EXPLORE_LABELS.storyEyebrow,
    routeCount === 1 ? "1 route" : `${routeCount} routes`,
    EXPLORE_LABELS.sceneCount(model.scenes.length),
  ].join(" · ");
  const lines = map.routes;
  const backup = storyline.backup.map((c) => ({
    key: c.key,
    title: c.title ?? EXPLORE_LABELS.restricted,
  }));
  const ownDetours = column
    ? map.detours.filter((d) => d.from === column.key)
    : [];

  return (
    <div
      data-slot="explore-opening"
      data-layout="storyline"
      data-state={model.empty ? "empty" : "ready"}
      className="size-full overflow-y-auto overscroll-contain bg-background"
    >
      <div className="mx-auto flex w-full max-w-7xl min-w-0 flex-col gap-6 px-4 py-6 sm:px-6 lg:px-8">
        {edit ? <PageEditBar edit={edit} /> : null}
        <header
          data-slot="story-header"
          className={
            "grid min-w-0 grid-cols-1 items-start gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] " +
            // Edit's inspector lays its preview beside its tools on a wide screen (scene-panel); the
            // reader's column keeps the picked scene's preview at least 400 px wide inside its card.
            (edit
              ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,35rem)]"
              : "lg:grid-cols-[minmax(0,1fr)_minmax(0,28rem)]")
          }
        >
          <div className="flex min-w-0 flex-col gap-3">
            <span
              data-explore="story-eyebrow"
              className="font-mono text-eyebrow font-semibold text-muted-foreground uppercase"
            >
              {eyebrow}
            </span>
            <Title title={model.title} edit={edit} />
            {edit ? (
              <Description edit={edit} />
            ) : model.promise ? (
              <p
                data-explore="promise"
                className="max-w-[52ch] text-subtitle text-muted-foreground"
              >
                {model.promise}
              </p>
            ) : null}
            {route && !model.empty ? (
              <RoutePicker
                routes={lines}
                selected={route.id}
                sceneTotal={storyline.columns.length}
                onSelect={select}
              />
            ) : null}
            {edit && route ? (
              <RouteTools route={route} routes={model.routes} edit={edit} />
            ) : null}
            {!edit && route && !model.empty ? (
              <div className="flex flex-wrap items-center gap-2">
                <div
                  role="group"
                  aria-label={STORYLINE_PAGE_LABELS.playRoute(route.title)}
                  data-slot="play-entry"
                  className="flex w-full min-w-0 items-stretch sm:w-auto"
                >
                  <Button
                    type="button"
                    data-explore="start"
                    data-story-action="play"
                    data-state={continuing ? "continue" : "start"}
                    data-route={route.id}
                    className={
                      "min-w-0 flex-1 text-caption sm:flex-none" +
                      (onPlayWith ? " rounded-r-none" : "")
                    }
                    onClick={() =>
                      continuing && resume
                        ? onScene(resume, route.id)
                        : onStart(route.id)
                    }
                  >
                    <Play aria-hidden="true" />
                    {continuing
                      ? ROUTE_PAGE_LABELS.continue(route.title)
                      : STORYLINE_PAGE_LABELS.play}
                  </Button>
                  {onPlayWith ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          type="button"
                          size="icon"
                          data-story-action="play-menu"
                          aria-label={STORYLINE_PAGE_LABELS.moreWays}
                          title={STORYLINE_PAGE_LABELS.moreWays}
                          className="shrink-0 rounded-l-none border-l border-primary-foreground/30"
                        >
                          <ChevronDown aria-hidden="true" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start">
                        <DropdownMenuItem
                          data-story-menu="present"
                          onSelect={() => onPlayWith("present", route.id)}
                        >
                          {STORYLINE_PAGE_LABELS.withPresenter}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          data-story-menu="rehearse"
                          onSelect={() => onPlayWith("rehearse", route.id)}
                        >
                          {STORYLINE_PAGE_LABELS.rehearse}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          data-story-menu="autoplay"
                          onSelect={() => onPlayWith("autoplay", route.id)}
                        >
                          {STORYLINE_PAGE_LABELS.autoplay}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : null}
                </div>
                {onDownloadPdf ? (
                  <Button
                    type="button"
                    variant="outline"
                    data-explore="download-pdf"
                    data-route={route.id}
                    aria-label={STORY_PDF_LABELS.downloadRoute(route.title)}
                    className="w-full text-caption sm:w-auto"
                    onClick={() => onDownloadPdf(route.id)}
                  >
                    <FileDown aria-hidden="true" />
                    {STORY_PDF_LABELS.download}
                  </Button>
                ) : null}
              </div>
            ) : null}
            {!edit && model.empty ? (
              <div data-slot="play-entry" className="flex">
                <Button
                  type="button"
                  data-explore="start"
                  data-story-action="play"
                  disabled
                  className="text-caption"
                >
                  <Play aria-hidden="true" />
                  {STORYLINE_PAGE_LABELS.nothingToPresent}
                </Button>
              </div>
            ) : null}
            {edit ? (
              <Checks
                checks={edit.checks}
                backup={backup}
                onShow={(key) => setPicked(key)}
              />
            ) : null}
          </div>
          {column && line ? (
            <ScenePanel
              column={column}
              route={line}
              picture={picture}
              detours={ownDetours}
              {...(edit ? { edit } : { onPlayFrom: playFrom })}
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
        ) : (
          <StorylineStrip
            storyline={storyline}
            routes={lines}
            onCompare={setCompareId}
            picked={shownKey}
            onPick={setPicked}
            visited={visited}
            resume={resume}
            picture={picture}
            onDetour={detour}
            {...(stripEdit ? { edit: stripEdit } : {})}
          />
        )}
      </div>
    </div>
  );
}
