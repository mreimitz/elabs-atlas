/**
 * DG-536: "Add image from link". The server fetches the picture and stores a copy; this page never
 * asks the link's address. A refusal stays under the field with the link, to be put right or sent
 * again. Cancel and Escape stop a fetch in progress, and then nothing arrives.
 */
import { Dialog, Input, Label } from "@elabs-ai/components-ui";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { DialogShell } from "../../shell/dialog-shell";
import type { Point } from "../../spec/whiteboard-source.mjs";
import { EDITOR_LABELS } from "./editor-labels";
import type { ImageUploads } from "./image-uploads";

export function ImageLinkDialog({
  uploads,
  at,
  onClose,
  focusCanvas,
}: {
  uploads: Pick<ImageUploads, "fromLink">;
  /** Where the image goes (null: the view's centre). */
  at: Point | null;
  onClose: () => void;
  focusCanvas: () => void;
}) {
  const labels = EDITOR_LABELS.linkDialog;
  const id = useId();
  const [link, setLink] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const fetching = useRef<AbortController | null>(null);
  // Closed, or the board was left.
  useEffect(() => () => fetching.current?.abort(), []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (fetching.current) return;
    const stop = new AbortController();
    fetching.current = stop;
    setPending(true);
    setError(null);
    const refused = await uploads.fromLink(link.trim(), at, stop.signal);
    if (stop.signal.aborted) return;
    fetching.current = null;
    setPending(false);
    if (refused === null) onClose();
    else setError(refused);
  };
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogShell
        size="md"
        data-slot="whiteboard-image-link-dialog"
        title={labels.title}
        description={labels.note}
        onSubmit={(event) => void submit(event)}
        secondary={{ label: labels.cancel }}
        primary={{
          label: pending ? labels.adding : labels.add,
          busy: pending,
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          focusCanvas();
        }}
      >
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-link`}>{labels.field}</Label>
          <Input
            id={`${id}-link`}
            data-slot="whiteboard-image-link"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            value={link}
            aria-invalid={error !== null || undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            onChange={(event) => setLink(event.target.value)}
          />
          {error ? (
            <p
              id={`${id}-error`}
              role="alert"
              className="text-meta text-destructive"
            >
              {error}
            </p>
          ) : null}
        </div>
      </DialogShell>
    </Dialog>
  );
}
