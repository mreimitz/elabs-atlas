/**
 * DG-300: the Shared with me area as the person's own folder tree, drawn with the sidebar's
 * existing rows, menus, Move dialog list and drag.
 *
 * - Order: the "Shared with everyone" group (only when it holds something), the person's own
 *   folders (each with its subfolders, then its items), then the loose items. Each Shared item is
 *   the usual shared folder row (`renderItem`), placed by its `sharedPlacement`.
 * - Own folders get New folder…, Rename…, Move to… and Delete folder…, like Personal folders.
 *   Deleting one sends what sat in it back to the top.
 * - A Shared item gets "Move in Shared with me…" and can be dragged onto an own folder, the group
 *   (only when shared with everyone signed in) or the Shared with me row (the top). Nothing here
 *   removes, hides or unshares an item: it leaves only when its access ends.
 * - Only the person reads or changes this order; nobody's access changes.
 *
 * `renderItem` and `RowMenu` come from the sidebar (`navigation.tsx`), which imports this
 * module; importing them back would make a module cycle.
 */
import {
  useEffect,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type DragEvent,
  type ReactNode,
} from "react";
import {
  ChevronRight,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPen,
  FolderPlus,
  MoreHorizontal,
  Trash2,
  UsersRound,
} from "lucide-react";
import {
  Alert,
  AlertDescription,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Dialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  cn,
  toast,
} from "@elabs-ai/components-ui";
import { createStore } from "../state/create-store";
import { explorerActions } from "../explorer/explorer-store";
import { NAV_LABELS } from "./nav-labels";
import { DIALOG_SHELL_LABELS, DialogShell } from "../shell/dialog-shell";
import { AREA_LABELS, sharedFolderLabel, sharedFolderText } from "./areas";
import { managedErrorMessage } from "./client";
import type { ManagedFolder, SharedArrangementFolder } from "./guards";
import { toHash } from "../routes/use-hash";
import { kindListIcon } from "./asset-kinds";
import { DROP_HIGHLIGHT } from "./folder-drop";
import { MenuEntryItems, type DrawnMenuEntry } from "./menu-entries";
import { DestinationList, type DestinationOption } from "./move-dialog";
import { NameDialog } from "./name-dialog";
import { offered, useManagedSession } from "./session";
import type { ManagedSession } from "../workspace/client";
import {
  managedNavActions,
  managedNavStore,
  useManagedNav,
  type ManagedNavState,
} from "./store";
import {
  ARRANGEMENT_FOLDER_MENU,
  SHARED_AREA_MENU,
  SHARED_DRAG_TYPE,
  SHARED_ITEM_MENU,
  SHARED_FOLDER_NAME_MAX,
  SHARED_TREE_LABELS as L,
  arrangementDestinations,
  buildSharedTree,
  currentSharedDrag,
  placementFor,
  placementValue,
  setSharedDrag,
  sharedDropAccepts,
  type SharedDocumentItem,
  type SharedDrag,
  type SharedTreeNode,
} from "./shared-tree";

/** The sidebar's "…" button (its `MENU_BUTTON`), the same look on these rows. */
const MENU_BUTTON =
  "absolute end-1 top-1 flex size-6 items-center justify-center rounded-sm text-sidebar-foreground opacity-100 hover:bg-sidebar-accent focus-ring-inset md:opacity-0 md:group-hover/tree-row:opacity-100 md:group-focus-within/tree-row:opacity-100 md:data-[state=open]:opacity-100";

type SharedDialog =
  | { kind: "new"; parentId: string | null }
  | { kind: "rename"; folder: SharedArrangementFolder }
  | { kind: "move-folder"; folder: SharedArrangementFolder }
  | { kind: "delete"; folder: SharedArrangementFolder }
  | { kind: "move-item"; item: ManagedFolder }
  | { kind: "move-document"; item: SharedDocumentItem };

const NO_FOLDERS: SharedArrangementFolder[] = [];
const NO_DOCUMENTS: SharedDocumentItem[] = [];
/** DG-301: the single items shared on their own; none in a state built before DG-301. */
const sharedDocumentsOf = (state: ManagedNavState) =>
  state.shared.documents ?? NO_DOCUMENTS;
