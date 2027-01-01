/**
 * What may be done with a managed folder or document, and how each action is asked for
 * (DG-153): the sidebar tree's action sets, moved out of `ManagedNavigation` so the tree, the
 * Home folder tiles and the explorer open the same dialogs through the one action host
 * (`action-host.tsx`). The rules are unchanged from DG-56, DG-126 and DG-134:
 *
 * - Personal: everything is the caller's own; New folder… needs no ownership of the folder.
 * - Shared with me: New folder…, Share…, Rename, Move and Delete on the folders the caller owns;
 *   Access… on the others.
 * - Public: an administrator owns every folder by role; a co-owner of an ordinary folder gets
 *   the same actions in that folder and below (`within`); everyone else reads (Access… only).
 */
import { toast } from "@elabs-ai/components-ui";
import { isAdministratorSession } from "../settings/settings-tabs";
import { focusSoon } from "../shell/focus";
import type { ManagedSession } from "./session-api";
import {
  openAction,
  type ActionClosed,
  type ActionRequest,
} from "./action-host";
import { AREA_LABELS, mayBePersonalRoot } from "./areas";
import {
  announceDesignChange,
  MOVE_TOAST_ID,
  moveDocumentBack,
} from "./move-design-toast";
import { decideDrop, dropFocusTarget, type DragItem } from "./drop-move";
import { nearestSlot } from "./folder-slots";
import type { FolderSlot, ManagedDocument, ManagedFolder } from "./guards";
import {
  folderImportReport,
  importYamlFilesIntoFolder,
  pickImportFiles,
} from "./import-yaml";
import {
  coOwnsPublicFolder,
  inOpenAreaTree,
  inPersonalFolder,
} from "./library-collections";
import { MOVE_LABELS, moveErrorMessage } from "./move-dialog";
import type { MoveTarget } from "./move-destinations";
import { projectCreateHere } from "./project/project-create";
import {
  productCreateHere,
  productFromEntryAllowed,
} from "./product/product-create";
import { offered, ownsFolder, useManagedSession } from "./session";
import {
  knownFolders,
  managedClient,
  managedNavActions,
  managedNavStore,
  useManagedNav,
} from "./store";
import { FILE_IMPORT_LABELS, importFilesByType } from "./file-import";
import { importFilesAsDrafts } from "./file-import-flow";

export interface FolderActions {
  /**
   * Every folder here is in the caller's own Personal tree: New folder… needs no ownership of
   * the folder itself. Elsewhere it is offered on the folders the caller owns.
   */
  personal?: boolean;
  /**
   * Whether the caller owns a folder here; by default its explicit owners say
   * (`ownsFolder`). Inside Public an administrator owns every folder by role (DG-126) and
   * everyone else none.
   */
  owns?: (folder: ManagedFolder) => boolean;
  /**
   * The actions for this folder and everything below it, when they differ from the parent's:
   * inside Public a person who co-owns an ordinary folder gets the administrator's actions there
   * (DG-134).
   */
  within?: (
    folder: ManagedFolder,
    known: readonly ManagedFolder[],
  ) => FolderActions;
  newDiagram?: (
    folder: ManagedFolder,
    kind?: "diagram" | "doc" | "story",
  ) => void;
  /** The menu item for `newDiagram` when it makes something else ("New component…"). */
  newLabel?: string;
  /**
   * "Import file…": picked files, each by its own type (YAML documents, PDF and Office drafts);
   * offered wherever `newDiagram` is.
   */
  importFile?: (folder: ManagedFolder) => void;
  /**
   * DG-201: a dropped folder or a .zip of Markdown files becomes documents in this folder,
   * after a review (`import-folder-dialog.tsx`); offered wherever `importFile` is.
   */
  importFolder?: (folder: ManagedFolder) => void;
  /**
   * DG-388: files dropped from the computer on this folder, routed as "Import file…" routes a
   * pick; offered wherever `newDiagram` is.
   */
  importFiles?: (folder: ManagedFolder, files: readonly File[]) => void;
  newFolder?: (folder: ManagedFolder) => void;
  /**
   * DG-260: a project (its folder and its project file) in this folder; offered in any folder of the
   * caller's own Personal tree (the root included, DG-297) and, to administrators, in Public/Projects
   * (`projectCreateHere`).
   */
  newProject?: (folder: ManagedFolder) => void;
  /**
   * DG-256: a product (its folder and its product file) in this folder; offered in and below
   * Public › Products to those who create there, and in any folder of the caller's own
   * Personal tree, the root included (`productCreateHere`).
   */
  newProduct?: (folder: ManagedFolder) => void;
  /**
   * DG-259: a product made from a catalog entry the caller picks, in this folder; offered
   * wherever `newProduct` is.
   */
  newProductFromCatalog?: (folder: ManagedFolder) => void;
  /** Delete an (empty) folder the caller owns; never offered for a Personal root. */
  deleteFolder?: (folder: ManagedFolder) => void;
  /** Rename a folder the caller owns; never offered for a Personal root. */
  renameFolder?: (folder: ManagedFolder) => void;
  /** Rename a diagram, component or template; changes the name Atlas shows, not its YAML title. */
  renameDocument?: (document: ManagedDocument) => void;
  /**
   * A dragged row was dropped on this folder (offered where `resource.move` is): the move
   * preview decides between a refusal, the Move dialog and an immediate move.
   */
  drop?: (item: DragItem, target: ManagedFolder, at?: HTMLElement) => void;
  /**
   * DG-154: a dragged multi-selection was dropped on this folder: the batch Move dialog opens
   * with this folder chosen, and checks every item before anything moves.
   */
  dropMany?: (targets: readonly MoveTarget[], target: ManagedFolder) => void;
  share?: (folder: ManagedFolder) => void;
  /** Who has access, read-only: wherever Share… is not offered. */
  access?: (folder: ManagedFolder) => void;
  documentAccess?: (document: ManagedDocument) => void;
  move?: (folder: ManagedFolder) => void;
  /**
   * DG-181: publish a folder of the caller's own Personal tree to Public as a copy; never a
   * Personal root or a fixed folder (the server refuses both).
   */
  publishFolder?: (folder: ManagedFolder) => void;
  moveDocument?: (document: ManagedDocument) => void;
  deleteDocument?: (document: ManagedDocument) => void;
}

