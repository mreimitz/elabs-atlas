/**
 * DG-363 (RS-32 D2, D4, 3.2, 3.6, 3.7): the storyline strip. One column per scene (thumbnail,
 * its number on the chosen route, its title), the chosen route's line under it, one comparison
 * route under that, and the scene's detours as dashed chips stacked beneath it. Scrolls
 * sideways; its height does not grow with routes or scenes. DG-370: a slide's links to scenes
 * sit under its detours as solid chips with a link mark and the target's number, never a
 * control (the reading page's control budget stays as it is); the legend names them when the
 * story has any.
 *
 * In Edit the chosen route's dots add or take a scene off the route (setSceneVisibility), a scene
 * drags to a new place (moveStop on every shown route), Alt with an arrow key moves the picked
 * scene, "+" after the picked scene adds one there, and Arrange opens the grid (`StorylineGrid`)
 * with range select and bulk actions. Every change is one operation list, so one Undo.
 */
import { useRef, useState, type KeyboardEvent } from "react";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@elabs-ai/components-ui";
import {
  ChevronDown,
  CornerDownRight,
  LayoutGrid,
  Link2,
  Lock,
  Plus,
  Rows3,
} from "lucide-react";
import type { SceneKey } from "../manifest";
import { EXPLORE_LABELS } from "./explore-model";
import {
  ROUTE_PAGE_LABELS,
  type Detour,
  type RouteLine,
} from "./route-map-model";
import { ScenePreview, type ScenePicture } from "./scene-preview";
import { StorylineGrid, type GridEdit } from "./storyline-grid";
import {
  canDrag,
  nextVisibility,
  STORYLINE_LABELS as L,
  type StripCell,
  type StripColumn,
  type StripLink,
  type Storyline,
  type Visibility,
} from "./storyline-model";

export interface StripEdit extends GridEdit {
  /** A dot on the chosen route: the scene's new state there, at `at` when it becomes a stop. */
  onDot(
    key: SceneKey,
    routeId: string,
    state: Visibility,
    column: number,
  ): void;
  /** "+" after the picked scene: a new scene after column `column` on the chosen route. */
  onInsertAfter(column: number): void;
  onAddScene(): void;
  /** One place earlier or later on every route (Alt with an arrow key). */
  onMoveBy(key: SceneKey, by: -1 | 1): void;
  /** Opens the story map (DG-293's canvas stays reachable until the grid has parity). */
  onArrangeInMap(): void;
}

export interface StorylineStripProps {
  readonly storyline: Storyline;
  /** Every route, for the comparison menu. */
  readonly routes: readonly RouteLine[];
  onCompare(routeId: string): void;
  readonly picked: SceneKey | null;
  onPick(key: SceneKey): void;
  readonly visited?: ReadonlySet<SceneKey>;
  /** Where the reader left off on the chosen route in this tab: its card is marked and says so. */
  readonly resume?: SceneKey | null;
  readonly picture?: ScenePicture;
  onDetour?(detour: Detour): void;
  readonly edit?: StripEdit;
}

const COLUMN = "w-36 shrink-0";

function Track({
  cell,
  strong,
}: {
  cell: StripCell;
  /** The chosen route draws a solid line; the comparison a dashed one (legible without colour). */
  strong: boolean;
}) {
  if (!cell.line) return null;
  return (
    <span
      aria-hidden="true"
      className={
        "absolute top-1/2 -translate-y-1/2 " +
        (strong
          ? "h-0.5 bg-foreground"
          : "h-0 border-t border-dashed border-muted-foreground")
      }
      style={{ left: cell.first ? "50%" : 0, right: cell.last ? "50%" : 0 }}
    />
  );
}

function Dot({ state, strong }: { state: Visibility; strong: boolean }) {
  if (state === "off") return null;
  return (
    <span
      aria-hidden="true"
      data-dot={state}
      className={
        "relative block size-3 rounded-full border-2 " +
        (state === "optional"
          ? "border-foreground bg-background"
          : strong
            ? "border-foreground bg-foreground"
            : "border-muted-foreground bg-muted-foreground")
      }
    />
  );
}

