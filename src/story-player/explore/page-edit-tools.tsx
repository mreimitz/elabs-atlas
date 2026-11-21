/**
 * DG-361 package 4: the story page's edit tools around its route map.
 *
 * - `PageEditBar`: Undo and Redo of the page's changes (the studio's one history, so the story
 *   map's Undo takes the same steps back) and "Arrange in map", which opens the story map where
 *   cards are dragged (drag is not rebuilt on the page, owner answer 2026-11-19).
 * - `RouteTools`: the chosen route's name and audience changed in place, Make main route,
 *   Duplicate, Delete (the main route cannot go; its scenes stay either way) and New route, Blank
 *   or a Copy of a route.
 * - `SceneInspector`: the scene picked on the map: rename, Earlier and Later (story-wide), Set as
 *   cover, Add detour, its detours relabelled or removed, Delete. Deletes are immediate; Undo
 *   brings them back. A scene some route only stops at cannot be deleted, and says why.
 *
 * Every callback is one studio apply, so one Undo. Restricted scenes stay a lock: no title, no
 * edit, never a detour target.
 */
import { Fragment, useEffect, useRef, useState } from "react";
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@elabs-ai/components-ui";
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  Copy,
  CornerDownRight,
  Image as ImageIcon,
  Lock,
  Map as MapIcon,
  Pencil,
  Plus,
  Redo2,
  Sparkles,
  Star,
  Trash2,
  Undo2,
  Users,
  X,
} from "lucide-react";
import { TransitionPicker } from "../../design/transition-picker";
import {
  inheritedTransition,
  TRANSITION_NAMES,
  isNamedTransition,
  type PickerDesign,
} from "../../design/transition-model";
import type { NamedTransition } from "../stage/transition-resolve";
import type { SceneKey } from "../manifest";
import { EXPLORE_LABELS, type RouteEntrance } from "./explore-model";
import { InlineField } from "./inline-field";
import {
  detourTargets,
  type MapColumn,
  type RouteMapModel,
} from "./route-map-model";

export const PAGE_EDIT_LABELS = {
  bar: "Story page editing",
  undo: "Undo",
  redo: "Redo",
  arrange: "Arrange in map",
  transitions: "Transitions",
  transitionsFor: (name: string) => `Story transition: ${name}`,
  storyTransition: "Story transition",
  storyTransitionHint:
    "Every step without its own transition plays this one. A scene's or a connection's wins.",
  sceneTransition: "Transition into this scene",
  sceneTransitionHint:
    "Plays when a reader arrives here. A connection's own transition wins.",
  arrangeHelp: "Open the story map to drag scenes and sections into place.",
  routeTools: (route: string) => `Edit route ${route}`,
  routeName: (title: string) => `Name of route ${title}`,
  renameRoute: "Rename",
  audience: "Audience",
  audienceOf: (title: string) => `Audience of route ${title}`,
  addAudience: "Add an audience",
  mainRoute: "Main route",
  makeMain: "Make main route",
  duplicate: "Duplicate",
  deleteRoute: "Delete route",
  mainCannotGo:
    "The main route cannot be deleted. Make another route main first.",
  newRoute: "New route",
  blank: "Blank",
  blankHelp: "Starts at the main route's first scene",
  copyOf: (title: string) => `Copy of ${title}`,
  copyHeading: "Copy a route",
  inspector: (title: string) => `Scene ${title}`,
  close: "Close",
  rename: "Rename",
  sceneName: (title: string) => `Name of scene ${title}`,
  earlier: "Earlier",
  later: "Later",
  earlierHelp: "Move this scene one place earlier on every route",
  laterHelp: "Move this scene one place later on every route",
  cover: "Set as cover",
  isCover: "Cover",
  addDetour: "Add detour",
  detourTo: "Detour to",
  noTargets: "No other scene to lead to.",
  offRoute: "Not on a route",
  detours: "Detours from here",
  noDetours: "No detours from this scene.",
  detourLabel: (label: string) => `Label of detour ${label}`,
  editDetour: (label: string) => `Edit the label of detour ${label}`,
  removeDetour: (label: string) => `Remove detour ${label}`,
  delete: "Delete scene",
  onlyStop: (route: string) =>
    `This scene is the only stop of ${route}, so it stays. Add another stop there first.`,
  shared:
    "This part comes from a shared section: change it where it is published.",
  restricted: "You cannot read this scene, so you cannot change it.",
} as const;

