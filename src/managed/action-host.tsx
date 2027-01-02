/**
 * One host for the folder and document dialogs (DG-153, RS-11 section 6.11). The sidebar tree,
 * the Home folder tiles and (later) the explorer ask for a dialog with `openAction`; the one
 * `ManagedActionHost`, mounted once in the shell for a managed session, shows it. No surface
 * renders a dialog of its own, so the same request from two places opens the same dialog with
 * the same side effects.
 *
 * Only the requested dialog is mounted. As it closes it stays rendered closed until its exit
 * animation has played (as the sidebar's and the document page's always-mounted dialogs did),
 * except the Create dialog, which always unmounts at once. Each
 * surface keeps its own focus return through `onClosed`, which runs as the dialog closes.
 *
 * The open document keeps its own History, Published versions, Used in, Move, Trash and Access
 * dialogs (`document-view.tsx`); only its File menu's Suggest changes, Publish to Public and
 * Make a copy come here, with the document they act on named explicitly.
 */
import {
  Fragment,
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactElement,
} from "react";
import { ConfirmDialog, toast } from "@elabs-ai/components-ui";
import type { CreateDialogProps } from "../home/create-dialog";
import { navigate, parseRoute } from "../routes/use-hash";
import { createStore } from "../state/create-store";
import { forgetExternalDocument } from "../state/external-documents";
import { managedPath } from "../state/managed-path";
import { AccessDialog, type AccessTarget } from "./access-dialog";
import { managedErrorMessage } from "./client";
import { makeCopy, type CopySource } from "./copy-document";
import { CopyRowsDialog } from "./copy-rows-dialog";
import { DeleteDocumentDialog, type DeleteTarget } from "./delete-document";
import {
  maybePackagedDraft,
  openPackageDraft,
  readPackagedDraft,
  type PackagedDraft,
} from "./design-draft-package";
import { DeleteFolderDialog, type DeleteFolderTarget } from "./delete-folder";
import { proposalRefusal } from "./document-permissions";
import { requestDocumentRefresh } from "./document-refresh";
import { managedDocumentStore } from "./document-store";
import {
  renameDocumentErrorMessage,
  renameFolderErrorMessage,
  renameManagedDocument,
  renameManagedFolder,
} from "./folder-commands";
import type { ManagedDocument, ManagedFolder, ManagedRevision } from "./guards";
import { MoveDialog, type MoveTarget } from "./move-dialog";
import { BatchMoveDialog, BatchTrashDialog } from "./batch-dialogs";
import type { BatchTrashTarget } from "./batch-actions";
import { NameDialog } from "./name-dialog";
import { NAV_LABELS } from "./nav-labels";
import { NewFolderDialog } from "./new-folder-dialog";
import { SubmitProposalDialog } from "./proposals";
import { CreateProjectDialog } from "./project/create-project-dialog";
import { CreateProductDialog } from "./product/create-product-dialog";
import { createProductFromEntry } from "./product/create-from-catalog";
import { PRODUCT_CREATE_LABELS } from "./product/product-create";
import { PublishFolderDialog } from "./publish-folder-dialog";
import { SaveTemplateDialog } from "./tables/save-template-dialog";
import { TakeBackDialog, type TakeBackTarget } from "./tables/take-back-dialog";
import { applyManagedDocumentRename } from "./rename-effects";
import { ImportFolderDialog } from "./import-folder-dialog";
import { REPLACE_MARKDOWN_LABELS } from "./markdown-import";
import { REPLACE_CONTENT_LABELS } from "./replace-content";
import { managedClient, managedNavActions, useKnownFolders } from "./store";
import { WorkbookImportHost } from "./workbook-import-host";

/** The shared Create dialog, loaded when first opened (2026-10-06). */
const ManagedCreateDialog = lazy(() => import("./managed-create-dialog"));

/**
 * DG-259: choosing the catalog entry a product is made from, loaded when first opened. DG-516:
 * the search modal's list of the entries (`CatalogChooser`), ranked in the browser.
 */
const CatalogChooser = lazy(() =>
  import("./reference-picker/catalog-chooser").then((module) => ({
    default: module.CatalogChooser,
  })),
);

