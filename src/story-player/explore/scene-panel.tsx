/**
 * DG-363 (RS-32 D4, D5, 3.2, 3.6): the picked scene at the top right of the story page. Its
 * picture, where it sits on the chosen route ("Scene 2 of 6 · Slide"), its title and what readers
 * are told. Reading: Play from here. Edit (the scene inspector): the title and explanation in
 * place, the eye control for the chosen route (on, optional, off; Hide everywhere in the menu),
 * one filled action to its editor (Edit slide, Edit steps or Edit demo), Add detail scene, and a
 * menu with Duplicate, Duplicate and animate, Set as cover, Earlier, Later and Delete. Its detours
 * are relabelled or removed here. Each change is one operation list, so one Undo.
 */
import { useEffect, useRef, useState } from "react";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  ToggleGroup,
  ToggleGroupItem,
} from "@elabs-ai/components-ui";
import {
  ArrowLeft,
  ArrowRight,
  Copy,
  CornerDownRight,
  Ellipsis,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Pencil,
  Play,
  Sparkles,
  Trash2,
} from "lucide-react";
import { TransitionPicker } from "../../design/transition-picker";
import { inheritedTransition } from "../../design/transition-model";
import type { SceneKey } from "../manifest";
import { EXPLORE_LABELS } from "./explore-model";
import { InlineField } from "./inline-field";
import {
  DetourRow,
  PAGE_EDIT_LABELS,
  type PageEditActions,
} from "./page-edit-tools";
import type { Detour, RouteLine } from "./route-map-model";
import { ScenePreview, TYPE_FACES, type ScenePicture } from "./scene-preview";
import {
  editActionLabel,
  STORYLINE_LABELS as L,
  type StripColumn,
  type Visibility,
} from "./storyline-model";

export const SCENE_PANEL_LABELS = {
  explanation: "What readers are told",
  explanationPlaceholder: "Add a sentence that explains this scene",
  noExplanation: "No explanation yet.",
  addDetail: "Add detail scene",
  detailLabel: (title: string) => `More on ${title}`,
  actions: (title: string) => `Scene actions: ${title}`,
  duplicate: "Duplicate",
  duplicateAnimate: "Duplicate and animate",
  cover: "Set as cover",
  uncover: "Use the default cover",
  makeShared: "Make shared section…",
  hideEverywhere: "Hide everywhere",
  hideEverywhereHelp: "Off every route; it stays as a backup scene.",
  visibility: (route: string) => `On ${route}`,
  stop: "On the route",
  optional: "Optional",
  off: "Off",
  detours: "Detours from here",
  editTitle: (title: string) => `Rename scene ${title}`,
} as const;

/** What the scene inspector asks the host to change; each is one operation list. */
export interface SceneEditActions extends PageEditActions {
  explanationOf(key: SceneKey): string | null;
  onExplanation(key: SceneKey, explanation: string | null): void;
  /** The scene's state on `routeId` (optional stops are the host's to know). */
  visibilityOf(key: SceneKey, routeId: string): Visibility;
  /** `routeId` "*" with "off": Hide everywhere. */
  onVisibility(
    key: SceneKey,
    routeId: string,
    state: Visibility,
    at?: number,
  ): void;
  /** One click to the scene's editor. */
  onEditScene(key: SceneKey): void;
  onAddDetailScene(from: SceneKey, label: string): void;
  onDuplicate(key: SceneKey, autoAnimate: boolean): void;
  /**
   * DG-612: opens "Make shared section" with this scene chosen, so the routes and scenes pages
   * reach it as the whole story's map does (DG-294). Left out, the menus do not offer it.
   */
  onMakeShared?(key: SceneKey): void;
}