/** The three sets the areas use, and the Personal root they were made for. */
export interface FolderActionSets {
  /** Shared with me (and the default for a folder outside Personal and Public). */
  actions: FolderActions;
  personalActions: FolderActions;
  publicActions: FolderActions;
  personalRootId: string | null;
}

/**
 * The folder dialogs' requests, one builder per action: the tree and the explorer build the
 * same request for the same folder, so they open the same dialog.
 */
export const folderRequests = {
  newFolder: (
    folder: ManagedFolder,
    personal: boolean,
    inPublic = false,
    parentLabel?: string,
  ): ActionRequest => ({
    kind: "new-folder",
    folder,
    personal,
    public: inPublic,
    ...(parentLabel === undefined ? {} : { parentLabel }),
  }),
  rename: (folder: ManagedFolder): ActionRequest => ({
    kind: "rename-folder",
    folder,
  }),
  access: (folder: ManagedFolder): ActionRequest => ({
    kind: "access",
    target: { kind: "folder", folder },
  }),
  move: (folder: ManagedFolder): ActionRequest => ({
    kind: "move",
    target: {
      kind: "folder",
      id: folder.id,
      name: folder.name,
      currentFolderId: folder.parentId,
    },
  }),
  publish: (folder: ManagedFolder): ActionRequest => ({
    kind: "publish-folder",
    folder,
  }),
  newProject: (folder: ManagedFolder): ActionRequest => ({
    kind: "new-project",
    folder,
  }),
  newProduct: (folder: ManagedFolder, inPublic: boolean): ActionRequest => ({
    kind: "new-product",
    folder,
    inPublic,
  }),
  newProductFromCatalog: (folder: ManagedFolder): ActionRequest => ({
    kind: "new-product-from-catalog",
    folder,
  }),
  delete: (folder: ManagedFolder): ActionRequest => ({
    kind: "delete-folder",
    target: { id: folder.id, name: folder.name, parentId: folder.parentId },
  }),
} as const;

/** The document dialogs' requests (the tree's row menus, later the explorer). */
export const documentRequests = {
  access: (document: ManagedDocument): ActionRequest => ({
    kind: "access",
    target: { kind: "document", document },
  }),
  rename: (document: ManagedDocument): ActionRequest => ({
    kind: "rename-document",
    document,
  }),
  move: (document: ManagedDocument): ActionRequest => ({
    kind: "move",
    target: {
      kind: "document",
      id: document.id,
      name: document.title,
      currentFolderId: document.folderId,
      documentKind: document.kind,
    },
  }),
  delete: (document: ManagedDocument): ActionRequest => ({
    kind: "delete-document",
    target: {
      id: document.id,
      title: document.title,
      folderId: document.folderId,
      kind: document.kind,
      publicationId: document.publicationId,
    },
  }),
} as const;

