/**
 * DG-361 phone layout: the chosen route as a vertical line of stops, drawn below the `md`
 * breakpoint where the wide route map (`line-map.tsx`) is hidden. One row per stop in the route's
 * own order: its number, its name (a lock for a scene the reader may not read), and in words
 * whether it was visited or is where the reader left off, so no state rests on colour alone.
 * An optional detour from a stop is a dashed row under it.
 *
 * Reading, a stop opens that scene on the route and a detour opens its target. In Edit, a stop
 * picks the scene for the inspector instead (the same as a column head on the wide map).
 */
import { Check, CornerDownRight, Lock } from "lucide-react";
import type { SceneKey } from "../manifest";
import { EXPLORE_LABELS } from "./explore-model";
import {
  ROUTE_PAGE_LABELS,
  type Detour,
  type MapColumn,
  type RouteMapModel,
} from "./route-map-model";

export interface RouteStopsProps {
  readonly map: RouteMapModel;
  readonly selected: string;
  readonly visited: ReadonlySet<SceneKey>;
  readonly resumeAt: ReadonlyMap<string, SceneKey>;
  onStop(key: SceneKey, routeId: string): void;
  onDetour(detour: Detour): void;
  /** In Edit: the scene the inspector shows, marked as pressed. Undefined while reading. */
  readonly picked?: SceneKey | null;
}

const pad = (n: number) => String(n).padStart(2, "0");
const nameOf = (column: MapColumn) => column.title ?? EXPLORE_LABELS.restricted;

export function RouteStops({
  map,
  selected,
  visited,
  resumeAt,
  onStop,
  onDetour,
  picked,
}: RouteStopsProps) {
  const line = map.routes.find((r) => r.id === selected);
  if (!line || !line.stops.length) return null;
  const editing = picked !== undefined;
  const resume = resumeAt.get(line.id) ?? null;
  const columns = new Map(map.columns.map((c) => [c.key, c]));
  const total = line.stops.length;

  return (
    <section
      data-explore="route-stops"
      data-route={line.id}
      aria-label={ROUTE_PAGE_LABELS.inOrder(line.title)}
      className="flex min-w-0 flex-col gap-3 md:hidden"
    >
      <h2 className="text-caption font-semibold">{ROUTE_PAGE_LABELS.map}</h2>
      <ol className="flex min-w-0 flex-col">
        {line.stops.map((key, index) => {
          const column = columns.get(key);
          if (!column) return null;
          const name = nameOf(column);
          const seen = visited.has(key);
          const here =
            resume !== null && (resume === key || resume.startsWith(`${key}/`));
          const last = index === total - 1;
          const detours = map.detours.filter((d) => d.from === key);
          const label = [
            `${line.title}, stop ${index + 1} of ${total}: ${name}`,
            column.kind === "linked-section"
              ? ROUTE_PAGE_LABELS.section(column.sceneCount)
              : null,
            seen ? ROUTE_PAGE_LABELS.visited : null,
            here ? ROUTE_PAGE_LABELS.leftOff.toLowerCase() : null,
          ]
            .filter(Boolean)
            .join(", ");
          return (
            <li key={key} className="relative flex min-w-0 flex-col">
              {/* The route's line, from this stop down to the next. */}
              {!last ? (
                <span
                  aria-hidden="true"
                  className="absolute top-6 bottom-0 left-[15px] w-[3px] rounded-full bg-foreground"
                />
              ) : null}
              <button
                type="button"
                data-explore="route-stop"
                data-route={line.id}
                data-scene={key}
                data-visited={seen ? "" : undefined}
                data-here={here ? "" : undefined}
                aria-label={label}
                aria-pressed={editing ? picked === key : undefined}
                onClick={() => onStop(key, line.id)}
                className="group relative flex min-h-12 min-w-0 items-start gap-3 rounded-md py-2 pr-2 text-left hover:bg-muted focus-ring aria-pressed:bg-muted"
              >
                <span
                  aria-hidden="true"
                  className="grid w-8 shrink-0 place-items-center pt-1"
                >
                  <span
                    className={[
                      "block size-4 border-2",
                      column.kind === "linked-section"
                        ? "rounded-sm"
                        : "rounded-full",
                      here
                        ? "border-primary bg-primary ring-2 ring-primary/30"
                        : seen
                          ? "border-foreground bg-foreground"
                          : "border-foreground bg-background",
                    ].join(" ")}
                  />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex min-w-0 items-baseline gap-2">
                    <span
                      aria-hidden="true"
                      className="shrink-0 font-mono text-caption text-muted-foreground tabular-nums"
                    >
                      {pad(index + 1)}
                    </span>
                    <span className="flex min-w-0 items-center gap-1.5 text-body font-semibold break-words">
                      {column.restricted ? (
                        <Lock
                          aria-hidden="true"
                          className="size-3.5 shrink-0"
                        />
                      ) : null}
                      {name}
                    </span>
                  </span>
                  {column.kind === "linked-section" || seen || here ? (
                    <span
                      aria-hidden="true"
                      className="flex flex-wrap items-center gap-x-3 text-caption text-muted-foreground"
                    >
                      {column.kind === "linked-section" ? (
                        <span>
                          {ROUTE_PAGE_LABELS.section(column.sceneCount)}
                        </span>
                      ) : null}
                      {here ? (
                        <span className="font-semibold text-foreground">
                          {ROUTE_PAGE_LABELS.leftOff}
                        </span>
                      ) : seen ? (
                        <span className="inline-flex items-center gap-1">
                          <Check className="size-3" />
                          {ROUTE_PAGE_LABELS.seenBadge}
                        </span>
                      ) : null}
                    </span>
                  ) : null}
                </span>
              </button>
              {detours.length ? (
                <ul
                  data-explore="route-stop-detours"
                  className="flex min-w-0 flex-col gap-1.5 pb-2 pl-11"
                >
                  {detours.map((d) => (
                    <li key={d.connection} className="min-w-0">
                      <button
                        type="button"
                        data-explore="route-stop-detour"
                        data-connection={d.connection}
                        data-scene={d.to}
                        aria-label={`${ROUTE_PAGE_LABELS.legendDetour} from ${name}: ${d.label}`}
                        onClick={() => onDetour(d)}
                        className="flex min-h-10 w-full min-w-0 items-center gap-2 rounded-md border border-dashed border-muted-foreground bg-card px-3 py-2 text-left text-caption hover:bg-muted focus-ring"
                      >
                        {d.restricted ? (
                          <Lock
                            aria-hidden="true"
                            className="size-3 shrink-0"
                          />
                        ) : (
                          <CornerDownRight
                            aria-hidden="true"
                            className="size-3 shrink-0"
                          />
                        )}
                        <span className="min-w-0 break-words">{d.label}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