/** The person's folders; none in a state built before DG-300 (a test's or an old snapshot's). */
const arrangementOf = (state: ManagedNavState) =>
  (state.shared.arrangement as SharedArrangementFolder[] | undefined) ??
  NO_FOLDERS;

const dialogs = createStore<{ open: SharedDialog | null }>({ open: null });
const openDialog = (open: SharedDialog | null) => dialogs.set({ open });

/** The Explorer's New folder… and menus open the same dialogs as the sidebar's. */
export const openSharedDialog = openDialog;

/**
 * The dialogs are drawn once however many trees are mounted (the sidebar, the Explorer's tree
 * column, the Explorer's Shared view): the most recently mounted host draws them.
 */
const hosts = createStore<{ ids: number[] }>({ ids: [] });
let hostCount = 0;
function useDialogHost(): boolean {
  const [id] = useState(() => (hostCount += 1));
  useEffect(() => {
    hosts.set((state) => ({ ids: [...state.ids, id] }));
    return () =>
      hosts.set((state) => ({ ids: state.ids.filter((x) => x !== id) }));
  }, [id]);
  const ids = useSyncExternalStore(
    hosts.subscribe,
    () => hosts.get().ids,
    () => [],
  );
  return ids.at(-1) === id;
}

/** The payload a drag carries; acted on only when it names the in-page drag. */
const dragPayload = (drag: SharedDrag) => `${drag.kind}:${drag.id}`;

/** Starts dragging a Shared item or an own folder (beside any ordinary drag the row sets). */
export function startSharedDrag(
  event: DragEvent<HTMLElement>,
  drag: SharedDrag,
): void {
  event.dataTransfer.setData(SHARED_DRAG_TYPE, dragPayload(drag));
  event.dataTransfer.effectAllowed = "move";
  setSharedDrag(drag);
}

export function endSharedDrag(): void {
  setSharedDrag(null);
}

/**
 * Whether the session lets the person change their Shared with me order. The arrangement is
 * the person's own folders, written like any folder, so a session that refuses writes (the
 * read-only directory-outage grace) is offered none of New folder, Move or drag.
 */
export function sharedWritable(session: ManagedSession | null): boolean {
  return offered(session, "folder.create");
}

export function useSharedWritable(): boolean {
  return sharedWritable(useManagedSession());
}

/**
 * A Shared item's own menu entries: where it sits in Shared with me (`SHARED_ITEM_MENU`). None
 * while the session refuses writes.
 */
export function sharedItemEntries(
  item: ManagedFolder,
  writable = true,
): DrawnMenuEntry[] {
  if (!writable) return [];
  const all: Record<(typeof SHARED_ITEM_MENU)[number], DrawnMenuEntry> = {
    "shared-move": {
      id: "shared-move",
      label: L.moveItem,
      Icon: FolderInput,
      dialog: true,
      run: () => openDialog({ kind: "move-item", item }),
    },
  };
  return SHARED_ITEM_MENU.map((id) => all[id]);
}

/** DG-301: a single shared item's own entry, the same Move as a shared folder's. */
export function sharedDocumentEntries(
  item: SharedDocumentItem,
  writable = true,
): DrawnMenuEntry[] {
  if (!writable) return [];
  return [
    {
      id: "shared-move",
      label: L.moveItem,
      Icon: FolderInput,
      dialog: true,
      run: () => openDialog({ kind: "move-document", item }),
    },
  ];
}

/** Show the area or an own folder in the Explorer (the same words as every tree row's). */
export function showSharedInExplorer(folderId: string | null): DrawnMenuEntry {
  return {
    id: "show-in-explorer",
    label: NAV_LABELS.showInExplorer,
    Icon: FolderOpen,
    dialog: false,
    run: () => explorerActions.openShared(folderId),
  };
}