/** DG-552: a design draft drawn on real work, loaded when first opened. */
const DesignDraftPreviewDialog = lazy(
  () => import("../reviews/design-draft-preview"),
);

/**
 * Runs as the request's dialog closes. `done`: the host saw the action succeed (a diagram was
 * created and opened, a folder created, renamed, moved or deleted, a document renamed, moved or
 * moved to Trash, a copy made). Access, Submit and Publish report `false`: their dialogs close
 * on success and on cancel alike without telling the host which.
 */
export type ActionClosed = (done: boolean) => void;

/** A dialog (or, for "copy", an immediate command) one of the surfaces asks for. */
export type ActionRequest = (
  | {
      kind: "create";
      folder: Pick<ManagedFolder, "id">;
      initial?: CreateDialogProps["initial"];
    }
  | {
      kind: "new-folder";
      folder: ManagedFolder;
      /** In the caller's own Personal tree: no owners to name, no restriction to choose. */
      personal: boolean;
      /** Inside Public: every folder keeps the area's access. */
      public?: boolean;
      /** The Personal area's name when the parent is its root. */
      parentLabel?: string;
    }
  | { kind: "rename-folder"; folder: ManagedFolder }
  | { kind: "rename-document"; document: ManagedDocument }
  | { kind: "delete-folder"; target: DeleteFolderTarget }
  | { kind: "delete-document"; target: DeleteTarget }
  | { kind: "move"; target: MoveTarget }
  /**
   * DG-154: a multi-selection's Move (one preview per item, one confirmation); `destination`:
   * the folder the selection was dropped on, chosen already.
   */
  | { kind: "move-batch"; targets: MoveTarget[]; destination?: string }
  /** DG-154: a multi-selection's Move to Trash, one confirmation listing the items. */
  | { kind: "trash-batch"; targets: BatchTrashTarget[] }
  | { kind: "access"; target: AccessTarget }
  /** DG-181: publish a folder of the caller's own Personal tree to Public as a copy. */
  | { kind: "publish-folder"; folder: ManagedFolder }
  /** DG-260: a project folder and its file in `folder` (`createProject`). */
  | { kind: "new-project"; folder: ManagedFolder }
  /** DG-256: a product folder and its file in `folder` (`createProduct`). */
  | { kind: "new-product"; folder: ManagedFolder; inPublic: boolean }
  /**
   * DG-259: a product in `folder` from the catalog entry the person picks
   * (`createProductFromCatalog`).
   */
  | { kind: "new-product-from-catalog"; folder: ManagedFolder }
  | {
      kind: "submit" | "publish";
      document: ManagedDocument;
      /** The revision proposed; read from the server when the caller has none on screen. */
      head?: ManagedRevision;
    }
  /**
   * DG-187: a diagram's Replace content… asks before its text is replaced; `apply` writes the
   * picked file's text and runs only on confirmation.
   */
  | {
      kind: "replace-content";
      title: string;
      fileName: string;
      apply: () => Promise<void>;
    }
  /**
   * DG-201: a document's Replace from Markdown… asks the same way; `apply` saves the picked
   * file's text as a new revision and runs only on confirmation.
   */
  | {
      kind: "replace-markdown";
      fileName: string;
      apply: () => Promise<void>;
    }
  /** DG-552: what a design draft looks like on real work, and the version it needs. */
  | { kind: "design-preview"; document: ManagedDocument }
  /** DG-587: a table, or a workbook with its tables, as a template of one's own or for all. */
  | {
      kind: "save-template";
      document: Pick<
        ManagedDocument,
        "id" | "title" | "kind" | "parentDocumentId"
      >;
    }
  /** DG-588: a published table comes back from Public to its author's own. */
  | { kind: "take-back"; document: TakeBackTarget }
  /** DG-201: a dropped folder or a .zip of Markdown files, reviewed, into `folder`. */
  | { kind: "import-folder"; folder: ManagedFolder; folderLabel: string }
  /**
   * Copy to Personal: no dialog, the copy is made and opened at once (`makeCopy`). `suggest`
   * (DG-315): a reader's Suggest changes…, the copy opens to edit with its notice.
   */
  | {
      kind: "copy";
      document: CopySource;
      suggest?: boolean;
    }
) & {
  onClosed?: ActionClosed;
};

