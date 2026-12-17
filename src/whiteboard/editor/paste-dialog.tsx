/**
 * DG-536: "Paste here", for a browser that does not let the page read the clipboard. The field
 * takes the person's own paste (the keys, or the device's Paste action) and nothing else of it is
 * kept: the dialog closes and the content goes where the menu was opened.
 */
import { Dialog, Textarea } from "@elabs-ai/components-ui";
import { useRef, useState } from "react";
import { DialogShell } from "../../shell/dialog-shell";
import type { BoardPaste, PasteRequest } from "./board-paste";
import { EDITOR_LABELS, menuShortcut } from "./editor-labels";

export function PasteDialog({
  paste,
  request,
  onClose,
  focusCanvas,
}: {
  paste: BoardPaste;
  /** Null while the dialog is closed. */
  request: PasteRequest | null;
  onClose: () => void;
  focusCanvas: () => void;
}) {
  // What was pasted, given to the board once the dialog has let go of the focus.
  const taken = useRef<(() => void) | null>(null);
  const labels = EDITOR_LABELS.pasteDialog;
  // The last request stays in words while the dialog fades out.
  const [shown, setShown] = useState(request);
  if (request && request !== shown) setShown(request);
  const place = !shown?.at
    ? labels.inView
    : shown.keyed
      ? labels.atPointer
      : labels.atMenu;
  const take = (files: File[], words: Record<string, string>) => {
    if (!request) return;
    const pasted = {
      files: files as unknown as FileList,
      getData: (type: string) => words[type] ?? "",
    };
    taken.current = () => {
      if (!paste.give(pasted, request, true)) paste.nothing();
    };
    onClose();
  };
  return (
    <Dialog open={request !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogShell
        variant="read-only"
        size="md"
        data-slot="whiteboard-paste-dialog"
        title={labels.title}
        description={labels.note(menuShortcut(["Mod", "V"]), place)}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          focusCanvas();
          const give = taken.current;
          taken.current = null;
          give?.();
        }}
      >
        <Textarea
          aria-label={labels.field}
          placeholder={labels.field}
          data-slot="whiteboard-paste-field"
          className="resize-none"
          rows={3}
          onPaste={(event) => {
            event.preventDefault();
            const data = event.clipboardData;
            take(Array.from(data.files), {
              "text/plain": data.getData("text/plain"),
              "text/html": data.getData("text/html"),
            });
          }}
          // A keyboard that pastes without a paste event (some on Android) only writes the words.
          onInput={(event) => {
            const { inputType } = event.nativeEvent as InputEvent;
            const { value } = event.currentTarget;
            if (inputType === "insertFromPaste" && value !== "")
              take([], { "text/plain": value });
          }}
        />
      </DialogShell>
    </Dialog>
  );
}