/** An own folder's write entries (the same in the sidebar and the Explorer); none read-only. */
export function arrangementEntries(
  folder: SharedArrangementFolder,
  writable = true,
): DrawnMenuEntry[] {
  if (!writable) return [];
  const all: Record<(typeof ARRANGEMENT_FOLDER_MENU)[number], DrawnMenuEntry> =
    {
      "new-folder": {
        id: "new-folder",
        label: L.newFolder,
        Icon: FolderPlus,
        dialog: true,
        run: () => openDialog({ kind: "new", parentId: folder.id }),
      },
      rename: {
        id: "rename",
        label: L.rename,
        Icon: FolderPen,
        dialog: true,
        run: () => openDialog({ kind: "rename", folder }),
      },
      move: {
        id: "move",
        label: L.move,
        Icon: FolderInput,
        dialog: true,
        run: () => openDialog({ kind: "move-folder", folder }),
      },
      delete: {
        id: "delete",
        label: L.delete,
        Icon: Trash2,
        dialog: true,
        run: () => openDialog({ kind: "delete", folder }),
      },
    };
  return ARRANGEMENT_FOLDER_MENU.map((id) => all[id]);
}

/**
 * A drop target in the tree: `top` (the Shared with me row), `everyone` (the group) or an own
 * folder's id. Takes only the in-page Shared drag that `sharedDropAccepts` allows.
 */
export function useSharedDrop(target: string): {
  dropping: boolean;
  dropProps: {
    onDragOver: (event: DragEvent<HTMLDivElement>) => void;
    onDragLeave: () => void;
    onDrop: (event: DragEvent<HTMLDivElement>) => void;
  };
} {
  const [dropping, setDropping] = useState(false);
  const accepts = () => {
    const state = managedNavStore.get();
    const { folders } = state.shared;
    const arrangement = arrangementOf(state);
    return sharedDropAccepts(target, currentSharedDrag(), folders, arrangement);
  };
  return {
    dropping,
    dropProps: {
      onDragOver: (event) => {
        if (!event.dataTransfer.types.includes(SHARED_DRAG_TYPE)) return;
        if (!accepts()) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "move";
        setDropping(true);
      },
      onDragLeave: () => setDropping(false),
      onDrop: (event) => {
        if (!event.dataTransfer.types.includes(SHARED_DRAG_TYPE)) return;
        event.preventDefault();
        event.stopPropagation();
        setDropping(false);
        const drag = currentSharedDrag();
        if (
          !drag ||
          event.dataTransfer.getData(SHARED_DRAG_TYPE) !== dragPayload(drag) ||
          !accepts()
        )
          return;
        const state = managedNavStore.get();
        const { folders } = state.shared;
        const arrangement = arrangementOf(state);
        const done =
          drag.kind === "item"
            ? managedNavActions.moveSharedItem(
                folders.find((entry) => entry.id === drag.id)!,
                placementFor(target),
              )
            : managedNavActions.updateSharedFolder(
                arrangement.find((entry) => entry.id === drag.id)!,
                { parentId: target === "top" ? null : target },
              );
        done.catch((error: unknown) => toast.error(managedErrorMessage(error)));
      },
    },
  };
}

type RowMenu = ComponentType<{
  entries: readonly DrawnMenuEntry[];
  children: ReactNode;
}>;

/** What sits under the Shared with me row, in the person's own order. */
export function SharedWithMeTree({
  tops,
  renderItem,
  RowMenu,
}: {
  /** The Shared tops, in listing order (Public folders already left out). */
  tops: readonly ManagedFolder[];
  renderItem: (item: ManagedFolder) => ReactNode;
  RowMenu: RowMenu;
}) {
  const arrangement = useManagedNav(arrangementOf);
  const documents = useManagedNav(sharedDocumentsOf);
  const writable = useSharedWritable();
  const tree = buildSharedTree(tops, arrangement, documents);
  const renderDocument = (item: SharedDocumentItem) => (
    <SharedDocumentRow
      key={`document:${item.id}`}
      item={item}
      writable={writable}
      RowMenu={RowMenu}
    />
  );
  return (
    <>
      {tree.everyone.length > 0 || tree.everyoneDocuments.length > 0 ? (
        <EveryoneGroup
          items={tree.everyone}
          documents={tree.everyoneDocuments}
          renderItem={renderItem}
          renderDocument={renderDocument}
        />
      ) : null}
      {tree.folders.map((node) => (
        <ArrangementFolderRow
          key={node.folder.id}
          node={node}
          writable={writable}
          renderItem={renderItem}
          renderDocument={renderDocument}
          RowMenu={RowMenu}
        />
      ))}
      {tree.top.map((item) => renderItem(item))}
      {tree.topDocuments.map(renderDocument)}
    </>
  );
}

