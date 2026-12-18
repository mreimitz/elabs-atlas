import { Button, Input } from "@elabs-ai/components-ui";
import { Trash2 } from "lucide-react";
import { useId, useState, useSyncExternalStore } from "react";
import type {
  Rect,
  WhiteboardBoard,
  WhiteboardGuide,
  WhiteboardObject,
} from "../../spec/whiteboard-source.mjs";
import { parseGeometryValue, type GeometryField } from "./editor-precision";
import type { EditorController } from "./editor-controller";
import { EDITOR_LABELS as labels } from "./editor-labels";
import { PartUsedIn } from "./part-uses-view";
import { StrokeControls } from "./editor-stroke-controls";

const fields = ["x", "y", "w", "h"] as const;

function GeometryInput({
  field,
  label,
  value,
  commit,
}: {
  /** What the value is: a size refuses 0. */
  field: GeometryField | "gap";
  label: string;
  value: number;
  commit: (text: string) => boolean;
}) {
  const [draft, edit] = useState<string | null>(null);
  const [invalid, markInvalid] = useState(false);
  const error = useId();
  const reset = () => {
    edit(null);
    markInvalid(false);
  };
  const submit = (next: string) => {
    markInvalid(!commit(next));
    edit(null);
  };
  return (
    <label className="min-w-0 text-xs font-medium">
      {label}
      <Input
        value={draft ?? String(value)}
        type="text"
        inputMode="decimal"
        data-geometry-field={field}
        className="mt-1 h-8 text-right tabular-nums"
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? error : undefined}
        onChange={(event) => {
          edit(event.target.value);
          markInvalid(false);
        }}
        onBlur={() => {
          if (draft !== null) submit(draft);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            submit(event.currentTarget.value);
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            reset();
          } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            const current =
              parseGeometryValue(
                event.currentTarget.value,
                field === "gap" ? "x" : field,
              ) ?? value;
            const direction = event.key === "ArrowUp" ? 1 : -1;
            submit(
              String(
                Math.round(
                  (current + direction * (event.shiftKey ? 8 : 1)) * 100,
                ) / 100,
              ),
            );
          }
        }}
      />
      {invalid && (
        <span id={error} className="mt-1 block text-destructive">
          {labels.geometryInvalid}
        </span>
      )}
    </label>
  );
}

export function EditorProperties({
  controller,
  selected,
  boardStyle,
  guides,
  focusCanvas,
}: {
  controller: EditorController;
  selected: WhiteboardObject | undefined;
  boardStyle?: WhiteboardBoard["style"];
  guides?: readonly WhiteboardGuide[];
  focusCanvas: () => void;
}) {
  if (boardStyle)
    return (
      <section
        data-slot="whiteboard-properties"
        className="shrink-0 border-t px-3 pt-3 pb-4"
      >
        <h3 className="mb-2 text-sm font-semibold">{labels.properties}</h3>
        <StrokeControls
          {...boardStyle}
          set={(field, value) => controller.setBoardStroke(field, value)}
        />
        {guides?.length ? (
          <GuideList
            controller={controller}
            guides={guides}
            focusCanvas={focusCanvas}
          />
        ) : null}
      </section>
    );
  if (!selected || selected.locked || !("box" in selected)) return null;
  const box: Rect = selected.box;
  const layout = selected.type === "layout" ? selected : null;
  return (
    <section
      data-slot="whiteboard-properties"
      className="shrink-0 border-t px-3 pt-3 pb-4"
    >
      <h3 className="mb-2 text-sm font-semibold">
        {layout ? labels.layouts[layout.layout] : labels.properties}
      </h3>
      <div className="grid grid-cols-2 gap-x-2 gap-y-3">
        {fields.map((field) => (
          <GeometryInput
            key={`${selected.id}:${field}`}
            field={field}
            label={labels.geometryFields[field]}
            value={box[field]}
            commit={(text) =>
              controller.setGeometryValue(selected.id, field, text)
            }
          />
        ))}
        {layout?.columns ? (
          <GeometryInput
            key={`${layout.id}:gap`}
            field="gap"
            label={labels.layoutGap}
            value={layout.gap ?? 0}
            commit={(text) => controller.setLayoutGap(layout.id, text)}
          />
        ) : null}
      </div>
      {layout || selected.type === "frame" ? (
        <PartUsedIn part={`${selected.type}:${selected.id}`} />
      ) : null}
      {layout ? (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          data-slot="whiteboard-remove-layout-button"
          className="mt-3"
          onClick={() => {
            focusCanvas();
            controller.askRemoveLayout(layout.id);
          }}
        >
          {labels.layoutRemove}
        </Button>
      ) : null}
    </section>
  );
}

function GuideList({
  controller,
  guides,
  focusCanvas,
}: {
  controller: EditorController;
  guides: readonly WhiteboardGuide[];
  focusCanvas: () => void;
}) {
  const { store } = controller;
  const selected = useSyncExternalStore(
    store.subscribeOverlay,
    store.getGuideSelection,
  );
  return (
    <section
      aria-label={labels.guides}
      data-slot="whiteboard-guide-list"
      className="mt-3 border-t pt-3"
    >
      <h4 className="text-xs font-medium">{labels.guides}</h4>
      <ul className="mt-1 max-h-36 overflow-y-auto">
        {guides.map(({ id, axis, at }) => {
          const coordinate = labels.guideCoordinate(axis, at);
          return (
            <li key={id} className="flex items-center justify-between">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-pressed={selected === id}
                className="tabular-nums"
                onClick={() => controller.pickGuide(id)}
              >
                {coordinate}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={labels.guideRemove(coordinate)}
                onClick={(event) => {
                  // Restore focus within the list when the focused remove button disappears.
                  const row = event.currentTarget.closest("li");
                  const next =
                    row?.nextElementSibling ?? row?.previousElementSibling;
                  if (!controller.removeRulerGuide(id)) return;
                  const button = next?.querySelector("button");
                  if (button) button.focus();
                  else focusCanvas();
                }}
              >
                <Trash2 aria-hidden="true" />
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
