/**
 * DG-327: "New theme" in the Design area's Themes page. It asks for the theme's name, shows the
 * id stories and documents will name it by, and starts a draft in the person's Personal
 * area (`theme: <id>`, `extends: base`, the name as its label). Sending that draft for review
 * proposes it into Themes; its approval publishes a new theme and leaves Base as it is. The
 * server decides again who may start a theme and refuses an id another theme already uses.
 */
import { useId, useState, type FormEvent } from "react";
import { Dialog, Input, Label, Text, toast } from "@elabs-ai/components-ui";
import { isManagedApiError, managedErrorMessage } from "../managed/client";
import { managedClient } from "../managed/store";
import { navigate } from "../routes/use-hash";
import { DialogShell } from "../shell/dialog-shell";
import { THEME_NAME_MAX, themeIdFromName } from "./new-theme-id";

export const NEW_THEME_LABELS = {
  title: "New theme",
  description:
    "A new theme starts from Base and changes only what you set. It stays a draft in your Personal area until you send it for review.",
  name: "Name",
  placeholder: "For example, Spring campaign",
  id: "Theme id",
  idHelp:
    "Stories and documents name the theme by this id. It cannot change later.",
  noId: "Start the name with a letter.",
  start: "Start theme",
  starting: "Starting theme…",
  cancel: "Cancel",
  close: "Close",
  /** The taken id's sentence around the id (shown in code type between the two parts). */
  takenBefore: "Another theme already uses the id ",
  takenAfter: ". Choose another name.",
  taken: (id: string) =>
    `${NEW_THEME_LABELS.takenBefore}${id}${NEW_THEME_LABELS.takenAfter}`,
  refused: "You can no longer start a theme here. Nothing was created.",
  started: "Theme draft started. Send it for review to publish it.",
} as const;

/** A refused start: its sentence, and the id when the refusal is that another theme has it. */
export interface NewThemeRefusal {
  text: string;
  takenId: string | null;
}

/**
 * What a refused start says: a taken id named as the id (critic round 2: the server's sentence
 * calls it a name), the server's own sentence for an id only a shipped theme may have (base,
 * the pack's), a plain refusal when the person may no longer start themes, and otherwise the shared
 * message for an outage or a lost connection.
 */
export function newThemeRefusal(caught: unknown, id: string): NewThemeRefusal {
  if (isManagedApiError(caught)) {
    if (caught.status === 409)
      return caught.message &&
        !/^Another theme already uses/.test(caught.message)
        ? { text: caught.message, takenId: null }
        : { text: NEW_THEME_LABELS.taken(id), takenId: id };
    if (caught.status === 403 || caught.status === 404)
      return { text: NEW_THEME_LABELS.refused, takenId: null };
  }
  return { text: managedErrorMessage(caught), takenId: null };
}

/** The sentence of `newThemeRefusal`. */
export function newThemeError(caught: unknown, id: string): string {
  return newThemeRefusal(caught, id).text;
}

export function NewThemeDialog({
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
        <NewThemeBody onClose={onClose} onCloseAutoFocus={onCloseAutoFocus} />
      ) : null}
    </Dialog>
  );
}

function NewThemeBody({
  onClose,
  onCloseAutoFocus,
}: {
  onClose: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const id = useId();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<NewThemeRefusal | null>(null);
  const label = name.trim();
  const themeId = themeIdFromName(label);
  const ready = label.length > 0 && themeId.length > 0;
  const start = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    managedClient()
      .createDesignDraft({ newTheme: { name: themeId, label } })
      .then(
        (draft) => {
          toast.success(NEW_THEME_LABELS.started);
          onClose();
          navigate({ kind: "managed", view: "document", id: draft.id });
        },
        (caught: unknown) => {
          setBusy(false);
          setError(newThemeRefusal(caught, themeId));
        },
      );
  };
  return (
    <DialogShell
      data-dialog="new-theme"
      size="sm"
      title={NEW_THEME_LABELS.title}
      description={NEW_THEME_LABELS.description}
      closeLabel={NEW_THEME_LABELS.close}
      bodyClassName="flex flex-col gap-4"
      onSubmit={start}
      onCloseAutoFocus={onCloseAutoFocus}
      secondary={{ label: NEW_THEME_LABELS.cancel }}
      primary={{
        label: busy ? NEW_THEME_LABELS.starting : NEW_THEME_LABELS.start,
        busy,
        disabled: !ready || busy,
        slot: "new-theme-start",
      }}
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <Label htmlFor={`${id}-name`}>{NEW_THEME_LABELS.name}</Label>
        <Input
          id={`${id}-name`}
          data-slot="new-theme-name"
          value={name}
          maxLength={THEME_NAME_MAX}
          autoComplete="off"
          placeholder={NEW_THEME_LABELS.placeholder}
          aria-describedby={`${id}-id ${error ? `${id}-refused` : `${id}-help`}`}
          aria-invalid={error ? true : undefined}
          onChange={(event) => {
            setName(event.target.value);
            setError(null);
          }}
        />
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <div id={`${id}-id`} data-slot="new-theme-id" aria-live="polite">
          <Text variant="meta" tone="muted">
            {NEW_THEME_LABELS.id}:{" "}
            {themeId ? (
              <code
                className="font-mono text-foreground"
                data-slot="new-theme-id-value"
              >
                {themeId}
              </code>
            ) : label ? (
              <span data-slot="new-theme-no-id">{NEW_THEME_LABELS.noId}</span>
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
            {NEW_THEME_LABELS.idHelp}
          </Text>
          {error ? (
            <p
              id={`${id}-refused`}
              role="alert"
              className="text-meta text-destructive-text"
              data-slot="new-theme-refused"
            >
              {error.takenId ? (
                <>
                  {NEW_THEME_LABELS.takenBefore}
                  {/* leading-none: the code face's taller line would add a pixel to the line. */}
                  <code className="font-mono leading-none text-foreground">
                    {error.takenId}
                  </code>
                  {NEW_THEME_LABELS.takenAfter}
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