/**
 * DG-301: a diagram or document shared on its own. Its row opens the original; its menu only
 * places it in Shared with me (its access is the sharer's to change).
 */
function SharedDocumentRow({
  item,
  writable,
  RowMenu,
}: {
  item: SharedDocumentItem;
  writable: boolean;
  RowMenu: RowMenu;
}) {
  const entries = sharedDocumentEntries(item, writable);
  const Icon = kindListIcon(item.kind);
  return (
    <SidebarMenuSubItem data-slot="shared-document">
      <RowMenu entries={entries}>
        <div className="group/tree-row relative">
          <SidebarMenuSubButton
            asChild
            className={cn("w-full text-start", entries.length > 0 && "pe-8")}
          >
            <a
              href={toHash({ kind: "managed", view: "document", id: item.id })}
              data-managed-document={item.id}
              data-shared-document={item.id}
              title={item.title}
            >
              <Icon aria-hidden="true" />
              <span className="truncate">{item.title}</span>
            </a>
          </SidebarMenuSubButton>
          {entries.length > 0 ? (
            <EntriesMenu
              entries={entries}
              label={NAV_LABELS.documentActions(item.title)}
            />
          ) : null}
        </div>
      </RowMenu>
    </SidebarMenuSubItem>
  );
}

function TreeToggle({ open, name }: { open: boolean; name: string }) {
  return (
    <CollapsibleTrigger asChild>
      <button
        type="button"
        aria-label={open ? L.collapse(name) : L.expand(name)}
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
  );
}

function EveryoneGroup({
  items,
  documents,
  renderItem,
  renderDocument,
}: {
  items: readonly ManagedFolder[];
  documents: readonly SharedDocumentItem[];
  renderItem: (item: ManagedFolder) => ReactNode;
  renderDocument: (item: SharedDocumentItem) => ReactNode;
}) {
  const [open, setOpen] = useState(true);
  const { dropping, dropProps } = useSharedDrop("everyone");
  return (
    <SidebarMenuSubItem data-slot="shared-everyone-group">
      <Collapsible open={open} onOpenChange={setOpen}>
        <div className="group/tree-row relative" {...dropProps}>
          <TreeToggle open={open} name={L.everyone} />
          <SidebarMenuSubButton
            asChild
            className={cn("w-full ps-7 text-start", dropping && DROP_HIGHLIGHT)}
          >
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
            >
              <UsersRound aria-hidden="true" />
              <span className="truncate">{L.everyone}</span>
            </button>
          </SidebarMenuSubButton>
        </div>
        <CollapsibleContent>
          <SidebarMenuSub className="me-0 pe-0">
            {items.map((item) => renderItem(item))}
            {documents.map(renderDocument)}
          </SidebarMenuSub>
        </CollapsibleContent>
      </Collapsible>
    </SidebarMenuSubItem>
  );
}

