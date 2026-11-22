/**
 * DG-165 part 3b: the dialogs a document's Blocks share wherever they are listed (the sidebar,
 * the explorer's document card, the block page and the insert dialog): New block (a title and a
 * kind, starting from the kind's starter definition), Rename and Delete. The server decides
 * every write; a refusal stays in the dialog (a taken title, a full Blocks, and on Delete the
 * 409 `block-in-use` sentence while the document's saved text still shows the block).
 */
import { useEffect, useRef, useState } from "react";
import {
  Alert,
  AlertDescription,
  Dialog,
  Label,
  RadioGroup,
  RadioGroupItem,
} from "@elabs-ai/components-ui";
import { DialogShell } from "../shell/dialog-shell";
import { managedErrorMessage } from "./client";
import { NameDialog } from "./name-dialog";
import { blocksActions } from "./blocks-store";
import type { BlockSaved, BlockSummary } from "./document-blocks";
import {
  BLOCK_KIND_LABELS,
  CREATABLE_BLOCK_KINDS,
  starterDefinition,
  type CreatableBlockKind,
} from "./block-page-model";
import { forgetDocumentBlock } from "./figures/document-block";
import { managedClient } from "./store";

export const BLOCK_DIALOG_LABELS = {
  newTitle: "New block",
  newDescription:
    "A block is a chart, table or other piece kept in this document's Blocks. It starts from an example you then edit.",
  titleLabel: "Title",
  kindLabel: "Kind",
  create: "Create block",
  creating: "Creating…",
  renameTitle: "Rename block",
  renameDescription:
    "Choose a new title. The document's text names the block by its id, so it is not changed.",
  rename: "Rename",
  renaming: "Renaming…",
  deleteTitle: (title: string) => `Delete block “${title}”?`,
  deleteDescription:
    "The block leaves this document's Blocks. Older versions of the document keep showing it.",
  delete: "Delete block",
  deleting: "Deleting…",
  cancel: "Cancel",
} as const;

const TITLE_MAX = 200;

export function NewBlockDialog({
  documentId,
  open,
  onOpenChange,
  onCreated,
  initialKind = "chart",
}: {
  documentId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (block: BlockSaved) => void;
  initialKind?: CreatableBlockKind;
}) {
  const [kind, setKind] = useState<CreatableBlockKind>(initialKind);
  useEffect(() => {
    if (open) setKind(initialKind);
  }, [open, initialKind]);
  return (
    <NameDialog
      open={open}
      onOpenChange={onOpenChange}
      title={BLOCK_DIALOG_LABELS.newTitle}
      description={BLOCK_DIALOG_LABELS.newDescription}
      label={BLOCK_DIALOG_LABELS.titleLabel}
      submitLabel={BLOCK_DIALOG_LABELS.create}
      workingLabel={BLOCK_DIALOG_LABELS.creating}
      maxLength={TITLE_MAX}
      onSubmit={async (title) => {
        const { value } = await blocksActions.write(documentId, () =>
          managedClient().createBlock(documentId, {
            kind,
            title,
            definition: starterDefinition(kind),
          }),
        );
        onCreated(value);
      }}
    >
      <div className="flex flex-col gap-2" data-slot="new-block-kind">
        <Label id="new-block-kind">{BLOCK_DIALOG_LABELS.kindLabel}</Label>
        <RadioGroup
          aria-labelledby="new-block-kind"
          value={kind}
          onValueChange={(next) => setKind(next as CreatableBlockKind)}
          className="grid grid-cols-1 gap-2 sm:grid-cols-2"
        >
          {CREATABLE_BLOCK_KINDS.map((option) => (
            <div key={option} className="flex items-center gap-2">
              <RadioGroupItem
                value={option}
                id={`new-block-kind-${option}`}
                data-block-kind-option={option}
              />
              <Label htmlFor={`new-block-kind-${option}`}>
                {BLOCK_KIND_LABELS[option]}
              </Label>
            </div>
          ))}
        </RadioGroup>
      </div>
    </NameDialog>
  );
}

/** The block's current ETag: the listing's for a writer, else read again. */
async function etagOf(documentId: string, block: BlockSummary) {
  if (block.etag) return block.etag;
  const { etag } = await managedClient().getBlock(documentId, block.id);
  if (!etag) throw new Error("The block carries no version to change.");
  return etag;
}

export function RenameBlockDialog({
  documentId,
  block,
  onClose,
  onRenamed,
}: {
  documentId: string;
  block: BlockSummary;
  onClose: () => void;
  onRenamed?: (block: BlockSummary, etag: string) => void;
}) {
  return (
    <NameDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={BLOCK_DIALOG_LABELS.renameTitle}
      description={BLOCK_DIALOG_LABELS.renameDescription}
      label={BLOCK_DIALOG_LABELS.titleLabel}
      submitLabel={BLOCK_DIALOG_LABELS.rename}
      workingLabel={BLOCK_DIALOG_LABELS.renaming}
      maxLength={TITLE_MAX}
      initialValue={block.title}
      onSubmit={async (title) => {
        const { value, etag } = await blocksActions.write(
          documentId,
          async () =>
            managedClient().renameBlock(
              documentId,
              block.id,
              title,
              await etagOf(documentId, block),
            ),
        );
        forgetDocumentBlock(documentId, block.id);
        onRenamed?.(value, etag);
      }}
    />
  );
}

export function DeleteBlockDialog({
  documentId,
  block,
  onClose,
  onDeleted,
}: {
  documentId: string;
  block: BlockSummary;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const inFlight = useRef(false);
  const confirm = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setRefusal(null);
    try {
      await blocksActions.write(documentId, async () =>
        managedClient().deleteBlock(
          documentId,
          block.id,
          await etagOf(documentId, block),
        ),
      );
      forgetDocumentBlock(documentId, block.id);
      onClose();
      onDeleted?.();
    } catch (caught) {
      setRefusal(managedErrorMessage(caught));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogShell
        variant="destructive"
        size="sm"
        data-block-delete=""
        title={BLOCK_DIALOG_LABELS.deleteTitle(block.title)}
        description={BLOCK_DIALOG_LABELS.deleteDescription}
        secondary={{ label: BLOCK_DIALOG_LABELS.cancel, disabled: pending }}
        primary={{
          label: pending
            ? BLOCK_DIALOG_LABELS.deleting
            : BLOCK_DIALOG_LABELS.delete,
          busy: pending,
          onClick: () => void confirm(),
        }}
      >
        {refusal ? (
          <Alert
            variant="destructive"
            role="alert"
            data-slot="block-delete-refusal"
          >
            <AlertDescription>{refusal}</AlertDescription>
          </Alert>
        ) : null}
      </DialogShell>
    </Dialog>
  );
}
