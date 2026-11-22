/**
 * DG-165 part 3b: a Markdown document's Blocks in the sidebar, beside its Media (DG-157). The
 * row expands to one row per live block (its kind's icon and title), each opening the block
 * page; a writer also gets "New block…". The listing is read once the document's row is open,
 * from the one Blocks store the explorer, the insert dialog and the block page share.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  ChartColumn,
  ChevronRight,
  Columns3,
  LayoutTemplate,
  Network,
  Plus,
  Table,
  Tag,
  Blocks as BlocksIcon,
  type LucideIcon,
} from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  cn,
  useSidebar,
} from "@elabs-ai/components-ui";
import { navigate } from "../routes/use-hash";
import { NAV_LABELS } from "./nav-labels";
import { blocksActions, useDocumentBlocks } from "./blocks-store";
import { NewBlockDialog } from "./block-dialogs";
import { blockRows } from "./block-page-model";
import type { BlockKind } from "./document-blocks";
import { sidebarMediaActions, sidebarMediaStore } from "./sidebar-media";

export const SIDEBAR_BLOCKS_LABELS = {
  blocks: "Blocks",
  empty: "No blocks yet",
  newBlock: "New block…",
} as const;

/** Each block kind's icon, shared by the sidebar, the explorer card and the insert dialog. */
export const BLOCK_KIND_ICONS: Record<BlockKind, LucideIcon> = {
  chart: ChartColumn,
  datatable: Table,
  comparison: Columns3,
  pricing: Tag,
  "diagram-view": Network,
  hero: LayoutTemplate,
};

/** The Blocks row's key in the sidebar's expand state (shared with Media's). */
export const blocksKey = (documentId: string) => `blocks:${documentId}`;

function useExpanded(key: string): boolean {
  return useSyncExternalStore(
    sidebarMediaStore.subscribe,
    () => sidebarMediaStore.get().expanded.has(key),
    () => false,
  );
}

export function DocumentBlocksNode({ documentId }: { documentId: string }) {
  const key = blocksKey(documentId);
  const open = useExpanded(key);
  const state = useDocumentBlocks(documentId);
  const { isMobile, setOpenMobile } = useSidebar();
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    void blocksActions.load(documentId);
  }, [documentId]);
  const listing = state.listing;
  const rows = listing ? blockRows(documentId, listing.blocks) : [];
  const canWrite = listing?.canWrite === true;
  const name = SIDEBAR_BLOCKS_LABELS.blocks;
  return (
    <SidebarMenuSubItem>
      <Collapsible
        open={open}
        onOpenChange={(next) => sidebarMediaActions.toggle(key, next)}
      >
        <div className="group/tree-row relative">
          <CollapsibleTrigger asChild>
            <button
              type="button"
              aria-label={
                open ? NAV_LABELS.collapse(name) : NAV_LABELS.expand(name)
              }
              data-blocks-toggle={documentId}
              className="absolute start-0.5 top-1/2 z-10 flex size-6 -translate-y-1/2 items-center justify-center rounded-sm text-sidebar-foreground hover:bg-sidebar-accent focus-ring-inset group-data-[collapsible=icon]:hidden"
            >
              <ChevronRight
                aria-hidden="true"
                className={cn(
                  "size-4 shrink-0 transition-transform duration-fast ease-standard motion-reduce:transition-none",
                  open && "rotate-90",
                )}
              />
            </button>
          </CollapsibleTrigger>
          <SidebarMenuSubButton
            asChild
            data-blocks-row="blocks"
            className="w-full ps-7 text-start"
            onKeyDown={(event) => {
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight")
                return;
              event.preventDefault();
              sidebarMediaActions.toggle(key, event.key === "ArrowRight");
            }}
            onClick={() => sidebarMediaActions.toggle(key, !open)}
          >
            <button type="button" aria-expanded={open}>
              <BlocksIcon aria-hidden="true" />
              <span className="truncate">{name}</span>
            </button>
          </SidebarMenuSubButton>
        </div>
        <CollapsibleContent>
          <SidebarMenuSub className="me-0 pe-0">
            {rows.map((row) => {
              const Icon = BLOCK_KIND_ICONS[row.kind];
              return (
                <SidebarMenuSubItem key={row.id}>
                  <SidebarMenuSubButton
                    asChild
                    data-block-row={row.id}
                    data-block-kind={row.kind}
                    className="w-full text-start"
                  >
                    <a
                      href={row.href}
                      onClick={() => {
                        if (isMobile) setOpenMobile(false);
                      }}
                    >
                      <Icon aria-hidden="true" />
                      <span className="truncate" title={row.title}>
                        {row.title}
                      </span>
                      <span className="sr-only">{`, ${row.kindLabel}`}</span>
                    </a>
                  </SidebarMenuSubButton>
                </SidebarMenuSubItem>
              );
            })}
            {state.status === "loading" && !listing ? (
              <SidebarMenuSubItem>
                <span
                  role="status"
                  className="px-2 py-1 text-meta text-muted-foreground"
                >
                  {NAV_LABELS.loading}
                </span>
              </SidebarMenuSubItem>
            ) : state.status === "error" && !listing ? (
              <SidebarMenuSubItem>
                <div
                  role="alert"
                  className="flex flex-col items-start gap-1 px-2 py-1"
                >
                  <span className="text-meta text-muted-foreground">
                    {state.error}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void blocksActions.load(documentId, { force: true })
                    }
                    className="rounded-sm text-meta font-medium text-sidebar-foreground underline underline-offset-2 focus-ring"
                  >
                    {NAV_LABELS.retry}
                  </button>
                </div>
              </SidebarMenuSubItem>
            ) : listing && rows.length === 0 ? (
              <SidebarMenuSubItem>
                <span className="px-2 py-1 text-meta text-muted-foreground">
                  {SIDEBAR_BLOCKS_LABELS.empty}
                </span>
              </SidebarMenuSubItem>
            ) : null}
            {canWrite ? (
              <SidebarMenuSubItem>
                <SidebarMenuSubButton
                  asChild
                  data-blocks-new={documentId}
                  className="w-full text-start text-muted-foreground"
                >
                  <button type="button" onClick={() => setCreating(true)}>
                    <Plus aria-hidden="true" />
                    <span className="truncate">
                      {SIDEBAR_BLOCKS_LABELS.newBlock}
                    </span>
                  </button>
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            ) : null}
          </SidebarMenuSub>
        </CollapsibleContent>
      </Collapsible>
      {creating ? (
        <NewBlockDialog
          documentId={documentId}
          open
          onOpenChange={(next) => !next && setCreating(false)}
          onCreated={(block) => {
            setCreating(false);
            if (isMobile) setOpenMobile(false);
            navigate({
              kind: "managed",
              view: "block",
              documentId,
              blockId: block.id,
            });
          }}
        />
      ) : null}
    </SidebarMenuSubItem>
  );
}
