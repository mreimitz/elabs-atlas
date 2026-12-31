/**
 * DG-584: the dialog a table copy asks "With rows" or "Empty" in (`copy-rows.ts`). DG-591: it
 * stays open while the copy is made, and says beside "With rows" why the rows were refused.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  Dialog,
  Label,
  RadioGroup,
  RadioGroupItem,
  Text,
} from "@elabs-ai/components-ui";
import { DialogShell } from "../shell/dialog-shell";
import {
  answerCopyRows,
  COPY_ROWS_LABELS as L,
  copyRowsStore,
  type CopyRows,
} from "./copy-rows";

const CHOICES: readonly { value: CopyRows; label: string; hint: string }[] = [
  { value: "with", label: L.with, hint: L.withHint },
  { value: "empty", label: L.empty, hint: L.emptyHint },
];

function Body({
  title,
  sending,
  refused,
}: {
  title: string;
  sending: boolean;
  refused: string | null;
}) {
  const [chosen, setChosen] = useState<CopyRows>("with");
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !sending) answerCopyRows(null);
      }}
    >
      <DialogShell
        size="sm"
        data-slot="copy-rows"
        title={L.title(title)}
        description={L.description}
        secondary={{ label: L.cancel, disabled: sending }}
        primary={{
          label: sending ? L.working : L.confirm,
          slot: "copy-rows-submit",
          busy: sending,
        }}
        onSubmit={(event) => {
          event.preventDefault();
          answerCopyRows(chosen);
        }}
      >
        <RadioGroup
          aria-label={L.group}
          value={chosen}
          onValueChange={(value) => setChosen(value as CopyRows)}
          className="flex flex-col gap-1"
        >
          {CHOICES.map((choice) => (
            <div
              key={choice.value}
              data-copy-rows={choice.value}
              className="flex items-start gap-2 rounded-md px-2 py-1.5 hover:bg-accent"
            >
              <RadioGroupItem
                value={choice.value}
                id={`copy-rows-${choice.value}`}
                className="mt-0.5"
                aria-describedby={
                  choice.value === "with" && refused
                    ? "copy-rows-refused"
                    : undefined
                }
              />
              <div className="flex min-w-0 flex-1 flex-col">
                <Label
                  htmlFor={`copy-rows-${choice.value}`}
                  className="font-normal"
                >
                  {choice.label}
                </Label>
                <Text as="span" variant="meta" tone="muted">
                  {choice.hint}
                </Text>
                {choice.value === "with" && refused ? (
                  <p
                    id="copy-rows-refused"
                    role="alert"
                    className="text-sm text-destructive-text"
                  >
                    {refused}
                  </p>
                ) : null}
              </div>
            </div>
          ))}
        </RadioGroup>
      </DialogShell>
    </Dialog>
  );
}

/** Mounted once by the action host; shows while a table copy waits for its answer. */
export function CopyRowsDialog() {
  const { pending } = useSyncExternalStore(
    copyRowsStore.subscribe,
    copyRowsStore.get,
    copyRowsStore.get,
  );
  // The host going away while an ask is open cancels it: the copy stops waiting and nothing
  // is left in the store for the next mount to show.
  useEffect(() => () => answerCopyRows(null), []);
  return pending ? (
    <Body
      key={pending.serial}
      title={pending.title}
      sending={pending.sending}
      refused={pending.refused}
    />
  ) : null;
}