function SceneMenu({
  column,
  title,
  edit,
  only,
}: {
  column: StripColumn;
  title: string;
  edit: SceneEditActions;
  only: string | null;
}) {
  const key = column.key;
  const cover = edit.cover === key;
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          data-explore-edit="scene-menu"
          aria-label={SCENE_PANEL_LABELS.actions(title)}
        >
          <Ellipsis aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuItem
          data-explore-edit="duplicate"
          onSelect={() => edit.onDuplicate(key, false)}
        >
          <Copy aria-hidden="true" />
          {SCENE_PANEL_LABELS.duplicate}
        </DropdownMenuItem>
        {column.type === "slide" ? (
          <DropdownMenuItem
            data-explore-edit="duplicate-animate"
            onSelect={() => edit.onDuplicate(key, true)}
          >
            <Sparkles aria-hidden="true" />
            {SCENE_PANEL_LABELS.duplicateAnimate}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem
          data-explore-edit={cover ? "cover-default" : "cover"}
          onSelect={() => edit.onCover(cover ? null : key)}
        >
          <ImageIcon aria-hidden="true" />
          {cover ? SCENE_PANEL_LABELS.uncover : SCENE_PANEL_LABELS.cover}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          data-explore-edit="earlier"
          disabled={!edit.canMove(key, -1)}
          onSelect={() => edit.onMove(key, -1)}
        >
          <ArrowLeft aria-hidden="true" />
          {PAGE_EDIT_LABELS.earlier}
        </DropdownMenuItem>
        <DropdownMenuItem
          data-explore-edit="later"
          disabled={!edit.canMove(key, 1)}
          onSelect={() => edit.onMove(key, 1)}
        >
          <ArrowRight aria-hidden="true" />
          {PAGE_EDIT_LABELS.later}
        </DropdownMenuItem>
        <DropdownMenuItem
          data-explore-edit="hide-everywhere"
          disabled={only !== null}
          title={
            only
              ? PAGE_EDIT_LABELS.onlyStop(only)
              : SCENE_PANEL_LABELS.hideEverywhereHelp
          }
          onSelect={() => edit.onVisibility(key, "*", "off")}
        >
          <EyeOff aria-hidden="true" />
          {SCENE_PANEL_LABELS.hideEverywhere}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="text-destructive focus:text-destructive"
          data-explore-edit="delete"
          disabled={only !== null}
          title={only ? PAGE_EDIT_LABELS.onlyStop(only) : undefined}
          onSelect={() => edit.onDeleteScene(key)}
        >
          <Trash2 aria-hidden="true" />
          {PAGE_EDIT_LABELS.delete}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Explanation({
  sceneKey,
  edit,
}: {
  sceneKey: SceneKey;
  edit: SceneEditActions;
}) {
  const value = edit.explanationOf(sceneKey) ?? "";
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value, sceneKey]);
  const done = useRef(false);
  const commit = () => {
    const next = draft.replace(/\s+/g, " ").trim();
    if (next !== value.trim()) edit.onExplanation(sceneKey, next || null);
  };
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="text-meta text-muted-foreground">
        {SCENE_PANEL_LABELS.explanation}
      </span>
      <input
        type="text"
        data-explore-edit="explanation"
        value={draft}
        placeholder={SCENE_PANEL_LABELS.explanationPlaceholder}
        onChange={(event) => {
          done.current = false;
          setDraft(event.target.value);
        }}
        onBlur={() => {
          if (!done.current) commit();
          done.current = false;
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            done.current = true;
            commit();
          } else if (event.key === "Escape") {
            done.current = true;
            setDraft(value);
          }
        }}
        className="h-8 w-full min-w-0 rounded-md border border-dashed border-border bg-background px-2 text-caption placeholder:text-muted-foreground focus-ring"
      />
    </label>
  );
}

export interface ScenePanelProps {
  readonly column: StripColumn;
  readonly route: RouteLine;
  readonly picture?: ScenePicture;
  /** The scene's explanation as the reader sees it. */
  readonly line?: string | null;
  /** Reading: plays the scene on the chosen route (or on its own when off it). */
  onPlayFrom?(key: SceneKey): void;
  readonly detours?: readonly Detour[];
  readonly edit?: SceneEditActions;
}