interface State {
  /** The request shown, or (while `open` is false) the one whose dialog is fading out. */
  request: ActionRequest | null;
  /** The dialog is open; false while a closed request plays its exit animation. */
  open: boolean;
  /** Counts requests, so a new one always mounts a fresh dialog. */
  serial: number;
}

const actionStore = createStore<State>({
  request: null,
  open: false,
  serial: 0,
});

/** How long a closed dialog stays rendered for its exit animation (it takes about 150 ms). */
const EXIT_MS = 400;

/** Requests whose action the host saw succeed. */
const succeeded = new WeakSet<ActionRequest>();
/** The address when a "create" request opened: a created diagram navigates away from it. */
const openedAt = new WeakMap<ActionRequest, string>();

/**
 * DG-188: where a request's dialog hands focus back when the surface that asked for it names
 * no return of its own (no `onClosed`), as the document File menu's Suggest changes and
 * Publish to Public do. It is what had focus when the request came (`openerOf`). A dialog
 * opened without a `DialogTrigger` would otherwise drop focus on the page.
 */
const openers = new WeakMap<ActionRequest, HTMLElement>();

/**
 * The opener behind `active`. A menu item is gone once its menu has closed, so for one the
 * place it was stands in: its menu's trigger (the element the menu is labelled by), and for a
 * submenu's item the trigger of the menu that holds its submenu, as `focusFileMenu` hands
 * focus back to the File menu's trigger. A context menu names no trigger: then none.
 */
function openerOf(active: Element | null): HTMLElement | null {
  let element = active;
  for (
    let menu = element?.closest('[role="menu"]') ?? null;
    menu;
    menu = element?.closest('[role="menu"]') ?? null
  ) {
    const trigger = menu.getAttribute("aria-labelledby");
    element = trigger ? menu.ownerDocument.getElementById(trigger) : null;
  }
  const view = element?.ownerDocument.defaultView;
  if (!element || !view || !(element instanceof view.HTMLElement)) return null;
  return element === element.ownerDocument.body ? null : element;
}

/**
 * `onCloseAutoFocus` for a request's dialog: back to its opener while it is still on the page.
 * A request with `onClosed` leaves focus to its surface, which hands it back itself.
 */
function returnFocus(request: ActionRequest) {
  return (event: Event) => {
    if (request.onClosed) return;
    const opener = openers.get(request);
    if (!opener?.isConnected) return;
    event.preventDefault();
    opener.focus();
  };
}

function currentHash(): string {
  return typeof window === "undefined" ? "" : window.location.hash;
}

/**
 * Show `request`'s dialog (one at a time: a new request replaces the one on screen). "copy"
 * opens no dialog: it makes the copy now and reports through `onClosed`.
 */
export function openAction(request: ActionRequest): void {
  if (request.kind === "copy") {
    void makeCopy(
      request.document,
      request.suggest ? { suggest: true } : {},
    ).then((done) => request.onClosed?.(done));
    return;
  }
  if (request.kind === "create") openedAt.set(request, currentHash());
  const opener = openerOf(globalThis.document?.activeElement ?? null);
  if (opener) openers.set(request, opener);
  // A dialog still fading out is replaced at once: nothing of it carries into this one.
  actionStore.set((state) => ({
    request,
    open: true,
    serial: state.serial + 1,
  }));
}

/** Remove whatever the host shows at once, without running its `onClosed`. */
export function closeAction(): void {
  actionStore.set({ request: null, open: false });
}

/**
 * The document page left `documentId`: a Suggest changes, Publish to Public or design preview
 * request for it closes (it is about that document's head, and must not stay open over another
 * page).
 * Requests for other documents, and every other kind, stay.
 */
export function closeActionFor(documentId: string): void {
  const { request } = actionStore.get();
  if (
    (request?.kind === "submit" ||
      request?.kind === "publish" ||
      request?.kind === "design-preview") &&
    request.document.id === documentId
  )
    closeAction();
}

/** The request whose dialog is open, for code outside React (and the tests). */
export function currentAction(): ActionRequest | null {
  const { request, open } = actionStore.get();
  return open ? request : null;
}

