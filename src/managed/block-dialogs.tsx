/**
 * DG-165 part 3b: the dialogs a document's Blocks share wherever they are listed (the sidebar,
 * the explorer's document card, the block page and the insert dialog): New block (a title and a
 * kind, starting from the kind's starter definition), Rename and Delete. The server decides
 * every write; a refusal stays in the dialog (a taken title, a full Blocks, and on Delete the
 * 409 `block-in-use` sentence while the document's saved text still shows the block).
 *
 * DG-165 part 6: New block offers a diagram view too. It has no starter: the person chooses its
 * diagram or component with the reference picker (only documents they can read are listed), and
 * may name a lens and one of that diagram's story steps; its definition is written from them.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  Label,
  RadioGroup,
  RadioGroupItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Text,
} from "@elabs-ai/components-ui";
import { createFragmentSource, type FragmentItem } from "./authoring/fragments";
import { diagramViewDefinition } from "./block-form-model";
import { ReferencePickerDialog } from "./reference-picker/reference-picker-dialog";
import { DialogShell } from "../shell/dialog-shell";
import { managedErrorMessage } from "./client";
import { NameDialog } from "./name-dialog";
import { blocksActions } from "./blocks-store";
import type { BlockSaved, BlockSummary } from "./document-blocks";
import {
  BLOCK_KIND_LABELS,
  NEW_BLOCK_KINDS,
  starterDefinition,
  type NewBlockKind,
} from "./block-page-model";
import { forgetDocumentBlock } from "./figures/document-block";
import { managedClient } from "./store";

export const BLOCK_DIALOG_LABELS = {
  newTitle: "New block",
  newDescription:
    "A block is a table or other piece kept in this document's Blocks. It starts from an example you then edit. A chart is made with Insert › Chart.",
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
  diagramLabel: "Diagram",
  chooseDiagram: "Choose…",
  changeDiagram: "Change…",
  noDiagram: "No diagram chosen yet.",
  chooseTitle: "Choose a diagram or component",
  diagramRequired: "Choose the diagram or component this view shows.",
  lensLabel: "Lens",
  lensDefault: "Default",
  lensTechnical: "Technical",
  lensVisual: "Visual",
  stepLabel: "Story step",
  stepNone: "None (the whole diagram)",
} as const;

/** The refusal New block shows when a diagram view has no diagram yet. */
class DiagramMissing extends Error {}

const NO_CHOICE = "__none";

const TITLE_MAX = 200;