/**
 * DG-367: the transition levels the page edits (RS-32 motion contract section 2). The story's and
 * a scene's transition are written with `setTransition`; the design's list decides what is
 * offered (the manifest does not filter a native scene's, so the picker is the guard).
 */
export interface TransitionEditActions {
  /** The story's design as the picker reads it; null when the design cannot be read. */
  readonly transitionDesign: PickerDesign | null;
  /** The names the design lists, as the picker offers them. */
  readonly offeredTransitions: readonly NamedTransition[];
  /** `defaults.transition`, or null. */
  readonly storyTransition: string | null;
  onStoryTransition(next: NamedTransition | null): void;
  /** A scene's own transition (a slide's header, a native scene's key), or null. */
  sceneTransitionOf(key: SceneKey): string | null;
  onSceneTransition(key: SceneKey, next: NamedTransition | null): void;
}

/** What the page's edit tools ask the host to change; each is one studio apply. */
export interface PageEditActions extends Partial<TransitionEditActions> {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  onUndo(): void;
  onRedo(): void;
  onArrange(): void;
  /** False: the story has no scene a new route could start at. */
  readonly canAddRoute: boolean;
  /** Blank, or with `copyOf` a copy of that route (Duplicate is a copy of the chosen route). */
  onNewRoute(copyOf?: string): void;
  onRenameRoute(routeId: string, title: string): void;
  onRouteAudience(routeId: string, audience: string | null): void;
  onMainRoute(routeId: string): void;
  onDeleteRoute(routeId: string): void;
  /** A route whose name field opens (a route just made). */
  readonly renameRoute?: string | null;
  onRenameShown?(): void;
  /** The scenes the story holds itself: these are renamed, deleted and set as cover. */
  readonly ownScenes: ReadonlySet<SceneKey>;
  onRenameScene(key: SceneKey, title: string): void;
  onDeleteScene(key: SceneKey): void;
  /** Whether Earlier (-1) or Later (+1) has a neighbour to trade with. */
  canMove(key: SceneKey, by: -1 | 1): boolean;
  onMove(key: SceneKey, by: -1 | 1): void;
  /** The route's title when `key` is its only stop (the scene then stays). */
  onlyStopOf(key: SceneKey): string | null;
  readonly cover: SceneKey | null;
  onCover(key: SceneKey | null): void;
  onAddDetour(from: SceneKey, to: SceneKey): void;
  onRelabelDetour(connection: string, label: string): void;
  onRemoveDetour(connection: string): void;
}

export function PageEditBar({ edit }: { edit: PageEditActions }) {
  return (
    <div
      role="toolbar"
      aria-label={PAGE_EDIT_LABELS.bar}
      data-slot="story-page-edit-bar"
      className="flex flex-wrap items-center gap-2"
    >
      <Button
        type="button"
        size="sm"
        variant="outline"
        data-explore-edit="undo"
        disabled={!edit.canUndo}
        onClick={edit.onUndo}
      >
        <Undo2 aria-hidden="true" />
        {PAGE_EDIT_LABELS.undo}
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        data-explore-edit="redo"
        disabled={!edit.canRedo}
        onClick={edit.onRedo}
      >
        <Redo2 aria-hidden="true" />
        {PAGE_EDIT_LABELS.redo}
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        data-explore-edit="arrange"
        title={PAGE_EDIT_LABELS.arrangeHelp}
        onClick={edit.onArrange}
      >
        <MapIcon aria-hidden="true" />
        {PAGE_EDIT_LABELS.arrange}
      </Button>
      <StoryTransitionButton edit={edit} />
    </div>
  );
}

