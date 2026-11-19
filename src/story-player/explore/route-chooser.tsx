/**
 * DG-361: the story page's route chooser. A radio group, one row per route (main route first):
 * its mark, its name, "Main route", what it adds or skips against the main route, and its scene
 * count. Choosing a route starts nothing; it sets what Start, the map and the cards show.
 */
import { useId } from "react";
import { Badge, RadioGroup, RadioGroupItem } from "@elabs-ai/components-ui";
import { EXPLORE_LABELS } from "./explore-model";
import {
  ROUTE_PAGE_LABELS,
  routeMark,
  routeSummary,
  type RouteMapModel,
} from "./route-map-model";

export function RouteChooser({
  map,
  selected,
  onSelect,
}: {
  map: RouteMapModel;
  selected: string;
  onSelect(routeId: string): void;
}) {
  const base = useId();
  return (
    <RadioGroup
      value={selected}
      onValueChange={onSelect}
      aria-label={ROUTE_PAGE_LABELS.chooseRoute}
      data-explore="route-chooser"
      className="min-w-0 gap-0 overflow-hidden rounded-lg border border-border bg-card"
    >
      {map.routes.map((line, index) => {
        const id = `${base}-${index}`;
        const summary = routeSummary(line, map);
        const checked = line.id === selected;
        return (
          <label
            key={line.id}
            htmlFor={id}
            data-explore="route-choice"
            data-route={line.id}
            data-state={checked ? "checked" : "unchecked"}
            className="flex min-w-0 cursor-pointer items-start gap-3 border-b border-border px-4 py-3 last:border-b-0 hover:bg-muted data-[state=checked]:bg-muted"
          >
            <RadioGroupItem id={id} value={line.id} className="mt-1 shrink-0" />
            <span
              aria-hidden="true"
              className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-sm border border-border font-mono text-caption font-semibold"
            >
              {routeMark(index)}
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="min-w-0 text-body font-semibold break-words">
                  {line.title}
                </span>
                {line.main ? (
                  <Badge variant="secondary">{EXPLORE_LABELS.mainRoute}</Badge>
                ) : null}
              </span>
              {summary ? (
                <span
                  data-explore="route-summary"
                  className="text-caption break-words text-muted-foreground"
                >
                  {summary}
                </span>
              ) : null}
            </span>
            <span className="shrink-0 pt-0.5 text-caption text-muted-foreground tabular-nums">
              {EXPLORE_LABELS.sceneCount(line.scenes)}
            </span>
          </label>
        );
      })}
    </RadioGroup>
  );
}