export function ScenePanel({
  column,
  route,
  picture,
  line,
  onPlayFrom,
  detours = [],
  edit,
}: ScenePanelProps) {
  const key = column.key;
  const title = column.title ?? EXPLORE_LABELS.restricted;
  const kind =
    column.kind === "linked-section"
      ? EXPLORE_LABELS.sceneCount(column.sceneCount)
      : column.type && column.title !== null
        ? TYPE_FACES[column.type].name
        : null;
  const place =
    column.number !== null
      ? L.sceneOf(column.number, route.stops.length)
      : column.backup
        ? L.backupScenes.replace(/s$/, "")
        : L.notOnRoute;
  const meta = [place, kind].filter(Boolean).join(" · ");
  const own =
    edit !== undefined &&
    edit.ownScenes.has(key) &&
    column.title !== null &&
    column.kind === "scene";
  const [naming, setNaming] = useState(false);
  useEffect(() => setNaming(false), [key]);
  const only = own ? edit.onlyStopOf(key) : null;
  const state = own ? edit.visibilityOf(key, route.id) : null;
  // A route keeps at least one stop (`last-stop`): Off on the chosen route waits for another.
  const lastHere = route.stops.length === 1 && route.stops[0] === key;

  return (
    <section
      data-slot="scene-inspector"
      data-scene={key}
      aria-label={PAGE_EDIT_LABELS.inspector(title)}
      className={
        "flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-card p-3 shadow-sm" +
        // Edit (RS-32 design, story-page-editing.html): on a wide screen the preview sits beside
        // the scene's tools, so the header stays short and the strip stays on the first screen
        // (DG-363 milestone 1).
        (edit
          ? " lg:flex-row lg:items-start lg:gap-5"
          : // A reader's phone gives the preview the page's full width (at least the 340 px the
            // cover had): the card's frame starts at the sm breakpoint.
            " max-sm:rounded-none max-sm:border-0 max-sm:bg-transparent max-sm:p-0 max-sm:shadow-none")
      }
    >
      <figure
        data-slot="explore-cover"
        data-scene={key}
        data-stage="preview"
        className={
          "m-0 flex min-w-0 flex-col gap-2" +
          (edit ? " lg:w-62 lg:shrink-0" : "")
        }
      >
        <ScenePreview
          scene={{ key, title: column.title, type: column.type }}
          picture={picture}
          width={640}
          className="relative flex aspect-video w-full min-w-0 items-center justify-center overflow-hidden rounded-md bg-muted"
        />
        <figcaption className="flex min-w-0 flex-col gap-1 px-1">
          <span
            data-explore="stage-caption"
            className="font-mono text-meta text-muted-foreground tabular-nums"
          >
            {meta}
          </span>
          <div className="flex min-w-0 items-start gap-2">
            {naming && own ? (
              <InlineField
                value={title}
                label={PAGE_EDIT_LABELS.sceneName(title)}
                slot="scene-name"
                className="h-8 text-subtitle font-semibold"
                onDone={(next) => {
                  setNaming(false);
                  if (next && next !== title) edit.onRenameScene(key, next);
                }}
              />
            ) : own ? (
              <button
                type="button"
                data-explore-edit="scene-title"
                aria-label={SCENE_PANEL_LABELS.editTitle(title)}
                onClick={() => setNaming(true)}
                className="group -mx-1 inline-flex min-w-0 flex-1 cursor-text items-baseline gap-2 rounded-md border-b border-dashed border-border px-1 text-left text-subtitle font-semibold break-words hover:bg-muted focus-ring"
              >
                <span className="min-w-0">{title}</span>
                <Pencil
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
                />
              </button>
            ) : (
              <strong className="min-w-0 flex-1 text-subtitle font-semibold break-words">
                {title}
              </strong>
            )}
            {own ? (
              <SceneMenu
                column={column}
                title={title}
                edit={edit}
                only={only}
              />
            ) : null}
          </div>
          {!edit && line ? (
            <p className="text-body text-muted-foreground">{line}</p>
          ) : null}
        </figcaption>
      </figure>

      {edit && own ? (
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <Explanation sceneKey={key} edit={edit} />
          <div className="flex min-w-0 flex-col gap-1">
            <span id={`eye-${key}`} className="text-meta text-muted-foreground">
              {SCENE_PANEL_LABELS.visibility(route.title)}
            </span>
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              value={state ?? "off"}
              aria-labelledby={`eye-${key}`}
              data-explore-edit="eye"
              data-state={state ?? "off"}
              onValueChange={(value) => {
                if (!value || value === state) return;
                edit.onVisibility(key, route.id, value as Visibility);
              }}
            >
              <ToggleGroupItem
                value="stop"
                data-explore-edit="eye-stop"
                className="text-caption"
              >
                <Eye aria-hidden="true" />
                {SCENE_PANEL_LABELS.stop}
              </ToggleGroupItem>
              <ToggleGroupItem
                value="optional"
                data-explore-edit="eye-optional"
                className="text-caption"
              >
                {SCENE_PANEL_LABELS.optional}
              </ToggleGroupItem>
              <ToggleGroupItem
                value="off"
                data-explore-edit="eye-off"
                disabled={lastHere}
                title={
                  lastHere ? PAGE_EDIT_LABELS.onlyStop(route.title) : undefined
                }
                className="text-caption"
              >
                <EyeOff aria-hidden="true" />
                {SCENE_PANEL_LABELS.off}
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
          {edit.offeredTransitions && edit.onSceneTransition ? (
            <TransitionPicker
              label={PAGE_EDIT_LABELS.sceneTransition}
              value={edit.sceneTransitionOf?.(key) ?? null}
              offered={edit.offeredTransitions}
              inherited={inheritedTransition("scene", {
                design: edit.transitionDesign,
                story: edit.storyTransition,
              })}
              editable
              onChange={(next) => edit.onSceneTransition?.(key, next)}
              hint={PAGE_EDIT_LABELS.sceneTransitionHint}
              compact
            />
          ) : null}
          <div className="flex min-w-0 flex-wrap gap-2">
            <Button
              type="button"
              data-explore-edit="edit-scene"
              data-scene={key}
              onClick={() => edit.onEditScene(key)}
              className="text-caption"
            >
              <Pencil aria-hidden="true" />
              {editActionLabel(column.type)}
            </Button>
            <Button
              type="button"
              variant="outline"
              data-explore-edit="add-detail"
              onClick={() =>
                edit.onAddDetailScene(
                  key,
                  SCENE_PANEL_LABELS.detailLabel(title),
                )
              }
              className="text-caption"
            >
              <CornerDownRight aria-hidden="true" />
              {SCENE_PANEL_LABELS.addDetail}
            </Button>
          </div>
          {detours.length ? (
            <div className="flex min-w-0 flex-col gap-1">
              <span className="text-meta text-muted-foreground">
                {SCENE_PANEL_LABELS.detours}
              </span>
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {detours.map((d) => (
                  <DetourRow
                    key={d.connection}
                    connection={d.connection}
                    label={d.restricted ? EXPLORE_LABELS.restricted : d.label}
                    restricted={d.restricted}
                    edit={edit}
                  />
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
      {edit && !own ? (
        <p className="text-caption text-muted-foreground">
          {column.restricted
            ? PAGE_EDIT_LABELS.restricted
            : PAGE_EDIT_LABELS.shared}
        </p>
      ) : null}
      {!edit && onPlayFrom && !column.restricted ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-explore="play-from"
          data-scene={key}
          onClick={() => onPlayFrom(key)}
          className="self-start text-caption"
        >
          <Play aria-hidden="true" />
          {L.playFrom}
        </Button>
      ) : null}
    </section>
  );
}