/**
 * The folder "…" button whose menu item opened the dialog on screen. Radix hands focus back
 * to what was focused when a dialog opened, here a menu item that is gone by the time the
 * dialog closes, and the closing menu's own hand-back to its button lands while the dialog
 * is open (the dialog then pulls focus back and selects the text of a field being typed
 * in). So the menu leaves focus to the dialog, and the button gets it back when the dialog
 * closes (`restoreMenuFocus`).
 */
let menuTrigger: HTMLElement | null = null;

/** A tree menu item is about to open a dialog (`null`: a row menu, which takes none back). */
export function rememberMenuTrigger(trigger: HTMLElement | null): void {
  menuTrigger = trigger;
}

/** How long a folder's "…" button is followed after its dialog closed, in ms. */
const FOLLOW_MS = 3000;

/**
 * The "…" button of folder `id` as the tree draws it now, on screen and not inert: a sharing
 * change reloads the tree, which can draw the folder's row again in another group (Shared with
 * everyone), as a new element.
 */
export function folderMenuButton(id: string): HTMLElement | null {
  return (
    [
      ...document.querySelectorAll<HTMLElement>(
        `button[data-folder-menu="${CSS.escape(id)}"]`,
      ),
    ].find(
      (button) =>
        !button.closest("[inert]") && button.getClientRects().length > 0,
    ) ?? null
  );
}

/**
 * After a folder menu's dialog closed: focus its "…" button again (`focus: false` forgets it).
 * The tree may reload after the dialog has closed (a sharing change does, in the background):
 * when that redraws the button that has focus, focus follows to the folder's new button, for
 * `FOLLOW_MS`, unless the person has moved it elsewhere.
 */
export function restoreMenuFocus(focus = true): void {
  const trigger = menuTrigger;
  menuTrigger = null;
  if (!focus || !trigger) return;
  const id = trigger.getAttribute("data-folder-menu");
  const current = (): HTMLElement | null =>
    trigger.isConnected ? trigger : id ? folderMenuButton(id) : null;
  focusSoon(current, undefined, 300);
  if (id) followMenuButton(id);
}

/**
 * Once focus is back on folder `id`'s "…" button: when that button leaves the page while it
 * has focus (focus falls to the body), focus the folder's button as drawn now, as soon as it
 * is there. Stops when the person moves focus elsewhere, or after `FOLLOW_MS`.
 */
function followMenuButton(id: string): void {
  let held: HTMLElement | null = null;
  const until = Date.now() + FOLLOW_MS;
  const look = () => {
    if (Date.now() > until) return;
    const active = document.activeElement;
    if (!held) {
      if (active?.getAttribute("data-folder-menu") === id)
        held = active as HTMLElement;
    } else if (active !== held) {
      if (held.isConnected || (active && active !== document.body)) return;
      const next = folderMenuButton(id);
      if (next) {
        next.focus();
        held = next;
      }
    }
    setTimeout(look, 50);
  };
  setTimeout(look, 50);
}

/** How a request's dialog hands focus back: per request kind. */
export type FocusReturn = (request: ActionRequest) => ActionClosed | undefined;

/**
 * The tree's focus return: the folder menu's "…" button, as before the action host. A created
 * diagram opens and its tab takes focus instead; renaming or trashing a document from its row
 * hands nothing back.
 */
export const treeFocusReturn: FocusReturn = (request) => {
  switch (request.kind) {
    case "rename-document":
    case "delete-document":
    case "copy":
      return undefined;
    case "create":
    case "new-project":
    case "new-product":
    case "new-product-from-catalog":
      return (done) => restoreMenuFocus(!done);
    default:
      return () => restoreMenuFocus();
  }
};

/**
 * "Import file…" and files dropped on a folder (owner requirement 2026-11-24, DG-388): each file
 * goes by its own type. YAML files become documents in `folder` through the YAML import (one
 * review, one report, nothing opens); PDF and Office files each become a private draft there (the
 * last one opens); any other file is refused with a plain notice. The server authorizes each.
 */
