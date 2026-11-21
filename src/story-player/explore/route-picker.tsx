/**
 * DG-363 (RS-32 D2): one route picker with search, the same control for 2 or 20 routes. A button
 * names the chosen route; its list (brand-ui `Command`, our own match so the order stays the
 * story's) finds a route by its name or its audience. Under it, one line says who the route is
 * for and how many of the story's scenes it takes.
 */
import { useMemo, useState } from "react";
import {
  Button,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@elabs-ai/components-ui";
import { Check, ChevronDown } from "lucide-react";
import type { RouteLine } from "./route-map-model";
import { filterRoutes, STORYLINE_LABELS as L } from "./storyline-model";

export function RoutePicker({
  routes,
  selected,
  sceneTotal,
  onSelect,
}: {
  routes: readonly RouteLine[];
  selected: string;
  /** Every scene of the story, for "6 of 8 scenes". */
  sceneTotal: number;
  onSelect(routeId: string): void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const found = useMemo(() => filterRoutes(routes, query), [routes, query]);
  const route = routes.find((r) => r.id === selected) ?? routes[0];
  if (!route) return null;
  return (
    <div data-explore="route-picker" className="flex min-w-0 flex-col gap-1.5">
      <span
        id="route-picker-label"
        className="font-mono text-meta font-semibold text-muted-foreground uppercase"
      >
        {L.route}
      </span>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setQuery("");
        }}
      >
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            data-explore="route-picker-button"
            data-route={route.id}
            aria-haspopup="listbox"
            aria-labelledby="route-picker-label route-picker-name"
            className="h-10 w-full max-w-sm justify-between gap-2 text-subtitle font-semibold sm:w-auto sm:min-w-72"
          >
            <span id="route-picker-name" className="min-w-0 truncate">
              {route.title}
            </span>
            <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-80 p-0">
          <Command shouldFilter={false} label={L.findRoute}>
            <CommandInput
              value={query}
              onValueChange={setQuery}
              placeholder={L.findRoutePlaceholder}
              aria-label={L.findRoute}
              data-explore="route-search"
              className="text-caption"
            />
            <CommandList className="max-h-80">
              <CommandEmpty className="px-3 py-3 text-caption text-muted-foreground">
                {L.noRoute}
              </CommandEmpty>
              <CommandGroup>
                {found.map((line) => (
                  <CommandItem
                    key={line.id}
                    value={line.id}
                    data-explore="route-choice"
                    data-route={line.id}
                    data-state={line.id === route.id ? "on" : "off"}
                    onSelect={() => {
                      setOpen(false);
                      setQuery("");
                      if (line.id !== route.id) onSelect(line.id);
                    }}
                    className="flex items-start justify-between gap-2"
                  >
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-body font-medium">
                        {line.title}
                      </span>
                      <span className="text-meta text-muted-foreground">
                        {L.routeOption(line.audience, line.scenes, line.main)}
                      </span>
                    </span>
                    {line.id === route.id ? (
                      <Check
                        aria-hidden="true"
                        className="mt-0.5 size-4 shrink-0"
                      />
                    ) : null}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      <span
        data-explore="story-length"
        className="text-caption text-muted-foreground"
      >
        {L.routeSummary(route.audience, route.scenes, sceneTotal)}
      </span>
    </div>
  );
}
