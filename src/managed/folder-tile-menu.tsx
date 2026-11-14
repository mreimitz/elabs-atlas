/**
 * The actions menu on a hosted Home folder tile (DG-56: Home folders had none). It offers what the
 * sidebar's folder menu offers for the same folder, through the same dialogs and commands: open,
 * share or access, new subfolder, rename, move to, publish to Public (DG-181) and delete. The items follow `folderMenuItems`
 * (owners get Share, New folder, Rename, Move and Delete; everyone else gets Access), so Home and
 * the sidebar cannot disagree. The tile asks the one action host for its dialogs (DG-153), with the
 * same requests as the sidebar; the server decides each request and a refusal shows in the
 * dialog.
 */
import { useEffect, useRef, useState } from "react";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  TooltipProvider,
} from "@elabs-ai/components-ui";
import { ArrowRight, MoreHorizontal } from "lucide-react";
import { WithTooltip } from "../shell/with-tooltip";
import { openAction, type ActionRequest } from "./action-host";
import { mayBePersonalRoot } from "./areas";
import { folderRequests, type FolderActions } from "./folder-actions";
import type { ManagedFolder } from "./guards";
import { inOpenAreaTree, sharingOffered } from "./library-collections";
import { MenuEntryItems, folderSurfaceEntries } from "./menu-entries";
import { folderMenuItems, type FolderMenuItem } from "./navigation";
import { managesFolder, offered, useManagedSession } from "./session";
import { useKnownFolders } from "./store";

export const TILE_MENU_LABELS = {
  open: "Open in explorer",
  actions: (name: string) => `Folder menu for ${name}`,
} as const;

type Action =
  | "new-folder"
  | "share"
  | "access"
  | "rename"
  | "move"
  | "publish-folder"
  | "delete";

type MenuActions = Parameters<typeof folderMenuItems>[0];

/**
 * The folder whose tile menu takes keyboard focus back once the dialog it opened has gone, and
 * until when. Module-level because the save that closes the dialog can remount the tile.
 */
let focusBackTo: { folderId: string; until: number } | null = null;
const FOCUS_BACK_MS = 10_000;
/** The mounted tiles, told when a dialog one of them opened has closed. */
const dialogClosed = new Set<() => void>();

/** The request a tile's menu item makes for `folder` (the sidebar's own builders). */
export function tileRequest(
  action: Action,
  folder: ManagedFolder,
  personal: boolean,
  inPublic: boolean,
): ActionRequest {
  switch (action) {
    case "new-folder":
      return folderRequests.newFolder(folder, personal, inPublic);
    case "share":
    case "access":
      return folderRequests.access(folder);
    case "rename":
      return folderRequests.rename(folder);
    case "move":
      return folderRequests.move(folder);
    case "publish-folder":
      return folderRequests.publish(folder);
    case "delete":
      return folderRequests.delete(folder);
  }
}

/**
 * The menu items for a folder tile. `personal`: the tile is in the person's own Personal tree,
 * where New folder needs no ownership of the folder itself. `folders`: the loaded folders, which
 * tell a Public folder (managed by every administrator and by the co-owners of an ordinary folder
 * at or above it, DG-134; its people are edited from Access…, never Share…) and a fixed one.
 */
export function tileMenuItems(
  session: Parameters<typeof offered>[0],
  folder: ManagedFolder,
  personal: boolean,
  folders: readonly ManagedFolder[] = [],
) {
  const noop = () => undefined;
  const actions: MenuActions = {
    personal,
    newFolder: offered(session, "folder.create") ? noop : undefined,
    share:
      offered(session, "folder.manage") &&
      sharingOffered(folder) &&
      !inOpenAreaTree(folder.id, folders)
        ? noop
        : undefined,
    access: noop,
    renameFolder: offered(session, "folder.manage") ? noop : undefined,
    deleteFolder: offered(session, "folder.manage") ? noop : undefined,
    move: offered(session, "resource.move") ? noop : undefined,
    publishFolder:
      personal && offered(session, "proposal.submit") ? noop : undefined,
  };
  return folderMenuItems(
    actions,
    managesFolder(session, folder, folders),
    mayBePersonalRoot(folder),
    folder.slot !== undefined,
    "tile",
    folder,
  );
}

