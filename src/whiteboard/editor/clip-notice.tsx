/**
 * DG-542: after a paste of copied objects that left something out, a note over the board says
 * how many things were not copied; "Details" lists what kinds, and Close takes the note away. A
 * new paste replaces it.
 */
import { Button } from "@elabs-ai/components-ui";
import { X } from "lucide-react";
import { useId, useState, useSyncExternalStore } from "react";
import type { ClipNotice } from "./board-clip";
import { NOTE } from "./board-note";
import { EDITOR_LABELS } from "./editor-labels";

/** The notice of the last paste, outside React so the canvas does not render for it. */
export interface ClipNoticeBox {
  get(): ClipNotice | null;
  set(notice: ClipNotice | null): void;
  subscribe(listener: () => void): () => void;
}

export function createClipNoticeBox(): ClipNoticeBox {
  let notice: ClipNotice | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => notice,
    set(next) {
      notice = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export function ClipNoticeView({
  box,
  focusCanvas,
}: {
  box: ClipNoticeBox;
  focusCanvas: () => void;
}) {
  const notice = useSyncExternalStore(box.subscribe, box.get);
  const [open, setOpen] = useState<ClipNotice | null>(null);
  const list = useId();
  if (!notice) return null;
  const labels = EDITOR_LABELS.clipNotice;
  const shown = open === notice;
  return (
    <div
      data-slot="whiteboard-clip-notice"
      role="status"
      className={`${NOTE} pointer-events-auto flex flex-col gap-1`}
    >
      <div className="flex items-center gap-2">
        <span>{labels.count(notice.count)}</span>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="h-7"
          aria-expanded={shown}
          aria-controls={shown ? list : undefined}
          data-slot="whiteboard-clip-notice-details"
          onClick={() => setOpen(shown ? null : notice)}
        >
          {labels.details}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7"
          aria-label={labels.close}
          title={labels.close}
          data-slot="whiteboard-clip-notice-close"
          onClick={() => {
            box.set(null);
            focusCanvas();
          }}
        >
          <X aria-hidden />
        </Button>
      </div>
      {shown ? (
        <ul id={list} className="list-disc pl-4">
          {notice.lines.map(({ kind, count }) => (
            <li key={kind} data-kind={kind}>
              {labels[kind]}
              {count > 1 ? ` (${count})` : ""}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