function RouteRow({
  column,
  cell,
  route,
  strong,
  edit,
}: {
  column: StripColumn;
  cell: StripCell;
  route: RouteLine;
  strong: boolean;
  edit?: StripEdit;
}) {
  const title = column.title ?? EXPLORE_LABELS.restricted;
  const said =
    cell.state !== "off" && cell.position !== null
      ? L.stopOn(title, route.title, cell.position)
      : cell.line
        ? L.passes(title, route.title)
        : null;
  const canEdit =
    strong && edit && !column.restricted && column.kind === "scene";
  // A route's only stop stays (removeStop refuses it): its dot says so and takes no click.
  const only = cell.state !== "off" && route.stops.length === 1;
  const label =
    cell.state === "off"
      ? L.addStop(title, route.title)
      : only
        ? L.onlyStop(title, route.title)
        : L.removeStop(title, route.title);
  return (
    <div
      data-explore="strip-line"
      data-route={route.id}
      data-scene={column.key}
      data-state={cell.state}
      className="relative flex h-6 items-center justify-center"
    >
      <Track cell={cell} strong={strong} />
      {canEdit ? (
        <button
          type="button"
          data-explore-edit="dot"
          data-route={route.id}
          data-scene={column.key}
          data-state={cell.state}
          data-only={only ? "" : undefined}
          aria-label={label}
          aria-disabled={only || undefined}
          title={only ? label : undefined}
          onClick={() => {
            if (only) return;
            edit.onDot(
              column.key,
              route.id,
              nextVisibility(cell.state),
              column.index,
            );
          }}
          className="relative z-10 flex size-6 items-center justify-center rounded-full hover:bg-muted focus-ring"
        >
          {cell.state === "off" ? (
            <span
              aria-hidden="true"
              className="block size-3 rounded-full border border-dashed border-muted-foreground bg-background"
            />
          ) : (
            <Dot state={cell.state} strong />
          )}
        </button>
      ) : (
        <>
          <Dot state={cell.state} strong={strong} />
          {said ? <span className="sr-only">{said}</span> : null}
        </>
      )}
    </div>
  );
}