/** What the host renders: the request (open, or fading out) and its key. For the tests. */
export function actionHostState(): Readonly<State> {
  return actionStore.get();
}

function useActionState(): State {
  return useSyncExternalStore(
    actionStore.subscribe,
    actionStore.get,
    actionStore.get,
  );
}

/** The request whose dialog is open, or `null`. */
export function useOpenAction(): ActionRequest | null {
  const { request, open } = useActionState();
  return open ? request : null;
}

/**
 * Close `request`'s dialog if it is the open one: at once for Create, else keep it rendered
 * closed for its exit animation. Whether it was the open one.
 */
function dismiss(request: ActionRequest): boolean {
  const { request: shown, open, serial } = actionStore.get();
  if (shown !== request || !open) return false;
  if (request.kind === "create") {
    closeAction();
    return true;
  }
  actionStore.set({ open: false });
  setTimeout(() => {
    const state = actionStore.get();
    if (state.serial === serial && !state.open) closeAction();
  }, EXIT_MS);
  return true;
}

/** The request's dialog closed: close it (once) and tell the surface that opened it. */
function finish(request: ActionRequest): void {
  if (dismiss(request)) request.onClosed?.(succeeded.has(request));
}

/** `onOpenChange` for the request's dialog: only a close matters. */
function closer(request: ActionRequest) {
  return (open: boolean) => {
    if (!open) finish(request);
  };
}

/**
 * A document left for Trash: its tab closes, and when it is the one shown, Home shows instead
 * (the same outcome from the tree, a Home card or the explorer).
 */
export function afterDocumentDeleted(documentId: string): void {
  const path = managedPath(documentId);
  const route = parseRoute(currentHash());
  forgetExternalDocument(path);
  if (route.kind === "doc" && route.path === path) navigate({ kind: "home" });
}

/**
 * The dialog element for `request` (pure apart from its callbacks, for the render tests).
 * Exported so a test can read which dialog, and with which words, a request shows: the
 * dialogs render in a portal, which static markup never contains. `open: false` renders it
 * closed, as it fades out (a dialog that closes on a `null` target gets `null`).
 */
