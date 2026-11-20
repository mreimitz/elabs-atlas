/**
 * DG-361: the story page's route chooser. A radio group, one row per route (main route first):
 * its mark, its name, "Main route", what it adds or skips against the main route, and its scene
 * count. Choosing a route starts nothing; it sets what Start, the map and the cards show.
 *
 * Below the `md` breakpoint the list gives way to a segmented chooser (one segment per route, its
 * mark and name) with the chosen route's summary under it (DG-361 phone layout). Both are the same
 * radio choice; only one is drawn at a width.
 */
import { useId } from "react";
import {
  Badge,
  RadioGroup,
  RadioGroupItem,
  SegmentedField,
} from "@elabs-ai/components-ui";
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
  const chosen = map.routes.find((line) => line.id === selected) ?? null;
  const chosenSummary = chosen ? routeSummary(chosen, map) : "";
  return (
    <>
      {/* Phone: a segmented chooser; it scrolls sideways itself when the routes do not fit. */}
      <div
        data-explore="route-segments"
        className="-mx-1 max-w-full min-w-0 overflow-x-auto px-1 pb-1 md:hidden"
      >
        <SegmentedField
          label={ROUTE_PAGE_LABELS.chooseRoute}
          value={selected}
          onValueChange={onSelect}
          className="w-max"
          options={map.routes.map((line, index) => ({
            value: line.id,
            label: (
              <span
                data-explore="route-segment"
                data-route={line.id}
                className="inline-flex max-w-40 min-w-0 items-center gap-1.5"
              >
                <span
                  aria-hidden="true"
                  className="font-mono text-caption font-semibold"
                >
                  {routeMark(index)}
                </span>
                <span className="truncate">{line.title}</span>
              </span>
            ),
          }))}
        />
        {chosen ? (
          <p
            data-explore="route-segment-summary"
            className="mt-1 text-caption text-muted-foreground"
          >
            {[
              chosen.main ? EXPLORE_LABELS.mainRoute : null,
              chosenSummary || null,
              EXPLORE_LABELS.sceneCount(chosen.scenes),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        ) : null}
      </div>
      <RadioGroup
        value={selected}
        onValueChange={onSelect}
        aria-label={ROUTE_PAGE_LABELS.chooseRoute}
        data-explore="route-chooser"
        className="hidden min-w-0 gap-0 overflow-hidden rounded-lg border border-border bg-card md:grid"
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
              <RadioGroupItem
                id={id}
                value={line.id}
                className="mt-1 shrink-0"
              />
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
                    <Badge variant="secondary">
                      {EXPLORE_LABELS.mainRoute}
                    </Badge>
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
    </>
  );
}