function CompareMenu({
  storyline,
  routes,
  onCompare,
}: {
  storyline: Storyline;
  routes: readonly RouteLine[];
  onCompare(routeId: string): void;
}) {
  const compare = storyline.compare;
  if (!compare) return null;
  const others = routes.filter((r) => r.id !== storyline.chosen?.id);
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          data-explore="compare"
          data-route={compare.id}
          aria-label={L.compare}
          className="h-6 max-w-full justify-start gap-1 px-1 text-caption text-muted-foreground"
        >
          <span>{L.versus}</span>
          <span className="min-w-0 truncate font-semibold text-foreground">
            {compare.title}
          </span>
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 overflow-y-auto">
        <DropdownMenuLabel className="text-meta">{L.compare}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={compare.id} onValueChange={onCompare}>
          {others.map((route) => (
            <DropdownMenuRadioItem
              key={route.id}
              value={route.id}
              data-explore="compare-choice"
              data-route={route.id}
              className="text-caption"
            >
              <span className="truncate">{route.title}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function DetourChip({
  detour,
  onDetour,
}: {
  detour: Detour;
  onDetour?(detour: Detour): void;
}) {
  const label = detour.restricted ? EXPLORE_LABELS.restricted : detour.label;
  const body = (
    <>
      {detour.restricted ? (
        <Lock aria-hidden="true" className="size-3 shrink-0" />
      ) : (
        <CornerDownRight aria-hidden="true" className="size-3 shrink-0" />
      )}
      <span className="min-w-0 truncate">{label}</span>
    </>
  );
  const shape =
    "flex h-5 w-full min-w-0 shrink-0 items-center gap-1 rounded-md border border-dashed border-border px-1.5 text-left text-meta text-muted-foreground";
  return onDetour && !detour.restricted ? (
    <button
      type="button"
      data-explore="detour"
      data-connection={detour.connection}
      data-scene={detour.to}
      onClick={() => onDetour(detour)}
      className={shape + " hover:bg-muted focus-ring"}
    >
      {body}
    </button>
  ) : (
    <span
      data-explore="detour"
      data-connection={detour.connection}
      className={shape}
    >
      {body}
    </span>
  );
}

/** DG-370: a slide's link to a scene, drawn apart from detours: solid edge, link mark, number. */
function LinkChip({ link }: { link: StripLink }) {
  const label = link.restricted ? EXPLORE_LABELS.restricted : link.label;
  return (
    <span
      data-explore="link"
      data-connection={link.connection}
      data-scene={link.to}
      title={L.linkTo(label, link.number)}
      className="flex h-5 w-full min-w-0 shrink-0 items-center gap-1 rounded-md border border-border bg-background px-1.5 text-meta text-muted-foreground"
    >
      {link.restricted ? (
        <Lock aria-hidden="true" className="size-3 shrink-0" />
      ) : (
        <Link2 aria-hidden="true" className="size-3 shrink-0" />
      )}
      <span className="sr-only">{L.linkTo(label, link.number)}</span>
      <span aria-hidden="true" className="min-w-0 truncate">
        {link.number !== null ? (
          <span className="font-mono tabular-nums">{link.number} </span>
        ) : null}
        {label}
      </span>
    </span>
  );
}

/**
 * The picked scene's detours while reading: at most `DETOUR_CONTROLS` controls, so the reading
 * page keeps at most 8 controls besides thumbnails (RS-32 3.2, DG-363 milestone 2) however many
 * detours a scene has. Past the cap, the first detours stay chips and the rest sit in one menu.
 */
const DETOUR_CONTROLS = 3;
/** DG-370: one chip's height in the detours and links row (`h-5`), in rem: two rows fill `h-12` exactly, as before. */
const CHIP_REM = 1.25;

function PickedDetours({
  detours,
  onDetour,
}: {
  detours: readonly Detour[];
  onDetour(detour: Detour): void;
}) {
  const shown =
    detours.length > DETOUR_CONTROLS
      ? detours.slice(0, DETOUR_CONTROLS - 1)
      : detours;
  const rest = detours.slice(shown.length);
  return (
    <>
      {shown.map((detour) => (
        <DetourChip
          key={detour.connection}
          detour={detour}
          onDetour={onDetour}
        />
      ))}
      {rest.length ? (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              data-explore="more-detours"
              className="flex h-5 w-full min-w-0 shrink-0 items-center gap-1 rounded-md border border-dashed border-border px-1.5 text-left text-meta text-muted-foreground hover:bg-muted focus-ring"
            >
              <ChevronDown aria-hidden="true" className="size-3 shrink-0" />
              <span className="min-w-0 truncate">
                {L.moreDetours(rest.length)}
              </span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            className="max-h-80 overflow-y-auto"
          >
            <DropdownMenuLabel className="text-meta">
              {L.detours}
            </DropdownMenuLabel>
            {rest.map((detour) => (
              <DropdownMenuItem
                key={detour.connection}
                data-explore="detour"
                data-connection={detour.connection}
                data-scene={detour.to}
                disabled={detour.restricted}
                onSelect={() => onDetour(detour)}
                className="text-caption"
              >
                {detour.restricted ? (
                  <Lock aria-hidden="true" className="size-3 shrink-0" />
                ) : (
                  <CornerDownRight
                    aria-hidden="true"
                    className="size-3 shrink-0"
                  />
                )}
                <span className="truncate">
                  {detour.restricted ? EXPLORE_LABELS.restricted : detour.label}
                </span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </>
  );
}

export function StorylineStrip({
  storyline,
  routes,
  onCompare,
  picked,
  onPick,
  visited,
  resume = null,
  picture,
  onDetour,
  edit,
}: StorylineStripProps) {
  const [grid, setGrid] = useState(false);
  const dragged = useRef<SceneKey | null>(null);
  const [over, setOver] = useState<SceneKey | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  const { chosen, compare, columns } = storyline;
  if (!chosen) return null;

  // One tab stop for the strip (a roving tabindex): the picked scene, or the first one; the arrow
  // keys move between thumbnails.
  // DG-370: the row under the routes holds every chip it draws (a column's detours and links,
  // the picked column's at most `DETOUR_CONTROLS` controls): it grows to its fullest column, the
  // same height in every column and its label, so no chip is clipped or hidden in a scroll box.
  const hasLinks = columns.some((column) => column.links.length > 0);
  const chipRows = Math.max(
    0,
    ...columns.map(
      (column) =>
        (column.key === picked && !edit && onDetour
          ? Math.min(column.detours.length, DETOUR_CONTROLS)
          : column.detours.length) + column.links.length,
    ),
  );
  const chipRowStyle =
    chipRows > 1
      ? {
          minHeight: `max(3rem, calc(${chipRows} * ${CHIP_REM}rem + ${chipRows - 1} * 0.25rem + 0.25rem))`,
        }
      : undefined;
  const tabStop = columns.some((column) => column.key === picked)
    ? picked
    : (columns[0]?.key ?? null);
  const focusColumn = (index: number) =>
    strip.current
      ?.querySelector<HTMLElement>(`[data-strip-index="${index}"]`)
      ?.focus();
  const onKey = (event: KeyboardEvent, column: StripColumn) => {
    const by =
      event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!by) return;
    event.preventDefault();
    if (edit && event.altKey && column.kind === "scene")
      return edit.onMoveBy(column.key, by);
    const next = Math.min(columns.length - 1, Math.max(0, column.index + by));
    focusColumn(next);
  };

  return (
    <section
      id="storyline"
      data-slot="storyline"
      data-route={chosen.id}
      data-compare={compare?.id ?? undefined}
      aria-labelledby="storyline-heading"
      className="flex min-w-0 flex-col gap-3"
    >
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1">
          <h2 id="storyline-heading" className="text-title font-semibold">
            {L.heading}
          </h2>
          {edit ? (
            <p className="text-caption text-muted-foreground">{L.editHelp}</p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-meta text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <Dot state="stop" strong />
            {L.legendStop}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="block h-0.5 w-4 bg-foreground"
            />
            {L.legendPass}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="block h-3 w-4 rounded-sm border border-dashed border-muted-foreground"
            />
            {L.legendDetour}
          </span>
          {storyline.columns.some((column) => column.links.length) ? (
            <span
              data-explore="legend-link"
              className="inline-flex items-center gap-1.5"
            >
              <Link2 aria-hidden="true" className="size-3" />
              {L.legendLink}
            </span>
          ) : null}
          {edit ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-explore-edit="grid"
              aria-pressed={grid}
              onClick={() => setGrid((was) => !was)}
              className="text-caption"
            >
              {grid ? (
                <Rows3 aria-hidden="true" />
              ) : (
                <LayoutGrid aria-hidden="true" />
              )}
              {grid ? "Storyline" : "Arrange"}
            </Button>
          ) : null}
        </div>
      </div>
      {edit && grid ? (
        <StorylineGrid
          storyline={storyline}
          picked={picked}
          onPick={onPick}
          picture={picture}
          edit={edit}
        />
      ) : (
        <div className="flex min-w-0 rounded-lg border border-border bg-card">
          <div className="flex w-40 shrink-0 flex-col justify-end gap-0 border-r border-border px-3 pb-3">
            <div
              data-explore="strip-route"
              className="flex h-6 min-w-0 items-center truncate text-caption font-semibold"
              title={chosen.title}
            >
              <span className="truncate">{chosen.title}</span>
            </div>
            <div className="flex h-6 min-w-0 items-center">
              <CompareMenu
                storyline={storyline}
                routes={routes}
                onCompare={onCompare}
              />
            </div>
            <div
              data-explore="chip-row-label"
              className="flex min-h-12 items-start pt-1 text-meta text-muted-foreground"
              style={chipRowStyle}
            >
              {hasLinks ? L.detoursAndLinks : L.detours}
            </div>
          </div>
          <div
            ref={strip}
            data-explore="strip"
            className="flex min-w-0 flex-1 overflow-x-auto overscroll-x-contain"
          >
            <ol className="m-0 flex list-none p-3">
              {columns.map((column) => {
                const title = column.title ?? EXPLORE_LABELS.restricted;
                const isPicked = column.key === picked;
                const off = column.number === null;
                // A scene read inside a linked section leaves off at `section/scene`.
                const here =
                  resume !== null &&
                  (resume === column.key ||
                    resume.startsWith(`${column.key}/`));
                const name =
                  column.number !== null
                    ? `${L.sceneOf(column.number, chosen.stops.length)}: ${title}`
                    : column.backup
                      ? `${L.backup}: ${title}`
                      : `${L.notOnRoute}: ${title}`;
                return (
                  <li
                    key={column.key}
                    data-slot="storyline-scene"
                    data-scene={column.key}
                    data-picked={isPicked ? "" : undefined}
                    data-backup={column.backup ? "" : undefined}
                    data-here={here ? "" : undefined}
                    data-over={over === column.key ? "" : undefined}
                    draggable={Boolean(edit) && canDrag(storyline, column)}
                    onDragStart={(event) => {
                      dragged.current = column.key;
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", column.key);
                    }}
                    onDragOver={(event) => {
                      if (!edit || !dragged.current) return;
                      event.preventDefault();
                      setOver(column.key);
                    }}
                    onDragLeave={() => setOver(null)}
                    onDrop={(event) => {
                      event.preventDefault();
                      const from = dragged.current;
                      dragged.current = null;
                      setOver(null);
                      if (edit && from && from !== column.key)
                        edit.onDrop(from, column.key);
                    }}
                    onDragEnd={() => {
                      dragged.current = null;
                      setOver(null);
                    }}
                    className={
                      COLUMN +
                      " relative flex flex-col rounded-md px-1.5 pt-1.5 data-[over]:bg-muted data-[picked]:bg-muted"
                    }
                  >
                    <button
                      type="button"
                      data-explore="scene"
                      data-scene={column.key}
                      data-strip-index={column.index}
                      tabIndex={column.key === tabStop ? 0 : -1}
                      aria-pressed={isPicked}
                      aria-label={
                        here
                          ? `${name}, ${ROUTE_PAGE_LABELS.leftOff.toLowerCase()}`
                          : name
                      }
                      onClick={() => onPick(column.key)}
                      onKeyDown={(event) => onKey(event, column)}
                      className={
                        "block w-full overflow-hidden rounded-md text-left focus-ring " +
                        (isPicked
                          ? "ring-2 ring-foreground"
                          : "ring-1 ring-border") +
                        (off ? " opacity-60" : "")
                      }
                    >
                      <ScenePreview
                        scene={{
                          key: column.key,
                          title: column.title,
                          type: column.type,
                        }}
                        picture={picture}
                        width={160}
                        className="relative flex aspect-video w-full items-center justify-center overflow-hidden bg-muted [&_svg]:size-4 [&_.line-clamp-3]:sr-only"
                      />
                    </button>
                    {here ? (
                      // The card's name says it; the badge shows it (shape and words, not colour).
                      <span
                        aria-hidden="true"
                        data-explore="left-off"
                        className="pointer-events-none absolute top-2.5 left-2.5 max-w-[calc(100%-1.25rem)] truncate rounded-sm border border-border bg-background px-1 text-meta font-semibold text-foreground"
                      >
                        {ROUTE_PAGE_LABELS.leftOff}
                      </span>
                    ) : null}
                    <div className="flex min-w-0 items-baseline gap-1.5 pt-1.5 pb-1">
                      <span
                        data-explore="scene-number"
                        className="shrink-0 font-mono text-meta text-muted-foreground tabular-nums"
                      >
                        {column.number ??
                          (column.backup ? L.backup : L.offRoute)}
                      </span>
                      <span
                        data-explore-title=""
                        className={
                          "line-clamp-2 min-h-8 text-caption break-words " +
                          (off ? "text-muted-foreground" : "font-medium")
                        }
                      >
                        {title}
                      </span>
                      {visited?.has(column.key) ? (
                        <span className="sr-only">Seen</span>
                      ) : null}
                    </div>
                    <RouteRow
                      column={column}
                      cell={column.chosen}
                      route={chosen}
                      strong
                      edit={edit}
                    />
                    {compare && column.compare ? (
                      <RouteRow
                        column={column}
                        cell={column.compare}
                        route={compare}
                        strong={false}
                      />
                    ) : (
                      <div className="h-6" />
                    )}
                    <div
                      data-explore="chip-row"
                      className="flex min-h-12 min-w-0 flex-col gap-1 pt-1"
                      style={chipRowStyle}
                    >
                      {isPicked && !edit && onDetour ? (
                        // Only the picked scene's detours are buttons, at most three of them:
                        // the reading page keeps at most 8 controls besides thumbnails (RS-32
                        // 3.2). In Edit the inspector relabels and removes them.
                        <PickedDetours
                          detours={column.detours}
                          onDetour={onDetour}
                        />
                      ) : (
                        column.detours.map((detour) => (
                          <DetourChip key={detour.connection} detour={detour} />
                        ))
                      )}
                      {column.links.map((link) => (
                        <LinkChip key={link.connection} link={link} />
                      ))}
                    </div>
                    {edit && isPicked ? (
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="outline"
                        data-explore-edit="insert-after"
                        aria-label="Add a scene after this one"
                        title="Add a scene after this one"
                        onClick={() => edit.onInsertAfter(column.index)}
                        className="absolute top-8 -right-3 z-10 rounded-full bg-background shadow-sm"
                      >
                        <Plus aria-hidden="true" />
                      </Button>
                    ) : null}
                  </li>
                );
              })}
              {edit ? (
                <li className="flex w-28 shrink-0 items-start px-1.5 pt-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    data-explore-edit="add-scene"
                    onClick={edit.onAddScene}
                    className="aspect-video h-auto w-full flex-col gap-1 border-dashed text-caption"
                  >
                    <Plus aria-hidden="true" />
                    Add scene
                  </Button>
                </li>
              ) : null}
            </ol>
          </div>
        </div>
      )}
    </section>
  );
}