export function actionDialog(
  request: ActionRequest,
  open = true,
): ReactElement | null {
  const close = closer(request);
  switch (request.kind) {
    case "create":
      // 2026-10-06: the shared Create dialog, saving into this folder (always unmounted).
      if (!open) return null;
      return (
        <Suspense fallback={null}>
          <ManagedCreateDialog
            open
            onOpenChange={(next) => {
              if (next || !dismiss(request)) return;
              // A created diagram opens and its tab takes focus (after this close).
              const before = openedAt.get(request);
              setTimeout(() => request.onClosed?.(currentHash() !== before));
            }}
            initial={request.initial ?? { folder: request.folder.id }}
          />
        </Suspense>
      );
    case "new-folder":
      return (
        <NewFolderDialog
          target={
            open
              ? {
                  folder: request.folder,
                  personal: request.personal,
                  public: request.public,
                  parentLabel: request.parentLabel,
                }
              : null
          }
          onCreated={() => succeeded.add(request)}
          onOpenChange={close}
        />
      );
    case "rename-folder": {
      const { folder } = request;
      return (
        <NameDialog
          open={open}
          onOpenChange={close}
          title={NAV_LABELS.renameFolderTitle}
          description={NAV_LABELS.renameFolderDescription(folder.name)}
          label={NAV_LABELS.renameFolderLabel}
          submitLabel={NAV_LABELS.renameFolderSubmit}
          workingLabel={NAV_LABELS.renameFolderWorking}
          initialValue={folder.name}
          maxLength={4096}
          errorMessage={renameFolderErrorMessage}
          onSubmit={async (name) => {
            if (name !== folder.name) {
              await renameManagedFolder(managedClient(), folder.id, name);
              await managedNavActions.refreshAll();
            }
            succeeded.add(request);
          }}
        />
      );
    }
    case "rename-document": {
      const { document } = request;
      return (
        <NameDialog
          open={open}
          onOpenChange={close}
          title={NAV_LABELS.renameDocumentTitle}
          description={NAV_LABELS.renameDocumentDescription(document.title)}
          label={NAV_LABELS.renameDocumentLabel}
          submitLabel={NAV_LABELS.renameFolderSubmit}
          workingLabel={NAV_LABELS.renameFolderWorking}
          initialValue={document.title}
          maxLength={512}
          errorMessage={renameDocumentErrorMessage}
          onSubmit={async (title) => {
            if (title !== document.title) {
              const { value, etag } = await renameManagedDocument(
                managedClient(),
                document.id,
                title,
              );
              applyManagedDocumentRename(value, etag);
              await managedNavActions.refreshAll();
            }
            succeeded.add(request);
          }}
        />
      );
    }
    case "delete-folder":
      // After a delete the dialog focuses the parent row (its own, later hand-off).
      return (
        <DeleteFolderDialog
          target={open ? request.target : null}
          onDeleted={() => succeeded.add(request)}
          onOpenChange={close}
        />
      );
    case "delete-document":
      return (
        <DeleteDocumentDialog
          target={open ? request.target : null}
          onOpenChange={(next) => {
            if (next || !dismiss(request)) return;
            // The dialog reports a delete just after it closes: answer once both are known.
            queueMicrotask(() => request.onClosed?.(succeeded.has(request)));
          }}
          onDeleted={() => {
            succeeded.add(request);
            afterDocumentDeleted(request.target.id);
          }}
        />
      );
    case "move":
      return (
        <MoveDialog
          target={open ? request.target : null}
          onOpenChange={close}
          onMoved={() => {
            succeeded.add(request);
            void managedNavActions.refreshAll();
            // A folder move rewrites the `children` of the products it moves between (DG-257).
            requestDocumentRefresh();
          }}
        />
      );
    case "move-batch":
      return (
        <BatchMoveDialog
          targets={open ? request.targets : null}
          {...(request.destination ? { destination: request.destination } : {})}
          onOpenChange={close}
          onMoved={() => {
            succeeded.add(request);
            void managedNavActions.refreshAll();
            requestDocumentRefresh();
          }}
        />
      );
    case "trash-batch":
      return (
        <BatchTrashDialog
          targets={open ? request.targets : null}
          onOpenChange={close}
          onTrashed={(ids) => {
            succeeded.add(request);
            for (const id of ids) afterDocumentDeleted(id);
          }}
        />
      );
    case "access":
      return (
        <AccessDialog
          target={open ? request.target : null}
          onOpenChange={close}
        />
      );
    case "publish-folder":
      return (
        <PublishFolderDialog
          folder={open ? request.folder : null}
          onOpenChange={close}
          onCloseAutoFocus={returnFocus(request)}
          onDone={() => succeeded.add(request)}
        />
      );
    case "new-project":
      return (
        <CreateProjectDialog
          folder={open ? request.folder : null}
          inPublic={request.folder.slot === "public-projects"}
          onCreated={() => succeeded.add(request)}
          onOpenChange={close}
        />
      );
    case "new-product":
      return (
        <CreateProductDialog
          folder={open ? request.folder : null}
          inPublic={request.inPublic}
          onCreated={() => succeeded.add(request)}
          onOpenChange={close}
        />
      );
    case "new-product-from-catalog": {
      const { folder } = request;
      return (
        <Suspense fallback={null}>
          <CatalogChooser
            open={open}
            view="entries"
            offer="product"
            title={PRODUCT_CREATE_LABELS.fromCatalogPickTitle}
            onClose={() => close(false)}
            onChoose={(pick) => {
              // The product opens once made; the menu does not take focus back.
              succeeded.add(request);
              void createProductFromEntry(folder, pick.ref);
            }}
          />
        </Suspense>
      );
    }
    case "replace-content":
    case "replace-markdown":
      return <ReplaceContentAction request={request} open={open} />;
    case "design-preview":
      return (
        <Suspense fallback={null}>
          <DesignDraftPreviewDialog
            open={open}
            document={request.document}
            onOpenChange={close}
            onCloseAutoFocus={returnFocus(request)}
          />
        </Suspense>
      );
    case "import-folder":
      return (
        <ImportFolderDialog
          folder={open ? request.folder : null}
          folderLabel={request.folderLabel}
          onImported={() => succeeded.add(request)}
          onOpenChange={close}
        />
      );
    case "save-template":
      return (
        <SaveTemplateDialog
          document={request.document}
          open={open}
          onClose={() => finish(request)}
        />
      );
    case "take-back":
      return (
        <TakeBackDialog
          target={request.document}
          open={open}
          onClose={() => finish(request)}
          onTakenBack={() => succeeded.add(request)}
        />
      );
    case "submit":
    case "publish":
      // DG-315 (owner decision 2026-11-05): a project or product goes to
      // Public with its folder, so everything it holds is published with it.
      if (request.kind === "publish" && publishesFolder(request.document))
        return <PublishProfileFolder request={request} open={open} />;
      return <ProposeAction request={request} open={open} />;
    case "copy":
      return null;
  }
}

