/**
 * DG-165 part 3b: a document's Blocks as a list, on the explorer's document card. Each live
 * block shows its kind's icon, its title (opening the block page) and its kind; a writer also
 * gets Rename… and Delete… per block and "New block…". A reader sees only what the server lists
 * for them (the blocks the current publication pins) and no write control.
 */
import { useEffect, useState } from "react";
import { MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Text,
} from "@elabs-ai/components-ui";
import { navigate } from "../routes/use-hash";
import { NAV_LABELS } from "./nav-labels";
import { blocksActions, useDocumentBlocks } from "./blocks-store";
import {
  DeleteBlockDialog,
  NewBlockDialog,
  RenameBlockDialog,
} from "./block-dialogs";
import { blockRows } from "./block-page-model";
import type { BlockSummary } from "./document-blocks";
import { BLOCK_KIND_ICONS, SIDEBAR_BLOCKS_LABELS } from "./sidebar-blocks";

export const BLOCKS_LIST_LABELS = {
  actions: (title: string) => `Actions for ${title}`,
  rename: "Rename…",
  delete: "Delete…",
} as const;

type Pending =
  | { kind: "new" }
  | { kind: "rename"; block: BlockSummary }
  | { kind: "delete"; block: BlockSummary }
  | null;

export function DocumentBlocksList({ documentId }: { documentId: string }) {
  const state = useDocumentBlocks(documentId);
  const [pending, setPending] = useState<Pending>(null);
  useEffect(() => {
    void blocksActions.load(documentId);
  }, [documentId]);
  const listing = state.listing;
  const canWrite = listing?.canWrite === true;
  const rows = listing ? blockRows(documentId, listing.blocks) : [];
  const byId = new Map(listing?.blocks.map((block) => [block.id, block]));
  return (
    <div data-slot="document-blocks" className="flex flex-col gap-2">
      {!listing && state.status === "error" ? (
        <div role="alert" className="flex flex-col items-start gap-1">
          <Text variant="meta" tone="muted">
            {state.error}
          </Text>
          <Button
            variant="link"
            size="sm"
            className="h-auto p-0"
            onClick={() => void blocksActions.load(documentId, { force: true })}
          >
            {NAV_LABELS.retry}
          </Button>
        </div>
      ) : !listing ? (
        <Text variant="meta" tone="muted" role="status">
          {NAV_LABELS.loading}
        </Text>
      ) : rows.length === 0 ? (
        <Text variant="meta" tone="muted">
          {SIDEBAR_BLOCKS_LABELS.empty}
        </Text>
      ) : (
        <ul className="flex flex-col gap-1">
          {rows.map((row) => {
            const Icon = BLOCK_KIND_ICONS[row.kind];
            const block = byId.get(row.id);
            return (
              <li
                key={row.id}
                data-block-item={row.id}
                className="flex items-center gap-2"
              >
                <Icon
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted-foreground"
                />
                <a
                  href={row.href}
                  className="min-w-0 flex-1 truncate rounded-sm text-body text-foreground underline-offset-2 hover:underline focus-ring"
                  title={row.title}
                >
                  {row.title}
                </a>
                <Text as="span" variant="meta" tone="muted">
                  {row.kindLabel}
                </Text>
                {canWrite && block ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-7"
                        aria-label={BLOCKS_LIST_LABELS.actions(row.title)}
                      >
                        <MoreHorizontal aria-hidden="true" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        onSelect={() => setPending({ kind: "rename", block })}
                      >
                        <Pencil aria-hidden="true" />
                        {BLOCKS_LIST_LABELS.rename}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => setPending({ kind: "delete", block })}
                      >
                        <Trash2 aria-hidden="true" />
                        {BLOCKS_LIST_LABELS.delete}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {canWrite ? (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          data-slot="document-blocks-new"
          onClick={() => setPending({ kind: "new" })}
        >
          <Plus aria-hidden="true" />
          {SIDEBAR_BLOCKS_LABELS.newBlock}
        </Button>
      ) : null}
      {pending?.kind === "new" ? (
        <NewBlockDialog
          documentId={documentId}
          open
          onOpenChange={(next) => !next && setPending(null)}
          onCreated={(block) => {
            setPending(null);
            navigate({
              kind: "managed",
              view: "block",
              documentId,
              blockId: block.id,
            });
          }}
        />
      ) : pending?.kind === "rename" ? (
        <RenameBlockDialog
          documentId={documentId}
          block={pending.block}
          onClose={() => setPending(null)}
          onRenamed={() => setPending(null)}
        />
      ) : pending?.kind === "delete" ? (
        <DeleteBlockDialog
          documentId={documentId}
          block={pending.block}
          onClose={() => setPending(null)}
        />
      ) : null}
    </div>
  );
}