async function importInto(
  folder: ManagedFolder,
  files: readonly File[],
  personalRootId: string | null,
) {
  await importFilesByType(files, {
    yaml: (yaml) => importYamlInto(folder, yaml, personalRootId),
    convert: (converted) => convertInto(folder, converted),
    refuse: (refused) =>
      void toast.error(
        FILE_IMPORT_LABELS.refused(refused.map((file) => file.name)),
        { description: FILE_IMPORT_LABELS.unsupported },
      ),
  });
}

/** The YAML files of an import: documents in `folder`, reported in one notice. */
async function importYamlInto(
  folder: ManagedFolder,
  files: File[],
  personalRootId: string | null,
) {
  const result = await importYamlFilesIntoFolder(files, folder.id);
  // The person cancelled the reference review: nothing was created.
  if (result === null) return;
  const { success, failure } = folderImportReport(
    result,
    folder.id === personalRootId ? AREA_LABELS.personal : folder.name,
  );
  if (success) toast.success(success);
  if (failure) toast.error(failure.title, { description: failure.description });
}

/**
 * The PDF and Office files of an import: private drafts. A Catalog folder takes no document (as
 * the Create dialog says).
 */
async function convertInto(folder: ManagedFolder, files: File[]) {
  const known = knownFolders(managedNavStore.get());
  if (nearestSlot(folder.id, known) === "catalog-root")
    return void toast.error(FILE_IMPORT_LABELS.failed, {
      description: FILE_IMPORT_LABELS.notInCatalog,
    });
  await importFilesAsDrafts(folder.id, files);
}

/**
 * A row was dropped on a folder: the same move preview as "Move to…" decides. Blocked history
 * is refused here; a move that widens access, or locks people out of diagrams (DG-132), opens
 * the Move dialog on that preview, where the confirmation is ticked as always; anything else
 * is committed at once.
 */
async function dropOnto(
  item: DragItem,
  target: ManagedFolder,
  open: (request: ActionRequest) => void,
  at?: HTMLElement,
) {
  try {
    const client = managedClient();
    const preview = await client.previewMove(item.kind, item.id, target.id);
    const outcome = decideDrop(preview);
    if (outcome === "blocked") return void toast.error(MOVE_LABELS.blocked);
    if (outcome === "confirm")
      return open({
        kind: "move",
        target: {
          kind: item.kind,
          id: item.id,
          name: item.name,
          currentFolderId: item.currentFolderId,
          preview,
        },
        // Back to the folder it was dropped on: a drag left nothing focused to return to.
        onClosed: () => focusSoon(() => dropFocusTarget(at)),
      });
    await client.commitMove(
      item.kind,
      item.id,
      {
        previewId: preview.id,
        destinationFolderId: preview.destinationFolderId,
        expectedDestinationEtag: preview.destinationEtag,
        acknowledgeExposure: false,
      },
      preview.sourceEtag,
    );
    toast.success(MOVE_LABELS.moved, { id: MOVE_TOAST_ID });
    await managedNavActions.refreshAll();
    if (item.kind === "document" && item.currentFolderId)
      void announceDesignChange({
        client: managedClient,
        documentId: item.id,
        fromFolderId: item.currentFolderId,
        toFolderId: target.id,
        errorMessage: moveErrorMessage,
        show: toast,
        showError: toast.error,
        undo: async () => {
          const done = await moveDocumentBack(
            managedClient,
            item.id,
            item.currentFolderId as string,
          );
          if (done) await managedNavActions.refreshAll();
          return done;
        },
      });
  } catch (error) {
    toast.error(moveErrorMessage(error));
  }
}

/**
 * The action sets for a session (pure; `useFolderActions` is the hook). `personalRootId`: the
 * caller's Personal root once it has loaded (New folder… in Personal waits for it). `focus`:
 * how each dialog hands focus back (the tree's by default).
 */