/** The story-level transition: the story's settings on the story page (a popover off the bar). */
function StoryTransitionButton({ edit }: { edit: PageEditActions }) {
  if (!edit.offeredTransitions || !edit.onStoryTransition) return null;
  const set = edit.storyTransition ?? null;
  const inherited = inheritedTransition("story", {
    design: edit.transitionDesign,
  });
  const shown = isNamedTransition(set) ? set : inherited.name;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          data-explore-edit="story-transition"
          aria-label={PAGE_EDIT_LABELS.transitionsFor(TRANSITION_NAMES[shown])}
        >
          <Sparkles aria-hidden="true" />
          {PAGE_EDIT_LABELS.transitions}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-80 max-w-[calc(100vw-2rem)]"
        data-slot="story-transition-settings"
      >
        <TransitionPicker
          label={PAGE_EDIT_LABELS.storyTransition}
          value={set}
          offered={edit.offeredTransitions}
          inherited={inherited}
          editable
          onChange={edit.onStoryTransition}
          hint={PAGE_EDIT_LABELS.storyTransitionHint}
        />
      </PopoverContent>
    </Popover>
  );
}

/** New route: Blank, or a copy of one of the story's routes. */
function NewRouteMenu({
  routes,
  edit,
}: {
  routes: readonly RouteEntrance[];
  edit: PageEditActions;
}) {
  // A chosen item opens the new route's name field, which takes focus. The route is made only
  // once the menu has closed and settled focus, so the menu never blurs (and closes) that field.
  const chose = useRef<{ copyOf?: string } | null>(null);
  const choose = (copyOf?: string) => {
    chose.current = copyOf ? { copyOf } : {};
  };
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-explore-edit="new-route"
          disabled={!edit.canAddRoute}
        >
          <Plus aria-hidden="true" />
          {PAGE_EDIT_LABELS.newRoute}
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="max-h-80 overflow-y-auto"
        onCloseAutoFocus={(event) => {
          const chosen = chose.current;
          chose.current = null;
          if (!chosen) return;
          event.preventDefault();
          edit.onNewRoute(chosen.copyOf);
        }}
      >
        <DropdownMenuItem
          data-explore-edit="new-route-blank"
          onSelect={() => choose()}
        >
          <Plus aria-hidden="true" />
          <span className="flex flex-col">
            {PAGE_EDIT_LABELS.blank}
            <span className="text-caption text-muted-foreground">
              {PAGE_EDIT_LABELS.blankHelp}
            </span>
          </span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{PAGE_EDIT_LABELS.copyHeading}</DropdownMenuLabel>
        {routes.map((route) => (
          <DropdownMenuItem
            key={route.id}
            data-explore-edit="new-route-copy"
            data-route={route.id}
            onSelect={() => choose(route.id)}
          >
            <Copy aria-hidden="true" />
            <span className="truncate">
              {PAGE_EDIT_LABELS.copyOf(route.title)}
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The chosen route's tools, under the route chooser. */
export function RouteTools({
  route,
  routes,
  edit,
}: {
  route: RouteEntrance;
  routes: readonly RouteEntrance[];
  edit: PageEditActions;
}) {
  const asked = edit.renameRoute === route.id;
  const [naming, setNaming] = useState(asked);
  const [audience, setAudience] = useState(false);
  const onRenameShown = edit.onRenameShown;
  useEffect(() => {
    if (!asked) return;
    setNaming(true);
    onRenameShown?.();
  }, [asked, onRenameShown]);
  // Another route chosen: its fields start closed.
  useEffect(() => {
    setAudience(false);
    if (!asked) setNaming(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset on the route only
  }, [route.id]);

  return (
    <section
      data-slot="route-tools"
      data-route={route.id}
      aria-label={PAGE_EDIT_LABELS.routeTools(route.title)}
      className="flex min-w-0 flex-col gap-3 rounded-lg border border-dashed border-border p-3"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {naming ? (
          <InlineField
            value={route.title}
            label={PAGE_EDIT_LABELS.routeName(route.title)}
            slot="route-name"
            className="h-8 max-w-72"
            onDone={(next) => {
              setNaming(false);
              if (next && next !== route.title)
                edit.onRenameRoute(route.id, next);
            }}
          />
        ) : (
          <button
            type="button"
            data-explore-edit="route-rename"
            aria-label={`${PAGE_EDIT_LABELS.renameRoute}: ${route.title}`}
            onClick={() => setNaming(true)}
            className="group -mx-1 inline-flex min-w-0 items-center gap-2 rounded-md px-1 text-left text-body font-semibold hover:bg-muted focus-ring"
          >
            <span className="truncate">{route.title}</span>
            <Pencil
              aria-hidden="true"
              className="size-3.5 shrink-0 text-muted-foreground"
            />
          </button>
        )}
        {route.isDefault ? (
          <Badge variant="secondary">
            <Star aria-hidden="true" />
            {PAGE_EDIT_LABELS.mainRoute}
          </Badge>
        ) : null}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2 text-caption">
        <Users
          aria-hidden="true"
          className="size-3.5 shrink-0 text-muted-foreground"
        />
        <span className="text-muted-foreground">
          {PAGE_EDIT_LABELS.audience}
        </span>
        {audience ? (
          <InlineField
            value={route.audience ?? ""}
            label={PAGE_EDIT_LABELS.audienceOf(route.title)}
            slot="route-audience"
            className="h-8 max-w-80"
            onDone={(next) => {
              setAudience(false);
              if (next === null || next === (route.audience ?? "")) return;
              edit.onRouteAudience(route.id, next || null);
            }}
          />
        ) : (
          <button
            type="button"
            data-explore-edit="route-audience"
            aria-label={PAGE_EDIT_LABELS.audienceOf(route.title)}
            onClick={() => setAudience(true)}
            className={
              "group -mx-1 inline-flex min-w-0 items-center gap-1.5 rounded-md px-1 text-left hover:bg-muted focus-ring " +
              (route.audience ? "" : "text-muted-foreground italic")
            }
          >
            <span className="min-w-0 break-words">
              {route.audience || PAGE_EDIT_LABELS.addAudience}
            </span>
            <Pencil aria-hidden="true" className="size-3 shrink-0" />
          </button>
        )}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {route.isDefault ? null : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-explore-edit="make-main"
            onClick={() => edit.onMainRoute(route.id)}
          >
            <Star aria-hidden="true" />
            {PAGE_EDIT_LABELS.makeMain}
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-explore-edit="duplicate-route"
          onClick={() => edit.onNewRoute(route.id)}
        >
          <Copy aria-hidden="true" />
          {PAGE_EDIT_LABELS.duplicate}
        </Button>
        <NewRouteMenu routes={routes} edit={edit} />
        <Button
          type="button"
          size="sm"
          variant="ghost"
          data-explore-edit="delete-route"
          disabled={route.isDefault}
          title={route.isDefault ? PAGE_EDIT_LABELS.mainCannotGo : undefined}
          onClick={() => edit.onDeleteRoute(route.id)}
          className="text-destructive hover:text-destructive"
        >
          <Trash2 aria-hidden="true" />
          {PAGE_EDIT_LABELS.deleteRoute}
        </Button>
      </div>
      {route.isDefault ? (
        <p
          data-explore-edit="main-cannot-go"
          className="text-caption text-muted-foreground"
        >
          {PAGE_EDIT_LABELS.mainCannotGo}
        </p>
      ) : null}
    </section>
  );
}

/** One detour of the inspected scene: its label changed in place, or the detour removed. */
export function DetourRow({
  connection,
  label,
  restricted,
  edit,
}: {
  connection: string;
  label: string;
  restricted: boolean;
  edit: PageEditActions;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <li
      data-explore-edit="detour"
      data-connection={connection}
      className="flex min-w-0 items-center gap-2"
    >
      {restricted ? (
        <Lock aria-hidden="true" className="size-3.5 shrink-0" />
      ) : (
        <CornerDownRight
          aria-hidden="true"
          className="size-3.5 shrink-0 text-muted-foreground"
        />
      )}
      {editing ? (
        <InlineField
          value={label}
          label={PAGE_EDIT_LABELS.detourLabel(label)}
          slot="detour-label"
          className="h-8"
          onDone={(next) => {
            setEditing(false);
            if (next && next !== label) edit.onRelabelDetour(connection, next);
          }}
        />
      ) : (
        <button
          type="button"
          data-explore-edit="detour-relabel"
          aria-label={PAGE_EDIT_LABELS.editDetour(label)}
          onClick={() => setEditing(true)}
          className="group -mx-1 inline-flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-1 text-left text-caption hover:bg-muted focus-ring"
        >
          <span className="min-w-0 truncate">{label}</span>
          <Pencil aria-hidden="true" className="size-3 shrink-0" />
        </button>
      )}
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        data-explore-edit="detour-remove"
        aria-label={PAGE_EDIT_LABELS.removeDetour(label)}
        title={PAGE_EDIT_LABELS.removeDetour(label)}
        onClick={() => edit.onRemoveDetour(connection)}
      >
        <X aria-hidden="true" />
      </Button>
    </li>
  );
}

/** The scene picked on the map, with what the page can change about it. */
export function SceneInspector({
  column,
  map,
  scenes,
  edit,
  onClose,
}: {
  column: MapColumn;
  map: RouteMapModel;
  /** Every scene of the story (`OpeningModel.scenes`): detours may lead off the routes. */
  scenes: readonly { readonly key: SceneKey; readonly title: string | null }[];
  edit: PageEditActions;
  onClose(): void;
}) {
  const key = column.key;
  const title = column.title ?? EXPLORE_LABELS.restricted;
  const own = edit.ownScenes.has(key) && column.title !== null;
  const [naming, setNaming] = useState(false);
  useEffect(() => setNaming(false), [key]);
  const detours = map.detours.filter((d) => d.from === key);
  const targets = detourTargets(map, scenes, key);
  const firstOff = targets.findIndex((t) => t.index === null);
  const only = own ? edit.onlyStopOf(key) : null;
  const earlier = edit.canMove(key, -1);
  const later = edit.canMove(key, 1);
  const cover = edit.cover === key;

  return (
    <section
      data-slot="scene-inspector"
      data-scene={key}
      aria-label={PAGE_EDIT_LABELS.inspector(title)}
      className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-card p-4 shadow-sm"
    >
      <div className="flex min-w-0 items-start gap-2">
        <span className="font-mono text-caption text-muted-foreground tabular-nums">
          {String(column.index + 1).padStart(2, "0")}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          {naming && own ? (
            <InlineField
              value={title}
              label={PAGE_EDIT_LABELS.sceneName(title)}
              slot="scene-name"
              className="h-8"
              onDone={(next) => {
                setNaming(false);
                if (next && next !== title) edit.onRenameScene(key, next);
              }}
            />
          ) : (
            <h3 className="m-0 flex min-w-0 items-center gap-2 text-body font-semibold break-words">
              {column.restricted ? (
                <Lock aria-hidden="true" className="size-4 shrink-0" />
              ) : null}
              <span className="min-w-0">{title}</span>
              {cover ? (
                <Badge variant="secondary">{PAGE_EDIT_LABELS.isCover}</Badge>
              ) : null}
            </h3>
          )}
        </div>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          data-explore-edit="inspector-close"
          aria-label={PAGE_EDIT_LABELS.close}
          onClick={onClose}
        >
          <X aria-hidden="true" />
        </Button>
      </div>

      {column.restricted ? (
        <p className="text-caption text-muted-foreground">
          {PAGE_EDIT_LABELS.restricted}
        </p>
      ) : null}
      {!column.restricted && !edit.ownScenes.has(key) ? (
        <p className="text-caption text-muted-foreground">
          {PAGE_EDIT_LABELS.shared}
        </p>
      ) : null}

      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {own ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-explore-edit="scene-rename"
            onClick={() => setNaming(true)}
          >
            <Pencil aria-hidden="true" />
            {PAGE_EDIT_LABELS.rename}
          </Button>
        ) : null}
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-explore-edit="scene-earlier"
          disabled={!earlier}
          title={PAGE_EDIT_LABELS.earlierHelp}
          onClick={() => edit.onMove(key, -1)}
        >
          <ArrowLeft aria-hidden="true" />
          {PAGE_EDIT_LABELS.earlier}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-explore-edit="scene-later"
          disabled={!later}
          title={PAGE_EDIT_LABELS.laterHelp}
          onClick={() => edit.onMove(key, 1)}
        >
          {PAGE_EDIT_LABELS.later}
          <ArrowRight aria-hidden="true" />
        </Button>
        {own ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-explore-edit="scene-cover"
            disabled={cover}
            aria-pressed={cover}
            onClick={() => edit.onCover(key)}
          >
            <ImageIcon aria-hidden="true" />
            {PAGE_EDIT_LABELS.cover}
          </Button>
        ) : null}
        {!column.restricted ? (
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                size="sm"
                variant="outline"
                data-explore-edit="add-detour"
              >
                <CornerDownRight aria-hidden="true" />
                {PAGE_EDIT_LABELS.addDetour}
                <ChevronDown aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="max-h-80 overflow-y-auto"
            >
              <DropdownMenuLabel>{PAGE_EDIT_LABELS.detourTo}</DropdownMenuLabel>
              {targets.length ? (
                targets.map((target, i) => (
                  <Fragment key={target.key}>
                    {i === firstOff ? (
                      <>
                        {i > 0 ? <DropdownMenuSeparator /> : null}
                        <DropdownMenuLabel>
                          {PAGE_EDIT_LABELS.offRoute}
                        </DropdownMenuLabel>
                      </>
                    ) : null}
                    <DropdownMenuItem
                      data-explore-edit="detour-target"
                      data-scene={target.key}
                      onSelect={() => edit.onAddDetour(key, target.key)}
                    >
                      {target.index !== null ? (
                        <span className="font-mono text-caption text-muted-foreground tabular-nums">
                          {String(target.index + 1).padStart(2, "0")}
                        </span>
                      ) : null}
                      <span className="truncate">{target.title}</span>
                    </DropdownMenuItem>
                  </Fragment>
                ))
              ) : (
                <DropdownMenuItem disabled>
                  {PAGE_EDIT_LABELS.noTargets}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        {own ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            data-explore-edit="scene-delete"
            disabled={only !== null}
            title={only ? PAGE_EDIT_LABELS.onlyStop(only) : undefined}
            onClick={() => edit.onDeleteScene(key)}
            className="text-destructive hover:text-destructive"
          >
            <Trash2 aria-hidden="true" />
            {PAGE_EDIT_LABELS.delete}
          </Button>
        ) : null}
      </div>
      {only ? (
        <p
          data-explore-edit="only-stop"
          className="text-caption text-muted-foreground"
        >
          {PAGE_EDIT_LABELS.onlyStop(only)}
        </p>
      ) : null}

      <div className="flex min-w-0 flex-col gap-1.5">
        <h4 className="m-0 text-eyebrow font-semibold text-muted-foreground uppercase">
          {PAGE_EDIT_LABELS.detours}
        </h4>
        {detours.length ? (
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {detours.map((detour) => (
              <DetourRow
                key={detour.connection}
                connection={detour.connection}
                label={detour.label}
                restricted={detour.restricted}
                edit={edit}
              />
            ))}
          </ul>
        ) : (
          <p className="text-caption text-muted-foreground">
            {PAGE_EDIT_LABELS.noDetours}
          </p>
        )}
      </div>
    </section>
  );
}