/**
 * A tile's menu item was chosen: the host shows its dialog, and once it is gone the tile's menu
 * button takes focus back. The focus return waits for the dialog to be gone, so the dialog
 * unmounts at once (no exit fade to wait through).
 */
export function openTileAction(
  action: Action,
  folder: ManagedFolder,
  personal: boolean,
  inPublic: boolean,
): void {
  openAction({
    ...tileRequest(action, folder, personal, inPublic),
    exit: "unmount",
    onClosed: () => {
      focusBackTo = {
        folderId: folder.id,
        until: Date.now() + FOCUS_BACK_MS,
      };
      for (const notify of dialogClosed) notify();
    },
  });
}

/**
 * The tile's entries after its own "Open in explorer": the folder-actions definition on the
 * "home-tile" surface (DG-187), in its order, for the `items` this person is offered.
 */
export function tileMenuEntries(
  folder: ManagedFolder,
  items: readonly FolderMenuItem[],
  personal: boolean,
  known: readonly ManagedFolder[],
) {
  const inPublic = inOpenAreaTree(folder.id, known);
  const open = (action: Action) => () =>
    openTileAction(action, folder, personal, inPublic);
  // The tile's dialogs, as the shared folder builder takes them (DG-187): it owns the order, the
  // hides and the catalog rule; the tile only says what each entry opens.
  const actions: FolderActions = {
    newFolder: open("new-folder"),
    share: open("share"),
    access: open("access"),
    renameFolder: open("rename"),
    move: open("move"),
    publishFolder: open("publish-folder"),
    deleteFolder: open("delete"),
  };
  return folderSurfaceEntries(
    "home-tile",
    folder,
    actions,
    items.filter(
      (id) =>
        id !== "open" &&
        id !== "new-diagram" &&
        id !== "import-yaml" &&
        id !== "import-folder",
    ),
    known,
  );
}

export function FolderTileMenu({
  folder,
  personal,
  onOpen,
}: {
  folder: ManagedFolder;
  personal: boolean;
  onOpen: () => void;
}) {
  const session = useManagedSession();
  const known = useKnownFolders();
  const [closedAt, setClosedAt] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const chosen = useRef(false);
  const items = tileMenuItems(session, folder, personal, known);
  const entries = tileMenuEntries(folder, items, personal, known);
  useEffect(() => {
    const notify = () => setClosedAt((n) => n + 1);
    dialogClosed.add(notify);
    return () => void dialogClosed.delete(notify);
  }, []);
  // The menu is gone by now: once the dialog has unmounted, hand focus back to its button.
  // Saving sharing reloads the folder lists, which remounts this tile, so the new tile's menu
  // takes the focus then, unless the person has already moved it somewhere else.
  useEffect(() => {
    if (focusBackTo?.folderId !== folder.id) return;
    const timer = setTimeout(() => {
      const pending = focusBackTo;
      if (pending?.folderId !== folder.id) return;
      focusBackTo = null;
      const idle =
        document.activeElement === null ||
        document.activeElement === document.body;
      if (Date.now() <= pending.until && idle) trigger.current?.focus();
    });
    return () => clearTimeout(timer);
  }, [closedAt, folder.id]);

  return (
    <DropdownMenu>
      <TooltipProvider>
        <WithTooltip label={TILE_MENU_LABELS.actions(folder.name)}>
          <DropdownMenuTrigger asChild>
            <Button
              ref={trigger}
              variant="ghost"
              size="icon-sm"
              data-tile-menu={folder.id}
              data-menu-items={entries.map((entry) => entry.id).join(" ")}
              className="absolute end-2 top-2"
            >
              <MoreHorizontal aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
        </WithTooltip>
      </TooltipProvider>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          if (!chosen.current) return;
          chosen.current = false;
          event.preventDefault();
        }}
      >
        <DropdownMenuItem onSelect={onOpen}>
          <ArrowRight aria-hidden="true" />
          {TILE_MENU_LABELS.open}
        </DropdownMenuItem>
        <MenuEntryItems
          as="dropdown"
          entries={entries}
          alongside
          trigger={() => trigger.current}
          onChoose={() => {
            chosen.current = true;
          }}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
