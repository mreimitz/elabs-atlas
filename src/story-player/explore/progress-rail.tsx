/**
 * DG-361, DG-412 (RS-32 v2 target-20, -22, -23, `player.html` `.ln`): the route line under the
 * scene, one numbered station per scene; a click goes there (the controller's jump: a detour is
 * left, Back still works).
 *
 * - A visited station is filled, the current one is the accent with a ring, one not visited is a
 *   ring. Each station's name says its place, its title and its mark, so the state is never shown
 *   by colour alone; its tooltip is the scene's title.
 * - A scene with detours carries one small dot per detour under its station; the dot of the
 *   detour open now is filled.
 * - The stations are plain buttons: the arrow keys always move the story (README "Reading" 5),
 *   so the line takes none of them.
 * - On a phone only the current station is drawn, centred between the flow icon and the pad
 *   (target-28).
 */
import { memo, useCallback, useEffect, useRef, type ReactElement } from "react";
import { cn } from "@elabs-ai/components-ui/lib/cn";
import type { SceneKey } from "../manifest";
import { UNAVAILABLE_TITLE } from "../navigation";
import { READER_LABELS, type RailModel, type RailStop } from "./reader-model";

export interface ProgressRailProps {
  readonly model: RailModel;
  onStop(key: SceneKey): void;
}

export function ProgressRail({ model, onStop }: ProgressRailProps) {
  const last = model.stops.length - 1;
  // Study 8 (N4): each station is memoised and its handler is stable, so a step re-renders only
  // the stations whose mark changed (two of them), not the whole route.
  const cache = useRef(new Map<string, ReactElement>());
  const stopRef = useRef(onStop);
  useEffect(() => {
    stopRef.current = onStop;
  }, [onStop]);
  const open = useCallback((key: SceneKey) => stopRef.current(key), []);

  // React keeps a station whose element is the same object as last render without calling it.
  const next = new Map<string, ReactElement>();
  useEffect(() => {
    cache.current = next;
  });
  const at = model.at ?? -1;

  return (
    <nav
      aria-label={READER_LABELS.rail}
      data-explore="rail"
      data-route={model.route}
      className="flex min-w-0 flex-1 justify-center"
    >
      <ol className="flex w-full max-w-[760px] items-center">
        {model.stops.map((stop, n) => {
          const id = [
            stop.key,
            stop.mark,
            stop.label,
            stop.detours,
            stop.openDetour,
            n,
            last,
            n <= at,
          ].join("\u0000");
          let element = cache.current.get(id);
          if (!element) {
            element = (
              <Station
                key={stop.key}
                stop={stop}
                first={n === 0}
                reached={n <= at}
                onOpen={open}
              />
            );
            cache.current.set(id, element);
          }
          next.set(id, element);
          return element;
        })}
      </ol>
    </nav>
  );
}

const Station = memo(function Station({
  stop,
  first,
  reached,
  onOpen,
}: {
  stop: RailStop;
  first: boolean;
  /** The line up to this station is drawn in the rail colour (at or before the current one). */
  reached: boolean;
  onOpen(key: SceneKey): void;
}) {
  const current = stop.mark === "current";
  return (
    <li
      data-current={current ? "" : undefined}
      className={cn(
        "flex items-center",
        first ? "flex-none" : "flex-1",
        current
          ? "max-[720px]:flex-1 max-[720px]:justify-center"
          : "max-[720px]:hidden",
      )}
    >
      {first ? null : (
        <span
          aria-hidden="true"
          data-explore="rail-link"
          className={cn(
            "h-0.5 min-w-2 flex-1 max-[720px]:hidden",
            reached ? "bg-muted-foreground" : "bg-border",
          )}
        />
      )}
      <span className="relative flex flex-none">
        <button
          type="button"
          data-explore="rail-stop"
          data-scene={stop.key}
          data-mark={stop.mark}
          aria-label={stop.label}
          aria-current={current ? "step" : undefined}
          title={stop.title ?? UNAVAILABLE_TITLE}
          onClick={() => onOpen(stop.key)}
          className={cn(
            "grid size-5 place-items-center rounded-full text-meta leading-none font-semibold tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card motion-safe:transition-colors",
            current
              ? "bg-primary text-primary-foreground shadow-[0_0_0_1.5px_var(--foreground)]"
              : stop.mark === "visited"
                ? "bg-muted-foreground text-background"
                : "bg-card text-muted-foreground shadow-[inset_0_0_0_1.5px_var(--border)] hover:text-foreground",
          )}
        >
          {stop.position}
        </button>
        {stop.detours > 0 ? (
          <span
            aria-hidden="true"
            data-explore="rail-detours"
            className="absolute top-[22px] left-1/2 flex -translate-x-1/2 flex-col gap-0.5"
          >
            {Array.from({ length: stop.detours }, (_, i) => (
              <span
                key={i}
                data-explore="rail-detour"
                data-open={i === stop.openDetour ? "" : undefined}
                className={cn(
                  "size-[5px] rounded-full shadow-[inset_0_0_0_1.5px_var(--muted-foreground)]",
                  i === stop.openDetour ? "bg-primary" : "bg-card",
                )}
              />
            ))}
          </span>
        ) : null}
      </span>
    </li>
  );
});
