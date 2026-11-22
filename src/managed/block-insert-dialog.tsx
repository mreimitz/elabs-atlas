/**
 * DG-165 part 3b: Insert → Block…, in the visual editor and the source pane alike. It lists the
 * document's live blocks (kind icon, title, kind); Insert writes `::block{ref="blk/<id>"}` at the
 * caret through the caller's `onInsert`. "New block…" creates one (title and kind, from the
 * kind's starter definition) and inserts it at once. The writes are the server's: a refused
 * create stays in its dialog.
 */
import { useEffect, useState } from "react";
import {
  Dialog,
  Label,
  RadioGroup,
  RadioGroupItem,
  Text,
} from "@elabs-ai/components-ui";
import { DialogShell } from "../shell/dialog-shell";
import { NAV_LABELS } from "./nav-labels";
import { blocksActions, useDocumentBlocks } from "./blocks-store";
import { NewBlockDialog } from "./block-dialogs";
import { blockRows } from "./block-page-model";
import { BLOCK_KIND_ICONS, SIDEBAR_BLOCKS_LABELS } from "./sidebar-blocks";

export const BLOCK_INSERT_LABELS = {
  title: "Insert a block",
  description:
    "Choose one of this document's blocks, or make a new one. The text names it by its id; edit the block itself on its own page.",
  list: "Blocks of this document",
  insert: "Insert block",
  newBlock: "New block…",
  cancel: "Cancel",
} as const;

export function BlockInsertDialog({
  documentId,
  open,
  onClose,
  onInsert,
}: {
  documentId: string;
  open: boolean;
  onClose: () => void;
  /** Writes the block's directive at the caret the dialog was opened for. */
  onInsert: (blockId: string) => void;
}) {
  const state = useDocumentBlocks(documentId);
  const [chosen, setChosen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    if (!open) return;
    setChosen(null);
    void blocksActions.load(documentId);
  }, [open, documentId]);
  const listing = state.listing;
  const rows = listing ? blockRows(documentId, listing.blocks) : [];
  const insert = (blockId: string) => {
    onInsert(blockId);
    onClose();
  };
  return (
    <>
      <Dialog
        open={open && !creating}
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
      >
        <DialogShell
          size="md"
          data-slot="block-insert"
          title={BLOCK_INSERT_LABELS.title}
          description={BLOCK_INSERT_LABELS.description}
          secondary={{ label: BLOCK_INSERT_LABELS.cancel }}
          actions={
            listing?.canWrite
              ? [
                  {
                    label: BLOCK_INSERT_LABELS.newBlock,
                    slot: "block-insert-new",
                    onClick: () => setCreating(true),
                  },
                ]
              : []
          }
          primary={{
            label: BLOCK_INSERT_LABELS.insert,
            slot: "block-insert-submit",
            disabled: chosen === null,
          }}
          onSubmit={(event) => {
            event.preventDefault();
            if (chosen) insert(chosen);
          }}
        >
          {!listing && state.status === "error" ? (
            <Text role="alert" variant="body" tone="muted">
              {state.error}
            </Text>
          ) : !listing ? (
            <Text role="status" variant="body" tone="muted">
              {NAV_LABELS.loading}
            </Text>
          ) : rows.length === 0 ? (
            <Text variant="body" tone="muted">
              {SIDEBAR_BLOCKS_LABELS.empty}
            </Text>
          ) : (
            <RadioGroup
              aria-label={BLOCK_INSERT_LABELS.list}
              value={chosen ?? ""}
              onValueChange={setChosen}
              className="flex flex-col gap-1"
            >
              {rows.map((row) => {
                const Icon = BLOCK_KIND_ICONS[row.kind];
                const id = `block-insert-${row.id}`;
                return (
                  <div
                    key={row.id}
                    data-block-choice={row.id}
                    className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-accent"
                    onDoubleClick={() => insert(row.id)}
                  >
                    <RadioGroupItem value={row.id} id={id} />
                    <Icon
                      aria-hidden="true"
                      className="size-4 shrink-0 text-muted-foreground"
                    />
                    <Label
                      htmlFor={id}
                      className="min-w-0 flex-1 truncate font-normal"
                    >
                      {row.title}
                    </Label>
                    <Text as="span" variant="meta" tone="muted">
                      {row.kindLabel}
                    </Text>
                  </div>
                );
              })}
            </RadioGroup>
          )}
        </DialogShell>
      </Dialog>
      {creating ? (
        <NewBlockDialog
          documentId={documentId}
          open
          onOpenChange={(next) => {
            if (!next) setCreating(false);
          }}
          onCreated={(block) => {
            setCreating(false);
            insert(block.id);
          }}
        />
      ) : null}
    </>
  );
}