/**
 * Suggest changes or Publish to Public for an explicit document. The proposal names the
 * revision it proposes: the caller's head when it has one on screen, else the document's
 * current head, read first (a failed read closes the request with the reason).
 */
type ProposeRequest = Extract<ActionRequest, { kind: "submit" | "publish" }>;

/**
 * The revision a Submit or Publish request proposes: its own `head` (the File menu, which gates
 * itself), else the current head. When the document is open its page's head is current, and an
 * unsaved edit refuses; otherwise the document is read again, since a folder listing's head may
 * be older (DG-153: an autosave updates only the open page). A head with problems refuses too,
 * with the File menu's reasons (`proposalRefusal`). A refusal or a failed read (not an abort)
 * shows the reason and closes the request; the answer is then `null`.
 */
export async function proposalHead(
  request: ProposeRequest,
  signal?: AbortSignal,
): Promise<ManagedRevision | null> {
  if (request.head) return request.head;
  const { document } = request;
  const shown = managedDocumentStore.get().shown;
  const open = shown?.document.id === document.id ? shown : null;
  let head: ManagedRevision;
  try {
    if (open) head = open.head;
    else {
      const current = await managedClient().getDocument(document.id, signal);
      head = await managedClient().getRevision(
        document.id,
        current.value.headRevisionId,
        signal,
      );
    }
  } catch (error) {
    if (signal?.aborted) return null;
    toast.error(managedErrorMessage(error));
    finish(request);
    return null;
  }
  if (signal?.aborted) return null;
  const refusal = proposalRefusal({ settled: open?.settled ?? true, head });
  if (refusal) {
    toast.error(refusal);
    finish(request);
    return null;
  }
  return head;
}

function ReplaceContentAction({
  request,
  open,
}: {
  request: Extract<
    ActionRequest,
    { kind: "replace-content" | "replace-markdown" }
  >;
  open: boolean;
}) {
  const [pending, setPending] = useState(false);
  const words =
    request.kind === "replace-markdown"
      ? {
          title: REPLACE_MARKDOWN_LABELS.title(request.fileName),
          description: REPLACE_MARKDOWN_LABELS.description,
          confirm: REPLACE_MARKDOWN_LABELS.confirm,
        }
      : {
          title: REPLACE_CONTENT_LABELS.title(request.title),
          description: REPLACE_CONTENT_LABELS.description(request.fileName),
          confirm: REPLACE_CONTENT_LABELS.confirm,
        };
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (!pending) closer(request)(next);
      }}
      tone="destructive"
      title={words.title}
      description={words.description}
      confirmLabel={words.confirm}
      loading={pending}
      onConfirm={() => {
        setPending(true);
        void request
          .apply()
          .then(() => succeeded.add(request))
          .catch((error: unknown) =>
            toast.error(error instanceof Error ? error.message : String(error)),
          )
          .finally(() => {
            setPending(false);
            finish(request);
          });
      }}
    />
  );
}

/**
 * Whether Publish to Public… for `document` publishes its folder (Publish folder to Public…)
 * rather than the file alone: a project or product file, whose folder is the project or product
 * (DG-260, DG-256). Its About page, releases, pictures and parts are published with it.
 */
export function publishesFolder(
  document: Pick<ManagedDocument, "kind">,
): boolean {
  return document.kind === "project" || document.kind === "product";
}