export function folderActionSets(
  session: ManagedSession | null,
  personalRootId: string | null,
  focus: FocusReturn = treeFocusReturn,
): FolderActionSets {
  const open = (request: ActionRequest) => {
    const onClosed = request.onClosed ?? focus(request);
    openAction(onClosed ? { ...request, onClosed } : request);
  };
  const owned = (folder: ManagedFolder) => ownsFolder(session, folder);
  const actions: FolderActions = {
    newDiagram: offered(session, "document.create")
      ? (folder, kind) =>
          open({
            kind: "create",
            folder,
            ...(kind ? { initial: { folder: folder.id, kind } } : {}),
          })
      : undefined,
    importFile: offered(session, "document.create")
      ? (folder) =>
          void pickImportFiles().then((files) =>
            importInto(folder, files, personalRootId),
          )
      : undefined,
    importFiles: offered(session, "document.create")
      ? (folder, files) => void importInto(folder, files, personalRootId)
      : undefined,
    importFolder: offered(session, "document.create")
      ? (folder) =>
          open({
            kind: "import-folder",
            folder,
            folderLabel:
              folder.id === personalRootId ? AREA_LABELS.personal : folder.name,
          })
      : undefined,
    // Outside Personal the person names themselves as the owner (`createOwnedFolder`).
    newFolder: offered(session, "folder.create")
      ? (folder) =>
          owned(folder)
            ? open(folderRequests.newFolder(folder, false, false, folder.name))
            : undefined
      : undefined,
    renameFolder: offered(session, "folder.manage")
      ? (folder) =>
          owned(folder) && !mayBePersonalRoot(folder)
            ? open(folderRequests.rename(folder))
            : undefined
      : undefined,
    deleteFolder: offered(session, "folder.manage")
      ? (folder) =>
          owned(folder) && !mayBePersonalRoot(folder)
            ? open(folderRequests.delete(folder))
            : undefined
      : undefined,
    share: offered(session, "folder.manage")
      ? (folder) =>
          owned(folder) ? open(folderRequests.access(folder)) : undefined
      : undefined,
    access: (folder) => open(folderRequests.access(folder)),
    documentAccess: (document) => open(documentRequests.access(document)),
    move: offered(session, "resource.move")
      ? (folder) =>
          owned(folder) ? open(folderRequests.move(folder)) : undefined
      : undefined,
    moveDocument: offered(session, "resource.move")
      ? (document) => open(documentRequests.move(document))
      : undefined,
    renameDocument: offered(session, "document.write")
      ? (document) => open(documentRequests.rename(document))
      : undefined,
    drop: offered(session, "resource.move")
      ? (item, target, at) => void dropOnto(item, target, open, at)
      : undefined,
    dropMany: offered(session, "resource.move")
      ? (targets, target) =>
          open({
            kind: "move-batch",
            targets: [...targets],
            destination: target.id,
          })
      : undefined,
    deleteDocument: offered(session, "document.delete")
      ? (document) => open(documentRequests.delete(document))
      : undefined,
  };
  const mayCreate = offered(session, "folder.create");
  // DG-260: New project…, where the server accepts one (`projectCreateHere`).
  const newProject: FolderActions["newProject"] = mayCreate
    ? (folder) => open(folderRequests.newProject(folder))
    : undefined;
  // DG-256: New product…, where the server accepts one (`productCreateHere`).
  const newProductIn = (inPublic: boolean): FolderActions["newProduct"] =>
    mayCreate
      ? (folder) => open(folderRequests.newProduct(folder, inPublic))
      : undefined;
  // DG-259: From catalog entry…, wherever New product… is.
  const newProductFromCatalog: FolderActions["newProductFromCatalog"] =
    mayCreate
      ? (folder) => open(folderRequests.newProductFromCatalog(folder))
      : undefined;
  const administrator = isAdministratorSession(session);
  // The set for one folder keeps `within`: the tree hands a folder's own set to its children.
  const withProject = (
    set: FolderActions,
    personal: boolean,
  ): FolderActions => {
    const newProduct = newProductIn(!personal);
    if (!newProject && !newProduct) return set;
    const resolved: FolderActions = {
      ...set,
      within: (folder, known) => {
        const project =
          newProject &&
          projectCreateHere(folder, known, { personal, administrator });
        const product =
          newProduct && productCreateHere(folder, known, { personal });
        return project || product
          ? {
              ...resolved,
              ...(project ? { newProject } : {}),
              ...(product ? { newProduct, newProductFromCatalog } : {}),
            }
          : resolved;
      },
    };
    return resolved;
  };
  // Everything in the Personal tree is the caller's own: per-resource authority is known.
  const personalBase: FolderActions = {
    ...actions,
    personal: true,
    publishFolder: offered(session, "proposal.submit")
      ? (folder) => open(folderRequests.publish(folder))
      : undefined,
    newFolder:
      personalRootId && offered(session, "folder.create")
        ? (folder) =>
            open(
              folderRequests.newFolder(
                folder,
                true,
                false,
                folder.id === personalRootId
                  ? AREA_LABELS.personal
                  : folder.name,
              ),
            )
        : undefined,
  };
  const personalActions = withProject(personalBase, true);
  // Inside Public an administrator owns every folder by role and creates, renames, moves and
  // deletes there (DG-126); so does a co-owner of an ordinary folder, in that folder and below
  // it (DG-134). Everyone else reads. Access… opens the one dialog, editable for those who
  // manage the folder; there is no separate Share… inside Public.
  const ownedPublicBase: FolderActions = {
    ...actions,
    owns: () => true,
    share: undefined,
    newFolder: offered(session, "folder.create")
      ? (folder) =>
          open(folderRequests.newFolder(folder, false, true, folder.name))
      : undefined,
    renameFolder:
      actions.renameFolder && ((folder) => open(folderRequests.rename(folder))),
    deleteFolder:
      actions.deleteFolder && ((folder) => open(folderRequests.delete(folder))),
    move: actions.move && ((folder) => open(folderRequests.move(folder))),
  };
  const ownedPublic = withProject(ownedPublicBase, false);
  const readerPublic: FolderActions = {
    owns: () => false,
    access: actions.access,
    documentAccess: actions.documentAccess,
    within: (folder, known) =>
      coOwnsPublicFolder(session?.subject.id ?? null, folder.id, known)
        ? ownedPublic
        : readerPublic,
  };
  const publicActions = administrator ? ownedPublic : readerPublic;
  return { actions, personalActions, publicActions, personalRootId };
}

