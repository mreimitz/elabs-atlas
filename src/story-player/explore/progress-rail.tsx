/**
 * DG-361: the reader's progress rail. The chosen route's line under the scene, one stop per
 * scene; a click jumps there (the controller's jump: a detour is left, Back still works).
 *
 * - The current stop is the one green mark (you are here); a visited stop is filled, a stop not
 *   visited is a ring. Each stop's name says its place, its title and its mark, so the state is
 *   never shown by colour alone.
 * - One Tab stop: the current stop (or the first) takes focus; arrows, Home and End move along
 *   the line.
 */
import {
  memo,
  useCallback,
  useEffect,
  useRef,
  type KeyboardEvent,
  type ReactElement,
} from "react";
import { cn } from "@elabs-ai/components-ui/lib/cn";
import type { SceneKey } from "../manifest";
import { READER_LABELS, type RailModel } from "./reader-model";

export interface ProgressRailProps {
  readonly model: RailModel;
  onStop(key: SceneKey): void;
}

const STEP: Readonly<Record<string, (n: number, last: number) => number>> = {
  ArrowRight: (n, last) => Math.min(last, n + 1),
  ArrowDown: (n, last) => Math.min(last, n + 1),
  ArrowLeft: (n) => Math.max(0, n - 1),
  ArrowUp: (n) => Math.max(0, n - 1),
  Home: () => 0,
  End: (_n, last) => last,
};

export function ProgressRail({
  model,
  onStop,
  inline = false,
}: ProgressRailProps & {
  /** DG-364: drawn inside the bar below the scene, without a bar of its own. */
  readonly inline?: boolean;
}) {
  const listRef = useRef<HTMLOListElement>(null);
  const last = model.stops.length - 1;
  const tabStop = model.at ?? 0;
  // Study 8 (N4): each stop is memoised and its handlers are stable, so a step re-renders only
  // the stops whose mark changed (two of them), not the whole route.
  const cache = useRef(new Map<string, ReactElement>());
  const stopRef = useRef(onStop);
  useEffect(() => {
    stopRef.current = onStop;
  }, [onStop]);
  const open = useCallback((key: SceneKey) => stopRef.current(key), []);
  const move = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, n: number, last: number) => {
      const step = STEP[event.key];
      if (!step) return;
      // The rail's own keys: the story keys (arrows go to the next scene) do not see them.
      event.preventDefault();
      event.stopPropagation();
      listRef.current
        ?.querySelectorAll<HTMLButtonElement>("[data-explore='rail-stop']")
        [step(n, last)]?.focus();
    },
    [],
  );

  // React keeps a stop whose element is the same object as last render without calling it; in
  // development each new element also records its owner stack, so reusing them matters there.
  const next = new Map<string, ReactElement>();
  useEffect(() => {
    cache.current = next;
  });

  return (
    <nav
      aria-label={READER_LABELS.rail}
      data-explore="rail"
      data-route={model.route}
      data-inline={inline ? "true" : undefined}
      className={cn(
        "shrink-0 overflow-x-auto",
        inline ? "w-full" : "border-t border-border px-3",
      )}
    >
      {/* One line behind the stops, from the first stop's centre to the last's (every stop has
          the same width); a stop is its button over a CSS dot, two elements per stop. */}
      <ol
        ref={listRef}
        style={{ ["--rail-inset" as string]: `${50 / Math.max(1, last + 1)}%` }}
        className={cn(
          "relative flex min-w-max items-center sm:min-w-0",
          last > 0 &&
            "before:absolute before:top-1/2 before:right-(--rail-inset) before:left-(--rail-inset) before:h-0.5 before:-translate-y-1/2 before:bg-border",
        )}
      >
        {model.stops.map((stop, n) => {
          const tabbable = n === tabStop;
          const id = `${stop.key}\u0000${stop.mark}\u0000${stop.label}\u0000${n}\u0000${last}\u0000${tabbable}`;
          let element = cache.current.get(id);
          if (!element) {
            element = (
              <RailStop
                key={stop.key}
                sceneKey={stop.key}
                mark={stop.mark}
                label={stop.label}
                n={n}
                last={last}
                tabbable={tabbable}
                onOpen={open}
                onMove={move}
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

const RailStop = memo(function RailStop({
  sceneKey,
  mark,
  label,
  n,
  last,
  tabbable,
  onOpen,
  onMove,
}: {
  sceneKey: SceneKey;
  mark: RailModel["stops"][number]["mark"];
  label: string;
  n: number;
  last: number;
  tabbable: boolean;
  onOpen(key: SceneKey): void;
  onMove(
    event: KeyboardEvent<HTMLButtonElement>,
    n: number,
    last: number,
  ): void;
}) {
  return (
    <li className="relative flex min-w-7 flex-1 justify-center py-2">
      <button
        type="button"
        data-explore="rail-stop"
        data-scene={sceneKey}
        data-mark={mark}
        aria-label={label}
        aria-current={mark === "current" ? "step" : undefined}
        title={label}
        tabIndex={tabbable ? 0 : -1}
        onClick={() => onOpen(sceneKey)}
        onKeyDown={(event) => onMove(event, n, last)}
        className={cn(
          "relative grid size-6 place-items-center rounded-full outline-none before:block before:rounded-full focus-visible:ring-2 focus-visible:ring-ring",
          mark === "current"
            ? "before:size-4 before:border-2 before:border-foreground before:bg-primary"
            : mark === "visited"
              ? "before:size-3 before:bg-muted-foreground"
              : "before:size-3 before:border-2 before:border-muted-foreground before:bg-background",
        )}
      />
    </li>
  );
});