/**
 * Publish to Public… for a project or product file: the folder publication dialog for the folder
 * the file makes a project or product, read when the navigation has not loaded it (a failed
 * read shows the reason and closes the request).
 */
function PublishProfileFolder({
  request,
  open,
}: {
  request: ProposeRequest;
  open: boolean;
}) {
  const { folderId } = request.document;
  const known = useKnownFolders().find((f) => f.id === folderId) ?? null;
  const [read, setRead] = useState<ManagedFolder | null>(null);
  useEffect(() => {
    if (known) return;
    const controller = new AbortController();
    managedClient()
      .getFolder(folderId, controller.signal)
      .then((tagged) => {
        if (!controller.signal.aborted) setRead(tagged.value);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        toast.error(managedErrorMessage(error));
        finish(request);
      });
    return () => controller.abort();
  }, [known, folderId, request]);
  const folder = known ?? read;
  if (!folder) return null;
  return (
    <PublishFolderDialog
      folder={open ? folder : null}
      onOpenChange={closer(request)}
      onCloseAutoFocus={returnFocus(request)}
      onDone={() => succeeded.add(request)}
    />
  );
}

/** DG-547: what Suggest changes… says for a design that goes for review with its package. */
export const PACKAGE_MEMBER_LABELS = {
  title: "This design is reviewed with its theme package",
  description:
    "Your change is part of the theme package draft. Submit the package, and the change goes with it.",
  /** The draft began before its design joined the package. */
  apart:
    "This draft is not part of a theme package draft. Make the change in the package draft and submit the package.",
  confirm: "Open package",
} as const;

/**
 * Suggest changes or Publish to Public. DG-547: for a packaged design's draft, where its review
 * happens instead: the server refuses a packaged design proposed alone.
 */
function ProposeAction(props: { request: ProposeRequest; open: boolean }) {
  const { request, open } = props;
  const { document } = request;
  const asks = maybePackagedDraft(document);
  const [packaged, setPackaged] = useState<PackagedDraft | null | undefined>(
    asks ? undefined : null,
  );
  useEffect(() => {
    if (!asks) return;
    const controller = new AbortController();
    readPackagedDraft(document.id, controller.signal).then(
      (answer) => {
        if (!controller.signal.aborted) setPackaged(answer);
      },
      () => undefined,
    );
    return () => controller.abort();
  }, [asks, document.id]);
  if (packaged === undefined) return null;
  if (packaged === null) return <ProposeDocumentAction {...props} />;
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={closer(request)}
      title={PACKAGE_MEMBER_LABELS.title}
      description={
        packaged.packageDraftId === null
          ? PACKAGE_MEMBER_LABELS.apart
          : PACKAGE_MEMBER_LABELS.description
      }
      confirmLabel={PACKAGE_MEMBER_LABELS.confirm}
      onConfirm={() => {
        finish(request);
        void openPackageDraft(packaged);
      }}
    />
  );
}

function ProposeDocumentAction({
  request,
  open,
}: {
  request: ProposeRequest;
  open: boolean;
}) {
  const { document } = request;
  const close = useMemo(() => closer(request), [request]);
  const [loaded, setLoaded] = useState<ManagedRevision | null>(null);
  const head = request.head ?? loaded;
  useEffect(() => {
    if (request.head) return;
    const controller = new AbortController();
    void proposalHead(request, controller.signal).then((read) => {
      if (read && !controller.signal.aborted) setLoaded(read);
    });
    return () => controller.abort();
  }, [request]);
  if (!head) return null;
  return (
    <SubmitProposalDialog
      open={open}
      onOpenChange={close}
      onCloseAutoFocus={returnFocus(request)}
      document={document}
      head={head}
      toPublic={request.kind === "publish"}
    />
  );
}

/**
 * The one host (DG-153): shows the requested dialog. Mounted once in the shell, for a managed
 * session only.
 */
export function ManagedActionHost() {
  const { request, open, serial } = useActionState();
  const dialog = request ? actionDialog(request, open) : null;
  // Keyed by request: each request mounts a fresh dialog, and the one fading out keeps its own.
  return (
    <>
      {dialog ? <Fragment key={serial}>{dialog}</Fragment> : null}
      <CopyRowsDialog />
      <WorkbookImportHost />
    </>
  );
}