/** The action sets for the signed-in person, as the sidebar tree uses them. */
export function useFolderActions(focus?: FocusReturn): FolderActionSets {
  const session = useManagedSession();
  const personalRootId = useManagedNav((s) =>
    s.personal.area?.status === "ready" ? s.personal.area.root.id : null,
  );
  return folderActionSets(session, personalRootId, focus);
}

/** The fixed catalog folder: the Catalog root (DG-299; Personal has none since DG-297). */
const CATALOG_SLOTS: ReadonlySet<FolderSlot> = new Set<FolderSlot>([
  "catalog-root",
]);

/**
 * DG-187: whether `folder` is a catalog folder or below one, among the loaded folders: its
 * nearest fixed folder (or itself) is a Catalog. Its folder menu offers catalog actions, never
 * New diagram or Import file (`FolderActionContext.catalog`).
 */
export function inCatalogTree(
  folder: Pick<ManagedFolder, "id">,
  known: readonly Pick<ManagedFolder, "id" | "parentId" | "slot">[],
): boolean {
  const slot = nearestSlot(folder.id, known);
  return slot !== undefined && CATALOG_SLOTS.has(slot);
}

/**
 * The actions for one folder wherever it is shown, as the tree resolves them: Personal's set
 * inside Personal, Public's (narrowed by `within` for a co-owner) inside Public and Catalog, the shared set
 * anywhere else.
 */
export function actionsForFolder(
  folder: ManagedFolder,
  known: readonly ManagedFolder[],
  sets: FolderActionSets,
): FolderActions {
  const base = inPersonalFolder(folder.id, sets.personalRootId, known)
    ? sets.personalActions
    : inOpenAreaTree(folder.id, known)
      ? sets.publicActions
      : sets.actions;
  return base.within ? base.within(folder, known) : base;
}

/**
 * DG-259: the folder a catalog entry's "Create product from this entry" makes its product in:
 * Public › Products, when the caller may create a product there (`newProductFromCatalog` in its
 * resolved actions). `null` while Public is not loaded or for anyone else.
 */
export function catalogProductFolder(
  known: readonly ManagedFolder[],
  sets: FolderActionSets,
): ManagedFolder | null {
  const products = known.find((folder) => folder.slot === "public-products");
  if (!products) return null;
  return actionsForFolder(products, known, sets).newProductFromCatalog
    ? products
    : null;
}

/**
 * DG-259: where "Create product from this entry" makes `entry`'s product, or `null` when it is
 * not offered: the entry is a part, the icon-only glyphs, or bound to a product already
 * (`productFromEntryAllowed`), or the caller creates no product in Public › Products.
 */
export function entryProductFolder(
  entry: Parameters<typeof productFromEntryAllowed>[0],
  known: readonly ManagedFolder[],
  sets: FolderActionSets,
): ManagedFolder | null {
  return productFromEntryAllowed(entry)
    ? catalogProductFolder(known, sets)
    : null;
}