function EntriesMenu({
  entries,
  label,
}: {
  entries: readonly DrawnMenuEntry[];
  label: string;
}) {
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          ref={setTrigger}
          type="button"
          aria-label={label}
          data-menu-items={entries.map((entry) => entry.id).join(" ")}
          className={MENU_BUTTON}
        >
          <MoreHorizontal aria-hidden="true" className="size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <MenuEntryItems
          as="dropdown"
          entries={entries}
          trigger={() => trigger}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ArrangementFolderRow({
  node,
  writable,
  renderItem,
  renderDocument,
  RowMenu,
}: {
  node: SharedTreeNode;
  writable: boolean;
  renderItem: (item: ManagedFolder) => ReactNode;
  renderDocument: (item: SharedDocumentItem) => ReactNode;
  RowMenu: RowMenu;
}) {
  const { folder } = node;
  const [open, setOpen] = useState(false);
  const { dropping, dropProps } = useSharedDrop(folder.id);
  const entries = [
    showSharedInExplorer(folder.id),
    ...arrangementEntries(folder, writable),
  ];
  const empty =
    node.children.length === 0 &&
    node.items.length === 0 &&
    node.documents.length === 0;
  return (
    <SidebarMenuSubItem>
      <Collapsible open={open} onOpenChange={setOpen}>
        <RowMenu entries={entries}>
          <div className="group/tree-row relative" {...dropProps}>
            <TreeToggle open={open} name={folder.name} />
            <SidebarMenuSubButton
              asChild
              className={cn(
                "w-full ps-7 pe-8 text-start",
                dropping && DROP_HIGHLIGHT,
              )}
            >
              <button
                type="button"
                draggable={writable ? true : undefined}
                data-shared-arrangement-folder={folder.id}
                aria-expanded={open}
                onClick={() => setOpen(!open)}
                onKeyDown={(event) => {
                  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight")
                    return;
                  event.preventDefault();
                  setOpen(event.key === "ArrowRight");
                }}
                onDragStart={(event) => {
                  if (writable)
                    startSharedDrag(event, { kind: "folder", id: folder.id });
                }}
                onDragEnd={endSharedDrag}
              >
                <Folder aria-hidden="true" />
                <span className="truncate" title={folder.name}>
                  {folder.name}
                </span>
              </button>
            </SidebarMenuSubButton>
            <EntriesMenu
              entries={entries}
              label={L.folderActions(folder.name)}
            />
          </div>
        </RowMenu>
        <CollapsibleContent>
          <SidebarMenuSub className="me-0 pe-0">
            {node.children.map((child) => (
              <ArrangementFolderRow
                key={child.folder.id}
                node={child}
                writable={writable}
                renderItem={renderItem}
                renderDocument={renderDocument}
                RowMenu={RowMenu}
              />
            ))}
            {node.items.map((item) => renderItem(item))}
            {node.documents.map(renderDocument)}
            {empty ? (
              <SidebarMenuSubItem>
                <span className="px-2 py-1 text-meta text-muted-foreground">
                  {L.empty}
                </span>
              </SidebarMenuSubItem>
            ) : null}
          </SidebarMenuSub>
        </CollapsibleContent>
      </Collapsible>
    </SidebarMenuSubItem>
  );
}

/** The Shared with me row's "…" (New folder…) and the tree's dialogs, mounted with the row. */
export function SharedAreaMenu() {
  const writable = useSharedWritable();
  const own: Record<(typeof SHARED_AREA_MENU)[number], DrawnMenuEntry> = {
    "new-folder": {
      id: "new-folder",
      label: L.newFolder,
      Icon: FolderPlus,
      dialog: true,
      run: () => openDialog({ kind: "new", parentId: null }),
    },
  };
  return (
    <>
      <EntriesMenu
        label={L.areaActions}
        entries={[
          showSharedInExplorer(null),
          ...(writable ? SHARED_AREA_MENU.map((id) => own[id]) : []),
        ]}
      />
      <SharedTreeDialogs />
    </>
  );
}

/** The dialogs of the Shared with me arrangement; mounted by every tree and the Explorer's view. */
export function SharedTreeDialogs() {
  const host = useDialogHost();
  const open = useSyncExternalStore(
    dialogs.subscribe,
    () => dialogs.get().open,
    () => null,
  );
  const close = (next: boolean) => {
    if (!next) openDialog(null);
  };
  if (!host) return null;
  return (
    <>
      <NameDialog
        open={open?.kind === "new"}
        onOpenChange={close}
        title={L.newFolderTitle}
        description={L.newFolderDescription}
        label={L.name}
        submitLabel={L.create}
        maxLength={SHARED_FOLDER_NAME_MAX}
        onSubmit={async (name) => {
          if (open?.kind !== "new") return;
          await managedNavActions.createSharedFolder(open.parentId, name);
        }}
      />
      <NameDialog
        open={open?.kind === "rename"}
        onOpenChange={close}
        title={open?.kind === "rename" ? L.renameTitle(open.folder.name) : ""}
        description={L.renameDescription}
        label={L.name}
        submitLabel={L.save}
        workingLabel={L.saving}
        maxLength={SHARED_FOLDER_NAME_MAX}
        initialValue={open?.kind === "rename" ? open.folder.name : ""}
        onSubmit={async (name) => {
          if (open?.kind !== "rename") return;
          await managedNavActions.updateSharedFolder(open.folder, { name });
        }}
      />
      <SharedMoveDialog
        target={
          open?.kind === "move-item" ||
          open?.kind === "move-folder" ||
          open?.kind === "move-document"
            ? open
            : null
        }
        onClose={() => openDialog(null)}
      />
      <SharedDeleteDialog
        folder={open?.kind === "delete" ? open.folder : null}
        onClose={() => openDialog(null)}
      />
    </>
  );
}

/** A Move dialog option that is not a folder (the top, the group), in `DestinationList`'s shape. */
function place(id: string, name: string, depth = 0): DestinationOption {
  return {
    folder: {
      id,
      parentId: null,
      name,
      accessMode: "inherited",
      ownerIds: [],
      policyRevision: "0",
    },
    depth,
    label: name,
  };
}

function SharedMoveDialog({
  target,
  onClose,
}: {
  target: Extract<
    SharedDialog,
    { kind: "move-item" | "move-folder" | "move-document" }
  > | null;
  onClose: () => void;
}) {
  const arrangement = useManagedNav(arrangementOf);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState<typeof target>(null);
  if (target !== shown) {
    setShown(target);
    setValue("");
    setError(null);
  }
  const item = target?.kind === "move-item" ? target.item : null;
  const document = target?.kind === "move-document" ? target.item : null;
  const folder = target?.kind === "move-folder" ? target.folder : null;
  const placed = item ?? document;
  const current = placed
    ? placementValue(placed.sharedPlacement)
    : folder
      ? (folder.parentId ?? "top")
      : null;
  const options: DestinationOption[] = [
    place("top", L.top),
    ...(placed?.sharedPlacement?.sharedWithEveryone
      ? [place("everyone", L.everyone)]
      : []),
    ...arrangementDestinations(arrangement, folder?.id).map(
      ({ folder: entry, depth }) => place(entry.id, entry.name, depth),
    ),
  ];
  const name = item
    ? sharedFolderText(sharedFolderLabel(item))
    : document
      ? document.title
      : (folder?.name ?? "");
  const submit = async () => {
    if (!target || !value || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (item)
        await managedNavActions.moveSharedItem(item, placementFor(value));
      else if (document)
        await managedNavActions.moveSharedDocument(
          document,
          placementFor(value),
        );
      else if (folder)
        await managedNavActions.updateSharedFolder(folder, {
          parentId: value === "top" ? null : value,
        });
      onClose();
    } catch (failure) {
      setError(managedErrorMessage(failure));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogShell
        size="md"
        data-slot="shared-arrangement-move"
        className="flex max-h-[90dvh] flex-col"
        title={L.moveTitle(name)}
        description={L.moveDescription}
        bodyClassName="flex min-h-0 flex-1 flex-col gap-4"
        secondary={{ label: DIALOG_SHELL_LABELS.cancel, disabled: busy }}
        primary={{
          label: busy ? L.moving : L.moveSubmit,
          disabled: !value || busy,
          busy,
          onClick: () => void submit(),
        }}
      >
        <div className="min-h-0 flex-1 overflow-y-auto">
          <DestinationList
            groups={[{ title: AREA_LABELS.shared, options }]}
            value={value}
            onValueChange={setValue}
            label={L.destinations}
            disabled={busy}
            currentFolderId={current}
          />
        </div>
        {error ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
      </DialogShell>
    </Dialog>
  );
}

function SharedDeleteDialog({
  folder,
  onClose,
}: {
  folder: SharedArrangementFolder | null;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  if ((folder?.id ?? null) !== shown) {
    setShown(folder?.id ?? null);
    setError(null);
  }
  const confirm = async () => {
    if (!folder || busy) return;
    setBusy(true);
    setError(null);
    try {
      await managedNavActions.deleteSharedFolder(folder);
      onClose();
    } catch (failure) {
      setError(managedErrorMessage(failure));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={folder !== null}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogShell
        size="sm"
        variant="destructive"
        title={folder ? L.deleteTitle(folder.name) : ""}
        description={L.deleteDescription}
        secondary={{ label: DIALOG_SHELL_LABELS.cancel, disabled: busy }}
        primary={{
          label: busy ? L.deleting : L.deleteSubmit,
          busy,
          onClick: () => void confirm(),
        }}
      >
        {error ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
      </DialogShell>
    </Dialog>
  );
}
