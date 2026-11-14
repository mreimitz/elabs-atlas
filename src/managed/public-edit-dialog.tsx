/**
 * DG-315 — the question an author of a Public item answers each time they start editing it, and
 * the strip that stays while they edit it live (`public-edit.ts` decides; the document page
 * draws both). The dialog is the shared `DialogShell` with a radio group; the strip has the
 * page's banner shape (`ConflictBanner`, `EditingBanner`).
 */
import { useId, useState } from "react";
import { TriangleAlert } from "lucide-react";
import {
  Dialog,
  Label,
  RadioGroup,
  RadioGroupItem,
  Text,
} from "@elabs-ai/components-ui";
import { DialogShell } from "../shell/dialog-shell";
import {
  PUBLIC_EDIT_LABELS,
  usePublicEdit,
  type PublicEditChoice,
} from "./public-edit";

/**
 * "How do you want to edit?": a copy in Personal (the default) or live in Public. With nothing
 * published yet (`canCopy` false) the copy is unavailable and nothing is chosen: Continue waits
 * for the explicit "live" choice, so nothing goes live by default.
 */
export function PublicEditDialog({
  documentId,
  title,
  canCopy,
  onChoose,
  onCancel,
}: {
  documentId: string;
  title: string;
  canCopy: boolean;
  onChoose: (choice: PublicEditChoice) => void;
  onCancel: () => void;
}) {
  const open = usePublicEdit((s) => s.asking === documentId);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
      {open ? (
        <PublicEditChoices
          title={title}
          canCopy={canCopy}
          onChoose={onChoose}
        />
      ) : null}
    </Dialog>
  );
}

function PublicEditChoices({
  title,
  canCopy,
  onChoose,
}: {
  title: string;
  canCopy: boolean;
  onChoose: (choice: PublicEditChoice) => void;
}) {
  const id = useId();
  // Asked each time: it opens on the copy, or on no choice when there is nothing to copy.
  const [choice, setChoice] = useState<PublicEditChoice | null>(
    canCopy ? "copy" : null,
  );
  const option = (
    value: PublicEditChoice,
    label: string,
    hint: string,
    warning: boolean,
    disabled = false,
  ) => (
    <div className="flex items-start gap-3" data-public-edit-choice={value}>
      <RadioGroupItem
        id={`${id}-${value}`}
        value={value}
        disabled={disabled}
        aria-describedby={`${id}-${value}-hint`}
        className="mt-0.5"
      />
      <div className="flex min-w-0 flex-col gap-0.5">
        <Label htmlFor={`${id}-${value}`} className="font-medium">
          {label}
        </Label>
        <Text
          id={`${id}-${value}-hint`}
          variant="meta"
          tone={warning ? undefined : "muted"}
          className={
            warning ? "flex items-center gap-1.5 text-warning-text" : undefined
          }
        >
          {warning ? (
            <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0" />
          ) : null}
          {hint}
        </Text>
      </div>
    </div>
  );
  return (
    <DialogShell
      size="sm"
      title={PUBLIC_EDIT_LABELS.title}
      description={PUBLIC_EDIT_LABELS.description(title)}
      data-slot="public-edit-dialog"
      primary={{
        label: PUBLIC_EDIT_LABELS.confirm,
        slot: "public-edit-confirm",
        disabled: choice === null,
        onClick: () => {
          if (choice !== null) onChoose(choice);
        },
      }}
    >
      <RadioGroup
        value={choice ?? ""}
        onValueChange={(next) => setChoice(next as PublicEditChoice)}
        aria-label={PUBLIC_EDIT_LABELS.choices}
        className="flex flex-col gap-4"
      >
        {option(
          "copy",
          PUBLIC_EDIT_LABELS.copy,
          canCopy
            ? PUBLIC_EDIT_LABELS.copyHint
            : PUBLIC_EDIT_LABELS.copyUnavailable,
          false,
          !canCopy,
        )}
        {option(
          "live",
          PUBLIC_EDIT_LABELS.live,
          PUBLIC_EDIT_LABELS.liveHint,
          true,
        )}
      </RadioGroup>
    </DialogShell>
  );
}

/** While an author edits a Public item live: it is live for everyone. Calm, and it stays. */
export function PublicLiveStrip({
  held = false,
  sentence = null,
}: {
  held?: boolean;
  /** The saved text's unfinished slide, named (the server's own sentence). */
  sentence?: string | null;
}) {
  return (
    <div
      role="status"
      data-slot="public-live-strip"
      className="mx-4 mt-2 flex flex-wrap items-center gap-3 rounded-md border border-warning/50 bg-warning/10 px-3 py-2"
    >
      <TriangleAlert
        aria-hidden="true"
        className="size-4 shrink-0 text-warning-text"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <Text className="font-medium">{PUBLIC_EDIT_LABELS.liveTitle}</Text>
        <Text variant="meta" tone="muted">
          {held
            ? PUBLIC_EDIT_LABELS.liveHeld(sentence)
            : PUBLIC_EDIT_LABELS.liveDetail}
        </Text>
      </div>
    </div>
  );
}
