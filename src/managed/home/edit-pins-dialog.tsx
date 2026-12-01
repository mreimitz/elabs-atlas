/**
 * DG-493: the Edit pins dialog. The person's pins as one list: drag a row to reorder it, or use
 * its Move up and Move down buttons (the keyboard's way, announced as the row moves), and
 * Remove takes it out. Nothing is sent until Save: it replaces the whole list in one request
 * (`pinsActions.save`); Cancel and Escape leave the pins as they were.
 */
import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Folder, GripVertical, X } from "lucide-react";
import { Dialog, IconButton, toast } from "@elabs-ai/components-ui";
import { DialogShell } from "../../shell/dialog-shell";
import { kindListIcon } from "../asset-kinds";
import type { DocumentKind, PinRow } from "../guards";
import {
  PIN_LABELS,
  movePin,
  nudgePin,
  pinKey,
  removePinAt,
} from "./pins-model";
import { pinsActions } from "./pins-store";

export function EditPinsDialog({
  items,
  onClose,
}: {
  items: readonly PinRow[];
  onClose: () => void;
}) {
  const [list, setList] = useState<PinRow[]>(() => [...items]);
  const [saving, setSaving] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const dragFrom = useRef<number | null>(null);
  // The button to give focus back to after a row moved: React moves the row's node, not its focus.
  const [refocus, setRefocus] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (refocus === null) return;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-pin-action="${CSS.escape(refocus)}"]`)
      ?.focus();
    setRefocus(null);
  }, [refocus, list]);

  const nudge = (index: number, direction: "up" | "down") => {
    const row = list[index];
    if (!row) return;
    const next = nudgePin(list, index, direction);
    setList(next);
    setRefocus(`${pinKey(row)}:${direction}`);
    setAnnouncement(
      `${row.title}, position ${next.indexOf(row) + 1} of ${next.length}`,
    );
  };

  const save = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await pinsActions.save(list);
      onClose();
    } catch {
      toast.error(PIN_LABELS.saveFailed);
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogShell
        size="md"
        data-slot="edit-pins-dialog"
        title={PIN_LABELS.dialogTitle}
        description={PIN_LABELS.dialogDescription}
        secondary={{ label: "Cancel", disabled: saving }}
        primary={{
          label: PIN_LABELS.save,
          busy: saving,
          onClick: () => void save(),
        }}
      >
        <ul ref={listRef} className="flex flex-col" data-slot="edit-pins-list">
          {list.map((row, index) => {
            const Icon =
              row.type === "folder"
                ? Folder
                : kindListIcon(row.kind as DocumentKind);
            const key = pinKey(row);
            return (
              <li
                key={key}
                draggable={!saving}
                data-pin-row={key}
                onDragStart={(event) => {
                  dragFrom.current = index;
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", key);
                }}
                onDragOver={(event) => {
                  if (dragFrom.current !== null) event.preventDefault();
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  const from = dragFrom.current;
                  dragFrom.current = null;
                  if (from !== null && from !== index) {
                    setList(movePin(list, from, index));
                    setAnnouncement(
                      `${row.title}, position ${index + 1} of ${list.length}`,
                    );
                  }
                }}
                onDragEnd={() => {
                  dragFrom.current = null;
                }}
                className="flex min-w-0 items-center gap-2 py-1.5"
              >
                <GripVertical
                  aria-hidden="true"
                  className="size-4 shrink-0 cursor-grab text-muted-foreground"
                />
                <Icon
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted-foreground"
                />
                <span className="min-w-0 flex-1 truncate text-body text-foreground">
                  {row.title}
                </span>
                <IconButton
                  icon={<ArrowUp aria-hidden="true" />}
                  label={PIN_LABELS.moveUp(row.title)}
                  variant="ghost"
                  size="icon-sm"
                  data-pin-action={`${key}:up`}
                  disabled={index === 0 || saving}
                  onClick={() => nudge(index, "up")}
                />
                <IconButton
                  icon={<ArrowDown aria-hidden="true" />}
                  label={PIN_LABELS.moveDown(row.title)}
                  variant="ghost"
                  size="icon-sm"
                  data-pin-action={`${key}:down`}
                  disabled={index === list.length - 1 || saving}
                  onClick={() => nudge(index, "down")}
                />
                <IconButton
                  icon={<X aria-hidden="true" />}
                  label={PIN_LABELS.remove(row.title)}
                  variant="ghost"
                  size="icon-sm"
                  data-pin-action={`${key}:remove`}
                  disabled={saving}
                  onClick={() => setList(removePinAt(list, index))}
                />
              </li>
            );
          })}
        </ul>
        <p role="status" aria-live="polite" className="sr-only">
          {announcement}
        </p>
      </DialogShell>
    </Dialog>
  );
}
