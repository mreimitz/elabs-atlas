/**
 * DG-363 (RS-32 3.7): the storyline strip expanded to a grid of every scene, grouped by section.
 * Drag to reorder (moveStop on every shown route), Shift for a range, Ctrl or Cmd to add one, and
 * bulk actions for the selection: off the chosen route, onto it, delete. Undo replaces Discard:
 * each action is one operation list, so one Undo. The story map stays one click away until the
 * grid has the map's parity (DG-293 is not extended).
 */
import { useMemo, useRef, useState } from "react";
import { Button } from "@elabs-ai/components-ui";
import { EyeOff, Map as MapIcon, Plus, Trash2, X } from "lucide-react";
import type { SceneKey } from "../manifest";
import { EXPLORE_LABELS } from "./explore-model";
import { ScenePreview, type ScenePicture } from "./scene-preview";
import {
  canDrag,
  nextSelection,
  STORYLINE_LABELS as L,
  type BulkAction,
  type Storyline,
  type StripColumn,
} from "./storyline-model";

export interface GridEdit {
  /** A scene dropped on `before` (moveStop on every shown route that stops at it). */
  onDrop(key: SceneKey, before: SceneKey | null): void;
  onBulk(action: BulkAction, keys: readonly SceneKey[]): void;
  onArrangeInMap(): void;
}

export const GRID_LABELS = {
  grid: "Every scene",
  selected: (n: number) =>
    n === 1 ? "1 scene selected" : `${n} scenes selected`,
  off: "Take off this route",
  stop: "Add to this route",
  delete: "Delete",
  clear: "Clear selection",
  map: "Open the story map",
  help: "Click to select, Shift for a range, Ctrl or Cmd to add one. Drag to reorder.",
  ungrouped: "Scenes",
} as const;

function groups(columns: readonly StripColumn[]) {
  const out: { title: string; columns: StripColumn[] }[] = [];
  for (const column of columns) {
    const title = column.backup
      ? L.backupScenes
      : (column.section ?? GRID_LABELS.ungrouped);
    const last = out.at(-1);
    if (last && last.title === title) last.columns.push(column);
    else out.push({ title, columns: [column] });
  }
  return out;
}

export function StorylineGrid({
  storyline,
  picked,
  onPick,
  picture,
  edit,
}: {
  storyline: Storyline;
  picked: SceneKey | null;
  onPick(key: SceneKey): void;
  picture?: ScenePicture;
  edit: GridEdit;
}) {
  const order = useMemo(
    () => storyline.columns.map((c) => c.key),
    [storyline.columns],
  );
  const [selected, setSelected] = useState<Set<SceneKey>>(
    () => new Set(picked ? [picked] : []),
  );
  const [anchor, setAnchor] = useState<SceneKey | null>(picked);
  const dragged = useRef<SceneKey | null>(null);
  const [over, setOver] = useState<SceneKey | null>(null);
  const shown = [...selected].filter((key) => order.includes(key));
  const bulk = (action: BulkAction) => {
    edit.onBulk(action, shown);
    if (action === "delete") setSelected(new Set());
  };

  return (
    <div data-slot="storyline-grid" className="flex min-w-0 flex-col gap-4">
      <div
        role="toolbar"
        aria-label={GRID_LABELS.grid}
        className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-border bg-card px-3 py-2"
      >
        <span
          data-explore-edit="grid-count"
          aria-live="polite"
          className="mr-2 text-caption font-semibold"
        >
          {shown.length ? GRID_LABELS.selected(shown.length) : GRID_LABELS.help}
        </span>
        {shown.length ? (
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-explore-edit="bulk-off"
              onClick={() => bulk("off")}
              className="text-caption"
            >
              <EyeOff aria-hidden="true" />
              {GRID_LABELS.off}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-explore-edit="bulk-stop"
              onClick={() => bulk("stop")}
              className="text-caption"
            >
              <Plus aria-hidden="true" />
              {GRID_LABELS.stop}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-explore-edit="bulk-delete"
              onClick={() => bulk("delete")}
              className="text-caption text-destructive"
            >
              <Trash2 aria-hidden="true" />
              {GRID_LABELS.delete}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              data-explore-edit="bulk-clear"
              onClick={() => setSelected(new Set())}
              className="text-caption"
            >
              <X aria-hidden="true" />
              {GRID_LABELS.clear}
            </Button>
          </>
        ) : null}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          data-explore-edit="arrange"
          onClick={edit.onArrangeInMap}
          className="ml-auto text-caption"
        >
          <MapIcon aria-hidden="true" />
          {GRID_LABELS.map}
        </Button>
      </div>
      {groups(storyline.columns).map((group) => (
        <section key={group.title} className="flex min-w-0 flex-col gap-2">
          <h3 className="text-meta font-semibold text-muted-foreground uppercase">
            {group.title}
          </h3>
          <ul className="m-0 grid list-none grid-cols-2 gap-3 p-0 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8">
            {group.columns.map((column) => {
              const title = column.title ?? EXPLORE_LABELS.restricted;
              const isSelected = selected.has(column.key);
              return (
                <li
                  key={column.key}
                  data-slot="storyline-grid-scene"
                  data-scene={column.key}
                  data-over={over === column.key ? "" : undefined}
                  draggable={canDrag(storyline, column)}
                  onDragStart={(event) => {
                    dragged.current = column.key;
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", column.key);
                  }}
                  onDragOver={(event) => {
                    if (!dragged.current) return;
                    event.preventDefault();
                    setOver(column.key);
                  }}
                  onDragLeave={() => setOver(null)}
                  onDrop={(event) => {
                    event.preventDefault();
                    const from = dragged.current;
                    dragged.current = null;
                    setOver(null);
                    if (from && from !== column.key)
                      edit.onDrop(from, column.key);
                  }}
                  onDragEnd={() => {
                    dragged.current = null;
                    setOver(null);
                  }}
                  className="min-w-0 rounded-md data-[over]:bg-muted"
                >
                  <button
                    type="button"
                    data-explore-edit="grid-scene"
                    data-scene={column.key}
                    aria-pressed={isSelected}
                    aria-label={title}
                    onClick={(event) => {
                      const next = nextSelection(
                        order,
                        selected,
                        anchor,
                        column.key,
                        {
                          shift: event.shiftKey,
                          toggle: event.metaKey || event.ctrlKey,
                        },
                      );
                      setSelected(next.selected);
                      setAnchor(next.anchor);
                      onPick(column.key);
                    }}
                    className={
                      "flex w-full min-w-0 flex-col gap-1 rounded-md p-1 text-left focus-ring " +
                      (isSelected
                        ? "bg-muted ring-2 ring-foreground"
                        : "ring-1 ring-border")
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
                      className="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-sm bg-muted [&_svg]:size-4 [&_.line-clamp-3]:sr-only"
                    />
                    <span className="flex min-w-0 items-baseline gap-1.5">
                      <span className="shrink-0 font-mono text-meta text-muted-foreground tabular-nums">
                        {column.number ??
                          (column.backup ? L.backup : L.offRoute)}
                      </span>
                      <span className="line-clamp-2 text-caption break-words">
                        {title}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
