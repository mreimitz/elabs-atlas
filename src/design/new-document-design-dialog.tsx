import { useId, useState, type FormEvent } from "react";
import {
  Dialog,
  Input,
  Label,
  Text,
  toast,
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@elabs-ai/components-ui";
import { isManagedApiError, managedErrorMessage } from "../managed/client";
import { managedClient } from "../managed/store";
import { navigate } from "../routes/use-hash";
import { DialogShell } from "../shell/dialog-shell";
import { THEME_NAME_MAX, themeIdFromName } from "./new-theme-id";

export const NEW_DOCUMENT_DESIGN_LABELS = {
  title: "New document design",
  description:
    "A new document design uses the Base theme and your chosen page layout. It stays a draft in your Personal area until you send it for review.",
  name: "Name",
  placeholder: "For example, Spring campaign",
  id: "Design id",
  idHelp: "Documents name the design by this id. It cannot change later.",
  noId: "Start the name with a letter.",
  start: "Start design",
  starting: "Starting design…",
  cancel: "Cancel",
  close: "Close",
  /** The taken id's sentence around the id (shown in code type between the two parts). */
  takenBefore: "Another document design already uses the id ",
  takenAfter: ". Choose another name.",
  taken: (id: string) =>
    `${NEW_DOCUMENT_DESIGN_LABELS.takenBefore}${id}${NEW_DOCUMENT_DESIGN_LABELS.takenAfter}`,
  refused:
    "You can no longer start a document design here. Nothing was created.",
  started: "Document design draft started. Send it for review to publish it.",
} as const;

/** A refused start: its sentence, and the id when the refusal is that another document design has it. */
export interface NewDocumentDesignRefusal {
  text: string;
  takenId: string | null;
}

/**
 * Names a taken id or lost permission plainly; other failures use the shared message.
 */
export function newDocumentDesignRefusal(
  caught: unknown,
  id: string,
): NewDocumentDesignRefusal {
  if (isManagedApiError(caught)) {
    if (caught.status === 409)
      return caught.message &&
        !/^Another document design already uses/.test(caught.message)
        ? { text: caught.message, takenId: null }
        : { text: NEW_DOCUMENT_DESIGN_LABELS.taken(id), takenId: id };
    if (caught.status === 403 || caught.status === 404)
      return { text: NEW_DOCUMENT_DESIGN_LABELS.refused, takenId: null };
  }
  return { text: managedErrorMessage(caught), takenId: null };
}

/** The sentence of `newDocumentDesignRefusal`. */
export function newDocumentDesignError(caught: unknown, id: string): string {
  return newDocumentDesignRefusal(caught, id).text;
}

export function NewDocumentDesignDialog({
  open,
  onClose,
  onCloseAutoFocus,
}: {
  open: boolean;
  onClose: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      {open ? (
        <NewDocumentDesignBody
          onClose={onClose}
          onCloseAutoFocus={onCloseAutoFocus}
        />
      ) : null}
    </Dialog>
  );
}

function NewDocumentDesignBody({
  onClose,
  onCloseAutoFocus,
}: {
  onClose: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const id = useId();
  const [name, setName] = useState("");
  const [family, setFamily] = useState<"plain" | "whitepaper" | "basic">(
    "plain",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<NewDocumentDesignRefusal | null>(null);
  const label = name.trim();
  const designId = themeIdFromName(label);
  const ready = label.length > 0 && designId.length > 0;
  const start = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    managedClient()
      .createDesignDraft({
        newDocumentDesign: { name: designId, label, family },
      })
      .then(
        (draft) => {
          toast.success(NEW_DOCUMENT_DESIGN_LABELS.started);
          onClose();
          navigate({ kind: "managed", view: "document", id: draft.id });
        },
        (caught: unknown) => {
          setBusy(false);
          setError(newDocumentDesignRefusal(caught, designId));
        },
      );
  };
  return (
    <DialogShell
      data-dialog="new-document-design"
      size="sm"
      title={NEW_DOCUMENT_DESIGN_LABELS.title}
      description={NEW_DOCUMENT_DESIGN_LABELS.description}
      closeLabel={NEW_DOCUMENT_DESIGN_LABELS.close}
      bodyClassName="flex flex-col gap-4"
      onSubmit={start}
      onCloseAutoFocus={onCloseAutoFocus}
      secondary={{ label: NEW_DOCUMENT_DESIGN_LABELS.cancel }}
      primary={{
        label: busy
          ? NEW_DOCUMENT_DESIGN_LABELS.starting
          : NEW_DOCUMENT_DESIGN_LABELS.start,
        busy,
        disabled: !ready || busy,
        slot: "new-document-design-start",
      }}
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <Label htmlFor={`${id}-name`}>{NEW_DOCUMENT_DESIGN_LABELS.name}</Label>
        <Input
          id={`${id}-name`}
          data-slot="new-document-design-name"
          value={name}
          maxLength={THEME_NAME_MAX}
          autoComplete="off"
          placeholder={NEW_DOCUMENT_DESIGN_LABELS.placeholder}
          aria-describedby={`${id}-id ${error ? `${id}-refused` : `${id}-help`}`}
          aria-invalid={error ? true : undefined}
          onChange={(event) => {
            setName(event.target.value);
            setError(null);
          }}
        />
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <Label htmlFor={`${id}-family`}>Page layout</Label>
        <Select
          value={family}
          onValueChange={(value) => {
            if (
              value === "plain" ||
              value === "whitepaper" ||
              value === "basic"
            )
              setFamily(value);
          }}
        >
          <SelectTrigger
            id={`${id}-family`}
            data-slot="new-document-design-family"
            className="w-full"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="plain">Plain</SelectItem>
            <SelectItem value="whitepaper">Whitepaper</SelectItem>
            <SelectItem value="basic">Basic</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <div
          id={`${id}-id`}
          data-slot="new-document-design-id"
          aria-live="polite"
        >
          <Text variant="meta" tone="muted">
            {NEW_DOCUMENT_DESIGN_LABELS.id}:{" "}
            {designId ? (
              <code
                className="font-mono text-foreground"
                data-slot="new-document-design-id-value"
              >
                {designId}
              </code>
            ) : label ? (
              <span data-slot="new-document-design-no-id">
                {NEW_DOCUMENT_DESIGN_LABELS.noId}
              </span>
            ) : (
              "—"
            )}
          </Text>
        </div>
        {/* The help and a refusal share one place, so a refusal never grows the dialog (it is
            centred, and would move): the one not shown keeps its height. */}
        <div className="grid min-w-0 [&>*]:col-start-1 [&>*]:row-start-1">
          <Text
            id={`${id}-help`}
            variant="meta"
            tone="muted"
            className={error ? "invisible" : undefined}
            aria-hidden={error ? true : undefined}
          >
            {NEW_DOCUMENT_DESIGN_LABELS.idHelp}
          </Text>
          {error ? (
            <p
              id={`${id}-refused`}
              role="alert"
              className="text-meta text-destructive-text"
              data-slot="new-document-design-refused"
            >
              {error.takenId ? (
                <>
                  {NEW_DOCUMENT_DESIGN_LABELS.takenBefore}
                  {/* leading-none: the code face's taller line would add a pixel to the line. */}
                  <code className="font-mono leading-none text-foreground">
                    {error.takenId}
                  </code>
                  {NEW_DOCUMENT_DESIGN_LABELS.takenAfter}
                </>
              ) : (
                error.text
              )}
            </p>
          ) : null}
        </div>
      </div>
    </DialogShell>
  );
}
