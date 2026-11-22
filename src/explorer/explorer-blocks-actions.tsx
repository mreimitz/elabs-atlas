/**
 * DG-165 part 7: what the explorer does with a document's Blocks (the twin of
 * `media-actions.tsx`): a block's menu entries (Open, and for a writer Rename… and Delete…), the
 * location's "New block…" item, and the one dialog host. The dialogs are the block page's own
 * (`block-dialogs.tsx`); the Blocks store reads the listing again after each write.
 */
import { useEffect, useSyncExternalStore } from "react";
import { ExternalLink, LayoutTemplate, Pencil, Trash2 } from "lucide-react";
import { navigate } from "../routes/use-hash";
import { createStore } from "../state/create-store";
import { onStorageAccount } from "../managed/account-storage";
import { useDocumentBlocks } from "../managed/blocks-store";
import {
  DeleteBlockDialog,
  NewBlockDialog,
  RenameBlockDialog,
} from "../managed/block-dialogs";
import { SIDEBAR_BLOCKS_LABELS } from "../managed/sidebar-blocks";
import { focusSoon } from "../shell/focus";
import {
  BLOCKS_EXPLORER_LABELS,
  blockMenuItems,
  type BlocksLocation,
} from "./explorer-blocks";
import type { ExplorerItem } from "./explorer-items";
import type { MediaEntry } from "./media-actions";
import type { NewItem } from "./explorer-new-items";

export type BlockItem = Extract<ExplorerItem, { kind: "block-item" }>;

type BlocksRequest =
  | {
      kind: "rename" | "delete";
      target: BlockItem;
      trigger: HTMLElement | null;
    }
  | { kind: "new"; documentId: string; trigger: HTMLElement | null };

const requestStore = createStore<{ request: BlocksRequest | null }>({
  request: null,
});

/** The one open Blocks dialog, or none. */
export const blocksRequests = {
  open(request: BlocksRequest) {
    requestStore.set({ request });
  },
  close() {
    requestStore.set({ request: null });
  },
  current(): BlocksRequest | null {
    return requestStore.get().request;
  },
};

// A dialog belongs to the person and the explorer that opened it.
onStorageAccount(() => blocksRequests.close());

const BROWSER = '[data-slot="explorer-browser"]';

function handFocusBack(trigger: HTMLElement | null) {
  focusSoon(() =>
    trigger?.isConnected
      ? trigger
      : document.querySelector<HTMLElement>(
          `${BROWSER} [data-explorer-item][tabindex="0"]`,
        ),
  );
}

/** Opens a block's standalone page. */
export function openBlockPage(item: { documentId: string; id: string }) {
  navigate({
    kind: "managed",
    view: "block",
    documentId: item.documentId,
    blockId: item.id,
  });
}

/** A block's menu entries, in the order the menu model gives (the Media entry shape). */
export function blocksEntries(item: BlockItem): MediaEntry[] {
  return blockMenuItems(item).map((id): MediaEntry => {
    if (id === "open")
      return {
        id,
        label: BLOCKS_EXPLORER_LABELS.open,
        Icon: ExternalLink,
        dialog: false,
        run: () => openBlockPage(item),
      };
    return {
      id,
      label:
        id === "rename"
          ? BLOCKS_EXPLORER_LABELS.rename
          : BLOCKS_EXPLORER_LABELS.delete,
      Icon: id === "rename" ? Pencil : Trash2,
      dialog: true,
      run: (trigger) =>
        blocksRequests.open({
          kind: id === "rename" ? "rename" : "delete",
          target: item,
          trigger,
        }),
    };
  });
}

/** The Blocks location's "New block…" item (the toolbar's New menu), for a writer only. */
export function useBlocksNewItems(blocks: BlocksLocation | null): NewItem[] {
  const listing = useDocumentBlocks(blocks?.documentId ?? "").listing;
  if (!blocks || listing?.canWrite !== true) return [];
  return [
    {
      id: "new-block",
      label: SIDEBAR_BLOCKS_LABELS.newBlock,
      Icon: LayoutTemplate,
      dialog: true,
      icon: <LayoutTemplate aria-hidden="true" />,
      run: (trigger) =>
        blocksRequests.open({
          kind: "new",
          documentId: blocks.documentId,
          trigger,
        }),
    },
  ];
}

/** The Blocks dialogs; mounted once in the explorer. */
export function BlocksDialogs() {
  useEffect(() => () => blocksRequests.close(), []);
  const request = useSyncExternalStore(
    requestStore.subscribe,
    () => requestStore.get().request,
    () => null,
  );
  if (!request) return null;
  const close = () => {
    blocksRequests.close();
    handFocusBack(request.trigger);
  };
  if (request.kind === "new")
    return (
      <NewBlockDialog
        documentId={request.documentId}
        open
        onOpenChange={(open) => {
          if (!open) close();
        }}
        onCreated={(block) => {
          blocksRequests.close();
          openBlockPage({ documentId: request.documentId, id: block.id });
        }}
      />
    );
  const { target } = request;
  if (request.kind === "rename")
    return (
      <RenameBlockDialog
        documentId={target.documentId}
        block={target.block}
        onClose={close}
        onRenamed={close}
      />
    );
  return (
    <DeleteBlockDialog
      documentId={target.documentId}
      block={target.block}
      onClose={close}
    />
  );
}
