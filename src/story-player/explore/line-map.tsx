/**
 * DG-361: the story page's route map. One line per route over shared scene columns (the model in
 * `route-map-model.ts`), the chosen route drawn heavier, and the Explore detours as dashed
 * branches below.
 *
 * - One tab stop with roving focus: Left and Right move along a row, Up and Down between the
 *   column heads, each route's line and the detour rows (nearest column), Home and End to a
 *   row's ends; Enter or Space opens what is focused.
 * - Pointing at or focusing a column, stop or detour shows that scene in the page's preview
 *   stage (`onPreview`); leaving the map gives the stage back.
 * - State is never colour alone: a visited stop is filled, the place left off is marked in its
 *   name and drawn larger, a linked section is square, an out-of-order stop carries an icon,
 *   and every stop's accessible name says all of it.
 * - About 40 scenes: each column keeps at least 32 px, the map scrolls sideways with the route
 *   labels held at the left, and below 72 px a column shows its number only (the title stays in
 *   the stop's name and the preview).
 * - Edit (`edit`, the story page's Edit surface): the chosen route's empty places carry a dashed
 *   "add stop" circle, clicking one of its stops takes it off (a route's only stop stays), and a
 *   "+" between two column heads adds a new scene there. Same roving focus, one tab stop.
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { CornerDownRight, Lock, Plus, RotateCcw, X } from "lucide-react";
import type { SceneKey } from "../manifest";
import { EXPLORE_LABELS } from "./explore-model";
import {
  ROUTE_MAP_LABELS,
  ROUTE_PAGE_LABELS,
  routeMark,
  type Detour,
  type MapColumn,
  type RouteMapModel,
} from "./route-map-model";

/** Column width below which a column shows its number only. */
const TITLE_MIN_PX = 72;
/** The narrowest a column gets before the map scrolls sideways. */
const COLUMN_MIN_PX = 32;
const DETOUR_ROW_PX = 56;

export interface LineMapProps {
  readonly map: RouteMapModel;
  readonly selected: string;
  readonly visited: ReadonlySet<SceneKey>;
  /** Per route, where the reader left off in this tab. */
  readonly resumeAt: ReadonlyMap<string, SceneKey>;
  onPreview(key: SceneKey | null): void;
  /** A column head: the scene, on the chosen route when it is there. */
  onColumn(key: SceneKey): void;
  /** A stop on a route's line: the scene on that route. */
  onStop(key: SceneKey, routeId: string): void;
  onDetour(detour: Detour): void;
  onSelectRoute(routeId: string): void;
  readonly edit?: LineMapEdit;
}

interface Item {
  readonly id: string;
  readonly col: number;
}

export const LINE_MAP_EDIT_LABELS = {
  help: "Click an empty circle on the chosen route to add that scene as a stop, a stop to take it off, and + between two scenes to add a new one there.",
  addStop: (scene: string, route: string) => `Add ${scene} to ${route}`,
  removeStop: (scene: string, route: string) => `Remove ${scene} from ${route}`,
  onlyStop: "the route's only stop, it stays",
  insertAt: (before: string | null, after: string | null) =>
    before && after
      ? `Add a scene between ${before} and ${after}`
      : after
        ? `Add a scene before ${after}`
        : before
          ? `Add a scene after ${before}`
          : "Add a scene",
  legendAdd: "Add stop",
} as const;

/** The story page's edits on the map. */
export interface LineMapEdit {
  /** Whether the chosen route may take this column as a stop. */
  canStop(key: SceneKey): boolean;
  /** Add the column at `column` to `routeId`, at its place in the story order. */
  onAddStop(key: SceneKey, routeId: string, column: number): void;
  onRemoveStop(key: SceneKey, routeId: string): void;
  /** "+" at a boundary: 0 is before the first column, `n` after the last. */
  onInsert(boundary: number): void;
  /** The scene the inspector shows, marked on its column head. */
  readonly scene: SceneKey | null;
}