export function NewBlockDialog({
  documentId,
  open,
  onOpenChange,
  onCreated,
  initialKind = "datatable",
}: {
  documentId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (block: BlockSaved) => void;
  initialKind?: NewBlockKind;
}) {
  const [kind, setKind] = useState<NewBlockKind>(initialKind);
  const [diagram, setDiagram] = useState<{ id: string; title: string } | null>(
    null,
  );
  const [lens, setLens] = useState<"technical" | "visual" | null>(null);
  const [step, setStep] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  // Submitted as a diagram view with no diagram: said beside the diagram, not at the title.
  const [diagramRefused, setDiagramRefused] = useState(false);
  const steps = useDiagramSteps(kind === "diagram-view" ? diagram?.id : null);
  useEffect(() => {
    if (!open) return;
    setKind(initialKind);
    setDiagram(null);
    setLens(null);
    setStep(null);
    setDiagramRefused(false);
  }, [open, initialKind]);
  // A diagram chosen, or another kind, ends the refusal.
  useEffect(() => {
    if (diagram || kind !== "diagram-view") setDiagramRefused(false);
  }, [diagram, kind]);
  return (
    <>
      <NameDialog
        open={open}
        onOpenChange={onOpenChange}
        title={BLOCK_DIALOG_LABELS.newTitle}
        description={BLOCK_DIALOG_LABELS.newDescription}
        label={BLOCK_DIALOG_LABELS.titleLabel}
        submitLabel={BLOCK_DIALOG_LABELS.create}
        workingLabel={BLOCK_DIALOG_LABELS.creating}
        maxLength={TITLE_MAX}
        errorMessage={(error) => {
          if (!(error instanceof DiagramMissing))
            return managedErrorMessage(error);
          setDiagramRefused(true);
          return null;
        }}
        onSubmit={async (title) => {
          let definition: string;
          if (kind === "diagram-view") {
            if (!diagram) throw new DiagramMissing();
            definition = diagramViewDefinition({
              documentId: diagram.id,
              ...(lens ? { lens } : {}),
              ...(step ? { step } : {}),
            });
          } else definition = starterDefinition(kind);
          const { value } = await blocksActions.write(documentId, () =>
            managedClient().createBlock(documentId, {
              kind,
              title,
              definition,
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
            onValueChange={(next) => setKind(next as NewBlockKind)}
            className="grid grid-cols-1 gap-2 sm:grid-cols-2"
          >
            {NEW_BLOCK_KINDS.map((option) => (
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
        {kind === "diagram-view" ? (
          <div
            className="flex flex-col gap-4"
            data-slot="new-block-diagram-view"
          >
            <div className="flex flex-col gap-2">
              <Label id="new-block-diagram">
                {BLOCK_DIALOG_LABELS.diagramLabel}
              </Label>
              <div className="flex min-w-0 items-center gap-2">
                <Text
                  aria-labelledby="new-block-diagram"
                  className={
                    diagram ? "min-w-0 break-words" : "text-muted-foreground"
                  }
                  data-slot="new-block-diagram"
                  data-document-id={diagram?.id ?? ""}
                >
                  {diagram ? diagram.title : BLOCK_DIALOG_LABELS.noDiagram}
                </Text>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setPicking(true)}
                  data-slot="new-block-choose-diagram"
                  aria-describedby={
                    diagramRefused
                      ? "new-block-diagram new-block-diagram-error"
                      : "new-block-diagram"
                  }
                >
                  {diagram
                    ? BLOCK_DIALOG_LABELS.changeDiagram
                    : BLOCK_DIALOG_LABELS.chooseDiagram}
                </Button>
              </div>
              {diagramRefused ? (
                <p
                  id="new-block-diagram-error"
                  role="alert"
                  className="text-meta text-destructive"
                  data-slot="new-block-diagram-error"
                >
                  {BLOCK_DIALOG_LABELS.diagramRequired}
                </p>
              ) : null}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-2">
                <Label htmlFor="new-block-lens">
                  {BLOCK_DIALOG_LABELS.lensLabel}
                </Label>
                <Select
                  value={lens ?? NO_CHOICE}
                  onValueChange={(next) =>
                    setLens(
                      next === NO_CHOICE
                        ? null
                        : (next as "technical" | "visual"),
                    )
                  }
                >
                  <SelectTrigger id="new-block-lens" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_CHOICE}>
                      {BLOCK_DIALOG_LABELS.lensDefault}
                    </SelectItem>
                    <SelectItem value="technical">
                      {BLOCK_DIALOG_LABELS.lensTechnical}
                    </SelectItem>
                    <SelectItem value="visual">
                      {BLOCK_DIALOG_LABELS.lensVisual}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="new-block-step">
                  {BLOCK_DIALOG_LABELS.stepLabel}
                </Label>
                <Select
                  value={step ?? NO_CHOICE}
                  disabled={steps.length === 0}
                  onValueChange={(next) =>
                    setStep(next === NO_CHOICE ? null : next)
                  }
                >
                  <SelectTrigger
                    id="new-block-step"
                    className="w-full"
                    data-slot="new-block-step"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_CHOICE}>
                      {BLOCK_DIALOG_LABELS.stepNone}
                    </SelectItem>
                    {steps.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.title
                          ? `${item.title} (${item.value})`
                          : item.value}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
        ) : null}
      </NameDialog>
      {/* The picker is the dialog's sibling, so its own form never submits New block's. */}
      <ReferencePickerDialog
        open={open && picking}
        selfId={documentId}
        onClose={() => setPicking(false)}
        choose={{
          kinds: ["diagram", "component"],
          title: BLOCK_DIALOG_LABELS.chooseTitle,
          onChoose: (pick) => {
            setPicking(false);
            if (pick.source !== "ws") return;
            setDiagram({ id: pick.documentId, title: pick.title });
            setStep(null);
          },
        }}
      />
    </>
  );
}

/** The chosen diagram's story steps (none while no diagram is chosen, or it has none). */
function useDiagramSteps(
  documentId: string | null | undefined,
): FragmentItem[] {
  const source = useMemo(() => createFragmentSource(managedClient()), []);
  const [found, setFound] = useState<{
    id: string;
    steps: FragmentItem[];
  } | null>(null);
  useEffect(() => {
    if (!documentId) return;
    const request = new AbortController();
    void source.items(documentId, "step", request.signal).then((steps) => {
      if (!request.signal.aborted) setFound({ id: documentId, steps });
    });
    return () => request.abort();
  }, [documentId, source]);
  return documentId && found?.id === documentId ? found.steps : [];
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
