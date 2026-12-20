/**
 * The dialog that starts a brand-new design: "New theme" (DG-327), "New document design" and "New
 * story design" (DG-548) differ in their words, in what they ask besides the name, and in what
 * they send. The draft lands in the person's Personal area; its approval publishes a new design
 * and changes no other. The server decides again who may start one and refuses a taken id.
 */
import { useState, type FormEvent, type ReactNode } from "react";
import { Dialog, toast } from "@elabs-ai/components-ui";
import type { DesignDraft } from "../managed/guards";
import { navigate } from "../routes/use-hash";
import { DialogShell } from "../shell/dialog-shell";
import {
  DesignNameField,
  designNameRefusal,
  typedDesignName,
  type DesignNameRefusal,
} from "./design-start-fields";

export interface NewDesignLabels {
  title: string;
  description: string;
  name: string;
  placeholder: string;
  id: string;
  idHelp: string;
  start: string;
  starting: string;
  cancel: string;
  close: string;
  refused: string;
  started: string;
}

export interface NewDesignDialogProps {
  open: boolean;
  onClose: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}

interface NewDesignBodyProps extends Omit<NewDesignDialogProps, "open"> {
  /** The dialog's name and the prefix of its slots. */
  slot: string;
  labels: NewDesignLabels;
  /** What the design is called in a sentence. */
  noun: string;
  create: (design: { name: string; label: string }) => Promise<DesignDraft>;
  /** DG-611: runs after the draft is made, before the dialog closes; may throw to stay open. */
  onCreated?: (draft: DesignDraft) => Promise<void> | void;
  /**
   * DG-609: the one-off result when this start has more to say than `labels.started` (an
   * import's report); the toast then shows it in place of that sentence.
   */
  started?: (draft: DesignDraft) => { title: string; description?: string };
  /** DG-609: the start cannot go yet (an import with no usable file). */
  blocked?: boolean;
  /** Asked above and below the name. */
  before?: ReactNode;
  after?: ReactNode;
}

/** Mounts `children` only while open, so every opening starts empty. */
export function NewDesignDialog({
  open,
  onClose,
  children,
}: Pick<NewDesignDialogProps, "open" | "onClose"> & { children: ReactNode }) {
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      {open ? children : null}
    </Dialog>
  );
}

export function NewDesignBody({
  onClose,
  onCloseAutoFocus,
  slot,
  labels,
  noun,
  create,
  onCreated,
  started,
  blocked,
  before,
  after,
}: NewDesignBodyProps) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<DesignNameRefusal | null>(null);
  const design = typedDesignName(typed);
  const start = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!design || busy) return;
    setBusy(true);
    setRefusal(null);
    create(design).then(
      async (draft) => {
        // The draft exists; a refusal of the follow-up step is the caller's to show.
        await Promise.resolve(onCreated?.(draft)).catch(() => undefined);
        const result = started?.(draft);
        if (result)
          toast.success(result.title, { description: result.description });
        else toast.success(labels.started);
        onClose();
        navigate({ kind: "managed", view: "document", id: draft.id });
      },
      (caught: unknown) => {
        setBusy(false);
        setRefusal(
          designNameRefusal(caught, design.name, {
            noun,
            refused: labels.refused,
          }),
        );
      },
    );
  };
  return (
    <DialogShell
      data-dialog={slot}
      size="sm"
      title={labels.title}
      description={labels.description}
      closeLabel={labels.close}
      bodyClassName="flex flex-col gap-4"
      onSubmit={start}
      onCloseAutoFocus={onCloseAutoFocus}
      secondary={{ label: labels.cancel }}
      primary={{
        label: busy ? labels.starting : labels.start,
        busy,
        disabled: !design || busy || blocked === true,
        slot: `${slot}-start`,
      }}
    >
      {before}
      <DesignNameField
        slot={slot}
        label={labels.name}
        idLabel={labels.id}
        help={labels.idHelp}
        placeholder={labels.placeholder}
        value={typed}
        onValue={(value) => {
          setTyped(value);
          setRefusal(null);
        }}
        refusal={refusal}
      />
      {after}
    </DialogShell>
  );
}