const pad = (n: number) => String(n).padStart(2, "0");
const at = (index: number, count: number) =>
  `${((index + 0.5) / count) * 100}%`;

function columnName(column: MapColumn): string {
  return column.title ?? EXPLORE_LABELS.restricted;
}

export function LineMap({
  map,
  selected,
  visited,
  resumeAt,
  onPreview,
  onColumn,
  onStop,
  onDetour,
  onSelectRoute,
  edit,
}: LineMapProps) {
  const n = map.columns.length;
  const track = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(true);
  const [band, setBand] = useState<number | null>(null);

  useEffect(() => {
    const element = track.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width ?? 0;
      setWide(width / Math.max(n, 1) >= TITLE_MIN_PX);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [n]);

  const rows = useMemo<Item[][]>(() => {
    const heads = map.columns.map((c) => ({
      id: `h:${c.index}`,
      col: c.index,
    }));
    const gaps = edit
      ? Array.from({ length: map.columns.length + 1 }, (_, b) => ({
          id: `g:${b}`,
          col: b - 0.5,
        }))
      : [];
    const lines = map.routes.map((line, r) => [
      { id: `l:${r}`, col: -1 },
      ...line.cells.flatMap((cell, col) =>
        cell.kind === "stop"
          ? [{ id: `s:${r}:${col}`, col }]
          : edit && line.id === selected && edit.canStop(map.columns[col]!.key)
            ? [{ id: `a:${r}:${col}`, col }]
            : [],
      ),
    ]);
    const detours = Array.from({ length: map.detourRows }, (_, row) =>
      map.detours
        .map((d, j) => ({ d, j }))
        .filter(({ d }) => d.row === row)
        .sort((x, y) => x.d.fromColumn - y.d.fromColumn)
        .map(({ d, j }) => ({ id: `d:${j}`, col: d.fromColumn })),
    );
    return [heads, gaps, ...lines, ...detours].filter((row) => row.length);
  }, [map, edit, selected]);

  const selectedIndex = Math.max(
    0,
    map.routes.findIndex((line) => line.id === selected),
  );
  const firstStop =
    rows.flat().find((item) => item.id.startsWith(`s:${selectedIndex}:`))?.id ??
    rows[0]?.[0]?.id ??
    "";
  const [active, setActive] = useState(firstStop);
  const known = rows.some((row) => row.some((item) => item.id === active));
  const current = known ? active : firstStop;

  const grid = useRef<HTMLDivElement>(null);
  const focusItem = (id: string) => {
    setActive(id);
    grid.current
      ?.querySelector<HTMLElement>(`[data-map-item="${id}"]`)
      ?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const r = rows.findIndex((row) => row.some((item) => item.id === current));
    if (r < 0) return;
    const row = rows[r]!;
    const i = row.findIndex((item) => item.id === current);
    const nearest = (target: Item[], col: number) =>
      target.reduce((best, item) =>
        Math.abs(item.col - col) < Math.abs(best.col - col) ? item : best,
      );
    let next: Item | undefined;
    switch (event.key) {
      case "ArrowLeft":
        next = row[i - 1];
        break;
      case "ArrowRight":
        next = row[i + 1];
        break;
      case "Home":
        next = row[0];
        break;
      case "End":
        next = row.at(-1);
        break;
      case "ArrowUp":
        next = r > 0 ? nearest(rows[r - 1]!, row[i]!.col) : undefined;
        break;
      case "ArrowDown":
        next =
          r < rows.length - 1 ? nearest(rows[r + 1]!, row[i]!.col) : undefined;
        break;
      default:
        return;
    }
    event.preventDefault();
    if (next) focusItem(next.id);
  };

  const point = (key: SceneKey | null, col: number | null) => {
    onPreview(key);
    setBand(col);
  };
  const roving = (id: string, key: SceneKey, col: number) => ({
    "data-map-item": id,
    tabIndex: id === current ? 0 : -1,
    onFocus: () => {
      setActive(id);
      point(key, col);
    },
    onMouseEnter: () => point(key, col),
  });

  const seen = (key: SceneKey) =>
    visited.has(key) || [...visited].some((v) => v.startsWith(`${key}/`));
  const trackStyle: CSSProperties = { minWidth: `${n * COLUMN_MIN_PX}px` };
  const bandOf = (height: string) =>
    band === null ? null : (
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-0 bg-muted"
        style={{
          left: `${(band / n) * 100}%`,
          width: `${100 / n}%`,
          height,
        }}
      />
    );
  const label =
    "sticky left-0 z-20 flex min-w-0 items-center border-r border-border bg-card px-3";

  return (
    <section
      data-slot="route-line-map"
      aria-labelledby="route-line-map-title"
      className="flex min-w-0 flex-col gap-3"
    >
      <div className="flex min-w-0 flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="flex min-w-0 flex-col gap-1">
          <h2
            id="route-line-map-title"
            className="text-eyebrow font-semibold text-muted-foreground uppercase"
          >
            {ROUTE_PAGE_LABELS.map}
          </h2>
          <p
            id="route-line-map-help"
            className="text-caption text-muted-foreground"
          >
            {edit ? LINE_MAP_EDIT_LABELS.help : ROUTE_PAGE_LABELS.mapHelp}
          </p>
        </div>
        <ul
          aria-label="Legend"
          className="m-0 flex list-none flex-wrap items-center gap-x-4 gap-y-1 p-0 text-caption text-muted-foreground"
        >
          <li className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-3 rounded-full border-2 border-foreground bg-background"
            />
            {ROUTE_PAGE_LABELS.legendStop}
          </li>
          <li className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="h-[3px] w-5 rounded-full bg-muted-foreground"
            />
            {ROUTE_PAGE_LABELS.legendPass}
          </li>
          <li className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="w-5 border-t-2 border-dashed border-muted-foreground"
            />
            {ROUTE_PAGE_LABELS.legendDetour}
          </li>
          {edit ? (
            <li className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="size-3 rounded-full border-2 border-dashed border-muted-foreground"
              />
              {LINE_MAP_EDIT_LABELS.legendAdd}
            </li>
          ) : null}
        </ul>
      </div>
      <div
        data-explore="route-line-map"
        className="min-w-0 overflow-x-auto rounded-lg border border-border bg-card"
        onMouseLeave={() => point(null, null)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null))
            point(null, null);
        }}
      >
        <div
          ref={grid}
          role="group"
          aria-labelledby="route-line-map-title"
          aria-describedby="route-line-map-help"
          onKeyDown={onKeyDown}
          className="grid min-w-0 grid-cols-[minmax(7rem,11rem)_minmax(0,1fr)]"
        >
          {/* Column heads. */}
          <div className={`${label} h-[70px]`} />
          <div
            ref={track}
            className="relative h-[70px] border-b border-border"
            style={trackStyle}
          >
            {bandOf("100%")}
            {map.columns.map((column) => {
              const name = columnName(column);
              const routes = map.routes
                .filter((line) => column.routes.includes(line.id))
                .map((line) => line.title);
              const described = [
                `Scene ${column.index + 1}: ${name}`,
                column.kind === "linked-section"
                  ? ROUTE_PAGE_LABELS.section(column.sceneCount)
                  : null,
                seen(column.key) ? ROUTE_PAGE_LABELS.visited : null,
                routes.length
                  ? ROUTE_PAGE_LABELS.onRoutes(routes.join(", "))
                  : null,
              ]
                .filter(Boolean)
                .join(", ");
              return (
                <button
                  key={column.key}
                  type="button"
                  {...roving(`h:${column.index}`, column.key, column.index)}
                  data-explore="map-column"
                  data-scene={column.key}
                  data-state={
                    edit?.scene === column.key ? "selected" : undefined
                  }
                  aria-label={described}
                  aria-pressed={edit ? edit.scene === column.key : undefined}
                  onClick={() => onColumn(column.key)}
                  className={
                    "absolute top-0 flex h-full -translate-x-1/2 flex-col items-center justify-start gap-0.5 rounded-md px-1 pt-2 text-center focus-ring " +
                    (edit?.scene === column.key
                      ? "bg-muted font-semibold ring-2 ring-foreground ring-inset"
                      : "")
                  }
                  style={{ left: at(column.index, n), width: `${100 / n}%` }}
                >
                  <span className="inline-flex items-center gap-1 font-mono text-caption text-muted-foreground tabular-nums">
                    {column.restricted ? (
                      <Lock aria-hidden="true" className="size-3" />
                    ) : null}
                    {pad(column.index + 1)}
                  </span>
                  {wide ? (
                    <span className="line-clamp-2 text-caption leading-tight break-words">
                      {name}
                    </span>
                  ) : null}
                  {wide && column.kind === "linked-section" ? (
                    <span className="text-caption text-muted-foreground">
                      {EXPLORE_LABELS.sceneCount(column.sceneCount)}
                    </span>
                  ) : null}
                </button>
              );
            })}
            {edit
              ? Array.from({ length: n + 1 }, (_, b) => {
                  const left = b > 0 ? columnName(map.columns[b - 1]!) : null;
                  const right = b < n ? columnName(map.columns[b]!) : null;
                  const name = LINE_MAP_EDIT_LABELS.insertAt(left, right);
                  return (
                    <button
                      key={`gap:${b}`}
                      type="button"
                      data-map-item={`g:${b}`}
                      tabIndex={`g:${b}` === current ? 0 : -1}
                      onFocus={() => {
                        setActive(`g:${b}`);
                        point(null, null);
                      }}
                      data-explore="map-insert"
                      data-boundary={b}
                      aria-label={name}
                      title={name}
                      onClick={() => edit.onInsert(b)}
                      className="absolute bottom-0 z-10 grid size-5 -translate-x-1/2 translate-y-1/2 place-items-center rounded-full border border-border bg-card text-muted-foreground hover:border-foreground hover:text-foreground focus-ring"
                      style={{ left: `${(b / Math.max(n, 1)) * 100}%` }}
                    >
                      <Plus aria-hidden="true" className="size-3" />
                    </button>
                  );
                })
              : null}
          </div>

          {/* One lane per route. */}
          {map.routes.map((line, r) => {
            const chosen = line.id === selected;
            const places = line.cells.flatMap((cell, col) =>
              cell.kind === "stop" ? [col] : [],
            );
            const lo = Math.min(...places);
            const hi = Math.max(...places);
            const resume = resumeAt.get(line.id) ?? null;
            return [
              <div
                key={`${line.id}:label`}
                className={`${label} h-[50px] border-b border-border`}
              >
                <button
                  type="button"
                  {...roving(`l:${r}`, line.first ?? "", -1)}
                  onFocus={() => {
                    setActive(`l:${r}`);
                    point(null, null);
                  }}
                  onMouseEnter={undefined}
                  data-explore="map-lane"
                  data-route={line.id}
                  aria-pressed={chosen}
                  aria-label={`${line.title}${line.main ? `, ${EXPLORE_LABELS.mainRoute}` : ""}`}
                  onClick={() => onSelectRoute(line.id)}
                  className={
                    "flex min-w-0 items-center gap-2 rounded-md px-1 py-1 text-left text-caption focus-ring " +
                    (chosen ? "font-semibold" : "text-muted-foreground")
                  }
                >
                  <span
                    aria-hidden="true"
                    className={
                      "grid size-5 shrink-0 place-items-center rounded-sm font-mono font-semibold " +
                      (chosen
                        ? "bg-foreground text-background"
                        : "border border-border")
                    }
                  >
                    {routeMark(r)}
                  </span>
                  <span className="truncate">{line.title}</span>
                </button>
              </div>,
              <div
                key={`${line.id}:track`}
                data-explore="map-line"
                data-route={line.id}
                data-state={chosen ? "chosen" : undefined}
                className="relative h-[50px] border-b border-border"
                style={trackStyle}
              >
                {bandOf("100%")}
                {places.length > 1 ? (
                  <span
                    aria-hidden="true"
                    className={
                      "absolute top-1/2 -translate-y-1/2 rounded-full " +
                      (chosen
                        ? "h-[5px] bg-foreground"
                        : "h-[3px] bg-muted-foreground/60")
                    }
                    style={{
                      left: at(lo, n),
                      width: `${((hi - lo) / n) * 100}%`,
                    }}
                  />
                ) : null}
                {line.cells.map((cell, col) => {
                  const column = map.columns[col]!;
                  if (cell.kind !== "stop") {
                    if (!edit || !chosen || !edit.canStop(column.key))
                      return null;
                    const adding = LINE_MAP_EDIT_LABELS.addStop(
                      columnName(column),
                      line.title,
                    );
                    return (
                      <button
                        key={column.key}
                        type="button"
                        {...roving(`a:${r}:${col}`, column.key, col)}
                        data-explore="map-add-stop"
                        data-route={line.id}
                        data-scene={column.key}
                        aria-label={adding}
                        title={adding}
                        onClick={() => edit.onAddStop(column.key, line.id, col)}
                        className="group absolute top-1/2 z-10 grid size-8 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full focus-ring"
                        style={{ left: at(col, n) }}
                      >
                        <span
                          aria-hidden="true"
                          className="grid size-3.5 place-items-center rounded-full border-2 border-dashed border-muted-foreground bg-background transition-transform group-hover:scale-125 group-hover:border-foreground group-focus-visible:scale-125"
                        >
                          <Plus className="size-2.5 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
                        </span>
                      </button>
                    );
                  }
                  const removing = Boolean(edit && chosen);
                  const only = removing && line.stops.length <= 1;
                  const isSeen = seen(column.key);
                  const here =
                    resume !== null &&
                    (resume === column.key ||
                      resume.startsWith(`${column.key}/`));
                  const name = [
                    `${line.title}, stop ${cell.position} of ${line.stops.length}: ${columnName(column)}`,
                    column.kind === "linked-section"
                      ? ROUTE_PAGE_LABELS.section(column.sceneCount)
                      : null,
                    isSeen ? ROUTE_PAGE_LABELS.visited : null,
                    here ? ROUTE_PAGE_LABELS.leftOff.toLowerCase() : null,
                    cell.outOfOrder ? ROUTE_MAP_LABELS.outOfOrder : null,
                  ]
                    .filter(Boolean)
                    .join(", ");
                  const editName = removing
                    ? only
                      ? `${name}, ${LINE_MAP_EDIT_LABELS.onlyStop}`
                      : `${LINE_MAP_EDIT_LABELS.removeStop(columnName(column), line.title)}, ${name}`
                    : name;
                  return (
                    <button
                      key={column.key}
                      type="button"
                      {...roving(`s:${r}:${col}`, column.key, col)}
                      data-explore="map-stop"
                      data-route={line.id}
                      data-scene={column.key}
                      data-visited={isSeen ? "" : undefined}
                      data-here={here ? "" : undefined}
                      data-only={only ? "" : undefined}
                      aria-label={editName}
                      aria-disabled={only || undefined}
                      title={removing ? editName : undefined}
                      onClick={() => {
                        if (!removing) onStop(column.key, line.id);
                        else if (!only) edit!.onRemoveStop(column.key, line.id);
                      }}
                      className="group absolute top-1/2 z-10 grid size-8 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full focus-ring"
                      style={{ left: at(col, n) }}
                    >
                      {cell.outOfOrder ? (
                        <RotateCcw
                          aria-hidden="true"
                          className="absolute -top-2 size-3 text-muted-foreground"
                        />
                      ) : null}
                      <span
                        aria-hidden="true"
                        className={[
                          "block border-2 transition-transform group-hover:scale-125 group-hover:border-primary group-hover:bg-primary group-focus-visible:scale-125 group-focus-visible:border-primary group-focus-visible:bg-primary",
                          column.kind === "linked-section"
                            ? "rounded-sm"
                            : "rounded-full",
                          here || chosen ? "size-4" : "size-3.5",
                          here
                            ? "scale-125 border-primary bg-primary ring-2 ring-primary/30"
                            : isSeen
                              ? "border-foreground bg-foreground"
                              : chosen
                                ? "border-foreground bg-background"
                                : "border-muted-foreground bg-background",
                        ].join(" ")}
                      />
                      {removing && !only ? (
                        <X
                          aria-hidden="true"
                          className="absolute size-3 text-background opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
                        />
                      ) : null}
                    </button>
                  );
                })}
              </div>,
            ];
          })}

          {/* Optional detours, stacked so overlapping ones never share a row. */}
          {Array.from({ length: map.detourRows }, (_, row) => [
            <div
              key={`detours:${row}:label`}
              className={`${label} flex-col items-start justify-center`}
              style={{ height: DETOUR_ROW_PX }}
            >
              {row === 0 ? (
                <>
                  <span className="text-caption font-semibold">
                    {ROUTE_PAGE_LABELS.detours}
                  </span>
                  <span className="text-caption text-muted-foreground">
                    {ROUTE_PAGE_LABELS.detoursHelp}
                  </span>
                </>
              ) : null}
            </div>,
            <div
              key={`detours:${row}:track`}
              data-explore="map-detours"
              className="relative"
              style={{ ...trackStyle, height: DETOUR_ROW_PX }}
            >
              {bandOf("100%")}
              {map.detours.map((detour, j) => {
                if (detour.row !== row) return null;
                const lift = row * DETOUR_ROW_PX;
                const from = map.columns[detour.fromColumn]!;
                const riser = {
                  top: -lift - 25,
                  height: `calc(50% + ${lift + 25}px)`,
                };
                return [
                  <span
                    key={`${detour.connection}:riser`}
                    aria-hidden="true"
                    className="absolute w-0 border-x border-dashed border-muted-foreground"
                    style={{ ...riser, left: at(detour.fromColumn, n) }}
                  />,
                  detour.toColumn !== null ? (
                    <span
                      key={`${detour.connection}:span`}
                      aria-hidden="true"
                      className="absolute top-1/2 h-0 border-t-2 border-dashed border-muted-foreground"
                      style={{
                        left: at(
                          Math.min(detour.fromColumn, detour.toColumn),
                          n,
                        ),
                        width: `${(Math.abs(detour.toColumn - detour.fromColumn) / n) * 100}%`,
                      }}
                    />
                  ) : null,
                  detour.toColumn !== null ? (
                    <span
                      key={`${detour.connection}:rejoin`}
                      aria-hidden="true"
                      className="absolute w-0 border-x border-dashed border-muted-foreground"
                      style={{ ...riser, left: at(detour.toColumn, n) }}
                    />
                  ) : null,
                  <button
                    key={detour.connection}
                    type="button"
                    {...roving(`d:${j}`, detour.to, detour.fromColumn)}
                    data-explore="map-detour"
                    data-connection={detour.connection}
                    data-scene={detour.to}
                    aria-label={`${ROUTE_PAGE_LABELS.legendDetour} from ${columnName(from)}: ${detour.label}`}
                    onClick={() => onDetour(detour)}
                    className="absolute top-1/2 z-10 inline-flex max-w-48 -translate-x-3 -translate-y-1/2 items-center gap-1 rounded-full border border-dashed border-muted-foreground bg-card px-2 py-0.5 text-caption hover:bg-muted focus-ring"
                    style={{ left: at(detour.fromColumn, n) }}
                  >
                    {detour.restricted ? (
                      <Lock aria-hidden="true" className="size-3 shrink-0" />
                    ) : (
                      <CornerDownRight
                        aria-hidden="true"
                        className="size-3 shrink-0"
                      />
                    )}
                    <span className="truncate">{detour.label}</span>
                  </button>,
                ];
              })}
            </div>,
          ])}
        </div>
      </div>
    </section>
  );
}
