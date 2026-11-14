/**
 * DG-292 Explore: the map, an overlay over the scene view (the scene stays mounted behind it).
 * A read-only list of the compiled structure: the current route's stops in order, each linked
 * section a group collapsed by default, each scene's Explore and Go to connections with their
 * glyph and label, then every other scene. Every scene is a button: click or Enter goes there
 * (the controller's `jump`). Marks are an icon plus text: Current, Visited, Not visited. An
 * unreadable scene shows "Content unavailable" and never a title. The help text says
 * presenter notes are left out as a reading mode, not as a secret (S15).
 *
 * Escape (the dialog's own, and the story keys' close-map) closes it and focus goes back to the
 * control that opened it (the dialog restores focus).
 */
import { useRef, useState } from "react";
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@elabs-ai/components-ui";
import {
  ChevronDown,
  ChevronRight,
  Circle,
  CircleCheck,
  CircleDot,
  Lock,
} from "lucide-react";
import type { SceneKey } from "../manifest";
import {
  EXPLORE_LABELS,
  type MapMark,
  type MapModel,
  type MapSceneRow,
  type MapSectionRow,
} from "./explore-model";

export interface ExploreMapProps {
  readonly open: boolean;
  readonly model: MapModel | null;
  onOpenChange(open: boolean): void;
  onGo(key: SceneKey): void;
  onOverview(): void;
}

const MARK_TEXT: Record<MapMark, string> = {
  current: EXPLORE_LABELS.current,
  visited: EXPLORE_LABELS.visited,
  "not-visited": EXPLORE_LABELS.notVisited,
};

function MarkIcon({ mark }: { mark: MapMark }) {
  const cls = "size-4 shrink-0";
  if (mark === "current")
    return <CircleDot aria-hidden="true" className={`${cls} text-primary`} />;
  if (mark === "visited")
    return (
      <CircleCheck aria-hidden="true" className={`${cls} text-foreground`} />
    );
  return (
    <Circle aria-hidden="true" className={`${cls} text-muted-foreground`} />
  );
}

function SceneRow({
  row,
  onGo,
}: {
  row: MapSceneRow;
  onGo(key: SceneKey): void;
}) {
  return (
    <li className="min-w-0" data-map-scene={row.key} data-mark={row.mark}>
      <button
        type="button"
        data-map-go={row.key}
        aria-current={row.mark === "current" ? "location" : undefined}
        onClick={() => onGo(row.key)}
        className="flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-[current=location]:bg-accent"
      >
        <MarkIcon mark={row.mark} />
        <span className="min-w-0 flex-1 break-words text-body">
          {row.unavailable ? (
            <span className="inline-flex items-center gap-1 text-muted-foreground">
              <Lock aria-hidden="true" className="size-3.5 shrink-0" />
              {row.title}
            </span>
          ) : (
            row.title
          )}
        </span>
        <span className="shrink-0 text-meta text-muted-foreground">
          {MARK_TEXT[row.mark]}
        </span>
      </button>
      {row.connections.length ? (
        <ul className="ml-6 flex flex-col border-l border-border pl-2">
          {row.connections.map((c) => (
            <li key={c.id} className="min-w-0" data-map-connection={c.meaning}>
              <button
                type="button"
                data-map-go={c.to}
                onClick={() => onGo(c.to)}
                className="flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1 text-left text-meta outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span
                  aria-hidden="true"
                  className="w-4 shrink-0 text-center text-muted-foreground"
                >
                  {c.glyph}
                </span>
                <span className="shrink-0 text-muted-foreground">
                  {EXPLORE_LABELS.connection[c.meaning]}:
                </span>
                <span className="min-w-0 flex-1 break-words text-foreground">
                  {c.label}
                </span>
                <MarkIcon mark={c.toMark} />
                <span className="sr-only">{MARK_TEXT[c.toMark]}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function SectionRow({
  row,
  onGo,
}: {
  row: MapSectionRow;
  onGo(key: SceneKey): void;
}) {
  const [open, setOpen] = useState(false);
  const total = row.scenes.length;
  return (
    <li
      className="min-w-0"
      data-map-section={row.key}
      data-holds-current={row.holdsCurrent ? "" : undefined}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
      >
        {open ? (
          <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
        ) : (
          <ChevronRight aria-hidden="true" className="size-4 shrink-0" />
        )}
        <span className="min-w-0 flex-1 break-words text-body font-medium">
          {EXPLORE_LABELS.section}: {row.title}
        </span>
        <span className="shrink-0 text-meta text-muted-foreground">
          {row.holdsCurrent ? `${EXPLORE_LABELS.current}, ` : ""}
          {row.visitedCount} of {total} visited
        </span>
      </button>
      {open ? (
        <ul className="ml-4 flex flex-col gap-0.5 border-l border-border pl-2">
          {row.scenes.map((scene) => (
            <SceneRow key={scene.key} row={scene} onGo={onGo} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export function ExploreMap({
  open,
  model,
  onOpenChange,
  onGo,
  onOverview,
}: ExploreMapProps) {
  // The dialog has no trigger of its own (the strip's Map control or `M` opens it), so Radix
  // would return focus to nothing: remember what had focus and return it there.
  const opener = useRef<HTMLElement | null>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onOpenAutoFocus={(event) => {
          opener.current =
            document.activeElement instanceof HTMLElement
              ? document.activeElement
              : null;
          // On a long story the current scene (or the collapsed section holding it) may sit far
          // down the list: show it, without smooth scroll so reduced motion holds. Focus stays
          // where the dialog puts it.
          const content = event.currentTarget;
          if (content instanceof HTMLElement)
            requestAnimationFrame(() =>
              content
                .querySelector(
                  "[aria-current='location'], [data-holds-current]",
                )
                ?.scrollIntoView({ block: "nearest" }),
            );
        }}
        onCloseAutoFocus={(event) => {
          const back = opener.current;
          opener.current = null;
          if (back?.isConnected && back !== document.body) {
            event.preventDefault();
            back.focus();
          }
        }}
        size="lg"
        data-slot="explore-map"
        className="max-h-[90dvh] w-[calc(100vw-1rem)] max-w-2xl"
      >
        <DialogHeader>
          <DialogTitle>{EXPLORE_LABELS.map}</DialogTitle>
          <DialogDescription data-explore="map-help">
            {EXPLORE_LABELS.mapHelp}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {model ? (
            <nav
              aria-label={EXPLORE_LABELS.map}
              className="flex flex-col gap-4"
            >
              <div className="flex flex-col gap-1">
                {model.routeTitle ? (
                  <p className="px-2 text-meta font-medium text-muted-foreground">
                    {model.routeTitle}
                  </p>
                ) : null}
                <ol className="flex flex-col gap-0.5">
                  {model.route.map((row) =>
                    row.kind === "section" ? (
                      <SectionRow key={row.key} row={row} onGo={onGo} />
                    ) : (
                      <SceneRow key={row.key} row={row} onGo={onGo} />
                    ),
                  )}
                </ol>
              </div>
              {model.other.length ? (
                <div className="flex flex-col gap-1">
                  <p className="px-2 text-meta font-medium text-muted-foreground">
                    {EXPLORE_LABELS.otherScenes}
                  </p>
                  <ul className="flex flex-col gap-0.5">
                    {model.other.map((row) => (
                      <SceneRow key={row.key} row={row} onGo={onGo} />
                    ))}
                  </ul>
                </div>
              ) : null}
            </nav>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-explore="map-overview"
            onClick={onOverview}
          >
            {EXPLORE_LABELS.overview}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
